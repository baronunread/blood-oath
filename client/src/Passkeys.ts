import { Context, Effect, Layer, Option, Redacted, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { Current } from "./Api.ts"
import { Auth } from "./Auth.ts"
import * as Errors from "./Errors.ts"
import { type Read, tidy } from "./Request.ts"
import {
  CreationOptions, type PasskeyAlreadyAdded, type PasskeyCancelled, type PasskeyUnavailable, RequestOptions, WebAuthn,
} from "./WebAuthn.ts"

export * from "./WebAuthn.ts"

export class Passkey extends Schema.Class<Passkey>("blood-oath/Passkey")({
  id: Schema.String,
  name: Schema.String,
  createdAt: Schema.DateTimeUtcFromMillis,
  lastUsedAt: Schema.NullOr(Schema.DateTimeUtcFromMillis),
  /** Backed up when it was last used, so the person has it on their other devices too. */
  synced: Schema.Boolean,
}) {}

const fields = { message: Schema.String }

/** The server didn't take the passkey: wrong, used, too old or unknown. It never says which. */
export class PasskeyRefused extends Schema.TaggedError<PasskeyRefused>()("PasskeyRefused", fields, { httpApiStatus: 401 }) {}
export class PasskeyNotFound extends Schema.TaggedError<PasskeyNotFound>()("PasskeyNotFound", fields, { httpApiStatus: 404 }) {}
/** The person has 25 already. */
export class TooManyPasskeys extends Schema.TaggedError<TooManyPasskeys>()("TooManyPasskeys", fields, { httpApiStatus: 409 }) {}

const Secret = Schema.RedactedFromValue(Schema.String)
const Nothing = Schema.Struct({})

const any = [Errors.RateLimited, Errors.ServerError] as const
const post = [...any, Errors.InvalidRequest, Errors.OriginNotAllowed] as const
const signedIn = [...post, Errors.Unauthorized] as const
const fresh = [...signedIn, Errors.FreshSignInRequired, Errors.SecondStepRequired] as const

class PasskeysApiGroup extends HttpApiGroup.make("passkeys")
  .add(
    HttpApiEndpoint.get("list", "/passkeys", {
      success: Schema.Array(Passkey),
      error: [...any, Errors.Unauthorized],
    }),
    HttpApiEndpoint.post("addStart", "/passkeys/add/start", {
      payload: Schema.Struct({ password: Schema.optionalKey(Secret) }),
      success: CreationOptions,
      error: [...fresh, Errors.InvalidCredentials, TooManyPasskeys],
    }),
    HttpApiEndpoint.post("addFinish", "/passkeys/add/finish", {
      payload: Schema.Struct({ name: Schema.optionalKey(Schema.String), answer: Secret }),
      success: Passkey,
      error: [...signedIn, Errors.SecondStepRequired, Errors.NotAllowed, PasskeyRefused, TooManyPasskeys],
    }),
    HttpApiEndpoint.post("rename", "/passkeys/rename", {
      payload: Schema.Struct({ id: Schema.String, name: Schema.String }),
      success: Passkey,
      error: [...signedIn, PasskeyNotFound],
    }),
    HttpApiEndpoint.post("remove", "/passkeys/remove", {
      payload: Schema.Struct({ id: Schema.String }),
      success: HttpApiSchema.NoContent,
      error: [...fresh, Errors.NotAllowed, PasskeyNotFound],
    }),
    HttpApiEndpoint.post("signInStart", "/sign-in/passkey/start", {
      payload: Nothing,
      success: RequestOptions,
      error: [...post],
    }),
    HttpApiEndpoint.post("signIn", "/sign-in/passkey", {
      payload: Schema.Struct({ answer: Secret }),
      success: Current,
      error: [...post, PasskeyRefused, Errors.Blocked],
    }),
    HttpApiEndpoint.post("secondStepStart", "/passkeys/second-step", {
      payload: Nothing,
      success: RequestOptions,
      error: [...post, Errors.InvalidState],
    }),
    HttpApiEndpoint.post("secondStepAgainStart", "/passkeys/second-step/again", {
      payload: Nothing,
      success: RequestOptions,
      error: [...signedIn],
    }),
  )
{}

class PasskeysApi extends HttpApi.make("blood-oath-passkeys").add(PasskeysApiGroup) {}

type Groups = typeof PasskeysApiGroup["endpoints"]
type SecondStep = Auth["Service"]["secondStep"]
type Asked = PasskeyCancelled | PasskeyUnavailable
/** Fails like both requests of a sign-in, and like the browser between them. */
type SignIn = Effect.Effect<
  Current,
  Effect.Error<Read<Groups["signInStart"]>> | Effect.Error<Read<Groups["signIn"]>> | Asked
>

/** Passkeys: adding them, signing in with one, and using one as the second step. */
export class Passkeys extends Context.Service<Passkeys, {
  /** Oldest first. */
  readonly list: Read<Groups["list"]>
  /**
   * Makes a passkey and saves it. Needs a recent sign-in and second step. Leave the password out only for
   * somebody who has none. A name that is missing or empty becomes `Passkey`.
   */
  readonly add: (input: {
    readonly name?: string
    readonly password?: Redacted.Redacted<string>
  }) => Effect.Effect<
    Passkey,
    | Effect.Error<Read<Groups["addStart"]>> | Effect.Error<Read<Groups["addFinish"]>>
    | Asked | PasskeyAlreadyAdded
  >
  readonly rename: (input: { readonly id: string; readonly name: string }) => Read<Groups["rename"]>
  /** Needs a recent sign-in and second step. Sessions it opened stay open. */
  readonly remove: (input: { readonly id: string }) => Read<Groups["remove"]>
  /** Signs in with the browser's dialog. No second step is asked for afterwards. */
  readonly signIn: SignIn
  /**
   * Offers passkeys in the autofill of a field with `autocomplete="username webauthn"`, and signs in with the
   * one the person picks. Run it when the page opens and interrupt it when the page goes away.
   *
   * `Auth.changes` says `SignedIn` just before this answers. Interrupt it right then and its answer is lost,
   * so give it a moment.
   *
   * In a browser that can't do this it never answers and never fails. A passkey dialog, such as the one of
   * `signIn`, ends it with `PasskeyCancelled`: run it again if the person closes that one.
   */
  readonly signInFromAutofill: SignIn
  /** Answers the second step that `signIn.email` of `Auth` opened. Signs in. */
  readonly finishSecondStep: Effect.Effect<
    Current,
    Effect.Error<Read<Groups["secondStepStart"]>> | Effect.Error<ReturnType<SecondStep["finish"]>> | Asked
  >
  /** A signed-in user answers once more, before something that fails with `SecondStepRequired`. */
  readonly secondStepAgain: Effect.Effect<
    Current,
    Effect.Error<Read<Groups["secondStepAgainStart"]>> | Effect.Error<ReturnType<SecondStep["again"]>> | Asked
  >
}>()("blood-oath/Passkeys") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const auth = yield* Auth
    const browser = yield* WebAuthn
    const api = yield* HttpApiClient.make(PasskeysApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    const start = tidy(api.passkeys.signInStart({ payload: {} }))
    // Only this request goes through `auth`: nothing else may wait for the person.
    const finish = (answer: Redacted.Redacted<string>) => auth.signInWith(api.passkeys.signIn({ payload: { answer } }))
    const ask = (request: RequestOptions) => browser.get(request, { autofill: false })

    // The options are good for 5 minutes, so somebody who takes longer gets new ones in time.
    const offered: Effect.Effect<Redacted.Redacted<string>, Effect.Error<typeof start> | Asked> = Effect.suspend(() =>
      start.pipe(
        Effect.flatMap((request) =>
          browser.get(request, { autofill: true }).pipe(Effect.timeoutOption("4 minutes"))
        ),
        Effect.flatMap(Option.match({ onNone: () => offered, onSome: Effect.succeed })),
      )
    )

    return Passkeys.of({
      list: tidy(api.passkeys.list({})),
      add: Effect.fnUntraced(function*({ name, password }) {
        const request = yield* tidy(api.passkeys.addStart({ payload: password === undefined ? {} : { password } }))
        const answer = yield* browser.create(request)
        return yield* tidy(api.passkeys.addFinish({ payload: name === undefined ? { answer } : { name, answer } }))
      }),
      rename: (input) => tidy(api.passkeys.rename({ payload: input })),
      remove: (input) => tidy(api.passkeys.remove({ payload: input })),
      signIn: start.pipe(Effect.flatMap(ask), Effect.flatMap(finish)),
      signInFromAutofill: browser.autofillAvailable.pipe(
        Effect.flatMap((available) => available ? Effect.flatMap(offered, finish) : Effect.never),
      ),
      finishSecondStep: tidy(api.passkeys.secondStepStart({ payload: {} })).pipe(
        Effect.flatMap(ask),
        Effect.flatMap((answer) => auth.secondStep.finish({ kind: "passkey", answer })),
      ),
      secondStepAgain: tidy(api.passkeys.secondStepAgainStart({ payload: {} })).pipe(
        Effect.flatMap(ask),
        Effect.flatMap((answer) => auth.secondStep.again({ kind: "passkey", answer })),
      ),
    })
  })

  /** Needs `Auth`, a `WebAuthn` and an `HttpClient`. Most pages want `Passkeys.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(Passkeys, Passkeys.make(options))

  /** For a web page: `fetch` and the browser's passkeys. Give it the `Auth` the page follows. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    Passkeys.layerWith(options).pipe(Layer.provide([FetchHttpClient.layer, WebAuthn.layer]))
}

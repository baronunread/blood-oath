import { Context, Effect, Layer, Redacted, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Errors from "./Errors.ts"
import { type Read, tidy } from "./Request.ts"

const Secret = Schema.RedactedFromValue(Schema.String)

export class Status extends Schema.Class<Status>("blood-oath/TwoFactorStatus")({
  /** `null` when two-factor is off. */
  onSince: Schema.NullOr(Schema.DateTimeUtcFromMillis),
  recoveryCodesLeft: Schema.Int,
}) {}

/** What the authenticator app needs. Draw the QR code in the page, never with another service. */
export class Started extends Schema.Class<Started>("blood-oath/TwoFactorStarted")({
  /** For the QR code. */
  address: Secret,
  /** The same secret, for somebody who types it in. */
  secret: Secret,
}) {}

const fields = { message: Schema.String }

/** It is on. Turn it off first. */
export class TwoFactorAlreadyOn extends Schema.TaggedError<TwoFactorAlreadyOn>()("TwoFactorAlreadyOn", fields, { httpApiStatus: 409 }) {}
export class TwoFactorNotOn extends Schema.TaggedError<TwoFactorNotOn>()("TwoFactorNotOn", fields, { httpApiStatus: 409 }) {}
/** Nothing was started in the last 10 minutes. */
export class TwoFactorNotStarted extends Schema.TaggedError<TwoFactorNotStarted>()("TwoFactorNotStarted", fields, { httpApiStatus: 409 }) {}

const Proof = Schema.Struct({ kind: Schema.Literals(["code", "recovery"]), answer: Secret })
const RecoveryCodes = Schema.Struct({ recoveryCodes: Schema.Array(Secret) })

const signedIn = [Errors.Unauthorized, Errors.RateLimited, Errors.ServerError] as const
const fresh = [...signedIn, Errors.InvalidRequest, Errors.OriginNotAllowed, Errors.FreshSignInRequired] as const

class TwoFactorApiGroup extends HttpApiGroup.make("twoFactor")
  .add(
    HttpApiEndpoint.get("status", "/two-factor", { success: Status, error: [...signedIn] }),
    HttpApiEndpoint.post("start", "/two-factor/start", {
      payload: Schema.Struct({ password: Schema.optionalKey(Secret) }),
      success: Started,
      error: [...fresh, Errors.SecondStepRequired, Errors.InvalidCredentials, TwoFactorAlreadyOn],
    }),
    HttpApiEndpoint.post("turnOn", "/two-factor/turn-on", {
      payload: Schema.Struct({ code: Secret }),
      success: RecoveryCodes,
      error: [...fresh, Errors.SecondStepRequired, Errors.InvalidAnswer, Errors.NotAllowed, TwoFactorNotStarted, TwoFactorAlreadyOn],
    }),
    HttpApiEndpoint.post("turnOff", "/two-factor/turn-off", {
      payload: Proof,
      success: HttpApiSchema.NoContent,
      error: [...fresh, Errors.InvalidAnswer, Errors.NotAllowed, TwoFactorNotOn],
    }),
    HttpApiEndpoint.post("newRecoveryCodes", "/two-factor/recovery-codes", {
      payload: Proof,
      success: RecoveryCodes,
      error: [...fresh, Errors.InvalidAnswer, Errors.NotAllowed, TwoFactorNotOn],
    }),
  )
{}

class TwoFactorApi extends HttpApi.make("blood-oath-two-factor").add(TwoFactorApiGroup) {}

type Groups = typeof TwoFactorApiGroup["endpoints"]
type Codes = ReadonlyArray<Redacted.Redacted<string>>
/** A code of the authenticator app, or a recovery code, which is used up. */
type Proof = { readonly kind: "code" | "recovery"; readonly answer: Redacted.Redacted<string> }

/** Turning two-factor on and off. Signing in with a code is `auth.secondStep`. */
export class TwoFactor extends Context.Service<TwoFactor, {
  readonly status: Read<Groups["status"]>
  /** Makes a secret, which counts for nothing until `turnOn`. Leave the password out only for somebody who has none. */
  readonly start: (input: { readonly password?: Redacted.Redacted<string> }) => Read<Groups["start"]>
  /** Takes the first code of the app. Answers the recovery codes, the only time anybody sees them. */
  readonly turnOn: (input: { readonly code: Redacted.Redacted<string> }) => Read<Groups["turnOn"], Codes>
  readonly turnOff: (proof: Proof) => Read<Groups["turnOff"]>
  /** Ten new ones. The old ones stop working. */
  readonly newRecoveryCodes: (proof: Proof) => Read<Groups["newRecoveryCodes"], Codes>
}>()("blood-oath/TwoFactor") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const api = yield* HttpApiClient.make(TwoFactorApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    return TwoFactor.of({
      status: tidy(api.twoFactor.status({})),
      start: (input) => tidy(api.twoFactor.start({ payload: input })),
      turnOn: (input) => tidy(api.twoFactor.turnOn({ payload: input })).pipe(Effect.map((made) => made.recoveryCodes)),
      turnOff: (proof) => tidy(api.twoFactor.turnOff({ payload: proof })),
      newRecoveryCodes: (proof) =>
        tidy(api.twoFactor.newRecoveryCodes({ payload: proof })).pipe(Effect.map((made) => made.recoveryCodes)),
    })
  })

  /** Needs an `HttpClient`. Most pages want `TwoFactor.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(TwoFactor, TwoFactor.make(options))

  /** For a web page: `fetch`. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    TwoFactor.layerWith(options).pipe(Layer.provide(FetchHttpClient.layer))
}

import { Context, Data, Effect, Fiber, Layer, Schema, Scope, Semaphore, Stream, SubscriptionRef } from "effect"
import { FetchHttpClient, HttpClient, type HttpClientError, HttpClientRequest } from "effect/http"
import { HttpApiClient } from "effect/http-api"
import {
  type AccountApi, type AccountsApi, type Current, type EmailApi, OathApi, type PasswordApi, type SecondStepApi,
  type SessionsApi, type SignInApi, type SignUpApi,
} from "./Api.ts"
import { Browser } from "./Browser.ts"
import type { RequestFailed } from "./Errors.ts"
import { type Failure, type Method, type Read, tidy } from "./Request.ts"

/** Who is signed in, as far as this tab knows. */
export type State = Data.TaggedEnum<{
  /** The first answer has not arrived. */
  Loading: {}
  SignedIn: { readonly current: Current }
  SignedOut: {}
  /** The first read failed, so nobody knows. Not the same as signed out. */
  Unknown: { readonly error: ReadError }
}>
export const State = Data.taggedEnum<State>()

/** What a right password led to. */
export type SignIn = Data.TaggedEnum<{
  SignedIn: { readonly current: Current }
  /** Nobody new is signed in until `secondStep.finish` answers one of `kinds`. */
  SecondStep: { readonly kinds: ReadonlyArray<string> }
}>
export const SignIn = Data.taggedEnum<SignIn>()

type Groups = {
  readonly signUp: typeof SignUpApi["endpoints"]
  readonly signIn: typeof SignInApi["endpoints"]
  readonly secondStep: typeof SecondStepApi["endpoints"]
  readonly password: typeof PasswordApi["endpoints"]
  readonly email: typeof EmailApi["endpoints"]
  readonly sessions: typeof SessionsApi["endpoints"]
  readonly accounts: typeof AccountsApi["endpoints"]
  readonly account: typeof AccountApi["endpoints"]
}
export type ReadError = Failure<Groups["sessions"]["current"]>

export class Auth extends Context.Service<Auth, {
  readonly signUp: {
    /** Sends a confirmation link. The answer is the same when the address already has an account. */
    readonly email: Method<Groups["signUp"]["email"]>
    /** Finish with the token from the link and the same password. Signs in. */
    readonly confirm: Method<Groups["signUp"]["confirm"]>
  }
  readonly signIn: {
    /** Signs in, unless the user has a second step. */
    readonly email: Method<Groups["signIn"]["email"], SignIn>
    /** Leaves the page for GitHub. */
    readonly github: Method<Groups["signIn"]["github"], void>
  }
  readonly secondStep: {
    /** The step that is open, for the page GitHub sign-in sends the person to. */
    readonly open: () => Read<Groups["secondStep"]["open"]>
    /** Answers the open step. Signs in. */
    readonly finish: Method<Groups["secondStep"]["finish"]>
    /** A signed-in user answers once more, before something that fails with `SecondStepRequired`. */
    readonly again: Method<Groups["secondStep"]["again"]>
  }
  /**
   * Runs a request that signs in and treats it like our own sign-ins, for packages that sign in another way.
   * Only the request belongs in it: no other sign-in or sign-out runs until it ends, so never wait for a person there.
   */
  readonly signInWith: <E>(effect: Effect.Effect<Current, E>) => Effect.Effect<
    Current,
    Exclude<E, HttpClientError.HttpClientError | Schema.SchemaError> | RequestFailed
  >
  readonly signOut: Read<Groups["sessions"]["signOut"]>
  readonly password: {
    readonly forgot: Method<Groups["password"]["forgot"]>
    /** Ends every session of the account. */
    readonly reset: Method<Groups["password"]["reset"]>
    /** Ends every other session of the account. */
    readonly change: Method<Groups["password"]["change"]>
  }
  readonly email: {
    /** Sends a link to the new address. It takes the password, and nothing changes yet. */
    readonly change: Method<Groups["email"]["change"]>
    /** Takes the token of that link, signed in as the same user. Ends every other session. */
    readonly confirm: Method<Groups["email"]["confirm"]>
  }
  readonly sessions: {
    readonly list: Read<Groups["sessions"]["list"]>
    readonly revoke: Method<Groups["sessions"]["revoke"]>
    /** Returns how many were ended. */
    readonly revokeOthers: Read<Groups["sessions"]["revokeOthers"], number>
  }
  readonly accounts: {
    readonly list: Read<Groups["accounts"]["list"]>
    /** Leaves the page for GitHub. */
    readonly linkGithub: Method<Groups["accounts"]["linkGithub"], void>
    /** Removing `password` takes the password. */
    readonly unlink: Method<Groups["accounts"]["unlink"]>
  }
  readonly account: {
    /** Deletes the account and signs out. Other tabs are told. */
    readonly delete: Read<Groups["account"]["delete"]>
  }
  readonly state: Effect.Effect<State>
  /** The current state, then every change. */
  readonly changes: Stream.Stream<State>
  /** Ask the server again. Callers at the same moment share one request. */
  readonly refresh: Effect.Effect<State, ReadError>
}>()("blood-oath/Auth") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const browser = yield* Browser
    const scope = yield* Scope.Scope
    const api = yield* HttpApiClient.make(OathApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    const ref = yield* SubscriptionRef.make<State>(State.Loading())
    const oneAtATime = yield* Semaphore.make(1)

    // A read that started before the last sign-in or sign-out says nothing about now.
    let version = 0
    let reading: { readonly version: number; readonly fiber: Fiber.Fiber<State, ReadError> } | undefined

    const become = (next: State) =>
      Effect.suspend(() => {
        version++
        return SubscriptionRef.set(ref, next)
      }).pipe(Effect.andThen(browser.announce), Effect.uninterruptible)

    const read = Effect.fnUntraced(function*(started: number) {
      const next = yield* tidy(api.sessions.current({})).pipe(
        Effect.map((current): State => State.SignedIn({ current })),
        Effect.catchTag("Unauthorized", () => Effect.succeed<State>(State.SignedOut())),
        Effect.tapError((error) =>
          SubscriptionRef.update(ref, (now) =>
            started === version && (now._tag === "Loading" || now._tag === "Unknown") ? State.Unknown({ error }) : now)
        ),
      )
      if (started !== version) return yield* SubscriptionRef.get(ref)
      yield* SubscriptionRef.set(ref, next)
      return next
    })

    const refresh: Effect.Effect<State, ReadError> = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function*() {
        if (reading?.version !== version) {
          const started = version
          const fiber = yield* Effect.forkIn(
            Effect.ensuring(read(started), Effect.sync(() => {
              if (reading?.fiber === fiber) reading = undefined
            })),
            scope,
          )
          reading = { version: started, fiber }
        }
        return yield* restore(Fiber.join(reading.fiber))
      })
    )

    const quietly = Effect.ignore(refresh)

    // Interrupting a call that changes the session leaves its outcome unknown, so ask.
    const change = <A, E>(effect: Effect.Effect<A, E>, next: (value: A) => State | undefined) =>
      tidy(effect).pipe(
        Effect.tap((value) => {
          const state = next(value)
          return state ? become(state) : Effect.void
        }),
        Effect.onInterrupt(() =>
          Effect.suspend(() => {
            version++
            return Effect.forkIn(quietly, scope)
          })
        ),
        oneAtATime.withPermit,
      )
    const signedIn = (current: Current) => State.SignedIn({ current })
    const signedOut = () => State.SignedOut()

    yield* Effect.forkScoped(quietly)
    yield* browser.shown.pipe(
      Stream.throttle({ cost: () => 1, units: 1, duration: "30 seconds", strategy: "enforce" }),
      Stream.runForEach(() => quietly),
      Effect.forkScoped,
    )
    yield* browser.changed.pipe(
      Stream.runForEach(() => {
        version++
        return quietly
      }),
      Effect.forkScoped,
    )

    return Auth.of({
      signUp: {
        email: (payload) => tidy(api.signUp.email({ payload })),
        confirm: (payload) => change(api.signUp.confirm({ payload }), signedIn),
      },
      signIn: {
        email: (payload) =>
          change(
            api.signIn.email({ payload }).pipe(
              Effect.map((answer) =>
                "secondStep" in answer ? SignIn.SecondStep(answer.secondStep) : SignIn.SignedIn({ current: answer })
              ),
            ),
            // An open second step says nothing about who is signed in now.
            (result) => result._tag === "SignedIn" ? signedIn(result.current) : undefined,
          ),
        github: (payload) => tidy(api.signIn.github({ payload })).pipe(Effect.flatMap(({ url }) => browser.open(url))),
      },
      secondStep: {
        open: () => tidy(api.secondStep.open({})),
        finish: (payload) => change(api.secondStep.finish({ payload }), signedIn),
        again: (payload) => change(api.secondStep.again({ payload }), signedIn),
      },
      signInWith: (effect) => change(effect, signedIn),
      signOut: change(api.sessions.signOut({ payload: {} }), signedOut),
      password: {
        forgot: (payload) => tidy(api.password.forgot({ payload })),
        reset: (payload) => change(api.password.reset({ payload }), signedOut),
        change: (payload) => change(api.password.change({ payload }), signedIn),
      },
      email: {
        change: (payload) => tidy(api.email.change({ payload })),
        confirm: (payload) => change(api.email.confirm({ payload }), signedIn),
      },
      sessions: {
        list: tidy(api.sessions.list({})),
        revoke: (payload) =>
          change(api.sessions.revoke({ payload }), () => {
            const now = SubscriptionRef.getUnsafe(ref)
            return now._tag === "SignedIn" && now.current.session.id === payload.sessionId ? signedOut() : undefined
          }),
        revokeOthers: tidy(api.sessions.revokeOthers({ payload: {} })).pipe(Effect.map(({ revoked }) => revoked)),
      },
      accounts: {
        list: tidy(api.accounts.list({})),
        linkGithub: (payload) =>
          tidy(api.accounts.linkGithub({ payload })).pipe(Effect.flatMap(({ url }) => browser.open(url))),
        unlink: (payload) => tidy(api.accounts.unlink({ payload })),
      },
      account: {
        delete: change(api.account.delete({ payload: {} }), signedOut),
      },
      state: SubscriptionRef.get(ref),
      changes: SubscriptionRef.changes(ref),
      refresh,
    })
  })

  /** Needs an `HttpClient` and a `Browser`. Most apps want `Auth.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(Auth, Auth.make(options))

  /** For a web page: `fetch`, tabs that keep each other up to date, and a refresh when the tab returns. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    Auth.layerWith(options).pipe(Layer.provide([FetchHttpClient.layer, Browser.layer]))
}

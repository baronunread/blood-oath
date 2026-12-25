import { Clock, DateTime, Deferred, Effect, Layer, Option, PubSub, Redacted, Stream } from "effect"
import { FetchHttpClient, HttpClient, HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { Account, Auth, Browser, Current, OathApi, Session, User } from "../src/index.ts"
import * as Errors from "../src/Errors.ts"

export const password = Redacted.make("correct horse")
export const email = "ada@example.com"

export const at = DateTime.makeUnsafe(1_800_000_000_000)
export const current = new Current({
  user: new User({ id: "u1", email, name: "Ada", image: null, createdAt: at, updatedAt: at }),
  session: new Session({
    id: "s1", userId: "u1", userAgent: null,
    createdAt: at, signedInAt: at, lastSeenAt: at, idleExpiresAt: at, expiresAt: at, secondStepAt: null,
  }),
})

export const newEmail = "ada@new.example"
export const moved = new Current({ user: new User({ ...current.user, email: newEmail }), session: current.session })

export const code = Redacted.make("123456")
export const passed = new Current({ user: current.user, session: new Session({ ...current.session, secondStepAt: at }) })

/** A server in memory that follows the real API definition, and a page to go with it. */
export const make = Effect.gen(function*() {
  const world = {
    signedIn: false,
    offline: false,
    garbage: false,
    reads: 0,
    announced: 0,
    opened: [] as Array<string>,
    requests: [] as Array<{ readonly path: string; readonly body: string; readonly type: string | null }>,
    /** Set to hold the next session read after the server has decided its answer. */
    holdRead: undefined as Deferred.Deferred<void> | undefined,
    holdSignIn: undefined as Deferred.Deferred<void> | undefined,
    holdAnswer: undefined as Deferred.Deferred<void> | undefined,
    /** What the user's second step takes. Unset when they have none. */
    kinds: undefined as ReadonlyArray<string> | undefined,
    stepOpen: false,
    passed: false,
    /** Answer as a server from before the second step. */
    old: false,
    /** The next account deletion fails with this error. */
    deleteRefusal: undefined as "fresh" | "secondStep" | "notAllowed" | "rateLimited" | undefined,
    /** The next call about the address fails with this error. */
    emailRefusal: undefined as "fresh" | "secondStep" | "notAllowed" | "noPassword" | "taken" | "rateLimited" | undefined,
    /** The address was changed. */
    moved: false,
  }
  const shown = yield* PubSub.unbounded<void>()
  const changed = yield* PubSub.unbounded<void>()

  const need = Effect.suspend(() =>
    world.signedIn ? Effect.void : Effect.fail(new Errors.Unauthorized({ message: "nobody" }))
  )
  const check = (given: Redacted.Redacted<string>) =>
    Redacted.value(given) === Redacted.value(password)
      ? Effect.void
      : Effect.fail(new Errors.InvalidCredentials({ message: "no" }))
  const session = () => world.moved ? moved : world.passed ? passed : current
  const emailRefusal = () => {
    const refusal = world.emailRefusal
    world.emailRefusal = undefined
    return refusal
  }
  const answer = Effect.fnUntraced(function*(given: Redacted.Redacted<string>) {
    if (Redacted.value(given) !== Redacted.value(code)) {
      return yield* Effect.fail(new Errors.InvalidAnswer({ message: "wrong" }))
    }
    world.signedIn = true
    world.passed = true
    if (world.holdAnswer) yield* Deferred.await(world.holdAnswer)
    return passed
  })
  const needStep = Effect.suspend(() =>
    world.stepOpen ? Effect.void : Effect.fail(new Errors.InvalidState({ message: "no step" }))
  )
  const link = { url: "https://github.com/login/oauth/authorize?state=x" }

  const handlers = Layer.mergeAll(
    HttpApiBuilder.group(OathApi, "signUp", (h) =>
      Effect.succeed(h.handleAll({
        email: ({ payload }) =>
          Redacted.value(payload.password).length < 8
            ? Effect.fail(new Errors.WeakPassword({ message: "short" }))
            : Effect.void,
        confirm: ({ payload }) =>
          Redacted.value(payload.token) === "good"
            ? Effect.sync(() => { world.signedIn = true; return current })
            : Effect.fail(new Errors.InvalidToken({ message: "used" })),
      }))),
    HttpApiBuilder.group(OathApi, "signIn", (h) =>
      Effect.succeed(h.handleAll({
        email: Effect.fnUntraced(function*({ payload }) {
          yield* check(payload.password)
          if (world.kinds) {
            world.stepOpen = true
            return { secondStep: { kinds: world.kinds } }
          }
          world.signedIn = true
          if (world.holdSignIn) yield* Deferred.await(world.holdSignIn)
          return current
        }),
        github: () => Effect.succeed(link),
      }))),
    HttpApiBuilder.group(OathApi, "secondStep", (h) =>
      Effect.succeed(h.handleAll({
        open: () => Effect.as(needStep, { kinds: world.kinds!, redirectTo: "/notes" }),
        finish: ({ payload }) =>
          needStep.pipe(
            Effect.andThen(answer(payload.answer)),
            Effect.tap(() => Effect.sync(() => { world.stepOpen = false })),
          ),
        again: ({ payload }) => need.pipe(Effect.andThen(answer(payload.answer))),
      }))),
    HttpApiBuilder.group(OathApi, "password", (h) =>
      Effect.succeed(h.handleAll({
        forgot: () => Effect.fail(new Errors.RateLimited({ message: "slow down", retryAfterSeconds: 30 })),
        reset: () => Effect.sync(() => { world.signedIn = false }),
        change: ({ payload }) => need.pipe(Effect.andThen(check(payload.currentPassword)), Effect.as(current)),
      }))),
    HttpApiBuilder.group(OathApi, "email", (h) =>
      Effect.succeed(h.handleAll({
        change: Effect.fnUntraced(function*({ payload }) {
          yield* need
          yield* check(payload.password)
          const refusal = emailRefusal()
          if (refusal === "fresh") return yield* Effect.fail(new Errors.FreshSignInRequired({ message: "sign in again" }))
          if (refusal === "secondStep") return yield* Effect.fail(new Errors.SecondStepRequired({ message: "answer again" }))
          if (refusal === "notAllowed") return yield* Effect.fail(new Errors.NotAllowed({ message: "refused" }))
          if (refusal === "noPassword") return yield* Effect.fail(new Errors.NoPassword({ message: "set one first" }))
          if (refusal === "rateLimited") return yield* Effect.fail(new Errors.RateLimited({ message: "slow down", retryAfterSeconds: 30 }))
        }),
        confirm: Effect.fnUntraced(function*({ payload }) {
          yield* need
          if (Redacted.value(payload.token) !== "good") {
            return yield* Effect.fail(new Errors.InvalidToken({ message: "used" }))
          }
          const refusal = emailRefusal()
          if (refusal === "taken") return yield* Effect.fail(new Errors.EmailTaken({ message: "taken" }))
          if (refusal === "notAllowed") return yield* Effect.fail(new Errors.NotAllowed({ message: "refused" }))
          world.moved = true
          if (world.holdAnswer) yield* Deferred.await(world.holdAnswer)
          return moved
        }),
      }))),
    HttpApiBuilder.group(OathApi, "sessions", (h) =>
      Effect.succeed(h.handleAll({
        current: Effect.fnUntraced(function*() {
          world.reads++
          const decided = yield* Effect.exit(Effect.map(need, session))
          const hold = world.holdRead
          world.holdRead = undefined
          if (hold) yield* Deferred.await(hold)
          return yield* decided
        }),
        signOut: () => Effect.sync(() => { world.signedIn = false }),
        list: () => Effect.as(need, [current.session]),
        revoke: ({ payload }) =>
          payload.sessionId === "missing"
            ? Effect.fail(new Errors.SessionNotFound({ message: "?" }))
            : Effect.void,
        revokeOthers: () => Effect.as(need, { revoked: 2 }),
      }))),
    HttpApiBuilder.group(OathApi, "accounts", (h) =>
      Effect.succeed(h.handleAll({
        list: () => Effect.as(need, [new Account({ id: "a1", provider: "github", createdAt: at, updatedAt: at })]),
        linkGithub: () => Effect.as(need, link),
        unlink: () => Effect.fail(new Errors.LastSignInMethod({ message: "only one left" })),
      }))),
    HttpApiBuilder.group(OathApi, "account", (h) =>
      Effect.succeed(h.handleAll({
        delete: Effect.fnUntraced(function*() {
          yield* need
          const refusal = world.deleteRefusal
          world.deleteRefusal = undefined
          if (refusal === "fresh") return yield* Effect.fail(new Errors.FreshSignInRequired({ message: "sign in again" }))
          if (refusal === "secondStep") return yield* Effect.fail(new Errors.SecondStepRequired({ message: "answer again" }))
          if (refusal === "notAllowed") return yield* Effect.fail(new Errors.NotAllowed({ message: "refused" }))
          if (refusal === "rateLimited") return yield* Effect.fail(new Errors.RateLimited({ message: "slow down", retryAfterSeconds: 30 }))
          world.signedIn = false
        }),
      }))),
  )

  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        HttpApiBuilder.layer(OathApi).pipe(Layer.provide(handlers), Layer.provide(HttpServer.layerServices)),
        { disableLogger: true },
      )
    ),
    (server) => Effect.promise(() => server.dispose()),
  )

  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    world.requests.push({ path: url.pathname, body: await request.clone().text(), type: request.headers.get("content-type") })
    if (world.offline) throw new TypeError("offline")
    if (world.garbage) return new Response("<h1>proxy error</h1>", { status: 502 })
    if (!url.pathname.startsWith("/api/auth/")) return new Response("wrong path", { status: 404 })
    url.pathname = url.pathname.slice("/api/auth".length)
    const reply = await server.handler(new Request(url, request))
    if (!world.old || reply.status !== 200) return reply
    const body = (await reply.text()).replace(/,"secondStepAt":(null|\d+)/g, "")
    return new Response(body, { status: reply.status, headers: { "content-type": "application/json" } })
  }) as typeof fetch

  const layer = Auth.layerWith({ basePath: "http://app.test/api/auth" }).pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fakeFetch)),
    Layer.provide(Layer.succeed(
      Browser,
      Browser.of({
        shown: Stream.fromPubSub(shown),
        changed: Stream.fromPubSub(changed),
        announce: Effect.sync(() => { world.announced++ }),
        open: (url) => Effect.sync(() => { world.opened.push(url) }),
        takeLinkToken: Effect.succeed(Option.none()),
      }),
    )),
  )
  return { world, layer, fetch: fakeFetch, show: PubSub.publish(shown, undefined), change: PubSub.publish(changed, undefined) }
})

export const settle = Effect.sleep("15 millis")
export const now = Clock.currentTimeMillis

export type Sent = {
  readonly method: string
  readonly path: string
  readonly query: string
  readonly body: string
  readonly type: string | null
}

export type Reply = (request: Sent) => Response | Promise<Response>

/** A fake server for the feature routes. Set `reply` to answer each request. */
export const makeServer = Effect.gen(function*() {
  const world = {
    offline: false,
    garbage: false,
    requests: [] as Array<Sent>,
    reply: (() => new Response("not found", { status: 404 })) as Reply,
  }
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const sent: Sent = {
      method: request.method,
      path: url.pathname,
      query: url.search,
      body: await request.clone().text(),
      type: request.headers.get("content-type"),
    }
    world.requests.push(sent)
    if (world.offline) throw new TypeError("offline")
    if (world.garbage) return new Response("<h1>proxy error</h1>", { status: 502 })
    return world.reply(sent)
  }) as typeof fetch
  return { world, fetch: fakeFetch }
})

export const withFetch = <A, E>(layer: Layer.Layer<A, E, HttpClient.HttpClient>, fetchImpl: typeof fetch) =>
  layer.pipe(
    Layer.provide(FetchHttpClient.layer),
    Layer.provide(Layer.succeed(FetchHttpClient.Fetch, fetchImpl)),
  )

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

export const noContent = () => new Response(null, { status: 204 })

export const refusal = (tag: string, status: number, extra: Record<string, unknown> = {}) =>
  json({ _tag: tag, message: "refused", ...extra }, status)

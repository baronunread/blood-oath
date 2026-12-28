import { expect, test } from "bun:test"
import { DateTime, Deferred, Effect, Fiber, Layer, Option, Queue, Redacted, type Scope, Stream } from "effect"
import { TestClock } from "effect/testing"
import { Auth, Browser, State } from "../src/index.ts"
import {
  type CreationOptions, PasskeyAlreadyAdded, PasskeyCancelled, Passkeys, PasskeyUnavailable, type RequestOptions,
  WebAuthn,
} from "../src/Passkeys.ts"
import { at, current, json, makeServer, noContent, passed, password, refusal, type Sent, settle, withFetch } from "./fake.ts"

const basePath = "http://app.test/api/auth"
const made = Redacted.make('{"id":"made-ANSWER"}')
const given = Redacted.make('{"id":"given-ANSWER"}')

const creation = { challenge: "Y2hhbGxlbmdl", user: { id: "dTE", name: "ada" }, rp: { id: "app.test" } }
const asking = { challenge: "Y2hhbGxlbmdl", rpId: "app.test", allowCredentials: [] }
const stored = { id: "p1", name: "Laptop", createdAt: DateTime.toEpochMillis(at), lastUsedAt: null, synced: true }

const encoded = (session: typeof current) => ({
  user: { ...session.user, createdAt: DateTime.toEpochMillis(at), updatedAt: DateTime.toEpochMillis(at) },
  session: {
    ...session.session,
    createdAt: DateTime.toEpochMillis(at), signedInAt: DateTime.toEpochMillis(at),
    lastSeenAt: DateTime.toEpochMillis(at), idleExpiresAt: DateTime.toEpochMillis(at),
    expiresAt: DateTime.toEpochMillis(at),
    secondStepAt: session.session.secondStepAt && DateTime.toEpochMillis(at),
  },
})

const signsIn = ["/sign-in/passkey", "/second-step", "/second-step/again"]

const make = Effect.gen(function*() {
  const server = yield* makeServer
  const app = {
    signedIn: false,
    announced: 0,
    /** Replaces the usual reply for the paths it answers. */
    reply: undefined as ((sent: Sent, path: string) => Response | Promise<Response> | undefined) | undefined,
  }
  server.world.reply = async (sent) => {
    const path = sent.path.slice("/api/auth".length)
    const own = app.reply?.(sent, path)
    if (own) return own
    if (path === "/session") {
      return app.signedIn ? json(encoded(current)) : refusal("Unauthorized", 401)
    }
    if (signsIn.includes(path)) {
      app.signedIn = true
      return json(encoded(path === "/sign-in/passkey" ? current : passed))
    }
    if (path === "/sign-out") {
      app.signedIn = false
      return noContent()
    }
    if (path === "/passkeys") return json([stored, { ...stored, id: "p2", lastUsedAt: stored.createdAt, synced: false }])
    if (path === "/passkeys/add/start") return json(creation)
    if (path === "/passkeys/add/finish" || path === "/passkeys/rename") return json(stored)
    if (path === "/passkeys/remove") return noContent()
    return json(asking)
  }

  const asked = yield* Queue.unbounded<{ readonly autofill: boolean }>()
  const person = {
    created: [] as Array<CreationOptions>,
    requested: [] as Array<RequestOptions>,
    aborted: 0,
    available: true,
    create: Effect.succeed(made) as ReturnType<WebAuthn["Service"]["create"]>,
    get: Effect.succeed(given) as ReturnType<WebAuthn["Service"]["get"]>,
  }
  const webAuthn = Layer.succeed(
    WebAuthn,
    WebAuthn.of({
      create: (options) => Effect.suspend(() => (person.created.push(options), person.create)),
      get: (options, { autofill }) =>
        Effect.suspend(() => {
          person.requested.push(options)
          return Queue.offer(asked, { autofill }).pipe(
            Effect.andThen(person.get),
            Effect.onInterrupt(() => Effect.sync(() => { person.aborted++ })),
          )
        }),
      autofillAvailable: Effect.sync(() => person.available),
    }),
  )
  const page = Layer.succeed(
    Browser,
    Browser.of({
      shown: Stream.empty,
      changed: Stream.empty,
      announce: Effect.sync(() => { app.announced++ }),
      open: () => Effect.void,
      takeLinkToken: Effect.succeed(Option.none()),
    }),
  )
  const layer = Passkeys.layerWith({ basePath }).pipe(
    Layer.provideMerge(Auth.layerWith({ basePath })),
    Layer.provide([webAuthn, page]),
  )
  const paths = () => server.world.requests.map((sent) => sent.path.slice("/api/auth".length)).filter((path) => path !== "/session")
  return { app, person, asked, server: server.world, paths, layer: withFetch(layer, server.fetch) }
})

type Fake = Effect.Success<typeof make>

const check = (
  name: string,
  body: (fake: Fake, passkeys: Passkeys["Service"], auth: Auth["Service"]) => Effect.Effect<void, unknown, Scope.Scope>,
  clock: "real" | "test" = "real",
) =>
  test(name, () => {
    const run = Effect.gen(function*() {
      const fake = yield* make
      yield* Effect.gen(function*() {
        const auth = yield* Auth
        const passkeys = yield* Passkeys
        yield* auth.refresh
        yield* body(fake, passkeys, auth)
      }).pipe(Effect.provide(fake.layer))
    }).pipe(Effect.scoped)
    return Effect.runPromise(clock === "test" ? run.pipe(Effect.provide(TestClock.layer())) : run)
  })

const tag = (auth: Auth["Service"]) => Effect.map(auth.state, (state) => state._tag)
const sentLast = (fake: Fake) => {
  const sent = fake.server.requests.at(-1)!
  return `${sent.method} ${sent.path.slice("/api/auth".length)} ${sent.body}`
}
const answerBody = (answer: Redacted.Redacted<string>, more: Record<string, string> = {}) =>
  JSON.stringify({ ...more, answer: Redacted.value(answer) })

check("lists, renames and removes", (fake, passkeys) => Effect.gen(function*() {
  const mine = yield* passkeys.list
  expect(sentLast(fake)).toBe("GET /passkeys ")
  expect(mine[0]!.createdAt).toEqual(at)
  expect(mine[0]!.lastUsedAt).toBeNull()
  expect(mine[0]!.synced).toBe(true)
  expect(mine[1]!.lastUsedAt).toEqual(at)
  expect(mine[1]!.synced).toBe(false)
  expect((yield* passkeys.rename({ id: "p1", name: "Laptop" })).name).toBe("Laptop")
  expect(sentLast(fake)).toBe('POST /passkeys/rename {"id":"p1","name":"Laptop"}')
  expect(yield* passkeys.remove({ id: "p1" })).toBeUndefined()
  expect(sentLast(fake)).toBe('POST /passkeys/remove {"id":"p1"}')
}))

check("adds a passkey: options, the browser, the answer", (fake, passkeys) => Effect.gen(function*() {
  expect((yield* passkeys.add({ name: "Laptop", password })).id).toBe("p1")
  expect(fake.paths()).toEqual(["/passkeys/add/start", "/passkeys/add/finish"])
  expect(fake.server.requests.at(-2)!.body).toBe(JSON.stringify({ password: Redacted.value(password) }))
  expect(fake.server.requests.at(-1)!.body).toBe(answerBody(made, { name: "Laptop" }))
  // Fields this client doesn't know reach the browser too.
  expect(fake.person.created).toEqual([creation])
  yield* passkeys.add({})
  expect(fake.server.requests.at(-2)!.body).toBe("{}")
  expect(fake.server.requests.at(-1)!.body).toBe(answerBody(made))
}))

check("signs in, sets the state and tells the other tabs", (fake, passkeys, auth) => Effect.gen(function*() {
  expect(yield* passkeys.signIn).toEqual(current)
  expect(fake.paths()).toEqual(["/sign-in/passkey/start", "/sign-in/passkey"])
  expect(sentLast(fake)).toBe(`POST /sign-in/passkey ${answerBody(given)}`)
  expect(fake.person.requested).toEqual([asking])
  expect(yield* Queue.take(fake.asked)).toEqual({ autofill: false })
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  expect(fake.app.announced).toBe(1)
}))

check("passes a passkey as the second step, and again", (fake, passkeys, auth) => Effect.gen(function*() {
  expect(yield* passkeys.finishSecondStep).toEqual(passed)
  expect(fake.paths()).toEqual(["/passkeys/second-step", "/second-step"])
  expect(sentLast(fake)).toBe(`POST /second-step ${JSON.stringify({ kind: "passkey", answer: Redacted.value(given) })}`)
  expect(yield* auth.state).toEqual(State.SignedIn({ current: passed }))
  expect(yield* passkeys.secondStepAgain).toEqual(passed)
  expect(fake.paths().slice(2)).toEqual(["/passkeys/second-step/again", "/second-step/again"])
  expect(fake.app.announced).toBe(2)
  expect((yield* Queue.takeAll(fake.asked)).map((call) => call.autofill)).toEqual([false, false])
}))

/** The calls that ask the person for a passkey. */
const ceremonies = (passkeys: Passkeys["Service"]): ReadonlyArray<Effect.Effect<unknown, unknown>> =>
  [passkeys.signIn, passkeys.signInFromAutofill, passkeys.finishSecondStep, passkeys.secondStepAgain]

const any = [["RateLimited", 429], ["ServerError", 500]] as const
const posted = [...any, ["InvalidRequest", 400], ["OriginNotAllowed", 403]] as const
const signedIn = [...posted, ["Unauthorized", 401]] as const
const fresh = [...signedIn, ["FreshSignInRequired", 403], ["SecondStepRequired", 403]] as const

const routes = (passkeys: Passkeys["Service"]): ReadonlyArray<{
  readonly path: string
  readonly call: Effect.Effect<unknown, unknown>
  readonly errors: ReadonlyArray<readonly [string, number]>
}> => [
  { path: "/passkeys", call: passkeys.list, errors: [...any, ["Unauthorized", 401]] },
  {
    path: "/passkeys/add/start",
    call: passkeys.add({}),
    errors: [...fresh, ["InvalidCredentials", 401], ["TooManyPasskeys", 409]],
  },
  { path: "/passkeys/add/finish", call: passkeys.add({}), errors: [...signedIn, ["SecondStepRequired", 403], ["NotAllowed", 403], ["PasskeyRefused", 401], ["TooManyPasskeys", 409]] },
  { path: "/passkeys/rename", call: passkeys.rename({ id: "p1", name: "x" }), errors: [...signedIn, ["PasskeyNotFound", 404]] },
  { path: "/passkeys/remove", call: passkeys.remove({ id: "p1" }), errors: [...fresh, ["NotAllowed", 403], ["PasskeyNotFound", 404]] },
  { path: "/sign-in/passkey/start", call: passkeys.signIn, errors: posted },
  { path: "/sign-in/passkey", call: passkeys.signIn, errors: [...posted, ["PasskeyRefused", 401], ["Blocked", 403]] },
  { path: "/sign-in/passkey/start", call: passkeys.signInFromAutofill, errors: posted },
  { path: "/sign-in/passkey", call: passkeys.signInFromAutofill, errors: [...posted, ["PasskeyRefused", 401], ["Blocked", 403]] },
  { path: "/passkeys/second-step", call: passkeys.finishSecondStep, errors: [...posted, ["InvalidState", 400]] },
  { path: "/second-step", call: passkeys.finishSecondStep, errors: [...posted, ["InvalidState", 400], ["InvalidAnswer", 401]] },
  { path: "/passkeys/second-step/again", call: passkeys.secondStepAgain, errors: signedIn },
  { path: "/second-step/again", call: passkeys.secondStepAgain, errors: [...signedIn, ["InvalidAnswer", 401]] },
]

check("every error of every request decodes to its class and signs nobody in", (fake, passkeys, auth) =>
  Effect.gen(function*() {
    for (const route of routes(passkeys)) {
      for (const [name, status] of route.errors) {
        fake.app.reply = (_, path) =>
          path === route.path ? refusal(name, status, name === "RateLimited" ? { retryAfterSeconds: 30 } : {}) : undefined
        const failed = (yield* Effect.flip(route.call)) as { _tag: string; message: string; retryAfterSeconds?: number }
        expect(`${route.path}: ${failed._tag}`).toBe(`${route.path}: ${name}`)
        expect(failed.message).toBe("refused")
        if (name === "RateLimited") expect(failed.retryAfterSeconds).toBe(30)
        expect(yield* tag(auth)).toBe("SignedOut")
      }
    }
    expect(fake.app.announced).toBe(0)
  }))

check("no usable answer is RequestFailed, and it shows no password and no answer", (fake, passkeys) =>
  Effect.gen(function*() {
    for (const reply of [() => new Response("", { status: 503 }), () => new Response("", { status: 413 }), () => json({}), () => { throw new TypeError("offline") }]) {
      for (const route of routes(passkeys)) {
        fake.app.reply = (_, path) => path === route.path ? reply() : undefined
        expect(`${route.path}: ${((yield* Effect.flip(route.call)) as { _tag: string })._tag}`).toBe(`${route.path}: RequestFailed`)
      }
      for (const path of ["/passkeys/add/start", "/passkeys/add/finish", "/sign-in/passkey"]) {
        fake.app.reply = (_, asked) => asked === path ? reply() : undefined
        const call: Effect.Effect<unknown, unknown> = path === "/sign-in/passkey" ? passkeys.signIn : passkeys.add({ password })
        const failed = yield* Effect.flip(call)
        const shown = Bun.inspect(failed, { depth: 20 }) + JSON.stringify(failed)
        expect(shown).not.toContain(Redacted.value(password))
        expect(shown).not.toContain("-ANSWER")
      }
    }
    expect(fake.server.requests.map((sent) => sent.path + sent.query).join()).not.toContain("ANSWER")
  }))

check("an error of the browser ends the ceremony before anything is sent", (fake, passkeys, auth) =>
  Effect.gen(function*() {
    for (const error of [new PasskeyCancelled(), new PasskeyAlreadyAdded(), new PasskeyUnavailable({ cause: "no" })]) {
      fake.person.create = Effect.fail(error)
      expect(yield* Effect.flip(passkeys.add({}))).toBe(error)
    }
    for (const error of [new PasskeyCancelled(), new PasskeyUnavailable({ cause: "no" })]) {
      fake.person.get = Effect.fail(error)
      for (const call of ceremonies(passkeys)) {
        expect(yield* Effect.flip(call)).toBe(error)
      }
    }
    expect(fake.paths().filter((path) => path === "/passkeys/add/finish" || signsIn.includes(path))).toEqual([])
    expect(yield* tag(auth)).toBe("SignedOut")
  }))

check("a person who takes their time blocks nothing else", (fake, passkeys, auth) => Effect.gen(function*() {
  fake.person.get = Effect.never
  for (const call of ceremonies(passkeys)) {
    const waiting = yield* Effect.forkChild(call)
    yield* Queue.take(fake.asked)
    expect(Option.isSome(yield* auth.signOut.pipe(Effect.timeoutOption("1 second")))).toBe(true)
    yield* Fiber.interrupt(waiting)
  }
}))

check("interrupting while the browser waits ends its dialog and sends nothing", (fake, passkeys, auth) =>
  Effect.gen(function*() {
    fake.person.get = Effect.never
    const waiting = yield* Effect.forkChild(passkeys.signIn)
    yield* Queue.take(fake.asked)
    yield* Fiber.interrupt(waiting)
    expect(fake.person.aborted).toBe(1)
    expect(fake.paths()).toEqual(["/sign-in/passkey/start"])
    expect(yield* tag(auth)).toBe("SignedOut")
  }))

/** Holds the request of `path` after the server has done its work. */
const hold = (fake: Fake, path: string) => {
  let release = () => {}
  const released = new Promise<void>((resolve) => { release = resolve })
  fake.app.reply = (_, asked) => {
    if (asked !== path) return undefined
    fake.app.signedIn = true
    return released.then(() => json(encoded(current)))
  }
  return release
}

check("interrupting a sign-in that reached the server still ends up signed in", (fake, passkeys, auth) =>
  Effect.gen(function*() {
    const release = hold(fake, "/sign-in/passkey")
    const running = yield* Effect.forkChild(passkeys.signIn)
    yield* settle
    expect(yield* tag(auth)).toBe("SignedOut")
    yield* Fiber.interrupt(running)
    yield* settle
    expect(yield* tag(auth)).toBe("SignedIn")
    release()
  }))

check("a sign-out waits for a passkey sign-in that is on its way", (fake, passkeys, auth) => Effect.gen(function*() {
  const release = hold(fake, "/sign-in/passkey")
  const running = yield* Effect.forkChild(passkeys.signIn)
  yield* settle
  const out = yield* Effect.forkChild(auth.signOut)
  yield* settle
  expect(fake.paths()).not.toContain("/sign-out")
  release()
  yield* Fiber.join(running)
  yield* Fiber.join(out)
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("autofill asks for new options every 4 minutes, then signs in", (fake, passkeys, auth) => Effect.gen(function*() {
  const picked = yield* Deferred.make<Redacted.Redacted<string>>()
  fake.person.get = Deferred.await(picked)
  const waiting = yield* Effect.forkChild(passkeys.signInFromAutofill)
  expect(yield* Queue.take(fake.asked)).toEqual({ autofill: true })
  yield* TestClock.adjust("239 seconds")
  expect(fake.person.requested).toHaveLength(1)
  expect(fake.person.aborted).toBe(0)
  for (let round = 1; round <= 16; round++) {
    yield* TestClock.adjust(round === 1 ? "1 second" : "4 minutes")
    expect(yield* Queue.take(fake.asked)).toEqual({ autofill: true })
    expect(fake.person.aborted).toBe(round)
  }
  expect(fake.paths()).toEqual(Array(17).fill("/sign-in/passkey/start"))
  yield* Deferred.succeed(picked, given)
  expect(yield* Fiber.join(waiting)).toEqual(current)
  expect(sentLast(fake)).toBe(`POST /sign-in/passkey ${answerBody(given)}`)
  expect(yield* tag(auth)).toBe("SignedIn")
}), "test")

check("the 4 minutes don't cut off the last request", (fake, passkeys) => Effect.gen(function*() {
  const release = hold(fake, "/sign-in/passkey")
  const waiting = yield* Effect.forkChild(passkeys.signInFromAutofill)
  yield* Queue.take(fake.asked)
  while (!fake.paths().includes("/sign-in/passkey")) yield* Effect.yieldNow
  yield* TestClock.adjust("10 minutes")
  release()
  expect(yield* Fiber.join(waiting)).toEqual(current)
  expect(fake.person.requested).toHaveLength(1)
}), "test")

check("where the browser has no autofill, it never answers, never fails and asks for nothing", (fake, passkeys) =>
  Effect.gen(function*() {
    fake.person.available = false
    const waiting = yield* Effect.forkChild(passkeys.signInFromAutofill)
    yield* TestClock.adjust("1 hour")
    expect(waiting.pollUnsafe()).toBeUndefined()
    expect(fake.paths()).toEqual([])
  }), "test")

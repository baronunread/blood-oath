import { expect, test } from "bun:test"
import { DateTime, Effect, Redacted, type Scope } from "effect"
import { TwoFactor } from "../src/TwoFactor.ts"
import { at, json, makeServer, noContent, refusal, withFetch } from "./fake.ts"

type Fake = Effect.Success<typeof makeServer>

type Failure = { readonly _tag: string; readonly message?: string; readonly retryAfterSeconds?: number }
const fail = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Failure, A> =>
  Effect.map(Effect.flip(effect), (error) => error as Failure)

const check = (
  name: string,
  body: (fake: Fake, twoFactor: TwoFactor["Service"]) => Effect.Effect<void, unknown, Scope.Scope>,
) =>
  test(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const fake = yield* makeServer
      yield* Effect.gen(function*() {
        const twoFactor = yield* TwoFactor
        yield* body(fake, twoFactor)
      }).pipe(Effect.provide(withFetch(TwoFactor.layerWith({ basePath: "http://app.test/api/auth" }), fake.fetch)))
    }))))

const code = Redacted.make("123456")
const recoveryCodes = ["ABCD-EFGH-JKLM-NPQR"]

const expectSent = (fake: Fake, path: string, body: string) => {
  const sent = fake.world.requests.at(-1)!
  expect(`${sent.method} ${sent.path} ${sent.body}`).toBe(`${body ? "POST" : "GET"} /api/auth${path} ${body}`)
}

check("turns two-factor on and off", (fake, twoFactor) => Effect.gen(function*() {
  fake.world.reply = () => json({ onSince: null, recoveryCodesLeft: 0 })
  expect((yield* twoFactor.status).onSince).toBeNull()
  expectSent(fake, "/two-factor", "")
  fake.world.reply = () => json({ onSince: DateTime.toEpochMillis(at), recoveryCodesLeft: 9 })
  const on = yield* twoFactor.status
  expect(on.onSince).toEqual(at)
  expect(on.recoveryCodesLeft).toBe(9)

  fake.world.reply = () => json({ address: "otpauth://totp/Notes:ada?secret=HIDDEN", secret: "HIDDEN" })
  const started = yield* twoFactor.start({ password: Redacted.make("correct horse") })
  expectSent(fake, "/two-factor/start", '{"password":"correct horse"}')
  expect(Redacted.value(started.address)).toContain("otpauth://")
  expect(Redacted.value(started.secret)).toBe("HIDDEN")
  expect(Bun.inspect(started) + JSON.stringify(started)).not.toContain("HIDDEN")
  yield* twoFactor.start({})
  expectSent(fake, "/two-factor/start", "{}")

  fake.world.reply = () => json({ recoveryCodes })
  const codes = yield* twoFactor.turnOn({ code })
  expectSent(fake, "/two-factor/turn-on", '{"code":"123456"}')
  expect(codes.map(Redacted.value)).toEqual(recoveryCodes)
  expect(JSON.stringify(codes)).not.toContain("ABCD")
  const more = yield* twoFactor.newRecoveryCodes({ kind: "code", answer: code })
  expectSent(fake, "/two-factor/recovery-codes", '{"kind":"code","answer":"123456"}')
  expect(more.map(Redacted.value)).toEqual(recoveryCodes)

  fake.world.reply = () => noContent()
  expect(yield* twoFactor.turnOff({ kind: "recovery", answer: Redacted.make("ABCD") })).toBeUndefined()
  expectSent(fake, "/two-factor/turn-off", '{"kind":"recovery","answer":"ABCD"}')
}))

const signedIn = [["Unauthorized", 401], ["RateLimited", 429], ["ServerError", 500]] as const
const fresh = [...signedIn, ["InvalidRequest", 400], ["OriginNotAllowed", 403], ["FreshSignInRequired", 403]] as const
const proof = { kind: "code", answer: code } as const

const routes = (twoFactor: TwoFactor["Service"]): ReadonlyArray<{
  readonly name: string
  readonly post: boolean
  readonly call: Effect.Effect<unknown, unknown>
  readonly errors: ReadonlyArray<readonly [string, number]>
}> => [
  { name: "status", post: false, call: twoFactor.status, errors: signedIn },
  {
    name: "start",
    post: true,
    call: twoFactor.start({}),
    errors: [...fresh, ["SecondStepRequired", 403], ["InvalidCredentials", 401], ["TwoFactorAlreadyOn", 409]],
  },
  {
    name: "turnOn",
    post: true,
    call: twoFactor.turnOn({ code }),
    errors: [
      ...fresh, ["SecondStepRequired", 403], ["InvalidAnswer", 401], ["NotAllowed", 403], ["TwoFactorNotStarted", 409],
      ["TwoFactorAlreadyOn", 409],
    ],
  },
  {
    name: "turnOff",
    post: true,
    call: twoFactor.turnOff(proof),
    errors: [...fresh, ["InvalidAnswer", 401], ["NotAllowed", 403], ["TwoFactorNotOn", 409]],
  },
  {
    name: "newRecoveryCodes",
    post: true,
    call: twoFactor.newRecoveryCodes(proof),
    errors: [...fresh, ["InvalidAnswer", 401], ["NotAllowed", 403], ["TwoFactorNotOn", 409]],
  },
]

check("every error of every route decodes to its class", (fake, twoFactor) =>
  Effect.gen(function*() {
    for (const route of routes(twoFactor)) {
      for (const [tag, status] of route.errors) {
        fake.world.reply = () =>
          refusal(tag, status, tag === "RateLimited" ? { retryAfterSeconds: 30 } : {})
        const failed = yield* fail(route.call)
        expect(`${route.name}: ${failed._tag}`).toBe(`${route.name}: ${tag}`)
        expect((failed as { message?: string }).message).toBe("refused")
        if (failed._tag === "RateLimited") {
          expect(failed.retryAfterSeconds).toBe(30)
        }
      }
    }
  }))

check("no usable answer is RequestFailed", (fake, twoFactor) =>
  Effect.gen(function*() {
    for (const reply of [() => new Response("", { status: 503 }), () => new Response("", { status: 413 }), () => json({})]) {
      fake.world.reply = reply
      for (const route of routes(twoFactor)) {
        expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
      }
    }
  }))

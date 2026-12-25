import { expect, test } from "bun:test"
import { DateTime, Effect, type Scope } from "effect"
import { Asking, DeviceLogin } from "../src/DeviceLogin.ts"
import { at, json, makeServer, noContent, refusal, withFetch } from "./fake.ts"

type Fake = Effect.Success<typeof makeServer>

type Failure = { readonly _tag: string; readonly message?: string; readonly retryAfterSeconds?: number }
const fail = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Failure, A> =>
  Effect.map(Effect.flip(effect), (error) => error as Failure)

const check = (
  name: string,
  body: (fake: Fake, device: DeviceLogin["Service"]) => Effect.Effect<void, unknown, Scope.Scope>,
) =>
  test(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const fake = yield* makeServer
      yield* Effect.gen(function*() {
        const device = yield* DeviceLogin
        yield* body(fake, device)
      }).pipe(Effect.provide(withFetch(DeviceLogin.layerWith({ basePath: "http://app.test/api/auth" }), fake.fetch)))
    }))))

const later = DateTime.makeUnsafe(DateTime.toEpochMillis(at) + 600_000)
const askingJson = {
  clientId: "notes-cli",
  clientName: "Notes command line",
  deviceName: "laptop",
  askedAt: DateTime.toEpochMillis(at),
  expiresAt: DateTime.toEpochMillis(later),
}

const last = (fake: Fake) => fake.world.requests.at(-1)!

const expectSent = (
  fake: Fake,
  expected: { path: string; body: string },
) => {
  const sent = last(fake)
  expect(sent.method).toBe("POST")
  expect(sent.path).toBe(`/api/auth${expected.path}`)
  expect(sent.query).toBe("")
  expect(sent.type).toContain("application/json")
  expect(sent.body).toBe(expected.body)
}

check("looks, approves and denies a device code", (fake, device) => Effect.gen(function*() {
  fake.world.reply = (sent) => {
    if (sent.path === "/api/auth/device/look") return json(askingJson)
    if (sent.path === "/api/auth/device/approve") return noContent()
    if (sent.path === "/api/auth/device/deny") return noContent()
    return new Response("not found", { status: 404 })
  }

  const asking = yield* device.look({ userCode: "bcdf-ghjk" })
  expect(asking).toBeInstanceOf(Asking)
  expect(asking.clientId).toBe("notes-cli")
  expect(asking.clientName).toBe("Notes command line")
  expect(asking.deviceName).toBe("laptop")
  expect(asking.askedAt).toEqual(at)
  expect(asking.expiresAt).toEqual(later)
  expectSent(fake, { path: "/device/look", body: '{"userCode":"bcdf-ghjk"}' })

  expect(yield* device.approve({ userCode: "BCDF-GHJK" })).toBeUndefined()
  expectSent(fake, { path: "/device/approve", body: '{"userCode":"BCDF-GHJK"}' })

  expect(yield* device.approve({ userCode: "BCDF-GHJK", data: "team-1" })).toBeUndefined()
  expectSent(fake, { path: "/device/approve", body: '{"userCode":"BCDF-GHJK","data":"team-1"}' })

  expect(yield* device.deny({ userCode: "BCDF-GHJK" })).toBeUndefined()
  expectSent(fake, { path: "/device/deny", body: '{"userCode":"BCDF-GHJK"}' })

  fake.world.reply = () => json({ ...askingJson, deviceName: null })
  const unnamed = yield* device.look({ userCode: "BCDF-GHJK" })
  expect(unnamed.deviceName).toBeNull()
}))

const routes = (device: DeviceLogin["Service"]): ReadonlyArray<{
  readonly name: string
  readonly post: boolean
  readonly call: Effect.Effect<unknown, unknown>
  readonly errors: ReadonlyArray<readonly [string, number]>
}> => [
  {
    name: "look",
    post: true,
    call: device.look({ userCode: "BCDF-GHJK" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["UnknownCode", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "approve",
    post: true,
    call: device.approve({ userCode: "BCDF-GHJK" }),
    errors: [
      ["InvalidRequest", 400],
      ["InvalidData", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["UnknownCode", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "deny",
    post: true,
    call: device.deny({ userCode: "BCDF-GHJK" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["UnknownCode", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
]

check("every error of every route decodes to its class", (fake, device) =>
  Effect.gen(function*() {
    for (const route of routes(device)) {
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

check("413, 503, broken bodies and offline fail as RequestFailed", (fake, device) =>
  Effect.gen(function*() {
    fake.world.reply = () => new Response("", { status: 413 })
    for (const route of routes(device)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => new Response("", { status: 503 })
    for (const route of routes(device)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => json({ clientId: "notes-cli" })
    expect((yield* fail(device.look({ userCode: "BCDF-GHJK" })))._tag).toBe("RequestFailed")

    fake.world.reply = () => json({})
    expect((yield* fail(device.approve({ userCode: "BCDF-GHJK" })))._tag).toBe("RequestFailed")

    fake.world.reply = () => new Response(null, { status: 200 })
    expect((yield* fail(device.deny({ userCode: "BCDF-GHJK" })))._tag).toBe("RequestFailed")

    fake.world.garbage = true
    expect((yield* fail(device.look({ userCode: "BCDF-GHJK" })))._tag).toBe("RequestFailed")
    fake.world.garbage = false
    fake.world.offline = true
    expect((yield* fail(device.look({ userCode: "BCDF-GHJK" })))._tag).toBe("RequestFailed")
  }))

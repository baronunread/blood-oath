import { expect, test } from "bun:test"
import { DateTime, Effect, Redacted, type Scope } from "effect"
import { ApiKeys, CreatedKey, Key } from "../src/ApiKeys.ts"
import { at, json, makeServer, noContent, refusal, withFetch } from "./fake.ts"

type Fake = Effect.Success<typeof makeServer>

type Failure = { readonly _tag: string; readonly message?: string; readonly retryAfterSeconds?: number }
const fail = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Failure, A> =>
  Effect.map(Effect.flip(effect), (error) => error as Failure)

const check = (
  name: string,
  body: (fake: Fake, keys: ApiKeys["Service"]) => Effect.Effect<void, unknown, Scope.Scope>,
) =>
  test(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const fake = yield* makeServer
      yield* Effect.gen(function*() {
        const keys = yield* ApiKeys
        yield* body(fake, keys)
      }).pipe(Effect.provide(withFetch(ApiKeys.layerWith({ basePath: "http://app.test/api/auth" }), fake.fetch)))
    }))))

const later = DateTime.makeUnsafe(DateTime.toEpochMillis(at) + 5_000)
const secret = "secret_full_api_key_value"
const ownerJson = { kind: "user", id: "u1" }
const limitJson = { requests: 120, windowMs: 60_000 }
const keyJson = {
  id: "k1",
  owner: ownerJson,
  name: "ci",
  start: "secret_fi",
  permissions: ["posts:read", "custom:action"],
  endsAt: DateTime.toEpochMillis(later),
  limit: limitJson,
  data: "for tests",
  createdBy: "u1",
  createdAt: DateTime.toEpochMillis(at),
  updatedAt: DateTime.toEpochMillis(at),
  lastUsedAt: null,
}
const createdJson = { key: secret, info: keyJson }

const last = (fake: Fake) => fake.world.requests.at(-1)!

const expectSent = (
  fake: Fake,
  expected: { method: string; path: string; query?: string; body?: string },
) => {
  const sent = last(fake)
  expect(sent.method).toBe(expected.method)
  expect(sent.path).toBe(`/api/auth${expected.path}`)
  expect(sent.query).toBe(expected.query ?? "")
  if (expected.body !== undefined) {
    expect(sent.type).toContain("application/json")
    expect(sent.body).toBe(expected.body)
  } else {
    expect(sent.body).toBe("")
  }
}

check("lists, creates, updates and deletes keys", (fake, keys) => Effect.gen(function*() {
  fake.world.reply = (sent) => {
    if (sent.method === "GET" && sent.path === "/api/auth/api-key/list") return json([keyJson])
    if (sent.path === "/api/auth/api-key/create") return json(createdJson)
    if (sent.path === "/api/auth/api-key/update") return json(keyJson)
    if (sent.path === "/api/auth/api-key/delete") return noContent()
    return new Response("not found", { status: 404 })
  }

  const list = yield* keys.list()
  expect(list).toHaveLength(1)
  expect(list[0]).toBeInstanceOf(Key)
  expect(list[0]!.owner.kind).toBe("user")
  expect(list[0]!.permissions).toEqual(["posts:read", "custom:action"])
  expect(list[0]!.endsAt).toEqual(later)
  expect(list[0]!.createdAt).toEqual(at)
  expect(list[0]!.lastUsedAt).toBeNull()
  expectSent(fake, { method: "GET", path: "/api-key/list" })

  const theirs = yield* keys.list({ kind: "organization", id: "org-1" })
  expect(theirs[0]!.id).toBe("k1")
  expectSent(fake, { method: "GET", path: "/api-key/list", query: "?kind=organization&owner=org-1" })

  const made = yield* keys.create({ name: "ci", permissions: ["posts:read"] })
  expect(made).toBeInstanceOf(CreatedKey)
  expect(made.info).toBeInstanceOf(Key)
  expect(Redacted.isRedacted(made.key)).toBe(true)
  expect(Redacted.value(made.key)).toBe(secret)
  expect(String(made.key)).toBe("<redacted>")
  const printed = JSON.stringify(made)
  expect(printed).not.toContain(secret)
  expect(printed).toContain("<redacted>")
  expect(Bun.inspect(made)).not.toContain(secret)
  expectSent(fake, {
    method: "POST",
    path: "/api-key/create",
    body: '{"name":"ci","permissions":["posts:read"]}',
  })

  const detailed = yield* keys.create({
    owner: { kind: "organization", id: "org-1" },
    name: "deploy",
    permissions: [],
    endsAt: later,
    data: "meta",
  })
  expect(detailed.info).toBeInstanceOf(Key)
  expectSent(fake, {
    method: "POST",
    path: "/api-key/create",
    body:
      '{"owner":{"kind":"organization","id":"org-1"},"name":"deploy","permissions":[],'
      + `"endsAt":${DateTime.toEpochMillis(later)},"data":"meta"}`,
  })

  const renamed = yield* keys.update({ id: "k1", name: "ci2" })
  expect(renamed).toBeInstanceOf(Key)
  expectSent(fake, { method: "POST", path: "/api-key/update", body: '{"id":"k1","name":"ci2"}' })

  const noEnd = yield* keys.update({ id: "k1", endsAt: null })
  expect(noEnd).toBeInstanceOf(Key)
  expectSent(fake, { method: "POST", path: "/api-key/update", body: '{"id":"k1","endsAt":null}' })

  const noData = yield* keys.update({ id: "k1", data: null })
  expect(noData).toBeInstanceOf(Key)
  expectSent(fake, { method: "POST", path: "/api-key/update", body: '{"id":"k1","data":null}' })

  yield* keys.update({ id: "k1", name: null, permissions: null })
  expectSent(fake, {
    method: "POST",
    path: "/api-key/update",
    body: '{"id":"k1","name":null,"permissions":null}',
  })

  const changed = yield* keys.update({
    owner: { kind: "user", id: "u1" },
    id: "k1",
    name: "ci3",
    permissions: ["posts:write"],
    endsAt: later,
    data: "meta2",
  })
  expect(changed).toBeInstanceOf(Key)
  expectSent(fake, {
    method: "POST",
    path: "/api-key/update",
    body:
      '{"owner":{"kind":"user","id":"u1"},"id":"k1","name":"ci3","permissions":["posts:write"],'
      + `"endsAt":${DateTime.toEpochMillis(later)},"data":"meta2"}`,
  })

  expect(yield* keys.delete({ id: "k1" })).toBeUndefined()
  expectSent(fake, { method: "POST", path: "/api-key/delete", body: '{"id":"k1"}' })

  expect(yield* keys.delete({ owner: { kind: "organization", id: "org-1" }, id: "k1" })).toBeUndefined()
  expectSent(fake, {
    method: "POST",
    path: "/api-key/delete",
    body: '{"owner":{"kind":"organization","id":"org-1"},"id":"k1"}',
  })
}))

const routes = (keys: ApiKeys["Service"]): ReadonlyArray<{
  readonly name: string
  readonly post: boolean
  readonly call: Effect.Effect<unknown, unknown>
  readonly errors: ReadonlyArray<readonly [string, number]>
}> => [
  {
    name: "list",
    post: false,
    call: keys.list(),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["KeyNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "create",
    post: true,
    call: keys.create({ name: "ci", permissions: [] }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["NotAllowed", 403],
      ["KeyNotFound", 404],
      ["TooManyKeys", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "update",
    post: true,
    call: keys.update({ id: "k1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["KeyNotFound", 404],
      ["KeyExpired", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "delete",
    post: true,
    call: keys.delete({ id: "k1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["KeyNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
]

check("every error of every route decodes to its class", (fake, keys) =>
  Effect.gen(function*() {
    for (const route of routes(keys)) {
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

check("413, 503, broken bodies and offline fail as RequestFailed", (fake, keys) =>
  Effect.gen(function*() {
    fake.world.reply = () => new Response("", { status: 413 })
    for (const route of routes(keys).filter((route) => route.post)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => new Response("", { status: 503 })
    for (const route of routes(keys)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => json([{ id: "k1" }])
    expect((yield* fail(keys.list()))._tag).toBe("RequestFailed")

    fake.world.reply = () => json({ key: secret })
    expect((yield* fail(keys.create({ name: "ci", permissions: [] })))._tag).toBe("RequestFailed")

    fake.world.reply = () => json({ ...keyJson, limit: undefined })
    expect((yield* fail(keys.update({ id: "k1" })))._tag).toBe("RequestFailed")

    fake.world.reply = () => json(keyJson, 204)
    expect((yield* fail(keys.delete({ id: "k1" })))._tag).toBe("RequestFailed")

    fake.world.garbage = true
    expect((yield* fail(keys.list()))._tag).toBe("RequestFailed")
    fake.world.garbage = false
    fake.world.offline = true
    expect((yield* fail(keys.list()))._tag).toBe("RequestFailed")
  }))

import { expect, test } from "bun:test"
import { DateTime, Effect, type Scope } from "effect"
import {
  Access,
  Invitation,
  Member,
  Membership,
  Organization,
  Orgs,
  ReceivedInvitation,
} from "../src/Orgs.ts"
import { at, json, makeServer, noContent, refusal, withFetch } from "./fake.ts"

type Fake = Effect.Success<typeof makeServer>

type Failure = { readonly _tag: string; readonly message?: string; readonly retryAfterSeconds?: number }
const fail = <A, E>(effect: Effect.Effect<A, E>): Effect.Effect<Failure, A> =>
  Effect.map(Effect.flip(effect), (error) => error as Failure)

const check = (
  name: string,
  body: (fake: Fake, orgs: Orgs["Service"]) => Effect.Effect<void, unknown, Scope.Scope>,
  setup?: (fake: Fake) => void,
) =>
  test(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const fake = yield* makeServer
      setup?.(fake)
      yield* Effect.gen(function*() {
        const orgs = yield* Orgs
        yield* body(fake, orgs)
      }).pipe(Effect.provide(withFetch(Orgs.layerWith({ basePath: "http://app.test/api/auth" }), fake.fetch)))
    }))))

const later = DateTime.makeUnsafe(DateTime.toEpochMillis(at) + 1_000)
const orgJson = {
  id: "org-1",
  slug: "acme",
  name: "Acme",
  createdAt: DateTime.toEpochMillis(at),
  updatedAt: DateTime.toEpochMillis(at),
}
const changedJson = { ...orgJson, name: "Acme Labs", updatedAt: DateTime.toEpochMillis(later) }
const membershipJson = { organization: orgJson, role: "owner" }
const accessJson = { role: "owner", may: ["organization:update", "custom:action"] }
const memberJson = {
  userId: "u2",
  email: "bob@example.com",
  name: null,
  image: null,
  role: "member",
  joinedAt: DateTime.toEpochMillis(at),
}
const invitationJson = {
  id: "inv-1",
  organizationId: "org-1",
  email: "bob@example.com",
  role: "member",
  inviterId: "u1",
  createdAt: DateTime.toEpochMillis(at),
  expiresAt: DateTime.toEpochMillis(later),
}
const receivedJson = {
  id: "inv-1",
  organization: orgJson,
  role: "member",
  inviterEmail: "ada@example.com",
  inviterName: null,
  expiresAt: DateTime.toEpochMillis(later),
}

const org = new Organization({
  id: "org-1",
  slug: "acme",
  name: "Acme",
  createdAt: at,
  updatedAt: at,
})
const membership = new Membership({ organization: org, role: "owner" })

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

check("lists, reads and shows the active organization", (fake, orgs) => Effect.gen(function*() {
  fake.world.reply = (sent) => {
    if (sent.method === "GET" && sent.path === "/api/auth/org/list") return json([membershipJson])
    if (sent.method === "GET" && sent.path === "/api/auth/org") return json(orgJson)
    if (sent.path === "/api/auth/org/access") return json(accessJson)
    if (sent.path === "/api/auth/org/active" && sent.method === "GET") return json(membershipJson)
    if (sent.path === "/api/auth/org/active" && sent.method === "POST") {
      return sent.body === '{"organization":"org-1"}' ? json(membershipJson) : noContent()
    }
    if (sent.path === "/api/auth/org/members") return json([memberJson])
    if (sent.path === "/api/auth/org/invitations") return json([invitationJson])
    if (sent.path === "/api/auth/org/invitations/received") return json([receivedJson])
    if (sent.path === "/api/auth/org/invitation") return json(receivedJson)
    return new Response("not found", { status: 404 })
  }

  const list = yield* orgs.list
  expect(list).toHaveLength(1)
  expect(list[0]).toBeInstanceOf(Membership)
  expect(list[0]!.organization).toBeInstanceOf(Organization)
  expect(list[0]!.organization.createdAt).toEqual(at)
  expect(list[0]).toEqual(membership)
  expectSent(fake, { method: "GET", path: "/org/list" })

  const byId = yield* orgs.get({ id: "org-1" })
  expect(byId).toBeInstanceOf(Organization)
  expect(byId).toEqual(org)
  expectSent(fake, { method: "GET", path: "/org", query: "?id=org-1" })

  const bySlug = yield* orgs.get({ slug: "acme" })
  expect(bySlug).toEqual(org)
  expectSent(fake, { method: "GET", path: "/org", query: "?slug=acme" })

  const access = yield* orgs.access({ organization: "org-1" })
  expect(access).toBeInstanceOf(Access)
  expect(access).toEqual(new Access({ role: "owner", may: ["organization:update", "custom:action"] }))
  expectSent(fake, { method: "GET", path: "/org/access", query: "?organization=org-1" })

  const active = yield* orgs.active.get
  expect(active).toEqual(membership)
  expectSent(fake, { method: "GET", path: "/org/active" })

  fake.world.reply = () => json(null)
  expect(yield* orgs.active.get).toBeNull()

  fake.world.reply = () => json(membershipJson)
  const set = yield* orgs.active.set({ organization: "org-1" })
  expect(set).toEqual(membership)
  expectSent(fake, { method: "POST", path: "/org/active", body: '{"organization":"org-1"}' })

  fake.world.reply = () => noContent()
  expect(yield* orgs.active.set({ organization: null })).toBeNull()
  expectSent(fake, { method: "POST", path: "/org/active", body: '{"organization":null}' })

  expect(yield* orgs.active.set({})).toBeNull()
  expectSent(fake, { method: "POST", path: "/org/active", body: "{}" })

  fake.world.reply = () => json([memberJson])
  const members = yield* orgs.members.list({ organization: "org-1" })
  expect(members).toHaveLength(1)
  expect(members[0]).toBeInstanceOf(Member)
  expect(members[0]!.joinedAt).toEqual(at)
  expect(members[0]).toEqual(new Member({
    userId: "u2",
    email: "bob@example.com",
    name: null,
    image: null,
    role: "member",
    joinedAt: at,
  }))
  expectSent(fake, { method: "GET", path: "/org/members", query: "?organization=org-1" })

  fake.world.reply = () => json([invitationJson])
  const open = yield* orgs.invitations.list({ organization: "org-1" })
  expect(open[0]).toBeInstanceOf(Invitation)
  expect(open[0]!.createdAt).toEqual(at)
  expect(open[0]!.expiresAt).toEqual(later)
  expectSent(fake, { method: "GET", path: "/org/invitations", query: "?organization=org-1" })

  fake.world.reply = () => json([receivedJson])
  const received = yield* orgs.invitations.received
  expect(received[0]).toBeInstanceOf(ReceivedInvitation)
  expect(received[0]!.organization).toBeInstanceOf(Organization)
  expect(received[0]!.expiresAt).toEqual(later)
  expectSent(fake, { method: "GET", path: "/org/invitations/received" })

  fake.world.reply = () => json(receivedJson)
  const one = yield* orgs.invitations.get({ id: "inv-1" })
  expect(one).toBeInstanceOf(ReceivedInvitation)
  expect(one.id).toBe("inv-1")
  expectSent(fake, { method: "GET", path: "/org/invitation", query: "?id=inv-1" })
}))

check("creates, changes and removes organizations, members and invitations", (fake, orgs) => Effect.gen(function*() {
  fake.world.reply = (sent) => {
    if (sent.path === "/api/auth/org/create") return json(orgJson)
    if (sent.path === "/api/auth/org/update") return json(changedJson)
    if (sent.path === "/api/auth/org/members/role") return noContent()
    if (sent.path === "/api/auth/org/members/remove") return noContent()
    if (sent.path === "/api/auth/org/invitations/create") return json(invitationJson)
    if (sent.path === "/api/auth/org/invitations/cancel") return noContent()
    if (sent.path === "/api/auth/org/invitations/accept") return json(membershipJson)
    if (sent.path === "/api/auth/org/invitations/reject") return noContent()
    if (sent.path === "/api/auth/org/delete") return noContent()
    if (sent.path === "/api/auth/org/leave") return noContent()
    return new Response("not found", { status: 404 })
  }

  const made = yield* orgs.create({ name: "Acme", slug: "acme" })
  expect(made).toEqual(org)
  expectSent(fake, { method: "POST", path: "/org/create", body: '{"name":"Acme","slug":"acme"}' })

  const updated = yield* orgs.update({ organization: "org-1", name: "Acme Labs" })
  expect(updated.name).toBe("Acme Labs")
  expect(updated.updatedAt).toEqual(later)
  expectSent(fake, {
    method: "POST",
    path: "/org/update",
    body: '{"organization":"org-1","name":"Acme Labs"}',
  })

  expect(yield* orgs.members.changeRole({ organization: "org-1", user: "u2", role: "admin" })).toBeUndefined()
  expectSent(fake, {
    method: "POST",
    path: "/org/members/role",
    body: '{"organization":"org-1","user":"u2","role":"admin"}',
  })

  expect(yield* orgs.members.remove({ organization: "org-1", user: "u2" })).toBeUndefined()
  expectSent(fake, {
    method: "POST",
    path: "/org/members/remove",
    body: '{"organization":"org-1","user":"u2"}',
  })

  const invited = yield* orgs.invitations.create({
    organization: "org-1",
    email: "bob@example.com",
    role: "member",
  })
  expect(invited).toBeInstanceOf(Invitation)
  expect(invited.expiresAt).toEqual(later)
  expectSent(fake, {
    method: "POST",
    path: "/org/invitations/create",
    body: '{"organization":"org-1","email":"bob@example.com","role":"member"}',
  })

  expect(yield* orgs.invitations.cancel({ organization: "org-1", invitation: "inv-1" })).toBeUndefined()
  expectSent(fake, {
    method: "POST",
    path: "/org/invitations/cancel",
    body: '{"organization":"org-1","invitation":"inv-1"}',
  })

  expect(yield* orgs.invitations.accept({ invitation: "inv-1" })).toEqual(membership)
  expectSent(fake, {
    method: "POST",
    path: "/org/invitations/accept",
    body: '{"invitation":"inv-1"}',
  })

  expect(yield* orgs.invitations.reject({ invitation: "inv-1" })).toBeUndefined()
  expectSent(fake, {
    method: "POST",
    path: "/org/invitations/reject",
    body: '{"invitation":"inv-1"}',
  })

  expect(yield* orgs.delete({ organization: "org-1" })).toBeUndefined()
  expectSent(fake, { method: "POST", path: "/org/delete", body: '{"organization":"org-1"}' })

  expect(yield* orgs.leave({ organization: "org-1" })).toBeUndefined()
  expectSent(fake, { method: "POST", path: "/org/leave", body: '{"organization":"org-1"}' })
}))

const routes = (orgs: Orgs["Service"]): ReadonlyArray<{
  readonly name: string
  readonly post: boolean
  readonly call: Effect.Effect<unknown, unknown>
  readonly errors: ReadonlyArray<readonly [string, number]>
}> => [
  {
    name: "list",
    post: false,
    call: orgs.list,
    errors: [["Unauthorized", 401], ["RateLimited", 429], ["ServerError", 500]],
  },
  {
    name: "get",
    post: false,
    call: orgs.get({ id: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "access",
    post: false,
    call: orgs.access({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "active.get",
    post: false,
    call: orgs.active.get,
    errors: [["Unauthorized", 401], ["RateLimited", 429], ["ServerError", 500]],
  },
  {
    name: "active.set",
    post: true,
    call: orgs.active.set({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "create",
    post: true,
    call: orgs.create({ name: "Acme", slug: "acme" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["SlugTaken", 409],
      ["TooManyOrganizations", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "update",
    post: true,
    call: orgs.update({ organization: "org-1", name: "Acme" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "delete",
    post: true,
    call: orgs.delete({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "leave",
    post: true,
    call: orgs.leave({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["LastOwner", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "members.list",
    post: false,
    call: orgs.members.list({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "members.changeRole",
    post: true,
    call: orgs.members.changeRole({ organization: "org-1", user: "u2", role: "admin" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["MemberNotFound", 404],
      ["LastOwner", 409],
      ["TooManyOrganizations", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "members.remove",
    post: true,
    call: orgs.members.remove({ organization: "org-1", user: "u2" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["MemberNotFound", 404],
      ["LastOwner", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.list",
    post: false,
    call: orgs.invitations.list({ organization: "org-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.create",
    post: true,
    call: orgs.invitations.create({ organization: "org-1", email: "bob@example.com", role: "member" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["FreshSignInRequired", 403],
      ["SecondStepRequired", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["AlreadyMember", 409],
      ["TooManyMembers", 409],
      ["TooManyInvitations", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.cancel",
    post: true,
    call: orgs.invitations.cancel({ organization: "org-1", invitation: "inv-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["OrganizationNotFound", 404],
      ["InvitationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.received",
    post: false,
    call: orgs.invitations.received,
    errors: [["Unauthorized", 401], ["RateLimited", 429], ["ServerError", 500]],
  },
  {
    name: "invitations.get",
    post: false,
    call: orgs.invitations.get({ id: "inv-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["InvitationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.accept",
    post: true,
    call: orgs.invitations.accept({ invitation: "inv-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["NotAllowed", 403],
      ["InvitationNotFound", 404],
      ["TooManyMembers", 409],
      ["TooManyOrganizations", 409],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
  {
    name: "invitations.reject",
    post: true,
    call: orgs.invitations.reject({ invitation: "inv-1" }),
    errors: [
      ["InvalidRequest", 400],
      ["Unauthorized", 401],
      ["OriginNotAllowed", 403],
      ["InvitationNotFound", 404],
      ["RateLimited", 429],
      ["ServerError", 500],
    ],
  },
]

check("every error of every route decodes to its class", (fake, orgs) =>
  Effect.gen(function*() {
    for (const route of routes(orgs)) {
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

check("bodies without JSON, wrong bodies and offline fail as RequestFailed", (fake, orgs) =>
  Effect.gen(function*() {
    fake.world.reply = () => new Response("", { status: 413 })
    for (const route of routes(orgs).filter((route) => route.post)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => new Response("", { status: 503 })
    for (const route of routes(orgs)) {
      expect(`${route.name}: ${(yield* fail(route.call))._tag}`).toBe(`${route.name}: RequestFailed`)
    }

    fake.world.reply = () => json([{ organization: orgJson }])
    expect((yield* fail(orgs.list))._tag).toBe("RequestFailed")

    fake.world.reply = () => json({ ...orgJson, name: undefined })
    expect((yield* fail(orgs.get({ id: "org-1" })))._tag).toBe("RequestFailed")

    fake.world.garbage = true
    expect((yield* fail(orgs.list))._tag).toBe("RequestFailed")
    fake.world.garbage = false
    fake.world.offline = true
    expect((yield* fail(orgs.list))._tag).toBe("RequestFailed")
  }))

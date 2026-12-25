import { expect, test } from "bun:test"
import { Deferred, Effect, Fiber, Redacted, type Scope, Stream } from "effect"
import { Auth, SignIn, State } from "../src/index.ts"
import { code, current, email, make, moved, newEmail, passed, password, settle } from "./fake.ts"

type Fake = Effect.Success<typeof make>

const check = (name: string, body: (fake: Fake, auth: Auth["Service"]) => Effect.Effect<void, unknown, Scope.Scope>, setup?: (fake: Fake) => void) =>
  test(name, () =>
    Effect.runPromise(Effect.scoped(Effect.gen(function*() {
      const fake = yield* make
      setup?.(fake)
      yield* Effect.gen(function*() {
        const auth = yield* Auth
        yield* settle
        yield* body(fake, auth)
      }).pipe(Effect.provide(fake.layer))
    }))))

const tag = (auth: Auth["Service"]) => Effect.map(auth.state, (state) => state._tag)

check("starts by asking who is signed in", (fake, auth) => Effect.gen(function*() {
  expect(yield* tag(auth)).toBe("SignedOut")
  expect(fake.world.reads).toBe(1)
}))

check("signs in and out, and tells the other tabs", (fake, auth) => Effect.gen(function*() {
  const got = yield* auth.signIn.email({ email, password })
  expect(got).toEqual(SignIn.SignedIn({ current }))
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  yield* auth.signOut
  expect(yield* tag(auth)).toBe("SignedOut")
  expect(fake.world.announced).toBe(2)
}))

check("sends JSON, and keeps the password out of printed values", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  const sent = fake.world.requests.at(-1)!
  expect(sent.path).toBe("/api/auth/sign-in/email")
  expect(sent.type).toContain("application/json")
  expect(JSON.parse(sent.body)).toEqual({ email, password: Redacted.value(password) })
  expect(JSON.stringify({ email, password })).not.toContain("horse")
}))

check("fails with the error the server named", (_, auth) => Effect.gen(function*() {
  const wrong = yield* Effect.flip(auth.signIn.email({ email, password: Redacted.make("wrong password") }))
  expect(wrong._tag).toBe("InvalidCredentials")
  const slow = yield* Effect.flip(auth.password.forgot({ email }))
  expect(slow._tag === "RateLimited" && slow.retryAfterSeconds).toBe(30)
  const used = yield* Effect.flip(auth.signUp.confirm({ token: Redacted.make("bad"), password }))
  expect(used._tag).toBe("InvalidToken")
  const last = yield* Effect.flip(auth.accounts.unlink({ provider: "github" }))
  expect(last._tag).toBe("LastSignInMethod")
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("offline and broken replies fail as RequestFailed, not as a crash", (fake, auth) => Effect.gen(function*() {
  fake.world.offline = true
  expect((yield* Effect.flip(auth.signIn.email({ email, password })))._tag).toBe("RequestFailed")
  fake.world.offline = false
  fake.world.garbage = true
  expect((yield* Effect.flip(auth.sessions.list))._tag).toBe("RequestFailed")
}))

check("a failed first read is unknown, not signed out", (fake, auth) => Effect.gen(function*() {
  expect(yield* tag(auth)).toBe("Unknown")
  fake.world.offline = false
  fake.world.signedIn = true
  yield* auth.refresh
  expect(yield* tag(auth)).toBe("SignedIn")
}), (fake) => { fake.world.offline = true })

check("a failed refresh does not sign anyone out", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.offline = true
  expect((yield* Effect.flip(auth.refresh))._tag).toBe("RequestFailed")
  expect(yield* tag(auth)).toBe("SignedIn")
}))

check("a late answer from before sign-out is ignored", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  const hold = yield* Deferred.make<void>()
  fake.world.holdRead = hold
  const slow = yield* Effect.forkChild(auth.refresh)
  yield* settle
  yield* auth.signOut
  yield* Deferred.succeed(hold, undefined)
  expect((yield* Fiber.join(slow))._tag).toBe("SignedOut")
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("a late answer from before sign-in is ignored", (fake, auth) => Effect.gen(function*() {
  const hold = yield* Deferred.make<void>()
  fake.world.holdRead = hold
  const slow = yield* Effect.forkChild(auth.refresh)
  yield* settle
  yield* auth.signIn.email({ email, password })
  yield* Deferred.succeed(hold, undefined)
  yield* Fiber.join(slow)
  expect(yield* tag(auth)).toBe("SignedIn")
}))

check("refreshes at the same moment share one request, and one caller leaving doesn't cancel it", (fake, auth) => Effect.gen(function*() {
  const before = fake.world.reads
  const hold = yield* Deferred.make<void>()
  fake.world.holdRead = hold
  const first = yield* Effect.forkChild(auth.refresh)
  const rest = yield* Effect.forkChild(Effect.all([auth.refresh, auth.refresh], { concurrency: "unbounded" }))
  yield* settle
  yield* Fiber.interrupt(first)
  yield* Deferred.succeed(hold, undefined)
  yield* Fiber.join(rest)
  expect(fake.world.reads - before).toBe(1)
}))

check("interrupting a sign-in that reached the server still ends up signed in", (fake, auth) => Effect.gen(function*() {
  fake.world.holdSignIn = yield* Deferred.make<void>()
  const fiber = yield* Effect.forkChild(auth.signIn.email({ email, password }))
  yield* settle
  yield* Fiber.interrupt(fiber)
  yield* settle
  expect(yield* tag(auth)).toBe("SignedIn")
}))

check("another tab signing in is noticed, without announcing back", (fake, auth) => Effect.gen(function*() {
  fake.world.signedIn = true
  yield* fake.change
  yield* settle
  expect(yield* tag(auth)).toBe("SignedIn")
  expect(fake.world.announced).toBe(0)
}))

check("coming back to the tab refreshes at most once in 30 seconds", (fake, auth) => Effect.gen(function*() {
  const before = fake.world.reads
  yield* fake.show
  yield* fake.show
  yield* fake.show
  yield* settle
  expect(fake.world.reads - before).toBe(1)
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("changes starts with the current state", (_, auth) => Effect.gen(function*() {
  const seen = yield* Effect.forkChild(Stream.runCollect(Stream.take(auth.changes, 3)))
  yield* settle
  yield* auth.signIn.email({ email, password })
  yield* auth.signOut
  expect(Array.from(yield* Fiber.join(seen)).map((state) => state._tag)).toEqual(["SignedOut", "SignedIn", "SignedOut"])
}))

check("ending this session signs out; ending another does not", (_, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  yield* auth.sessions.revoke({ sessionId: "s2" })
  expect(yield* tag(auth)).toBe("SignedIn")
  yield* auth.sessions.revoke({ sessionId: "s1" })
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("deleting the account signs out and tells the other tabs", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  yield* auth.account.delete
  expect(yield* tag(auth)).toBe("SignedOut")
  expect(fake.world.announced).toBe(2)
  const sent = fake.world.requests.at(-1)!
  expect(sent.path).toBe("/api/auth/account/delete")
  expect(JSON.parse(sent.body)).toEqual({})
}))

check("deleting the account fails with the error the server named", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.deleteRefusal = "fresh"
  expect((yield* Effect.flip(auth.account.delete))._tag).toBe("FreshSignInRequired")
  fake.world.deleteRefusal = "notAllowed"
  expect((yield* Effect.flip(auth.account.delete))._tag).toBe("NotAllowed")
  fake.world.deleteRefusal = "rateLimited"
  const slow = yield* Effect.flip(auth.account.delete)
  expect(slow._tag === "RateLimited" && slow.retryAfterSeconds).toBe(30)
  expect(yield* tag(auth)).toBe("SignedIn")
  yield* auth.signOut
  expect((yield* Effect.flip(auth.account.delete))._tag).toBe("Unauthorized")
}))

check("the rest of the calls", (fake, auth) => Effect.gen(function*() {
  yield* auth.signUp.email({ email, password, name: "Ada" })
  yield* auth.signUp.confirm({ token: Redacted.make("good"), password })
  expect(yield* tag(auth)).toBe("SignedIn")
  expect(yield* auth.sessions.list).toHaveLength(1)
  expect(yield* auth.sessions.revokeOthers).toBe(2)
  expect((yield* auth.accounts.list)[0]!.provider).toBe("github")
  yield* auth.password.change({ currentPassword: password, newPassword: Redacted.make("another password") })
  yield* auth.accounts.linkGithub({})
  yield* auth.signIn.github({ redirectTo: "/home" })
  expect(fake.world.opened).toHaveLength(2)
  yield* auth.password.reset({ token: Redacted.make("good"), password })
  expect(yield* tag(auth)).toBe("SignedOut")
}))

check("every request that changes something carries JSON, as the server insists", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  yield* Effect.ignore(auth.sessions.revokeOthers)
  yield* auth.signOut
  const sent = fake.world.requests.filter((request) => /revoke-others|sign-out/.test(request.path))
  expect(sent.map(({ body, type }) => [body, type?.split(";")[0]])).toEqual([["{}", "application/json"], ["{}", "application/json"]])
}))

const twoFactor = (fake: Fake) => { fake.world.kinds = ["code", "recovery"] }

check("a password that needs a second step leaves the state alone and tells nobody", (_, auth) => Effect.gen(function*() {
  expect(yield* auth.signIn.email({ email, password })).toEqual(SignIn.SecondStep({ kinds: ["code", "recovery"] }))
  expect(yield* auth.state).toEqual(State.SignedOut())
}), twoFactor)

check("a second step does not sign out who is signed in", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.kinds = ["code"]
  yield* auth.signIn.email({ email, password })
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  expect(fake.world.announced).toBe(1)
}))

check("a kind this client doesn't know is passed on, not a broken answer", (fake, auth) => Effect.gen(function*() {
  const got = yield* auth.signIn.email({ email, password })
  expect(got).toEqual(SignIn.SecondStep({ kinds: ["code", "carrier pigeon"] }))
  expect((yield* auth.secondStep.open()).kinds).toEqual(["code", "carrier pigeon"])
  expect(fake.world.announced).toBe(0)
}), (fake) => { fake.world.kinds = ["code", "carrier pigeon"] })

check("the open second step says what it takes and where to go", (fake, auth) => Effect.gen(function*() {
  expect((yield* Effect.flip(auth.secondStep.open()))._tag).toBe("InvalidState")
  yield* auth.signIn.email({ email, password })
  expect(yield* auth.secondStep.open()).toEqual({ kinds: ["code", "recovery"], redirectTo: "/notes" })
  expect(fake.world.requests.at(-1)!.path).toBe("/api/auth/second-step")
}), twoFactor)

check("finishing the second step signs in and tells the other tabs", (fake, auth) => Effect.gen(function*() {
  expect((yield* Effect.flip(auth.secondStep.finish({ kind: "code", answer: code })))._tag).toBe("InvalidState")
  yield* auth.signIn.email({ email, password })
  const wrong = yield* Effect.flip(auth.secondStep.finish({ kind: "code", answer: Redacted.make("000000") }))
  expect(wrong._tag).toBe("InvalidAnswer")
  expect(yield* tag(auth)).toBe("SignedOut")
  expect(fake.world.announced).toBe(0)
  expect(yield* auth.secondStep.finish({ kind: "code", answer: code })).toEqual(passed)
  expect(yield* auth.state).toEqual(State.SignedIn({ current: passed }))
  expect(fake.world.announced).toBe(1)
  const sent = fake.world.requests.at(-1)!
  expect(sent.path).toBe("/api/auth/second-step")
  expect(sent.type).toContain("application/json")
  expect(JSON.parse(sent.body)).toEqual({ kind: "code", answer: "123456" })
}), twoFactor)

check("interrupting a second step that reached the server still ends up signed in", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.holdAnswer = yield* Deferred.make<void>()
  const fiber = yield* Effect.forkChild(auth.secondStep.finish({ kind: "code", answer: code }))
  yield* settle
  expect(yield* tag(auth)).toBe("SignedOut")
  yield* Fiber.interrupt(fiber)
  yield* settle
  expect(yield* tag(auth)).toBe("SignedIn")
}), twoFactor)

check("a late answer from before the second step is ignored", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  const hold = yield* Deferred.make<void>()
  fake.world.holdRead = hold
  const slow = yield* Effect.forkChild(auth.refresh)
  yield* settle
  yield* auth.secondStep.finish({ kind: "code", answer: code })
  yield* Deferred.succeed(hold, undefined)
  yield* Fiber.join(slow)
  expect(yield* tag(auth)).toBe("SignedIn")
}), twoFactor)

check("answering again updates the session and tells the other tabs", (fake, auth) => Effect.gen(function*() {
  expect((yield* Effect.flip(auth.secondStep.again({ kind: "code", answer: code })))._tag).toBe("Unauthorized")
  yield* auth.signIn.email({ email, password })
  const wrong = yield* Effect.flip(auth.secondStep.again({ kind: "recovery", answer: Redacted.make("nope") }))
  expect(wrong._tag).toBe("InvalidAnswer")
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  yield* auth.secondStep.again({ kind: "code", answer: code })
  expect(yield* auth.state).toEqual(State.SignedIn({ current: passed }))
  expect(fake.world.announced).toBe(2)
  expect(fake.world.requests.at(-1)!.path).toBe("/api/auth/second-step/again")
}))

check("interrupting an answer that reached the server asks what the session says now", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.holdAnswer = yield* Deferred.make<void>()
  const fiber = yield* Effect.forkChild(auth.secondStep.again({ kind: "code", answer: code }))
  yield* settle
  yield* Fiber.interrupt(fiber)
  yield* settle
  expect(yield* auth.state).toEqual(State.SignedIn({ current: passed }))
}))

check("a risky call can ask for the second step", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.deleteRefusal = "secondStep"
  expect((yield* Effect.flip(auth.account.delete))._tag).toBe("SecondStepRequired")
  expect(yield* tag(auth)).toBe("SignedIn")
}))

check("a server from before the second step still signs people in", (fake, auth) => Effect.gen(function*() {
  fake.world.old = true
  yield* auth.signIn.email({ email, password })
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  expect((yield* auth.sessions.list)[0]!.secondStepAt).toBeNull()
}))

const link = Redacted.make("good")

check("asking for another address sends the password, and nothing changes yet", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  yield* auth.email.change({ email: newEmail, password })
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  expect(fake.world.announced).toBe(1)
  const sent = fake.world.requests.at(-1)!
  expect(sent.path).toBe("/api/auth/email/change")
  expect(sent.type).toContain("application/json")
  expect(JSON.parse(sent.body)).toEqual({ email: newEmail, password: Redacted.value(password) })
}))

check("asking for another address fails with the error the server named", (fake, auth) => Effect.gen(function*() {
  const ask = auth.email.change({ email: newEmail, password })
  expect((yield* Effect.flip(ask))._tag).toBe("Unauthorized")
  yield* auth.signIn.email({ email, password })
  const wrong = yield* Effect.flip(auth.email.change({ email: newEmail, password: Redacted.make("wrong password") }))
  expect(wrong._tag).toBe("InvalidCredentials")
  for (const [refusal, name] of [["noPassword", "NoPassword"], ["notAllowed", "NotAllowed"], ["fresh", "FreshSignInRequired"], ["secondStep", "SecondStepRequired"]] as const) {
    fake.world.emailRefusal = refusal
    expect((yield* Effect.flip(ask))._tag).toBe(name)
  }
  fake.world.emailRefusal = "rateLimited"
  const slow = yield* Effect.flip(ask)
  expect(slow._tag === "RateLimited" && slow.retryAfterSeconds).toBe(30)
  expect(yield* tag(auth)).toBe("SignedIn")
}))

check("confirming the new address updates who is signed in and tells the other tabs", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  expect(yield* auth.email.confirm({ token: link })).toEqual(moved)
  expect(yield* auth.state).toEqual(State.SignedIn({ current: moved }))
  expect(fake.world.announced).toBe(2)
  const sent = fake.world.requests.at(-1)!
  expect(sent.path).toBe("/api/auth/email/confirm")
  expect(sent.type).toContain("application/json")
  expect(JSON.parse(sent.body)).toEqual({ token: "good" })
}))

check("confirming the new address fails with the error the server named", (fake, auth) => Effect.gen(function*() {
  expect((yield* Effect.flip(auth.email.confirm({ token: link })))._tag).toBe("Unauthorized")
  yield* auth.signIn.email({ email, password })
  expect((yield* Effect.flip(auth.email.confirm({ token: Redacted.make("bad") })))._tag).toBe("InvalidToken")
  for (const [refusal, name] of [["taken", "EmailTaken"], ["notAllowed", "NotAllowed"]] as const) {
    fake.world.emailRefusal = refusal
    expect((yield* Effect.flip(auth.email.confirm({ token: link })))._tag).toBe(name)
  }
  expect(yield* auth.state).toEqual(State.SignedIn({ current }))
  expect(fake.world.announced).toBe(1)
}))

check("a late answer from before the new address is ignored", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  const hold = yield* Deferred.make<void>()
  fake.world.holdRead = hold
  const slow = yield* Effect.forkChild(auth.refresh)
  yield* settle
  yield* auth.email.confirm({ token: link })
  yield* Deferred.succeed(hold, undefined)
  yield* Fiber.join(slow)
  expect(yield* auth.state).toEqual(State.SignedIn({ current: moved }))
}))

check("interrupting a confirmation that reached the server asks what the session says now", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.holdAnswer = yield* Deferred.make<void>()
  const fiber = yield* Effect.forkChild(auth.email.confirm({ token: link }))
  yield* settle
  yield* Fiber.interrupt(fiber)
  yield* settle
  expect(yield* auth.state).toEqual(State.SignedIn({ current: moved }))
}))

check("a confirmation waits for a sign-out on its way", (fake, auth) => Effect.gen(function*() {
  yield* auth.signIn.email({ email, password })
  fake.world.holdAnswer = yield* Deferred.make<void>()
  const confirming = yield* Effect.forkChild(auth.email.confirm({ token: link }))
  yield* settle
  const leaving = yield* Effect.forkChild(auth.signOut)
  yield* settle
  expect(fake.world.requests.at(-1)!.path).toBe("/api/auth/email/confirm")
  yield* Deferred.succeed(fake.world.holdAnswer, undefined)
  yield* Fiber.join(confirming)
  yield* Fiber.join(leaving)
  expect(yield* tag(auth)).toBe("SignedOut")
}))

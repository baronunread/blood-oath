import { afterEach, beforeEach, expect, test } from "bun:test"
import { Effect, Fiber, Redacted } from "effect"
import { WebAuthn } from "../src/WebAuthn.ts"

// `navigator.credentials` as a browser has it, without `toJSON` and the parse functions.
type Request = {
  readonly publicKey: any
  readonly signal: AbortSignal
  readonly mediation?: string
  readonly answer: (credential: unknown) => void
  readonly refuse: (error: unknown) => void
}
let requests: Array<Request> = []
/** Some password managers never settle a request that was aborted. */
let deaf = false

const request = (how: "create" | "get") => (options: any) =>
  new Promise((answer, refuse) => {
    requests.push({ ...options, answer, refuse })
    if (!deaf) options.signal.addEventListener("abort", () => refuse(new DOMException(how, "AbortError")))
  })

const page = globalThis as any
let conditional: (() => Promise<boolean>) | undefined

beforeEach(() => {
  requests = []
  deaf = false
  conditional = async () => true
  page.PublicKeyCredential = { get isConditionalMediationAvailable() { return conditional } }
  Object.defineProperty(navigator, "credentials", {
    configurable: true,
    value: { create: request("create"), get: request("get") },
  })
})
afterEach(() => {
  delete page.PublicKeyCredential
  delete (navigator as any).credentials
})

const run = <A, E>(body: (webAuthn: WebAuthn["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(Effect.flatMap(WebAuthn, body).pipe(Effect.provide(WebAuthn.layer)))

const until = (count: number) =>
  Effect.gen(function*() {
    while (requests.length < count) yield* Effect.yieldNow
    return requests[count - 1]!
  })

const buffer = (...bytes: Array<number>) => new Uint8Array(bytes).buffer
const bytesOf = (value: Uint8Array) => Array.from(value)
// 3, 4 and 5 bytes leave 0, 1 and 2 over, and these bytes need `-` and `_`.
const none = { bytes: [251, 239, 190], text: "----" }
const one = { bytes: [255, 254, 253, 252], text: "__79_A" }
const two = { bytes: [128, 129, 255, 200, 201], text: "gIH_yMk" }

const creation = {
  challenge: one.text,
  user: { id: two.text, name: "ada" },
  excludeCredentials: [{ type: "public-key", id: none.text, transports: ["usb"] }],
  pubKeyCredParams: [{ type: "public-key", alg: -7 }],
}
const asking = { challenge: two.text, rpId: "app.test", allowCredentials: [{ type: "public-key", id: one.text }] }
const bare = { challenge: none.text }

const assertion = (userHandle: ArrayBuffer | null) => ({
  id: one.text,
  rawId: buffer(...one.bytes),
  type: "public-key",
  response: {
    clientDataJSON: buffer(...two.bytes),
    authenticatorData: buffer(...none.bytes),
    signature: buffer(...one.bytes),
    userHandle,
  },
})

test("turns creation options into bytes and the new credential into JSON", () =>
  run((webAuthn) => Effect.gen(function*() {
    const running = yield* Effect.forkChild(webAuthn.create(creation))
    const asked = yield* until(1)
    const { publicKey } = asked
    expect(bytesOf(publicKey.challenge)).toEqual(one.bytes)
    expect(bytesOf(publicKey.user.id)).toEqual(two.bytes)
    expect(publicKey.user.name).toBe("ada")
    expect(bytesOf(publicKey.excludeCredentials[0].id)).toEqual(none.bytes)
    expect(publicKey.excludeCredentials[0].transports).toEqual(["usb"])
    expect(publicKey.pubKeyCredParams).toEqual(creation.pubKeyCredParams)
    expect(asked.mediation).toBeUndefined()
    asked.answer({
      id: two.text,
      rawId: buffer(...two.bytes),
      type: "public-key",
      response: { clientDataJSON: buffer(...one.bytes), attestationObject: buffer(...none.bytes) },
    })
    expect(JSON.parse(Redacted.value(yield* Fiber.join(running)))).toEqual({
      id: two.text,
      rawId: two.text,
      type: "public-key",
      response: { clientDataJSON: one.text, attestationObject: none.text },
      clientExtensionResults: {},
    })
  })))

test("turns request options into bytes and the passkey into JSON, with and without a user handle", () =>
  run((webAuthn) => Effect.gen(function*() {
    for (const userHandle of [buffer(...two.bytes), null]) {
      requests = []
      const running = yield* Effect.forkChild(webAuthn.get(asking, { autofill: false }))
      const asked = yield* until(1)
      expect(bytesOf(asked.publicKey.challenge)).toEqual(two.bytes)
      expect(bytesOf(asked.publicKey.allowCredentials[0].id)).toEqual(one.bytes)
      expect(asked.publicKey.rpId).toBe("app.test")
      expect(asked.mediation).toBeUndefined()
      asked.answer(assertion(userHandle))
      const answer = yield* Fiber.join(running)
      expect(String(answer)).not.toContain(one.text)
      expect(JSON.parse(Redacted.value(answer))).toStrictEqual({
        id: one.text,
        rawId: one.text,
        type: "public-key",
        response: {
          clientDataJSON: two.text,
          authenticatorData: none.text,
          signature: one.text,
          ...(userHandle && { userHandle: two.text }),
        },
        clientExtensionResults: {},
      })
    }
  })))

test("names the errors of the browser", () =>
  run((webAuthn) => Effect.gen(function*() {
    const of = (name: string, call: Effect.Effect<unknown, { readonly _tag: string }>) =>
      Effect.gen(function*() {
        requests = []
        const running = yield* Effect.forkChild(Effect.flip(call))
        ;(yield* until(1)).refuse(new DOMException("no", name))
        return yield* Fiber.join(running)
      })
    for (const call of [webAuthn.create(creation), webAuthn.get(bare, { autofill: false })]) {
      expect((yield* of("NotAllowedError", call))._tag).toBe("PasskeyCancelled")
      expect((yield* of("AbortError", call))._tag).toBe("PasskeyCancelled")
      const other = (yield* of("SecurityError", call)) as { _tag: string; cause?: DOMException }
      expect(other._tag).toBe("PasskeyUnavailable")
      expect(other.cause?.name).toBe("SecurityError")
    }
    expect((yield* of("InvalidStateError", webAuthn.create(creation)))._tag).toBe("PasskeyAlreadyAdded")
    expect((yield* of("InvalidStateError", webAuthn.get(bare, { autofill: false })))._tag).toBe("PasskeyUnavailable")
    requests = []
    const empty = yield* Effect.forkChild(Effect.flip(webAuthn.get(bare, { autofill: false })))
    ;(yield* until(1)).answer(null)
    expect((yield* Fiber.join(empty))._tag).toBe("PasskeyUnavailable")
  })))

test("a browser without passkeys is unavailable and has no autofill", () => {
  delete page.PublicKeyCredential
  return run((webAuthn) => Effect.gen(function*() {
    expect((yield* Effect.flip(webAuthn.create(creation)))._tag).toBe("PasskeyUnavailable")
    expect((yield* Effect.flip(webAuthn.get(bare, { autofill: true })))._tag).toBe("PasskeyUnavailable")
    expect(yield* webAuthn.autofillAvailable).toBe(false)
    expect(requests).toEqual([])
  }))
})

test("asks the browser whether it has autofill", () =>
  run((webAuthn) => Effect.gen(function*() {
    expect(yield* webAuthn.autofillAvailable).toBe(true)
    conditional = async () => false
    expect(yield* webAuthn.autofillAvailable).toBe(false)
    conditional = async () => { throw new Error("no") }
    expect(yield* webAuthn.autofillAvailable).toBe(false)
    conditional = undefined
    expect(yield* webAuthn.autofillAvailable).toBe(false)
  })))

test("interrupting aborts the browser's request", () =>
  run((webAuthn) => Effect.gen(function*() {
    for (const call of [webAuthn.create(creation), webAuthn.get(bare, { autofill: false }), webAuthn.get(bare, { autofill: true })]) {
      requests = []
      const running = yield* Effect.forkChild(call)
      const asked = yield* until(1)
      expect(asked.signal.aborted).toBe(false)
      yield* Fiber.interrupt(running)
      expect(asked.signal.aborted).toBe(true)
    }
  })))

test("a new request ends the waiting autofill one", () =>
  run((webAuthn) => Effect.gen(function*() {
    for (const next of [webAuthn.create(creation), webAuthn.get(bare, { autofill: false }), webAuthn.get(bare, { autofill: true })]) {
      requests = []
      const waiting = yield* Effect.forkChild(Effect.flip(webAuthn.get(bare, { autofill: true })))
      const offer = yield* until(1)
      expect(offer.mediation).toBe("conditional")
      const running = yield* Effect.forkChild(next)
      yield* until(2)
      expect(offer.signal.aborted).toBe(true)
      expect((yield* Fiber.join(waiting))._tag).toBe("PasskeyCancelled")
      expect(requests[1]!.signal.aborted).toBe(false)
      yield* Fiber.interrupt(running)
    }
  })))

test("autofill doesn't start while a dialog is open, and does once it is gone", () =>
  run((webAuthn) => Effect.gen(function*() {
    const dialog = yield* Effect.forkChild(webAuthn.get(bare, { autofill: false }))
    yield* until(1)
    expect((yield* Effect.flip(webAuthn.get(bare, { autofill: true })))._tag).toBe("PasskeyCancelled")
    expect(requests).toHaveLength(1)
    requests[0]!.answer(assertion(null))
    yield* Fiber.join(dialog)
    const offer = yield* Effect.forkChild(webAuthn.get(bare, { autofill: true }))
    yield* until(2)
    yield* Fiber.interrupt(offer)
  })))

test("an interrupted dialog is forgotten even when the browser never settles it", () =>
  run((webAuthn) => Effect.gen(function*() {
    deaf = true
    const dialog = yield* Effect.forkChild(webAuthn.get(bare, { autofill: false }))
    yield* until(1)
    yield* Fiber.interrupt(dialog)
    const offer = yield* Effect.forkChild(webAuthn.get(bare, { autofill: true }))
    yield* until(2)
    yield* Fiber.interrupt(offer)
  })))

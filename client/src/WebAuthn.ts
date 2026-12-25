import { Context, Effect, Layer, Redacted, Result, Schema } from "effect"
import { Base64Url } from "effect/encoding"

// Only the fields that hold bytes are named. The rest is passed on as the server sent it.
const rest = [Schema.Record(Schema.String, Schema.Unknown)] as const
const Listed = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), rest)

/** What `PublicKeyCredential.parseCreationOptionsFromJSON` takes. */
export const CreationOptions = Schema.StructWithRest(
  Schema.Struct({
    challenge: Schema.String,
    user: Schema.StructWithRest(Schema.Struct({ id: Schema.String }), rest),
    excludeCredentials: Schema.optionalKey(Schema.Array(Listed)),
  }),
  rest,
)
export type CreationOptions = typeof CreationOptions.Type

/** What `PublicKeyCredential.parseRequestOptionsFromJSON` takes. */
export const RequestOptions = Schema.StructWithRest(
  Schema.Struct({ challenge: Schema.String, allowCredentials: Schema.optionalKey(Schema.Array(Listed)) }),
  rest,
)
export type RequestOptions = typeof RequestOptions.Type

/** The person closed the browser's dialog, it took too long, or another passkey call ended this one. */
export class PasskeyCancelled extends Schema.TaggedError<PasskeyCancelled>()("PasskeyCancelled", {}) {}

/** This device or password manager already has a passkey for the account. */
export class PasskeyAlreadyAdded extends Schema.TaggedError<PasskeyAlreadyAdded>()("PasskeyAlreadyAdded", {}) {}

/** The browser has no passkeys, or failed in another way. `cause` says how. */
export class PasskeyUnavailable extends Schema.TaggedError<PasskeyUnavailable>()("PasskeyUnavailable", { cause: Schema.Defect() }) {}

/** What passkeys need from the browser. Replace it in tests or outside a browser. */
export class WebAuthn extends Context.Service<WebAuthn, {
  /** Asks the person to make a passkey. Answers the JSON text the server takes. */
  readonly create: (
    options: CreationOptions,
  ) => Effect.Effect<Redacted.Redacted<string>, PasskeyCancelled | PasskeyAlreadyAdded | PasskeyUnavailable>
  /** Asks the person for a passkey. With `autofill` there is no dialog: the browser offers it in a form field. */
  readonly get: (
    options: RequestOptions,
    how: { readonly autofill: boolean },
  ) => Effect.Effect<Redacted.Redacted<string>, PasskeyCancelled | PasskeyUnavailable>
  readonly autofillAvailable: Effect.Effect<boolean>
}>()("blood-oath/WebAuthn") {
  static readonly layer = Layer.sync(WebAuthn, () =>
    WebAuthn.of({
      create: (options) =>
        Effect.tryPromise({
          try: (signal) => create(options, signal),
          // `InvalidStateError` means "already there" only when making one.
          catch: (cause) => nameOf(cause) === "InvalidStateError" ? new PasskeyAlreadyAdded() : failure(cause),
        }),
      get: (options, how) => Effect.tryPromise({ try: (signal) => get(options, how.autofill, signal), catch: failure }),
      // Older browsers don't have the question, and then they don't have autofill.
      autofillAvailable: Effect.tryPromise(async () =>
        await globalThis.PublicKeyCredential?.isConditionalMediationAvailable?.() === true
      ).pipe(Effect.orElseSucceed(() => false)),
    }))
}

const nameOf = (cause: unknown) => (cause as { readonly name?: unknown } | null | undefined)?.name

const failure = (cause: unknown) =>
  nameOf(cause) === "NotAllowedError" || nameOf(cause) === "AbortError"
    ? new PasskeyCancelled()
    : new PasskeyUnavailable({ cause })

// A page gets one passkey request at a time, so these are shared by every layer.
let offer: AbortController | undefined
const dialogs = new Set<AbortController>()

// A dialog the person asked for wins over the offer in a form field, whichever came first.
const ask = async (
  autofill: boolean,
  interrupted: AbortSignal,
  run: (signal: AbortSignal) => Promise<Credential | null>,
): Promise<PublicKeyCredential> => {
  if (!globalThis.PublicKeyCredential) throw new Error("This browser has no passkeys")
  if (autofill && dialogs.size > 0) throw new DOMException("A passkey dialog is open", "AbortError")
  offer?.abort()
  const mine = new AbortController()
  // Forgotten at once: some password managers never settle a request that was aborted.
  interrupted.addEventListener("abort", () => {
    dialogs.delete(mine)
    mine.abort()
  })
  if (autofill) offer = mine
  else dialogs.add(mine)
  try {
    const credential = await run(mine.signal)
    if (!credential) throw new Error("The browser answered no passkey")
    return credential as PublicKeyCredential
  } finally {
    dialogs.delete(mine)
  }
}

// By hand: `parseCreationOptionsFromJSON` and `toJSON` are missing in some browsers and password managers.
const bytes = (text: string) => Result.getOrThrow(Base64Url.decode(text)) as Uint8Array<ArrayBuffer>
const text = (buffer: ArrayBuffer) => Base64Url.encode(new Uint8Array(buffer))
const listed = (credential: typeof Listed.Type) => ({ ...credential, id: bytes(credential.id) })

const answer = (credential: PublicKeyCredential, response: Record<string, string | undefined>) =>
  Redacted.make(JSON.stringify({
    id: credential.id,
    rawId: text(credential.rawId),
    type: credential.type,
    response,
    clientExtensionResults: {},
  }))

const create = async (options: CreationOptions, interrupted: AbortSignal) => {
  const publicKey = {
    ...options,
    challenge: bytes(options.challenge),
    user: { ...options.user, id: bytes(options.user.id) },
    ...(options.excludeCredentials && { excludeCredentials: options.excludeCredentials.map(listed) }),
  } as unknown as PublicKeyCredentialCreationOptions
  const credential = await ask(false, interrupted, (signal) => navigator.credentials.create({ signal, publicKey }))
  const response = credential.response as AuthenticatorAttestationResponse
  return answer(credential, {
    clientDataJSON: text(response.clientDataJSON),
    attestationObject: text(response.attestationObject),
  })
}

const get = async (options: RequestOptions, autofill: boolean, interrupted: AbortSignal) => {
  const publicKey = {
    ...options,
    challenge: bytes(options.challenge),
    ...(options.allowCredentials && { allowCredentials: options.allowCredentials.map(listed) }),
  } as unknown as PublicKeyCredentialRequestOptions
  const credential = await ask(autofill, interrupted, (signal) =>
    navigator.credentials.get({ signal, publicKey, ...(autofill && { mediation: "conditional" as const }) }))
  const response = credential.response as AuthenticatorAssertionResponse
  return answer(credential, {
    clientDataJSON: text(response.clientDataJSON),
    authenticatorData: text(response.authenticatorData),
    signature: text(response.signature),
    // Left out of the JSON when the browser has none.
    userHandle: response.userHandle ? text(response.userHandle) : undefined,
  })
}

// The library's browser client, turned into promises that say whether it worked.
import { Auth, Browser } from "blood-oath"
import { ApiKeys } from "blood-oath/keys"
import { Orgs } from "blood-oath/orgs"
import { Passkeys } from "blood-oath/passkeys"
import { TwoFactor } from "blood-oath/two-factor"
import { Effect, Layer, ManagedRuntime } from "effect"
import { explain, type Failure, say } from "./ui.ts"

/** `Passkeys` signs in, so it takes the `Auth` that the page follows. */
const features = Layer.mergeAll(TwoFactor.layer(), Passkeys.layer(), Orgs.layer(), ApiKeys.layer())
export const runtime = ManagedRuntime.make(Layer.mergeAll(Browser.layer, features.pipe(Layer.provideMerge(Auth.layer()))))
export type Services = Auth | Browser | TwoFactor | Passkeys | Orgs | ApiKeys

export type Answer<A> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: Failure }

export const call = <A, E extends Failure>(effect: Effect.Effect<A, E, Services>): Promise<Answer<A>> =>
  runtime.runPromise(Effect.match(effect, {
    onSuccess: (value): Answer<A> => ({ ok: true, value }),
    onFailure: (error): Answer<A> => ({ ok: false, error }),
  }))

export const auth = <A, E extends Failure>(use: (auth: Auth["Service"]) => Effect.Effect<A, E>) => call(Auth.use(use))
export const passkeys = <A, E extends Failure>(use: (passkeys: Passkeys["Service"]) => Effect.Effect<A, E>) => call(Passkeys.use(use))
export const twoFactor = <A, E extends Failure>(use: (twoFactor: TwoFactor["Service"]) => Effect.Effect<A, E>) => call(TwoFactor.use(use))
export const orgs = <A, E extends Failure>(use: (orgs: Orgs["Service"]) => Effect.Effect<A, E>) => call(Orgs.use(use))
export const keys = <A, E extends Failure>(use: (keys: ApiKeys["Service"]) => Effect.Effect<A, E>) => call(ApiKeys.use(use))

/** A risky call failed for want of a recent second step, so the page asks for one. */
let askSecondStep = () => {}
export const onSecondStepRequired = (ask: () => void) => { askSecondStep = ask }

/** What the call answered, or `undefined` after saying why it failed. */
export const must = <A>(answer: Answer<A>): { readonly value: A } | undefined => {
  if (answer.ok) return { value: answer.value }
  if (answer.error._tag === "SecondStepRequired") askSecondStep()
  say(explain(answer.error), true)
  return undefined
}

/** The core calls a refused passkey a wrong answer, as it does a wrong code. */
export const asPasskey = <A>(answer: Answer<A>): Answer<A> =>
  !answer.ok && answer.error._tag === "InvalidAnswer" ? { ok: false, error: { _tag: "PasskeyRefused" } } : answer

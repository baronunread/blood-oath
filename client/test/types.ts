// Checked by `tsc`, never run.
import type { Effect } from "effect"
import type * as Errors from "../src/Errors.ts"
import type { Auth, Current } from "../src/index.ts"

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Service = Auth["Service"]

export const signIn: Same<
  Effect.Error<ReturnType<Service["signIn"]["email"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.InvalidCredentials | Errors.RequestFailed
> = true
export const value: Same<Effect.Success<ReturnType<Service["signIn"]["email"]>>, Current> = true
export const services: Same<Effect.Services<ReturnType<Service["signIn"]["email"]>>, never> = true

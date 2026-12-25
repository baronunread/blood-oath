// Checked by `tsc`, never run.
import type { Effect } from "effect"
import type * as Errors from "../src/Errors.ts"
import type { Auth, Current, Kind, SignIn } from "../src/index.ts"

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Service = Auth["Service"]

export const signIn: Same<
  Effect.Error<ReturnType<Service["signIn"]["email"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.InvalidCredentials | Errors.RequestFailed
> = true
export const value: Same<Effect.Success<ReturnType<Service["signIn"]["email"]>>, SignIn> = true
export const services: Same<Effect.Services<ReturnType<Service["signIn"]["email"]>>, never> = true
export const signUp: Same<
  Effect.Error<ReturnType<Service["signUp"]["email"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.WeakPassword | Errors.NotAllowed | Errors.RequestFailed
> = true
export const confirm: Same<
  Effect.Error<ReturnType<Service["signUp"]["confirm"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.WeakPassword | Errors.InvalidToken | Errors.InvalidCredentials | Errors.EmailTaken
  | Errors.NotAllowed | Errors.RequestFailed
> = true
export const deleteAccount: Same<
  Effect.Error<Service["account"]["delete"]>,
  | Errors.InvalidRequest | Errors.Unauthorized | Errors.OriginNotAllowed | Errors.FreshSignInRequired
  | Errors.SecondStepRequired | Errors.NotAllowed | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
> = true
export const deleteValue: Same<Effect.Success<Service["account"]["delete"]>, void> = true
export const githubFailure: Same<Extract<"NotAllowed", Errors.GithubFailure>, "NotAllowed"> = true

type SecondStep = Service["secondStep"]
type Post = Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
type Risky = Errors.Unauthorized | Errors.FreshSignInRequired | Errors.SecondStepRequired

export const open: Same<
  Effect.Error<ReturnType<SecondStep["open"]>>,
  Errors.InvalidState | Errors.ServerError | Errors.RequestFailed
> = true
export const openValue: Same<
  Effect.Success<ReturnType<SecondStep["open"]>>,
  { readonly kinds: ReadonlyArray<string>; readonly redirectTo: string | null }
> = true
export const finish: Same<Effect.Error<ReturnType<SecondStep["finish"]>>, Post | Errors.InvalidState | Errors.InvalidAnswer> = true
export const finishValue: Same<Effect.Success<ReturnType<SecondStep["finish"]>>, Current> = true
export const again: Same<Effect.Error<ReturnType<SecondStep["again"]>>, Post | Errors.Unauthorized | Errors.InvalidAnswer> = true
export const againValue: Same<Effect.Success<ReturnType<SecondStep["again"]>>, Current> = true
export const kind: Same<Parameters<SecondStep["finish"]>[0]["kind"], Kind> = true
export const kinds: Same<Kind, "code" | "recovery" | "passkey"> = true
export const change: Same<
  Effect.Error<ReturnType<Service["password"]["change"]>>,
  Post | Risky | Errors.WeakPassword | Errors.InvalidCredentials
> = true
export const linkGithub: Same<
  Effect.Error<ReturnType<Service["accounts"]["linkGithub"]>>,
  Post | Risky | Errors.GithubNotConfigured
> = true
export const unlink: Same<
  Effect.Error<ReturnType<Service["accounts"]["unlink"]>>,
  Post | Risky | Errors.AccountNotFound | Errors.LastSignInMethod
> = true

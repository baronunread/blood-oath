import { Effect, Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Errors from "./Errors.ts"

export class User extends Schema.Class<User>("blood-oath/User")({
  id: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtcFromMillis,
  updatedAt: Schema.DateTimeUtcFromMillis,
}) {}

export class Session extends Schema.Class<Session>("blood-oath/Session")({
  id: Schema.String,
  userId: Schema.String,
  userAgent: Schema.NullOr(Schema.String),
  createdAt: Schema.DateTimeUtcFromMillis,
  signedInAt: Schema.DateTimeUtcFromMillis,
  lastSeenAt: Schema.DateTimeUtcFromMillis,
  idleExpiresAt: Schema.DateTimeUtcFromMillis,
  expiresAt: Schema.DateTimeUtcFromMillis,
  /** When this session last passed a second step. */
  // A server from before the second step leaves it out, and there no session ever passed one.
  secondStepAt: Schema.NullOr(Schema.DateTimeUtcFromMillis).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
}) {}

export const Provider = Schema.Literals(["password", "github"])
export type Provider = typeof Provider.Type

/** The ways to answer a second step that this client can send. */
export const Kind = Schema.Literals(["code", "recovery", "passkey"])
export type Kind = typeof Kind.Type

// Any string, not `Kind`: a newer server can offer a way this client doesn't know yet.
const Kinds = Schema.Array(Schema.String)

export class Account extends Schema.Class<Account>("blood-oath/Account")({
  id: Schema.String,
  provider: Provider,
  createdAt: Schema.DateTimeUtcFromMillis,
  updatedAt: Schema.DateTimeUtcFromMillis,
}) {}

export class Current extends Schema.Class<Current>("blood-oath/Current")({
  user: User,
  session: Session,
}) {}

const Secret = Schema.RedactedFromValue(Schema.String)
const Done = HttpApiSchema.NoContent
const SendTo = Schema.Struct({ url: Schema.String })
/** The server takes only JSON, which a form on another site can't send. So even no input is `{}`. */
const Nothing = Schema.Struct({})
const Github = Schema.Struct({ redirectTo: Schema.optionalKey(Schema.String) })
const Answer = Schema.Struct({ kind: Kind, answer: Secret })
/** The password was right and no session was made yet. */
const SecondStepNeeded = Schema.Struct({ secondStep: Schema.Struct({ kinds: Kinds }) }).pipe(HttpApiSchema.status(202))

const post = [Errors.InvalidRequest, Errors.OriginNotAllowed, Errors.RateLimited, Errors.ServerError] as const
const signedIn = [Errors.Unauthorized, Errors.ServerError] as const
const fresh = [Errors.Unauthorized, Errors.FreshSignInRequired, Errors.SecondStepRequired] as const

export class SignUpApi extends HttpApiGroup.make("signUp")
  .add(
    HttpApiEndpoint.post("email", "/sign-up/email", {
      payload: Schema.Struct({ email: Schema.String, password: Secret, name: Schema.optionalKey(Schema.String) }),
      success: Done,
      error: [...post, Errors.WeakPassword, Errors.NotAllowed],
    }),
    HttpApiEndpoint.post("confirm", "/sign-up/confirm", {
      payload: Schema.Struct({ token: Secret, password: Secret }),
      success: Current,
      error: [...post, Errors.WeakPassword, Errors.InvalidToken, Errors.InvalidCredentials, Errors.EmailTaken, Errors.NotAllowed],
    }),
  )
{}

export class SignInApi extends HttpApiGroup.make("signIn")
  .add(
    HttpApiEndpoint.post("email", "/sign-in/email", {
      payload: Schema.Struct({ email: Schema.String, password: Secret }),
      success: [Current, SecondStepNeeded],
      error: [...post, Errors.InvalidCredentials, Errors.Blocked],
    }),
    HttpApiEndpoint.post("github", "/sign-in/github", {
      payload: Github,
      success: SendTo,
      error: [...post, Errors.GithubNotConfigured],
    }),
  )
{}

export class SecondStepApi extends HttpApiGroup.make("secondStep")
  .add(
    HttpApiEndpoint.get("open", "/second-step", {
      success: Schema.Struct({ kinds: Kinds, redirectTo: Schema.NullOr(Schema.String) }),
      error: [Errors.InvalidState, Errors.ServerError],
    }),
    HttpApiEndpoint.post("finish", "/second-step", {
      payload: Answer,
      success: Current,
      error: [...post, Errors.InvalidState, Errors.InvalidAnswer],
    }),
    HttpApiEndpoint.post("again", "/second-step/again", {
      payload: Answer,
      success: Current,
      error: [...post, Errors.Unauthorized, Errors.InvalidAnswer],
    }),
  )
{}

export class PasswordApi extends HttpApiGroup.make("password")
  .add(
    HttpApiEndpoint.post("forgot", "/password/forgot", {
      payload: Schema.Struct({ email: Schema.String }),
      success: Done,
      error: [...post],
    }),
    HttpApiEndpoint.post("reset", "/password/reset", {
      payload: Schema.Struct({ token: Secret, password: Secret }),
      success: Done,
      error: [...post, Errors.WeakPassword, Errors.InvalidToken],
    }),
    HttpApiEndpoint.post("change", "/password/change", {
      payload: Schema.Struct({ currentPassword: Secret, newPassword: Secret }),
      success: Current,
      error: [...post, ...fresh, Errors.WeakPassword, Errors.InvalidCredentials],
    }),
  )
{}

export class EmailApi extends HttpApiGroup.make("email")
  .add(
    HttpApiEndpoint.post("change", "/email/change", {
      payload: Schema.Struct({ email: Schema.String, password: Secret }),
      success: Done,
      error: [...post, ...fresh, Errors.InvalidCredentials, Errors.NotAllowed, Errors.NoPassword],
    }),
    HttpApiEndpoint.post("confirm", "/email/confirm", {
      payload: Schema.Struct({ token: Secret }),
      success: Current,
      error: [...post, Errors.Unauthorized, Errors.InvalidToken, Errors.EmailTaken, Errors.NotAllowed],
    }),
  )
{}

export class SessionsApi extends HttpApiGroup.make("sessions")
  .add(
    HttpApiEndpoint.get("current", "/session", { success: Current, error: [...signedIn] }),
    HttpApiEndpoint.post("signOut", "/sign-out", { payload: Nothing, success: Done, error: [...post] }),
    HttpApiEndpoint.get("list", "/sessions", { success: Schema.Array(Session), error: [...signedIn] }),
    HttpApiEndpoint.post("revoke", "/sessions/revoke", {
      payload: Schema.Struct({ sessionId: Schema.String }),
      success: Done,
      error: [...post, Errors.Unauthorized, Errors.SessionNotFound],
    }),
    HttpApiEndpoint.post("revokeOthers", "/sessions/revoke-others", {
      payload: Nothing,
      success: Schema.Struct({ revoked: Schema.Int }),
      error: [...post, Errors.Unauthorized],
    }),
  )
{}

export class AccountsApi extends HttpApiGroup.make("accounts")
  .add(
    HttpApiEndpoint.get("list", "/accounts", { success: Schema.Array(Account), error: [...signedIn] }),
    HttpApiEndpoint.post("linkGithub", "/accounts/link/github", {
      payload: Github,
      success: SendTo,
      error: [...post, ...fresh, Errors.GithubNotConfigured],
    }),
    HttpApiEndpoint.post("unlink", "/accounts/unlink", {
      payload: Schema.Struct({ provider: Provider, password: Schema.optionalKey(Secret) }),
      success: Done,
      error: [...post, ...fresh, Errors.InvalidCredentials, Errors.AccountNotFound, Errors.LastSignInMethod],
    }),
  )
{}

export class AccountApi extends HttpApiGroup.make("account")
  .add(
    HttpApiEndpoint.post("delete", "/account/delete", {
      payload: Nothing,
      success: Done,
      error: [...post, ...fresh, Errors.NotAllowed],
    }),
  )
{}

/** Every route the browser calls. The Blood server and this client both follow it. */
export class OathApi extends HttpApi.make("blood-oath")
  .add(SignUpApi)
  .add(SignInApi)
  .add(SecondStepApi)
  .add(PasswordApi)
  .add(EmailApi)
  .add(SessionsApi)
  .add(AccountsApi)
  .add(AccountApi)
{}

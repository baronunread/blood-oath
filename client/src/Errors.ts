import { Schema } from "effect"

const fields = { message: Schema.String }

/** The request body, or where it asked to be sent afterwards, was refused. */
export class InvalidRequest extends Schema.TaggedError<InvalidRequest>()("InvalidRequest", fields, { httpApiStatus: 400 }) {}

/** The password is shorter than 8 or longer than 128 characters. */
export class WeakPassword extends Schema.TaggedError<WeakPassword>()("WeakPassword", fields, { httpApiStatus: 400 }) {}

/** The link is unknown, expired or already used. */
export class InvalidToken extends Schema.TaggedError<InvalidToken>()("InvalidToken", fields, { httpApiStatus: 400 }) {}

/** No second step is open: it ran out, was used, or took too many wrong answers. Sign in again. */
export class InvalidState extends Schema.TaggedError<InvalidState>()("InvalidState", fields, { httpApiStatus: 400 }) {}

/** The answer to a second step is wrong or already used. */
export class InvalidAnswer extends Schema.TaggedError<InvalidAnswer>()("InvalidAnswer", fields, { httpApiStatus: 401 }) {}

/** Wrong address or password. The server never says which. */
export class InvalidCredentials extends Schema.TaggedError<InvalidCredentials>()("InvalidCredentials", fields, { httpApiStatus: 401 }) {}

/** Nobody is signed in. */
export class Unauthorized extends Schema.TaggedError<Unauthorized>()("Unauthorized", fields, { httpApiStatus: 401 }) {}

/** The request came from another website. */
export class OriginNotAllowed extends Schema.TaggedError<OriginNotAllowed>()("OriginNotAllowed", fields, { httpApiStatus: 403 }) {}

/** This action needs a recent sign-in: from the last 15 minutes, unless the app chose another time. */
export class FreshSignInRequired extends Schema.TaggedError<FreshSignInRequired>()("FreshSignInRequired", fields, { httpApiStatus: 403 }) {}

/** This action needs a recent second step: from the last 15 minutes, unless the app chose another time. */
export class SecondStepRequired extends Schema.TaggedError<SecondStepRequired>()("SecondStepRequired", fields, { httpApiStatus: 403 }) {}

/** The app has blocked this account. Only a right password, GitHub account or passkey is told so. */
export class Blocked extends Schema.TaggedError<Blocked>()("Blocked", fields, { httpApiStatus: 403 }) {}

/** The app or one of its packages refused. */
export class NotAllowed extends Schema.TaggedError<NotAllowed>()("NotAllowed", fields, { httpApiStatus: 403 }) {}

export class SessionNotFound extends Schema.TaggedError<SessionNotFound>()("SessionNotFound", fields, { httpApiStatus: 404 }) {}

export class AccountNotFound extends Schema.TaggedError<AccountNotFound>()("AccountNotFound", fields, { httpApiStatus: 404 }) {}

export class EmailTaken extends Schema.TaggedError<EmailTaken>()("EmailTaken", fields, { httpApiStatus: 409 }) {}

/** The account signs in with GitHub alone. A reset link sets a password. */
export class NoPassword extends Schema.TaggedError<NoPassword>()("NoPassword", fields, { httpApiStatus: 409 }) {}

/** Removing this would leave the person with no way to sign in. */
export class LastSignInMethod extends Schema.TaggedError<LastSignInMethod>()("LastSignInMethod", fields, { httpApiStatus: 409 }) {}

export class RateLimited extends Schema.TaggedError<RateLimited>()(
  "RateLimited",
  { ...fields, retryAfterSeconds: Schema.Int },
  { httpApiStatus: 429 },
) {}

export class ServerError extends Schema.TaggedError<ServerError>()("ServerError", fields, { httpApiStatus: 500 }) {}

export class GithubNotConfigured extends Schema.TaggedError<GithubNotConfigured>()("GithubNotConfigured", fields, { httpApiStatus: 503 }) {}

/** No usable answer: offline, blocked, or a reply that does not follow the contract. */
export class RequestFailed extends Schema.TaggedError<RequestFailed>()("RequestFailed", { cause: Schema.Defect() }) {}

/** Why GitHub sign-in sent the person back without signing them in: the `error` in the address. */
export const GithubFailure = Schema.Literals([
  "InvalidRequest",
  "InvalidState",
  "Unauthorized",
  "EmailTaken",
  "AccountTaken",
  "GithubEmailUnverified",
  "GithubEmailMismatch",
  "Blocked",
  "NotAllowed",
  "GithubError",
  "GithubNotConfigured",
  "RateLimited",
  "ServerError",
])
export type GithubFailure = typeof GithubFailure.Type

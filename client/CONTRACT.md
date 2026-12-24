# blood-oath client wire contract (version 0)

This is the HTTP contract for the browser client in this folder. The server does not exist yet. The server must follow this document so the client in `src/` works unchanged.

Routes are relative to `basePath`, whose default is `/api/auth`. The examples use the default.

## Conventions

- Every response body is JSON (`content-type: application/json`), except `GET /callback/github`, which always answers `302` with `Location` and `Set-Cookie`.
- A successful route returns a JSON object with status `200`, except `GET /callback/github` (`302`). The client rejects any other success body it does not recognize.
- Error responses use a non-2xx status and this body:

```json
{ "error": { "code": "invalid_credentials", "message": "Wrong email or password" } }
```

- `code` must be one of the server codes in the table below. `message` is plain text for developers and must never contain tokens, passwords, hashes or full links.
- The client maps an error envelope whose `code` is not in the list to `unknown`. A non-JSON reply, a missing or malformed error envelope, or a success body whose fields do not match the shapes below becomes `invalid_response` with the HTTP status.
- A rejected `fetch` (offline, DNS failure, blocked) becomes `network_error` with status `0`.
- Unknown extra fields in a response object are ignored. Listed fields are required with the listed types.
- All times are Unix epoch milliseconds as JSON numbers.
- POST request bodies are JSON objects. Malformed JSON, a non-object body, a missing required field or a field with the wrong type returns `400 invalid_request`. Unknown extra fields in a request body are ignored. A request body larger than 16384 bytes returns `400 invalid_request`.
- Passwords are 8 to 128 characters inclusive. The server checks length before hashing. New or changed passwords outside the range return `400 weak_password`.
- Link tokens and session tokens are 256-bit random values encoded as base64url. The server stores only their SHA-256. Link tokens are single-use and are removed atomically (`DELETE ... RETURNING`) so two concurrent uses cannot both succeed.

## Error codes

| Code | Status | Meaning |
|---|---|---|
| `invalid_request` | 400 | Malformed JSON, wrong fields, disallowed `redirectTo`, missing GitHub code/state |
| `weak_password` | 400 | Password outside 8 to 128 characters |
| `invalid_token` | 400 | Confirm or reset token unknown, expired, already used, or of the wrong kind |
| `invalid_state` | 400 | GitHub OAuth state unknown, expired, already used, or does not match the state cookie |
| `invalid_credentials` | 401 | Wrong email or password; also wrong password on confirm or password change |
| `unauthorized` | 401 | No valid session cookie, or a link callback whose user is no longer signed in |
| `origin_not_allowed` | 403 | Failed the Origin, Content-Type or Sec-Fetch-Site check on a POST |
| `fresh_sign_in_required` | 403 | Session is valid but `session.signedInAt` is older than 15 minutes |
| `session_not_found` | 404 | Session id does not exist for this user, including already revoked ids |
| `account_not_found` | 404 | The user has no account for that provider |
| `email_taken` | 409 | GitHub sign-in found an existing user with the same email; confirm found the email already registered |
| `account_taken` | 409 | GitHub account is already linked to a different user |
| `github_email_unverified` | 409 | GitHub sign-in needs a primary verified email and GitHub did not provide one |
| `last_sign_in_method` | 409 | Unlink would remove the user's last sign-in method |
| `rate_limited` | 429 | Too many attempts for this address, user or IP key |
| `internal_error` | 500 | Unexpected server fault; details stay in server logs |
| `github_error` | 502 | GitHub token or profile request failed, or GitHub denied the callback |
| `github_not_configured` | 503 | GitHub sign-in is not configured on this server |
| `network_error` | 0 | Client only: `fetch` failed or is unavailable |
| `invalid_response` | HTTP status | Client only: non-JSON or malformed reply |
| `unknown` | any | Client only: server used an error code this client does not know |

## Shapes

```json
// User
{
  "id": "string",
  "email": "string",
  "name": "string or null",
  "image": "string or null",
  "createdAt": 0,
  "updatedAt": 0
}
```

```json
// Session
{
  "id": "string (the session id, safe to show in a list)",
  "userId": "string",
  "createdAt": 0,
  "signedInAt": 0,
  "lastSeenAt": 0,
  "idleExpiresAt": 0,
  "expiresAt": 0,
  "userAgent": "string or null"
}
```

`SessionInfo` is a `Session` plus `"current": true | false`.

```json
// Account
{
  "id": "string",
  "provider": "password or github",
  "createdAt": 0,
  "updatedAt": 0
}
```

The server never sends `token_hash`, `credential_version`, password hashes, GitHub subjects, OAuth tokens, or state values.

## Cookie rule

- **Session cookie name:** `__Host-blood_oath_session` when the configured origin is HTTPS. When the configured origin is `http://localhost` or `http://localhost:<port>`, the name is `blood_oath_session` without the `__Host-` prefix and without `Secure`. Any other plain-HTTP origin is refused by server configuration.
- **Session cookie attributes:** `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`. HTTPS cookies use `Secure` and the `__Host-` name. `Max-Age=2592000` (30 days) when issued. The value is the random session token; the database stores only its SHA-256.
- **Session cookie lifecycle:** set by `POST /sign-up/confirm`, `POST /sign-in/email`, and the sign-in branch of `GET /callback/github`. Cleared with `Max-Age=0` (same name, path and attributes) by `POST /sign-out`, `POST /password/reset`, and `POST /sessions/revoke` when the revoked session is the current one. No other route clears the session cookie. The idle limit of 7 days and the absolute limit of 30 days are enforced on the server at every read; the cookie alone is never trusted as session state.
- **OAuth state cookie:** `__Host-blood_oath_oauth` on HTTPS or `blood_oath_oauth` on localhost, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS, `Max-Age=600`. Its value is an opaque random handle of a `github` challenge in `oath_challenges`; the challenge holds the GitHub `state`, PKCE verifier, flow kind (`sign_in` or `link`), optional user id for `link`, and the validated `redirectTo`. It is set by `POST /sign-in/github` and `POST /accounts/link/github`, checked and cleared by `GET /callback/github`.
- The browser client never reads cookies and never writes tokens to JavaScript storage, the URL, or cookies. Session state comes only from JSON responses.
- E-mail links put the token in the fragment: `#token=<token>`. `readLinkToken()` reads and removes that fragment parameter with `history.replaceState`. The full link never reaches server logs.

## Origin and Content-Type rule (every POST route)

Every POST route below runs these checks first, before parsing the body or reading the session cookie:

1. `Content-Type` media type must be `application/json` (parameters such as `; charset=utf-8` are allowed). A missing or different Content-Type returns `403 origin_not_allowed`.
2. The `Origin` header must exactly match the configured `origin` (scheme, host and port; `null` is refused). The first version serves one origin only. A missing or different Origin returns `403 origin_not_allowed`.
3. If `Sec-Fetch-Site` is present it must be `same-origin`. Any other value (`cross-site`, `same-site`, `none`) returns `403 origin_not_allowed`.

The rejection body is the standard error envelope with status `403`. The server sends no CORS headers and does not answer `OPTIONS`. GET routes do not take state-changing actions and skip this check. `GET /callback/github` is a top-level navigation from GitHub and relies on the OAuth state cookie and the single-use challenge instead.

## Freshness

A session is fresh when `session.signedInAt` is within 15 minutes (900000 ms) of the server clock. `POST /password/change`, `POST /accounts/link/github` and `POST /accounts/unlink` require a valid session and a fresh one; otherwise they return `401 unauthorized` or `403 fresh_sign_in_required`. Other authenticated routes accept any valid, unexpired session.

## Routes

### POST `/sign-up/email`

Request body:

```json
{ "email": "string", "password": "string", "name": "string (optional)" }
```

Success: `200`

```json
{ "status": "verification_sent" }
```

- The answer is identical in status, body and similar timing whether the address is new or already registered.
- For a new address: create a `sign_up` challenge (expires in 30 minutes) holding the normalized email, the password hash and the optional name. Queue a mail whose link goes to the app's confirm page with `#token=<token>` in the fragment.
- For an already registered address: queue a mail to it saying an account already exists. Never create or modify a user.

Errors: `400 invalid_request`, `400 weak_password`, `403 origin_not_allowed`, `429 rate_limited`, `500 internal_error`.

### POST `/sign-up/confirm`

Request body:

```json
{ "token": "string", "password": "string" }
```

Success: `200` plus `Set-Cookie` session cookie

```json
{ "user": {}, "session": {} }
```

- Read the `sign_up` challenge by token hash without taking it. Unknown, expired, used or wrong-kind token: `400 invalid_token`.
- Check password length before hashing (`400 weak_password`). Verify the supplied password against the hash stored with the challenge (`401 invalid_credentials` on mismatch; the challenge stays, so the person can retry). Wrong passwords are counted per challenge, and the challenge is deleted after 10.
- In one transaction, take the challenge (`DELETE ... RETURNING`; no row means `400 invalid_token`), then create the user, the `password` account and a new session. If the email was confirmed by a competing request in the meantime: `409 email_taken`.
- The session has a new random token; the client learns only the session id and fields in `Session`.

Errors: `400 invalid_request`, `400 weak_password`, `400 invalid_token`, `401 invalid_credentials`, `403 origin_not_allowed`, `409 email_taken`, `429 rate_limited`, `500 internal_error`.

### POST `/sign-in/email`

Request body:

```json
{ "email": "string", "password": "string" }
```

Success: `200` plus `Set-Cookie` session cookie

```json
{ "user": {}, "session": {} }
```

- Unknown email and wrong password give the same `401 invalid_credentials` body and status, with a dummy password hash computed for unknown addresses so timing is similar.
- Every success creates a new session row and token. No tokens are reused.

Errors: `400 invalid_request`, `401 invalid_credentials`, `403 origin_not_allowed`, `429 rate_limited`, `500 internal_error`.

### POST `/sign-out`

Request body: `{}`

Success: `200` plus a cookie-clearing `Set-Cookie`

```json
{ "ok": true }
```

- If a valid session cookie is present, revoke that session atomically. If it is absent or invalid, still return `200 { "ok": true }` and clear the cookie.
- Never touches other sessions.

Errors: `400 invalid_request`, `403 origin_not_allowed`, `500 internal_error`.

### GET `/session`

Request body: none

Success: `200`

```json
{ "user": {}, "session": {} }
```

- Reads the session cookie, hashes it, and checks the session exists, is not idle-expired, is not past its absolute expiry, and its `credential_version` matches the user's. It updates `lastSeenAt` and `idleExpiresAt` (sliding 7 days, capped by `expiresAt`).
- No valid session: `401 unauthorized` with the standard error envelope. The client treats this as `signed-out` with `error: null`.

Errors: `401 unauthorized`, `500 internal_error`.

### POST `/password/forgot`

Request body:

```json
{ "email": "string" }
```

Success: `200`

```json
{ "ok": true }
```

- Always the same status, body and similar timing whether the address exists or not.
- If the user exists: create a `reset` challenge (expires in 30 minutes) and queue a mail whose link goes to the app's reset page with `#token=<token>` in the fragment. Mail is queued, never sent during the request. Existing sessions are not touched until reset completes.

Errors: `400 invalid_request`, `403 origin_not_allowed`, `429 rate_limited`, `500 internal_error`.

### POST `/password/reset`

Request body:

```json
{ "token": "string", "password": "string" }
```

Success: `200` plus a cookie-clearing `Set-Cookie`

```json
{ "ok": true }
```

- Check password length first (`400 weak_password`).
- Atomically take the `reset` challenge by token hash (`400 invalid_token` for unknown, expired, used or wrong kind; two concurrent uses produce one success and one `invalid_token`).
- Update the password hash, increment the user's `credential_version`, end all sessions of that user, and invalidate other outstanding challenges for that user. Does not sign the user in.

Errors: `400 invalid_request`, `400 weak_password`, `400 invalid_token`, `403 origin_not_allowed`, `429 rate_limited`, `500 internal_error`.

### POST `/password/change`

Request body:

```json
{ "currentPassword": "string", "newPassword": "string" }
```

Auth: valid session and fresh sign-in.

Success: `200` (existing session cookie stays valid, no new cookie required)

```json
{ "user": {}, "session": {} }
```

- `newPassword` must be 8 to 128 characters (`400 weak_password`), checked before hashing. `currentPassword` is verified against the stored password hash (`401 invalid_credentials` on mismatch).
- On success: store the new hash, increment `credential_version`, update the current session row to the new `credential_version`, end all other sessions and invalidate outstanding challenges. The returned `session` is the current session after the update; the returned `user` reflects the update.
- Two concurrent changes: only one currentPassword check can match the updated hash; the other returns `401 invalid_credentials`.

Errors: `400 invalid_request`, `400 weak_password`, `401 unauthorized`, `401 invalid_credentials`, `403 origin_not_allowed`, `403 fresh_sign_in_required`, `429 rate_limited`, `500 internal_error`.

### GET `/sessions`

Auth: valid session.

Success: `200`

```json
{ "sessions": [ { "id": "string", "userId": "string", "createdAt": 0, "signedInAt": 0, "lastSeenAt": 0, "idleExpiresAt": 0, "expiresAt": 0, "userAgent": "string or null", "current": true } ] }
```

- Lists the user's active sessions only. The current session is included with `current: true`; all others have `current: false`. Order is not significant. Never includes tokens or hashes.

Errors: `401 unauthorized`, `500 internal_error`.

### POST `/sessions/revoke`

Request body:

```json
{ "sessionId": "string" }
```

Auth: valid session.

Success: `200` plus a cookie-clearing `Set-Cookie` when `sessionId` is the current session

```json
{ "ok": true }
```

- Ends the named session if it belongs to the signed-in user. Unknown id, another user's session, or an already revoked id all return the same `404 session_not_found`.
- Revoking the current session ends it and clears the cookie; other sessions remain.

Errors: `400 invalid_request`, `401 unauthorized`, `403 origin_not_allowed`, `404 session_not_found`, `500 internal_error`.

### POST `/sessions/revoke-others`

Request body: `{}`

Auth: valid session.

Success: `200`

```json
{ "revoked": 2 }
```

- Ends every session of the user except the current one. `revoked` is the number of sessions ended (0 when there are no others).

Errors: `400 invalid_request`, `401 unauthorized`, `403 origin_not_allowed`, `500 internal_error`.

### GET `/accounts`

Auth: valid session.

Success: `200`

```json
{ "accounts": [ { "id": "string", "provider": "password", "createdAt": 0, "updatedAt": 0 }, { "id": "string", "provider": "github", "createdAt": 0, "updatedAt": 0 } ] }
```

- Lists the user's sign-in methods. Does not include password hashes, GitHub numeric ids, or OAuth tokens.

Errors: `401 unauthorized`, `500 internal_error`.

### POST `/sign-in/github`

Request body:

```json
{ "redirectTo": "string (optional, default /)" }
```

Success: `200` plus OAuth state cookie `Set-Cookie`

```json
{ "url": "https://github.com/login/oauth/authorize?..." }
```

- `redirectTo` must be a local path starting with a single `/` (no `//` prefix, no backslash, no control characters, percent-encoded forms of these are refused too). Anything else, absolute URLs included: `400 invalid_request`.
- Creates a `github` challenge with kind `sign_in` (expires in 10 minutes), holding `state`, the PKCE verifier and `redirectTo`, and sets the OAuth state cookie bound to that challenge. `url` is the GitHub authorization URL with the exact callback `<origin><basePath>/callback/github`, the state and the S256 PKCE challenge.
- When GitHub is not configured: `503 github_not_configured`.

Errors: `400 invalid_request`, `403 origin_not_allowed`, `429 rate_limited`, `500 internal_error`, `503 github_not_configured`.

### POST `/accounts/link/github`

Request body:

```json
{ "redirectTo": "string (optional, default /)" }
```

Auth: valid session and fresh sign-in.

Success: `200` plus OAuth state cookie `Set-Cookie`

```json
{ "url": "https://github.com/login/oauth/authorize?..." }
```

- Same `redirectTo`, challenge and URL rules as `POST /sign-in/github`, with kind `link` and the current user id stored in the challenge.

Errors: `400 invalid_request`, `401 unauthorized`, `403 origin_not_allowed`, `403 fresh_sign_in_required`, `429 rate_limited`, `500 internal_error`, `503 github_not_configured`.

### POST `/accounts/unlink`

Request body:

```json
{ "provider": "password or github" }
```

Auth: valid session and fresh sign-in.

Success: `200`

```json
{ "ok": true }
```

- Removes the named account row from the signed-in user. If the user has no such account: `404 account_not_found`.
- If removing it would leave the user with no sign-in method: `409 last_sign_in_method`. The count and delete are one atomic transaction so two concurrent unlinks cannot leave zero methods.
- Unlinking `github` does not affect sessions. Unlinking `password` does not affect sessions.

Errors: `400 invalid_request`, `401 unauthorized`, `403 origin_not_allowed`, `403 fresh_sign_in_required`, `404 account_not_found`, `409 last_sign_in_method`, `500 internal_error`.

### GET `/callback/github`

Not called by JavaScript. This is the browser's top-level navigation target from GitHub (`redirect_uri`).

Query parameters from GitHub: `code` and `state`, or `error` (and optional `error_description`) when the person declines. Also requires the OAuth state cookie.

Success: `302` with `Location: <validated redirectTo>` and `Set-Cookie` clearing the OAuth state cookie. The sign-in branch also sets the session cookie.

This is a page the person sees, so failures redirect too: `302` to the configured `error_path` (default `/`) with `?error=<code>`, clearing the OAuth state cookie. The statuses below name the error, they are not sent. An error is never sent to the `redirectTo` of a challenge that failed its checks.

Behavior:

1. Atomically take the `github` challenge matching the state cookie handle and the `state` query value (10 minute expiry, single use). Missing, expired, used or mismatched state: `400 invalid_state`. Missing `code`/`state` or a GitHub `error` query: `400 invalid_request`.
2. Exchange the code with GitHub using the stored PKCE verifier and the exact callback URL, without following redirects, then read the numeric GitHub user id and the primary verified email. GitHub failure or network error: `502 github_error`. Not configured: `503 github_not_configured`.
3. `sign_in` challenge:
   - If a `github` account with that numeric id exists, create a session for its user, set the session cookie, and redirect.
   - Otherwise require a primary verified email (`409 github_email_unverified` if absent). If a user with that email already exists, refuse with `409 email_taken`; the person must sign in first and link. Never link by email automatically.
   - Otherwise create the user (email, optional name and image), the `github` account and a session in one transaction, set the session cookie, and redirect.
4. `link` challenge: the current session must exist and its user id must equal the challenge's user id (`401 unauthorized` otherwise). If the numeric id is already linked to this user, succeed with no change. If it is linked to a different user: `409 account_taken`. Otherwise add the `github` account to the current user and redirect. The current session stays valid and no session cookie is required.

Errors: `400 invalid_request`, `400 invalid_state`, `401 unauthorized`, `409 email_taken`, `409 github_email_unverified`, `409 account_taken`, `429 rate_limited`, `500 internal_error`, `502 github_error`, `503 github_not_configured`.

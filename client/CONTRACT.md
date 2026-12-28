# blood-oath client wire contract (version 0)

This is what the server does. `src/Api.ts` defines every route, body and error as Effect schemas and wins if the two ever disagree. This page adds the rules a schema can't express. `oath.http` implements it, and `checks/http_tests.blood` tests it.

Routes are relative to `basePath`, whose default is `/api/auth`. The examples use the default.

## Conventions

- Response bodies are JSON (`content-type: application/json`). Success is `200`, or `204` with no body where a route says so. `GET /callback/github` always answers `302` with `Location` and `Set-Cookie`.
- Error responses use a non-2xx status and this body:

```json
{ "_tag": "InvalidCredentials", "message": "Wrong e-mail or password" }
```

- `_tag` must be one of the names in the table below. `message` is plain text for developers and must never contain tokens, passwords, hashes or full links. `RateLimited` also has `retryAfterSeconds`, a whole number.
- The client turns everything else into `RequestFailed`: no connection, a reply that is not JSON, or one that does not match the schema.
- Unknown extra fields in a response object are ignored. Listed fields are required with the listed types.
- All times are Unix epoch milliseconds as JSON numbers.
- POST request bodies are JSON objects. Malformed JSON, a non-object body, a missing required field or a field with the wrong type returns `400 InvalidRequest`. Unknown extra fields in a request body are ignored. A request body larger than 16384 bytes returns `413` without a JSON body. When too many requests wait for a thread, the answer is `503` without a JSON body. The client reports both as `RequestFailed`.
- Passwords are 8 to 128 characters inclusive, and an app can ask for more than 8 in new ones (`oath.Config.shortest_password`). The server checks length before hashing. New or changed passwords outside the range return `400 WeakPassword`. Signing in accepts older, shorter ones down to 8.
- Link tokens and session tokens are 256-bit random values encoded as base64url. The server stores only their SHA-256. Link tokens are single-use and are removed atomically (`DELETE ... RETURNING`) so two concurrent uses cannot both succeed.

## Error codes

| `_tag` | Status | Meaning |
|---|---|---|
| `InvalidRequest` | 400 | Malformed JSON, wrong fields, disallowed `redirectTo`, missing GitHub code/state |
| `WeakPassword` | 400 | Password shorter than 8 characters, or than the app asks of new ones, or longer than 128 |
| `InvalidToken` | 400 | Confirm, reset or new-address token unknown, expired, already used, of the wrong kind, or for another user than the one signed in |
| `InvalidState` | 400 | GitHub OAuth state unknown, expired, already used, or does not match the state cookie. Also: no open second step for the step cookie |
| `InvalidCredentials` | 401 | Wrong email or password; also wrong password on confirm, password change or address change |
| `InvalidAnswer` | 401 | The answer to a second step is wrong or used |
| `Unauthorized` | 401 | No valid session cookie, or a link callback whose user is no longer signed in |
| `OriginNotAllowed` | 403 | Failed the Origin, Content-Type or Sec-Fetch-Site check on a POST |
| `FreshSignInRequired` | 403 | Session is valid but `session.signedInAt` is older than 15 minutes |
| `SecondStepRequired` | 403 | The user has a second step and `session.secondStepAt` is null or older than 15 minutes |
| `Blocked` | 403 | The app has blocked this user. Only after the right password, GitHub account or passkey; anybody else gets `InvalidCredentials` |
| `NotAllowed` | 403 | The app's `oath.Hooks`, or a package, refused |
| `SessionNotFound` | 404 | Session id does not exist for this user, including already revoked ids |
| `AccountNotFound` | 404 | The user has no account for that provider |
| `EmailTaken` | 409 | GitHub sign-in found an existing user with the same email; confirm, or confirming a new address, found the email already registered |
| `AccountTaken` | 409 | The GitHub account belongs to a different user, or this user already has another GitHub account |
| `GithubEmailUnverified` | 409 | Signing up with GitHub or adding it needs a primary verified email and GitHub did not provide one |
| `GithubEmailMismatch` | 409 | The GitHub account being added has another primary verified email than the user |
| `NoPassword` | 409 | Changing the address takes a password, and the account only has GitHub. A reset link sets one |
| `LastSignInMethod` | 409 | Unlink would remove the user's last sign-in method |
| `RateLimited` | 429 | Too many attempts for this e-mail address or browser, too many requests from this client address (any POST, and the GitHub callback), or too many passwords being hashed at once |
| `ServerError` | 500 | Unexpected server fault; details stay in server logs |
| `GithubError` | 502 | GitHub refused the code, or a request to it failed |
| `GithubNotConfigured` | 503 | GitHub sign-in is not configured on this server |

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
  "secondStepAt": "number or null",
  "userAgent": "string or null"
}
```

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

- **Session cookie name:** `__Host-blood_oath_session` when the configured addresses are HTTPS. When they are `http://localhost` or `http://localhost:<port>`, the name is `blood_oath_session` without the `__Host-` prefix and without `Secure`. Any other plain-HTTP address is refused by server configuration, and so is a mix of the two.
- **Session cookie attributes:** `HttpOnly`, `SameSite=Lax`, `Path=/`, no `Domain`. HTTPS cookies use `Secure` and the `__Host-` name. `Max-Age` is `oath.Config.session_ms` in seconds, `2592000` (30 days) by default, when issued. The value is the random session token; the database stores only its SHA-256.
- **Session cookie lifecycle:** set by `POST /sign-up/confirm`, `POST /sign-in/email`, `POST /second-step`, `POST /password/change`, `POST /email/confirm`, and the sign-in branch of `GET /callback/github`. Neither sign-in sets it while a [second step](#second-step) is open. Cleared with `Max-Age=0` (same name, path and attributes) by `POST /sign-out`, `POST /password/reset`, `POST /account/delete`, and `POST /sessions/revoke` when the revoked session is the current one. No other route clears the session cookie. The idle limit (`idle_ms`, 7 days by default) and the absolute limit (`session_ms`, 30 days by default) are enforced on the server at every read; the cookie alone is never trusted as session state.
- **OAuth state cookie:** `__Host-blood_oath_oauth` on HTTPS or `blood_oath_oauth` on localhost, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` on HTTPS, `Max-Age=600`. Its value is an opaque random handle of a `github` challenge in `oath_challenges`; the challenge holds the hash of the GitHub `state`, the PKCE verifier, the user id when GitHub is being added to an account, and the validated `redirectTo`. It is set by `POST /sign-in/github` and `POST /accounts/link/github`, checked and cleared by `GET /callback/github`.
- **Browser cookie:** `__Host-blood_oath_browser` on HTTPS or `blood_oath_browser` on localhost, same attributes, `Max-Age=15552000` (180 days). Set by `POST /sign-up/confirm`, `POST /sign-in/email` (not while a second step is open), `POST /second-step`, `POST /password/change` and `POST /password/reset`, and never cleared. A change or reset makes all earlier values worthless. It opens nothing. It means this browser has proved that it belongs to the user, so its attempts at that user's password and reset letters are counted apart from everybody else's. The database stores only its SHA-256.
- **Step cookie:** `__Host-blood_oath_step` on HTTPS or `blood_oath_step` on localhost, same attributes, `Max-Age=300`. The handle of an open second step, which is not a session. Set by `POST /sign-in/email` and `GET /callback/github`, cleared by a successful `POST /second-step`.
- The browser client never reads cookies and never writes tokens to JavaScript storage, the URL, or cookies. Session state comes only from JSON responses.
- E-mail links put the token in the fragment: `#token=<token>`. `readLinkToken()` reads and removes that fragment parameter with `history.replaceState`. The full link never reaches server logs. The links are for the pages `confirm_path` (default `/confirm`), `reset_path` (default `/reset`) and `new_email_path` (default `/new-email`) of `oath.Config`.

## Origin and Content-Type rule (every POST route)

Every POST route below runs these checks first, before parsing the body or reading the session cookie:

1. `Content-Type` media type must be `application/json` (parameters such as `; charset=utf-8` are allowed). A missing or different Content-Type returns `403 OriginNotAllowed`.
2. The `Origin` header must exactly match the configured `origin`, or one of the addresses in `also` (scheme, host and port; `null` is refused). A missing or different Origin returns `403 OriginNotAllowed`.
3. If `Sec-Fetch-Site` is present it must be `same-origin`. Any other value (`cross-site`, `same-site`, `none`) returns `403 OriginNotAllowed`.

The rejection body is the standard error body with status `403`. The server sends no CORS headers and does not answer `OPTIONS`. GET routes do not take state-changing actions and skip this check. `GET /callback/github` is a top-level navigation from GitHub and relies on the OAuth state cookie and the single-use challenge instead.

## Several addresses

`oath.Config.also` lists more addresses of the app. What a person does on one of them leads back to it:

- The links in the letters of `POST /sign-up/email`, `POST /password/forgot` and `POST /email/change` go to the address in the request's `Origin`.
- `POST /sign-in/github` and `POST /accounts/link/github` use `<Origin><basePath>/callback/github` as the callback, and keep it in the challenge. The return from GitHub has no `Origin`.
- `Host` is never read. An address that isn't listed is never linked to.
- All addresses are `https://`, or all are `http://localhost`: the cookies have one name for all of them, and the `__Host-` name needs HTTPS. The server refuses a mix at its start.
- Cookies belong to one address, so each has its own session.

## Freshness

A session is fresh when `session.signedInAt` is within 15 minutes (900000 ms) of the server clock. This time, the 30 days and 7 days of a session and the 30 minutes of a mailed link are defaults: an app sets others with `recent_ms`, `session_ms`, `idle_ms` and `link_ms` in `oath.Config`. `POST /password/change`, `POST /email/change`, `POST /accounts/link/github`, `POST /accounts/unlink` and `POST /account/delete` require a valid session and a fresh one; otherwise they return `401 Unauthorized` or `403 FreshSignInRequired`. Other authenticated routes accept any valid, unexpired session.

When the user has a second step, those five also require `session.secondStepAt` to be within 15 minutes, and return `403 SecondStepRequired` otherwise. `POST /second-step/again` sets it anew.

## Second step

For apps that provide an `oath.SecondStep`. When the user has set one up, the password or GitHub opens no session. It opens a step: a challenge bound to the user's `credential_version`, which lasts 5 minutes, takes 5 wrong answers and is used once. A password change or reset ends it, and so does a new address. The answer is checked, and its code used up, in the transaction that makes the session. See `proofs/second_step.blood`.

Answers are also counted like passwords, 5 free and then growing waits, for the user: a browser that has passed a second step since the last password change counts for itself. Only someone who passed the first step can add to the count. `POST /second-step/again` has a count apart.

## Routes of other packages

A package adds its routes under the same `basePath` through `oath.http.Routes`. Its routes are GET or POST. The conventions above, the error body, `cache-control: no-store` and the Origin and Content-Type rule below hold for them too. All of them, GETs included, count against the limit for each client address. A package can mark a POST as one for programs: then a request without `Origin` is let through if it carries none of our cookies. A package can answer with any `_tag` of the table above, or with one of its own.

## Routes

### POST `/sign-up/email`

Request body:

```json
{ "email": "string", "password": "string", "name": "string (optional)" }
```

Success: `204`

- The answer is identical in status, body and similar timing whether the address is new or already registered.
- The app is asked first (`may_sign_up`). Its refusal is `403 NotAllowed`, for known and unknown addresses alike, and nothing is stored or sent.
- For a new address: create a `sign_up` challenge (expires in 30 minutes) holding the normalized email, the password hash and the optional name. Queue a mail whose link goes to the confirm page on the address in `Origin`, with `#token=<token>` in the fragment.
- For an already registered address: queue a mail to it saying an account already exists. Never create or modify a user.

Errors: `400 InvalidRequest`, `400 WeakPassword`, `403 OriginNotAllowed`, `403 NotAllowed`, `429 RateLimited`, `500 ServerError`.

### POST `/sign-up/confirm`

Request body:

```json
{ "token": "string", "password": "string" }
```

Success: `200` plus `Set-Cookie` session cookie

```json
{ "user": {}, "session": {} }
```

- Check password length first (`400 WeakPassword`).
- Read the `sign_up` challenge by token hash without taking it. Unknown, expired, used or wrong-kind token: `400 InvalidToken`.
- Verify the supplied password against the hash stored with the challenge (`401 InvalidCredentials` on mismatch; the challenge stays, so the person can retry). Attempts are counted per challenge, and it stops working after 10.
- In one transaction, take the challenge (`DELETE ... RETURNING`; no row means `400 InvalidToken`), then create the user, the `password` account and a new session. If the email was confirmed by a competing request in the meantime: `409 EmailTaken`.
- The session has a new random token; the client learns only the session id and fields in `Session`.
- The app can refuse here too (`403 NotAllowed`). No user is made, and the link keeps working.

Errors: `400 InvalidRequest`, `400 WeakPassword`, `400 InvalidToken`, `401 InvalidCredentials`, `403 OriginNotAllowed`, `403 NotAllowed`, `409 EmailTaken`, `429 RateLimited`, `500 ServerError`.

### POST `/sign-in/email`

Request body:

```json
{ "email": "string", "password": "string" }
```

Success: `200` plus `Set-Cookie` session cookie

```json
{ "user": {}, "session": {} }
```

When the user has a second step: `202` plus `Set-Cookie` step cookie, and no other cookie

```json
{ "secondStep": { "kinds": ["code", "recovery"] } }
```

- Unknown email and wrong password give the same `401 InvalidCredentials` body and status, with a dummy password hash computed for unknown addresses so timing is similar.
- Every success creates a new session row and token. No tokens are reused.
- The session is stamped with the `credential_version` read together with the password hash, not the one current when the row is written. Otherwise a password change between the two leaves the old password signed in. See `proofs/password.blood`.

- A user the app has blocked: `403 Blocked`, only after the right password.

Errors: `400 InvalidRequest`, `401 InvalidCredentials`, `403 OriginNotAllowed`, `403 Blocked`, `429 RateLimited`, `500 ServerError`.

### GET `/second-step`

Auth: step cookie.

Success: `200`

```json
{ "kinds": ["code"], "redirectTo": "string or null" }
```

- `redirectTo` is where a sign-in with GitHub was headed, and `null` after a password.

Errors: `400 InvalidState`, `500 ServerError`.

### POST `/second-step`

Request body:

```json
{ "kind": "code, recovery or passkey", "answer": "string" }
```

Auth: step cookie.

Success: `200` plus `Set-Cookie` clearing the step cookie, then the session cookie and the browser cookie

```json
{ "user": {}, "session": {} }
```

- `answer` is what the person typed, or for a passkey the browser's answer as JSON.
- A wrong or used answer is `401 InvalidAnswer`. After 5 of them, after 5 minutes, after a success, or when the password has changed: `400 InvalidState`.

Errors: `400 InvalidRequest`, `400 InvalidState`, `401 InvalidAnswer`, `403 OriginNotAllowed`, `429 RateLimited`, `500 ServerError`.

### POST `/second-step/again`

Request body: as for `POST /second-step`

Auth: valid session.

Success: `200`, with `session.secondStepAt` set to now

```json
{ "user": {}, "session": {} }
```

Errors: `400 InvalidRequest`, `401 Unauthorized`, `401 InvalidAnswer`, `403 OriginNotAllowed`, `429 RateLimited`, `500 ServerError`.

### POST `/sign-out`

Request body: `{}`

Success: `204` plus a cookie-clearing `Set-Cookie`

- If a valid session cookie is present, revoke that session atomically. If it is absent or invalid, still return `204` and clear the cookie.
- Never touches other sessions.

Errors: `400 InvalidRequest`, `403 OriginNotAllowed`, `500 ServerError`.

### GET `/session`

Request body: none

Success: `200`

```json
{ "user": {}, "session": {} }
```

- Reads the session cookie, hashes it, and checks the session exists, is not idle-expired, is not past its absolute expiry, and its `credential_version` matches the user's. It updates `lastSeenAt` and `idleExpiresAt` (sliding, 7 days by default, capped by `expiresAt`) at most once a minute.
- No valid session: `401 Unauthorized` with the standard error body. The client treats this as `signed-out` with `error: null`.

Errors: `401 Unauthorized`, `500 ServerError`.

### POST `/password/forgot`

Request body:

```json
{ "email": "string" }
```

Success: `204`

- Always the same status, body and similar timing whether the address exists or not.
- If the user exists: create a `reset` challenge (expires in 30 minutes) and queue a mail whose link goes to the reset page on the address in `Origin`, with `#token=<token>` in the fragment. Mail is queued, never sent during the request. Existing sessions are not touched until reset completes.

Errors: `400 InvalidRequest`, `403 OriginNotAllowed`, `429 RateLimited`, `500 ServerError`.

### POST `/password/reset`

Request body:

```json
{ "token": "string", "password": "string" }
```

Success: `204` plus a cookie-clearing `Set-Cookie`

- Check password length first (`400 WeakPassword`).
- Atomically take the `reset` challenge by token hash (`400 InvalidToken` for unknown, expired, used or wrong kind; two concurrent uses produce one success and one `InvalidToken`).
- Update the password hash, or add a password to a user who only had GitHub. Increment the user's `credential_version`, end all sessions of that user, and invalidate other outstanding challenges for that user. Does not sign the user in. GitHub sign-in stays. The owner gets a letter.

Errors: `400 InvalidRequest`, `400 WeakPassword`, `400 InvalidToken`, `403 OriginNotAllowed`, `429 RateLimited`, `500 ServerError`.

### POST `/password/change`

Request body:

```json
{ "currentPassword": "string", "newPassword": "string" }
```

Auth: valid session and fresh sign-in.

Success: `200` plus `Set-Cookie` session cookie with a new token. The session keeps its id; the old token stops working

```json
{ "user": {}, "session": {} }
```

- `newPassword` must be 8 to 128 characters (`400 WeakPassword`), checked before hashing. `currentPassword` is verified against the stored password hash (`401 InvalidCredentials` on mismatch).
- On success: store the new hash, increment `credential_version`, update the current session row to the new `credential_version` and a new token, end all other sessions and invalidate outstanding challenges, then send the owner a letter. The returned `session` is the current session after the update; the returned `user` reflects the update.
- Two concurrent changes: only one currentPassword check can match the updated hash; the other returns `401 InvalidCredentials`.

Errors: `400 InvalidRequest`, `400 WeakPassword`, `401 Unauthorized`, `401 InvalidCredentials`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `429 RateLimited`, `500 ServerError`.

### POST `/email/change`

Request body:

```json
{ "email": "string", "password": "string" }
```

Auth: valid session and fresh sign-in, and a fresh second step when the user has one.

Success: `204`

- Nothing changes yet. The new address gets a link to `new_email_path` on the address in `Origin`, with `#token=<token>` in the fragment. It works for 30 minutes. The old address gets a letter that says somebody asked, without a link. It still signs in.
- `email` is normalized. One that is not an address, or is the user's own, is `400 InvalidRequest`.
- An account that only has GitHub has no password to give: `409 NoPassword`. A reset link sets one. Otherwise a stolen cookie could take the account for good.
- `password` is verified against the stored hash (`401 InvalidCredentials`). It counts with `POST /password/change`.
- The app is asked next (`may_change_email`, `403 NotAllowed`), before the database is asked about the new address.
- Letters are limited to 3 free for each user, and one count for each mailbox, which is shared with sign-up (`ada+1@` is `ada@`). After that the waits grow: `429 RateLimited`.
- For an address that already has an account the answer is the same, and as much is written and sent. That mailbox gets a letter without a link, and the challenge opens nothing.
- A password change or reset ends a change that is on its way.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `401 InvalidCredentials`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `409 NoPassword`, `429 RateLimited`, `500 ServerError`.

### POST `/email/confirm`

Request body:

```json
{ "token": "string" }
```

Auth: valid session of the same user. No fresh sign-in.

Success: `200` plus `Set-Cookie` session cookie with a new token. The session keeps its id; the old token stops working

```json
{ "user": {}, "session": {} }
```

- Nobody signed in: `401 Unauthorized`. The link stays good, so sign in and try again. A token that is unknown, expired, used, of another kind or for another user: `400 InvalidToken`.
- Tries with a good link are counted for each user like passwords, 5 free and then growing waits (`429 RateLimited`), because a refusal can roll back.
- The app is asked again (`may_change_email`, `403 NotAllowed`).
- In one transaction: take the `new_email` challenge, store the address, increment `credential_version`, move this session to it with a new token, end all other sessions and invalidate every other challenge of the user, then run `email_changed`, which can refuse (`403 NotAllowed`). The old address is free again, and gets a letter. A reset link that is on its way to it opens nothing.
- Somebody else took the address in the meantime: `409 EmailTaken`.
- The browser cookie stays.

Errors: `400 InvalidRequest`, `400 InvalidToken`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `409 EmailTaken`, `429 RateLimited`, `500 ServerError`.

### GET `/sessions`

Auth: valid session.

Success: `200`

```json
[ { "id": "string", "userId": "string", "userAgent": "string or null", "createdAt": 0, "signedInAt": 0, "lastSeenAt": 0, "idleExpiresAt": 0, "expiresAt": 0, "secondStepAt": "number or null" } ]
```

- Lists the user's active sessions only. The current session is included; compare ids with `GET /session` to find it. At most 100: a sign-in beyond that ends the session unused for longest. Order is not significant. Never includes tokens or hashes.

Errors: `401 Unauthorized`, `500 ServerError`.

### POST `/sessions/revoke`

Request body:

```json
{ "sessionId": "string" }
```

Auth: valid session.

Success: `204` plus a cookie-clearing `Set-Cookie` when `sessionId` is the current session

- Ends the named session if it belongs to the signed-in user. Unknown id, another user's session, or an already revoked id all return the same `404 SessionNotFound`.
- Revoking the current session ends it and clears the cookie; other sessions remain.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `404 SessionNotFound`, `500 ServerError`.

### POST `/sessions/revoke-others`

Request body: `{}`

Auth: valid session.

Success: `200`

```json
{ "revoked": 2 }
```

- Ends every session of the user except the current one. `revoked` is the number of sessions ended (0 when there are no others).

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `500 ServerError`.

### GET `/accounts`

Auth: valid session.

Success: `200`

```json
[ { "id": "string", "provider": "password", "createdAt": 0, "updatedAt": 0 }, { "id": "string", "provider": "github", "createdAt": 0, "updatedAt": 0 } ]
```

- Lists the user's sign-in methods. Does not include password hashes, GitHub numeric ids, or OAuth tokens.

Errors: `401 Unauthorized`, `500 ServerError`.

### POST `/sign-in/github`

Request body:

```json
{ "redirectTo": "string (optional, default /)" }
```

Success: `200` plus OAuth state cookie `Set-Cookie`

```json
{ "url": "https://github.com/login/oauth/authorize?..." }
```

- `redirectTo` must be a local path starting with a single `/` (at most 1000 bytes, no `//` prefix, no backslash, no control characters, percent-encoded forms of these are refused too). Anything else, absolute URLs included: `400 InvalidRequest`.
- Creates a `github` challenge (expires in 10 minutes), holding `state`, the PKCE verifier and `redirectTo`, and sets the OAuth state cookie bound to that challenge. `url` is the GitHub authorization URL with the exact callback `<Origin><basePath>/callback/github`, the state and the S256 PKCE challenge.
- When GitHub is not configured: `503 GithubNotConfigured`.

Errors: `400 InvalidRequest`, `403 OriginNotAllowed`, `429 RateLimited`, `500 ServerError`, `503 GithubNotConfigured`.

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

- Same `redirectTo`, challenge and URL rules as `POST /sign-in/github`, with the current user id stored in the challenge.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `429 RateLimited`, `500 ServerError`, `503 GithubNotConfigured`.

### POST `/accounts/unlink`

Request body:

```json
{ "provider": "password or github", "password": "string, optional" }
```

Auth: valid session and fresh sign-in.

Success: `204`

- Removes the named account row from the signed-in user. If the user has no such account: `404 AccountNotFound`.
- To remove `password`, give it. A missing or wrong one is `401 InvalidCredentials`. It counts with `POST /password/change`. Otherwise a stolen cookie could take the password away, and with it what other calls ask for.
- If removing it would leave the user with no sign-in method: `409 LastSignInMethod`. The transaction locks the user's row before it counts (`SELECT ... FOR UPDATE` in PostgreSQL, `BEGIN IMMEDIATE` in SQLite). A plain transaction is not enough: in PostgreSQL's default mode two of them can both count two methods and both delete one. See `proofs/unlink.blood`.
- Open sessions stay. The owner gets a letter.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `401 InvalidCredentials`, `404 AccountNotFound`, `409 LastSignInMethod`, `429 RateLimited`, `500 ServerError`.

### POST `/account/delete`

Request body: `{}`

Auth: valid session and fresh sign-in.

Success: `204` plus a cookie-clearing `Set-Cookie`

- Deletes the user, their sign-in methods, sessions, remembered browsers and outstanding challenges, and any sign-up challenge for their address. The app removes its own rows in the same transaction and can refuse (`403 NotAllowed`), which leaves everything as it was.
- The owner gets a last letter.
- Because a refusal has to roll back, attempts are counted for each user like passwords: 5 free, then growing waits.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `429 RateLimited`, `500 ServerError`.

### GET `/callback/github`

Not called by JavaScript. This is the browser's top-level navigation target from GitHub (`redirect_uri`).

Query parameters from GitHub: `code` and `state`, or `error` (and optional `error_description`) when the person declines. Also requires the OAuth state cookie.

Success: `302` with `Location: <validated redirectTo>`, a path, so the person stays on the address they are on, and `Set-Cookie` clearing the OAuth state cookie. The sign-in branch also sets the session cookie. When that user has a second step it sets the step cookie instead, and `Location` is `second_step_path` (default `/second-step`).

This is a page the person sees, so failures redirect too: `302` to the path `error_path` (default `/`) with `?error=<code>`, clearing the OAuth state cookie. The statuses below name the error, they are not sent. Only `429 RateLimited` for a client address with too many requests, and `503` from a server with too much to do, are sent as they are. An error is never sent to the `redirectTo` of a challenge that failed its checks.

Behavior:

1. Atomically take the `github` challenge matching the state cookie handle and the `state` query value (10 minute expiry, single use). Missing, expired, used or mismatched state: `400 InvalidState`. Missing `code`/`state` or a GitHub `error` query: `400 InvalidRequest`.
2. Exchange the code with GitHub using the stored PKCE verifier and the stored callback URL, without following redirects, then read the numeric GitHub user id and the primary verified email. GitHub failure or network error: `502 GithubError`. Not configured: `503 GithubNotConfigured`.
3. A challenge without a user id, from `/sign-in/github`:
   - If a `github` account with that numeric id exists, create a session for its user, set the session cookie, and redirect. If the app has blocked that user: `403 Blocked`.
   - Otherwise require a primary verified email (`409 GithubEmailUnverified` if absent). If a user with that email already exists, refuse with `409 EmailTaken`; the person must sign in first and link. Never link by email automatically.
   - Otherwise create the user (email, optional name and image), the `github` account and a session in one transaction, set the session cookie, and redirect. The app can refuse the new user (`403 NotAllowed`); it is asked before the address is looked up.
4. A challenge with a user id, from `/accounts/link/github`: the current session must exist and its user id must equal the challenge's, both before and after asking GitHub (`401 Unauthorized` otherwise). If the numeric id is already linked to this user, succeed with no change. If it is linked to a different user, or this user has another GitHub account: `409 AccountTaken`. Its primary verified email must be the user's own (`409 GithubEmailUnverified` if absent, `409 GithubEmailMismatch` if different), so someone with a stolen session can't add a GitHub account of theirs. Otherwise add the `github` account to the current user, send the owner a letter and redirect. The current session stays valid and no session cookie is required.

Errors: `400 InvalidRequest`, `400 InvalidState`, `401 Unauthorized`, `409 EmailTaken`, `409 GithubEmailUnverified`, `409 GithubEmailMismatch`, `409 AccountTaken`, `403 Blocked`, `403 NotAllowed`, `429 RateLimited`, `500 ServerError`, `502 GithubError`, `503 GithubNotConfigured`.

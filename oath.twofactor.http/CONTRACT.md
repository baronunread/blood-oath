# Two-factor wire contract (version 0)

This is what the server does. `oath.twofactor.http` implements it, and `routes_tests.blood` in this folder tests it.

Routes are relative to the path of the auth routes, whose default is `/api/auth`. Signing in with a code is not here: it is `POST /second-step` and `POST /second-step/again` of the core, described in `client/CONTRACT.md`.

## Conventions

- Every route needs the session cookie. Without a valid one the answer is `401 Unauthorized`.
- Response bodies are JSON (`content-type: application/json`). Success is `200`, or `204` with no body where a route says so. Every answer of these routes has `Cache-Control: no-store`.
- Error responses use a non-2xx status and this body:

```json
{ "_tag": "TwoFactorNotOn", "message": "Two-factor is not on" }
```

- `_tag` is one of the names in the table below. `message` is for developers and holds no user data and no secrets. `RateLimited` also has `retryAfterSeconds`, a whole number, and a `Retry-After` header.
- POST requests need `content-type: application/json`, an `Origin` that is one of the app's addresses, and `Sec-Fetch-Site: same-origin` when the browser sends that header. Anything else is `403 OriginNotAllowed` and changes nothing.
- POST bodies are JSON objects. Malformed JSON, a non-object body, a missing field or a field with the wrong type is `400 InvalidRequest`. Unknown extra fields are ignored. A body larger than 16384 bytes is `413` without a JSON body. When too many requests wait for a thread, the answer is `503` without a JSON body. The client reports both as `RequestFailed`.
- Too many requests from one client address answer `429 RateLimited` on every route here, `GET` included.
- All times are Unix epoch milliseconds as JSON numbers.
- A **recent sign-in** means the session's `signedInAt` is at most 15 minutes old, or as old as the app's `recent_ms` allows. Every 15 minutes below are that time. Otherwise the answer is `403 FreshSignInRequired`.

## Values

- **Code:** the six digits of the authenticator app, as a string. Spaces are ignored. It is accepted for the 30 seconds it is shown, the 30 before and the 30 after, and once: no code of the same or an earlier 30 seconds works again.
- **Recovery code:** 16 characters, shown as `XXXX-XXXX-XXXX-XXXX`. Case, spaces and hyphens don't matter. Each works once. One that was moved from another system has 10 to 64 letters and digits, and there case matters: send what the person typed as it is.
- **Proof**, the body of the routes that end or replace something:

```json
{ "kind": "code or recovery", "answer": "string" }
```

`kind` is `"code"` or `"recovery"`. `"passkey"` is read, and is always `401 InvalidAnswer` here. Any other value is `400 InvalidRequest`.

## Routes

### GET /two-factor

Whether two-factor is on. It never answers the secret or a recovery code.

Answer `200`:

```json
{ "onSince": "number or null", "recoveryCodesLeft": 0 }
```

`onSince` is `null` when it is off, and then `recoveryCodesLeft` is `0`. A secret that was started and not turned on counts as off.

Errors: `Unauthorized`, `RateLimited`, `ServerError`.

### POST /two-factor/start

```json
{ "password": "string" }
```

Needs a recent sign-in. A user who has a second step must also have passed it in this session in the last 15 minutes.

`password` is the user's password. Somebody who has none, because they sign in only with GitHub, leaves it out, and whatever they send is ignored. Missing or wrong for anybody else: `401 InvalidCredentials`. `GET /accounts` of the core says whether there is an account with the provider `password`. Tries are limited for each user, together with those of `POST /password/change`.

Answer `200`:

```json
{ "address": "otpauth://totp/...", "secret": "32 base32 characters" }
```

`address` is for a QR code, which the page draws itself. `secret` is the same secret, for somebody who types it in. Both are secrets: don't log or store them, and don't send them to another service.

The secret counts for nothing until `turn-on`, and stops counting as started after 10 minutes. Calling `start` again replaces it.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `FreshSignInRequired`, `SecondStepRequired`, `RateLimited`, `InvalidCredentials`, `TwoFactorAlreadyOn`. Also `ServerError`.

### POST /two-factor/turn-on

```json
{ "code": "123456" }
```

Needs what `start` needs, without the password. The code is one of the started secret.

Answer `200`, ten recovery codes. This is the only time anybody sees them:

```json
{ "recoveryCodes": ["XXXX-XXXX-XXXX-XXXX"] }
```

The code used here can't be used to sign in. The owner gets a letter.

The session that turned it on has not passed the second step, so calls that ask for a recent one answer `SecondStepRequired` until `POST /second-step/again` with the next code or a recovery code. Other sessions stay signed in.

Attempts are limited for each user, right ones too: five free, then a wait that doubles from 1 second up to 5 minutes, forgotten after an hour without attempts.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `FreshSignInRequired`, `SecondStepRequired`, `RateLimited`, `TwoFactorNotStarted`, `TwoFactorAlreadyOn`, `InvalidAnswer`, `NotAllowed`. Also `ServerError`.

Somebody whose two-factor is on already gets `SecondStepRequired` when this session has not passed it, and `TwoFactorAlreadyOn` when it has.

### POST /two-factor/turn-off

A proof. Needs a recent sign-in.

Answer `204`. The secret and the recovery codes are gone, and the owner gets a letter.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `FreshSignInRequired`, `RateLimited`, `TwoFactorNotOn`, `InvalidAnswer`, `NotAllowed`. Also `ServerError`.

Attempts are limited for each user as at `turn-on`, counted together with those of `recovery-codes` and apart from those of `turn-on`.

### POST /two-factor/recovery-codes

A proof. Needs a recent sign-in.

Answer `200`, ten new recovery codes. The old ones stop working, and the owner gets a letter:

```json
{ "recoveryCodes": ["XXXX-XXXX-XXXX-XXXX"] }
```

Errors and limit as for `turn-off`.

## Error codes

| `_tag` | Status | Meaning |
|---|---|---|
| `InvalidRequest` | 400 | Malformed JSON, missing or wrong fields |
| `InvalidCredentials` | 401 | The password is wrong or missing (`start` only) |
| `InvalidAnswer` | 401 | The code or recovery code is wrong or used |
| `Unauthorized` | 401 | No valid session cookie, also when the session ended while the request was on its way |
| `OriginNotAllowed` | 403 | Failed the Origin, Content-Type or Sec-Fetch-Site check on a POST |
| `FreshSignInRequired` | 403 | The sign-in is older than 15 minutes |
| `SecondStepRequired` | 403 | The user has a second step and this session hasn't passed it in the last 15 minutes |
| `NotAllowed` | 403 | The app's `oath.Hooks` refused the change (`second_step_changed`). Nothing has changed |
| `TwoFactorAlreadyOn` | 409 | It is on. Turn it off first |
| `TwoFactorNotOn` | 409 | There is nothing to turn off or to make codes for |
| `TwoFactorNotStarted` | 409 | No secret was started in the last 10 minutes |
| `RateLimited` | 429 | Too many attempts by this user, or too many requests from this client address |
| `ServerError` | 500 | A fault of the server, such as a missing key or a damaged row. Details stay in its log |

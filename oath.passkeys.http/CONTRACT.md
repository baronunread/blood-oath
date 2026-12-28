# Passkeys wire contract (version 0)

This is what the server does. `oath.passkeys.http` implements it, and `routes_tests.blood` in this folder tests it.

Routes are relative to the path of the auth routes, whose default is `/api/auth`. Answering a second step with a passkey is `POST /second-step` and `POST /second-step/again` of the core, described in `client/CONTRACT.md`, with `"kind": "passkey"`. The routes here only start it.

## Conventions

- Response bodies are JSON (`content-type: application/json`). Success is `200`, or `204` with no body where a route says so. Every answer of these routes has `Cache-Control: no-store`.
- Error responses use a non-2xx status and this body:

```json
{ "_tag": "PasskeyRefused", "message": "This passkey can't be used here" }
```

- `_tag` is one of the names in the table below. `message` is for developers and holds no user data and no secrets. `RateLimited` also has `retryAfterSeconds`, a whole number, and a `Retry-After` header.
- POST requests need `content-type: application/json`, an `Origin` that is one of the app's addresses, and `Sec-Fetch-Site: same-origin` when the browser sends that header. Anything else is `403 OriginNotAllowed` and changes nothing.
- POST bodies are JSON objects, `{}` where a route has no body. Malformed JSON, a non-object body, a missing field or a field with the wrong type is `400 InvalidRequest`. Unknown extra fields are ignored. A body larger than 16384 bytes is `413` without a JSON body. When too many requests wait for a thread, the answer is `503` without a JSON body. The client reports both as `RequestFailed`.
- Too many requests from one client address answer `429 RateLimited` on every route here, `GET` included.
- All times are Unix epoch milliseconds as JSON numbers.
- A **recent sign-in** means the session's `signedInAt` is at most 15 minutes old, or as old as the app's `recent_ms` allows. Every 15 minutes below are that time. Otherwise the answer is `403 FreshSignInRequired`.
- A **recent second step** means that a user who has a second step has also passed it in this session in the last 15 minutes. Otherwise the answer is `403 SecondStepRequired`. Somebody without one passes.

## Values

- **Passkey:**

```json
{ "id": "string", "name": "string", "createdAt": 0, "lastUsedAt": "number or null", "synced": true }
```

`id` is ours, not the browser's credential id. `synced` says whether the passkey was backed up, and so reaches the person's other devices, when it was last used.

- **Creation options:** what `PublicKeyCredential.parseCreationOptionsFromJSON` takes. Pass them on unchanged.
- **Request options:** what `PublicKeyCredential.parseRequestOptionsFromJSON` takes. Pass them on unchanged.
- **Answer:** the JSON **text** of what the browser made: `JSON.stringify(credential.toJSON())`. It is a string inside the body.
- An answer counts once and for 5 minutes after its options were made. A refused answer uses the options up too: start again.

## Routes

### GET /passkeys

The user's passkeys, oldest first, at most 25.

Answer `200`: an array of passkeys.

Errors: `Unauthorized`, `RateLimited`, `ServerError`.

### POST /passkeys/add/start

```json
{ "password": "string, optional" }
```

Needs a recent sign-in and a recent second step. `password` is the user's password. Somebody who has none leaves it out, and whatever they send is ignored. Missing or wrong for anybody else: `401 InvalidCredentials`. `GET /accounts` of the core says whether there is an account with the provider `password`. Tries are limited for each user, together with those of `POST /password/change`.

Answer `200`: creation options. They name the user's other passkeys, so the browser refuses to add the same one twice.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `FreshSignInRequired`, `SecondStepRequired`, `RateLimited`, `InvalidCredentials`, `TooManyPasskeys`. Also `ServerError`.

### POST /passkeys/add/finish

```json
{ "name": "string, optional", "answer": "string" }
```

In the same session. `name` is cut to 100 characters, and is `Passkey` when it is missing or empty.

Answer `200`: the new passkey. The owner gets a letter.

`SecondStepRequired` here means that the user has a second step by now and this session never passed one, for example because two-factor was turned on in between. An old one is enough. The options stay good.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `SecondStepRequired`, `PasskeyRefused`, `TooManyPasskeys`, `NotAllowed`. Also `RateLimited` and `ServerError`.

### POST /passkeys/rename

```json
{ "id": "string", "name": "string" }
```

`name` as above. Answer `200`: the passkey.

Errors: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `PasskeyNotFound`, `RateLimited`, `ServerError`.

### POST /passkeys/remove

```json
{ "id": "string" }
```

Needs a recent sign-in and a recent second step. Answer `204`. The owner gets a letter. Sessions that the passkey opened stay open. A person always has a password or GitHub besides, so the last passkey can be removed too.

Errors, in the order they are checked: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `FreshSignInRequired`, `SecondStepRequired`, `PasskeyNotFound`, `NotAllowed`. Also `RateLimited` and `ServerError`.

### POST /sign-in/passkey/start

Needs no session. Body `{}`.

Answer `200`: request options that name no passkey, so the browser offers all it has for this site.

Errors: `OriginNotAllowed`, `InvalidRequest`, `RateLimited`, `ServerError`.

### POST /sign-in/passkey

```json
{ "answer": "string" }
```

Answer `200`: the user and the session, exactly as `POST /sign-in/email` of the core answers them, with the same cookies. The person unlocked the passkey, so this counts as a sign-in and a second step in one: `secondStepAt` is set and no second step is asked for.

Errors: `OriginNotAllowed`, `InvalidRequest`, `PasskeyRefused`, `Blocked` when the app has blocked the user, `RateLimited`, `ServerError`.

### POST /passkeys/second-step

For a sign-in that waits for its second step, when `kinds` has `passkey`. Needs the cookie of that sign-in and no session. Body `{}`.

Answer `200`: request options that name the user's passkeys. The answer goes to `POST /second-step` of the core as `{ "kind": "passkey", "answer": "string" }`. When `kinds` has no `passkey`, there are options all the same, and no answer to them is right.

Errors: `OriginNotAllowed`, `InvalidRequest`, `InvalidState`, `RateLimited`, `ServerError`.

### POST /passkeys/second-step/again

The same for a session that is open, before `POST /second-step/again` of the core. Body `{}`.

Errors: `OriginNotAllowed`, `InvalidRequest`, `Unauthorized`, `RateLimited`, `ServerError`.

## Error codes

| `_tag` | Status | Meaning |
|---|---|---|
| `InvalidRequest` | 400 | Malformed JSON, missing or wrong fields |
| `InvalidState` | 400 | No sign-in of this browser waits for a second step |
| `InvalidCredentials` | 401 | The password is wrong or missing (`add/start` only) |
| `PasskeyRefused` | 401 | The answer is wrong, used or too old, or the passkey is unknown. It never says which |
| `Unauthorized` | 401 | No valid session cookie, also when the session ended while the request was on its way |
| `OriginNotAllowed` | 403 | Failed the Origin, Content-Type or Sec-Fetch-Site check on a POST |
| `FreshSignInRequired` | 403 | The sign-in is older than 15 minutes |
| `SecondStepRequired` | 403 | The user has a second step and this session hasn't passed it in the last 15 minutes, or for `add/finish` never |
| `NotAllowed` | 403 | The app's `oath.Hooks` refused to add or remove it (`second_step_changed`). Nothing has changed |
| `PasskeyNotFound` | 404 | The user has no passkey with this id |
| `TooManyPasskeys` | 409 | The user has 25 already |
| `RateLimited` | 429 | Too many attempts by this user, or too many requests from this client address |
| `ServerError` | 500 | A fault of the server. Details stay in its log |

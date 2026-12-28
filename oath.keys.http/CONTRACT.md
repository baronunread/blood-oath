# `oath.keys.http` wire contract

The routes for managing API keys. They sit under the same mount as `oath.http`'s routes (default `/api/auth`), on the same threads, with the same cross-site check, client limit, error body and `Cache-Control: no-store`. The examples use the default mount.

## Conventions

- Request and response bodies are JSON. A success is `200` with a JSON body, or `204` with no body where a route says so.
- Unknown fields in request bodies are ignored. Malformed JSON, a non-object body, a missing required field or a field with the wrong type answers `400 InvalidRequest`.
- A POST body is at most 16384 bytes. A larger body answers `413` with no JSON body. When too many requests wait for a thread, the answer is `503` with no JSON body. Every route counts against a limit for each client address; over it answers `429 RateLimited` with `retryAfterSeconds` and `Retry-After`.
- A POST needs `Content-Type: application/json`, an `Origin` matching `oath.Config.origin` or one of `also`, and (when present) `Sec-Fetch-Site: same-origin`; otherwise `403 OriginNotAllowed`. An `Authorization` header changes none of this.
- A known field given twice in a body answers `400 InvalidRequest`.
- Every error has a non-2xx status and this body:

```json
{ "_tag": "KeyNotFound", "message": "No such key" }
```

- `message` is fixed text for developers and never holds a key, a name, an id, a permission or the caller's input.
- All times are Unix epoch milliseconds as JSON numbers.
- A person's session is read from the session cookie only. An API key in `Authorization` never signs a request in to these routes: a request with a key and no session cookie answers `401 Unauthorized`.
- `oath.keys` stores only the hash of a key. The full key is in the answer to `POST /api-key/create` and nowhere else.

## Who may do what

The app provides an `oath.keys.http.Managers` service, or `oath.keys.http.Managers.Own(permissions)`. For each request the routes call:

```blood
Managers.may(current, owner, deed) -> Option<Vec<str>>
```

- `current` is the signed-in user and session.
- `owner` is `{ "kind": string, "id": string }`. When the request names no owner, it is `{ "kind": "user", "id": "<current user id>" }`.
- `deed` is `Read` for `GET /api-key/list`, and `Change` for `POST /api-key/create`, `/api-key/update` and `/api-key/delete`.
- `None` answers `404 KeyNotFound`, the same as an owner or key that does not exist. A caller with no rights cannot tell the two apart, and the body and other fields are not checked before `may`.
- `Some(allowed)` is the list of permissions the person may put in a key of this owner. It is the `most_allowed` passed to `oath.keys`; the request cannot add to it or replace it. Creating a key also asks `Managers.may` a second time with `Change` after the key is made. If the second answer is `None` or misses any permission the new key has, the key is deleted and the answer is `404 KeyNotFound`. The key is deleted too when the session has ended meanwhile (`401 Unauthorized`) or this second look fails (`500 ServerError`).
- The owner is read from the query or the body first, because `may` needs it. Then `may` is asked before any other field, permission, key id or rule is checked.

`Managers.Own(permissions)` answers `Some(permissions)` only when `owner.kind == "user"` and `owner.id` is the signed-in user's id. It answers `None` for every other owner.

## Freshness and the second step

- `POST /api-key/create` needs a session signed in within the last 15 minutes and, when the user has a second step, passed within the last 15 minutes. That time is the app's `recent_ms`, here and below. Otherwise it answers `403 FreshSignInRequired` or `403 SecondStepRequired`.
- `POST /api-key/update` needs the same when the body changes what the key opens or how long: when it has `permissions` (not `null`) or `endsAt` (`null` too). Renaming needs only a valid session.
- `GET /api-key/list` and `POST /api-key/delete` need only a valid session.
- Check order is fixed. For create: the session with its freshness and second step, then `Managers.may`, then everything else. For update: the session, then `Managers.may`, then the body, then freshness and second step when the body asks for them, then the key and the rules. A request that fails an earlier check never reaches a later one.

## Shapes

```json
// Owner
{ "kind": "string", "id": "string" }

// Limit
{ "requests": 0, "windowMs": 0 }

// Key
{
  "id": "string",
  "owner": { "kind": "string", "id": "string" },
  "name": "string",
  "start": "string",
  "permissions": ["string"],
  "endsAt": "number or null",
  "limit": { "requests": 0, "windowMs": 0 },
  "data": "string or null",
  "createdBy": "string",
  "createdAt": 0,
  "updatedAt": 0,
  "lastUsedAt": "number or null"
}
```

- `start` is the first characters of the key, safe to show in a list. The full key is never in a `Key`.
- `data` is the app's own string, at most 4096 bytes. Only server code sets it, with `Keys.create` and `Keys.update`. No route takes it: whoever may list an owner's keys reads it and can't change it. `permissions` holds at most 64 distinct `resource:action` strings, each side at most 64 bytes of letters, digits, `_`, `-` and `.` (exactly one `:` between the sides).
- `name` is 1 to 64 characters, not empty and without control characters or a zero byte.
- `endsAt` is in the future, no later than 3153600000000 ms (a hundred years) from now, and no later than `createdAt + longest_life_ms` when the app set one.
- `limit` comes from the app's settings, never from the request. A request field named `limit` is ignored by create and update. A key made without one gets `default_limit`.

## Routes

### GET `/api-key/list?kind=&owner=`

Auth: valid session.

Query:

- With neither `kind` nor `owner`, lists the caller's own keys: owner `{ "kind": "user", "id": "<user id>" }`.
- With both `kind` and `owner`, lists the keys of `{ "kind": kind, "id": owner }`.
- With only one of them: `400 InvalidRequest` (after the session check).
- Other query parameters are ignored.

Success: `200`

```json
[ { "id": "string", "owner": {}, "name": "string", "start": "string", "permissions": [], "endsAt": null, "limit": {}, "data": null, "createdBy": "string", "createdAt": 0, "updatedAt": 0, "lastUsedAt": null } ]
```

- Newest first. Expired keys stay in the list. No full key is present.
- `Managers.may(current, owner, Read)` answers `None`: `404 KeyNotFound`.
- The rules package's `InvalidRequest`: `400 InvalidRequest`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `404 KeyNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/api-key/create`

Body:

```json
{ "owner": { "kind": "string", "id": "string" }, "name": "string", "permissions": ["string"], "endsAt": 0 }
```

- `owner` is optional; absent or `null` means the caller's own owner.
- `name` and `permissions` are required (an empty array is allowed). `endsAt` is optional; absent or `null` means none.
- A field named `data`, `limit` or `mostAllowed` is an unknown field and ignored. `most_allowed` is always the answer of `Managers.may(current, owner, Change)`.

Auth: valid session, signed in within 15 minutes, and second step passed within 15 minutes when the user has one.

Success: `200`

```json
{ "key": "string", "info": { "id": "string", "owner": {}, "name": "string", "start": "string", "permissions": [], "endsAt": null, "limit": {}, "data": null, "createdBy": "string", "createdAt": 0, "updatedAt": 0, "lastUsedAt": null } }
```

- `key` is the full key, the only time the server shows it. `info.createdBy` is the signed-in user's id. `info.limit` is the app's default limit. `info.start` is its first characters.
- The key is made with `most_allowed` from `Managers.may`. If `Managers.may` then answers `None` or lacks a permission in `info.permissions`, the key is deleted and the answer is `404 KeyNotFound`, as if `may` had refused before it was made.
- `Managers.may(current, owner, Change)` answers `None`: `404 KeyNotFound`. A requested permission outside `most_allowed`: `403 NotAllowed`. An owner already at its key limit: `409 TooManyKeys`. A bad name, permission or `endsAt`: `400 InvalidRequest`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 KeyNotFound`, `409 TooManyKeys`, `429 RateLimited`, `500 ServerError`.

### POST `/api-key/update`

Body:

```json
{ "owner": { "kind": "string", "id": "string" }, "id": "string", "name": "string", "permissions": ["string"], "endsAt": 0 }
```

- `owner` is optional; absent or `null` means the caller's own owner.
- `id` is required.
- A field left out stays as it is. For `endsAt`, `null` removes it: `endsAt` becomes `null` (or the latest end under `longest_life_ms`, as `oath.keys` does).
- For `name` and `permissions`, `null` is the same as leaving them out.
- A field named `data`, `limit` or `mostAllowed` is ignored. The key's `data` and limit never changes here and `most_allowed` is always the answer of `Managers.may(current, owner, Change)`.

Auth: valid session. With `permissions` or `endsAt` in the body, also signed in within 15 minutes, and second step passed within 15 minutes when the user has one.

Success: `200` with the updated `Key`.

- `id` not a key of this owner: `404 KeyNotFound`, also when `Managers.may` answered `None`.
- The key has ended: `409 KeyExpired`, also when it ended while the request was waiting. Delete it instead.
- A requested permission outside `most_allowed` from `Managers.may(current, owner, Change)`: `403 NotAllowed`.
- A bad name, permission or `endsAt`, a past `endsAt` or one more than a hundred years away: `400 InvalidRequest`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 KeyNotFound`, `409 KeyExpired`, `429 RateLimited`, `500 ServerError`.

### POST `/api-key/delete`

Body:

```json
{ "owner": { "kind": "string", "id": "string" }, "id": "string" }
```

- `owner` is optional; absent or `null` means the caller's own owner.
- `id` is required.

Auth: valid session.

Success: `204` with no body. Expired keys can be deleted.

- `id` not a key of this owner, or `Managers.may(current, owner, Change)` answered `None`: `404 KeyNotFound`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `404 KeyNotFound`, `429 RateLimited`, `500 ServerError`.

## `_tag` and status

| `_tag` | Status | Meaning |
|---|---|---|
| `InvalidRequest` | 400 | Malformed JSON or body, a missing or wrong field, a missing partner of `kind`/`owner`, or a value the rules refuse |
| `Unauthorized` | 401 | No valid session cookie |
| `OriginNotAllowed` | 403 | A POST failed the Origin, Content-Type or Sec-Fetch-Site check |
| `FreshSignInRequired` | 403 | The session is valid but its sign-in is older than 15 minutes (create, and update of `permissions` or `endsAt`) |
| `SecondStepRequired` | 403 | The user has a second step and this session has not passed it in the last 15 minutes (create, and update of `permissions` or `endsAt`) |
| `NotAllowed` | 403 | A key was given a permission its maker may not give |
| `KeyNotFound` | 404 | No such key of this owner, no such owner, `may` answered `None`, or a new key was taken back after the second `may` |
| `TooManyKeys` | 409 | The owner already has as many keys as the settings allow |
| `KeyExpired` | 409 | The key has ended and cannot be updated |
| `RateLimited` | 429 | Too many requests from this client address; `retryAfterSeconds` says how long to wait |
| `ServerError` | 500 | Unexpected server fault; details stay in server logs |

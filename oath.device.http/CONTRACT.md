# oath.device.http wire contract (version 0)

Device login (RFC 8628) over HTTP. This is what the server does. `routes_tests.blood` tests it.

Routes are relative to the path of `oath.http`, by default `/api/auth`. All answers have `cache-control: no-store`. Success is `200` with a JSON body, or `204` with none. Times are Unix epoch milliseconds, durations are seconds.

There are two sorts of routes:

- **For the program** that wants to be signed in: `POST /device/code` and `POST /device/token`. Names and errors are those of RFC 8628.
- **For the app's page**, where a signed-in person approves: `POST /device/look`, `POST /device/approve`, `POST /device/deny`. Names are camelCase, errors have the `_tag` form of the rest of Blood Oath.

## Routes for programs

The body is a form (`application/x-www-form-urlencoded`) or a JSON object (`application/json`), as `content-type` says. Parameters after the media type are ignored. No `Origin` and no cookie are needed, and the session is never read. A field sent with an empty value counts as left out. Unknown fields are ignored.

A request with a Blood Oath cookie must also pass the check of the page's routes (JSON, the app's own `Origin`), or it is `403 OriginNotAllowed`. A program sends no cookie.

Errors have this body, with `interval` only where the table says so:

```json
{ "error": "authorization_pending", "interval": 5 }
```

### POST /device/code

Auth: none.

| Field | |
|---|---|
| `client_id` | Required. One of the app's clients |
| `device_name` | Optional. Ours, not the RFC's: what the device calls itself. Cut to 64 characters, hidden characters removed. It is shown to the person |

`200`:

```json
{
  "device_code": "43 characters, for the program alone",
  "user_code": "BCDF-GHJK",
  "verification_uri": "https://app.example.com/device",
  "verification_uri_complete": "https://app.example.com/device?user_code=BCDF-GHJK",
  "expires_in": 600,
  "interval": 5
}
```

| Status | `error` | When |
|---|---|---|
| 400 | `invalid_request` | The body can't be read, is of another type, names a field of a form twice, or has no `client_id` |
| 400 | `temporarily_unavailable` | As many requests are waiting as the app allows. Try again later |
| 401 | `invalid_client` | No such client |
| 429 | `slow_down` | Too many codes for this client address. Has `Retry-After` in seconds. Only when the app sets `Options.client_header`: about 30 at once, then one a minute |

### POST /device/token

Auth: the device code.

| Field | |
|---|---|
| `grant_type` | Required: `urn:ietf:params:oauth:grant-type:device_code` |
| `device_code` | Required |
| `client_id` | Required. The one that asked for the code |

`200`, once for each approval. `expires_in` and `scope` are left out when the app gives none:

```json
{ "access_token": "...", "token_type": "Bearer", "expires_in": 2592000, "scope": "notes:read" }
```

| Status | `error` | `interval` | When |
|---|---|---|---|
| 400 | `authorization_pending` | yes | Nobody has decided yet. Wait `interval` seconds and ask again |
| 400 | `slow_down` | yes | Asked too early. The interval has grown by 5 seconds: use the new one |
| 400 | `access_denied` | | The person said no, or the app refused to give a token |
| 400 | `expired_token` | | The code has expired. Ask for new codes |
| 400 | `invalid_grant` | | No such code for this client: never made, used already, or void because the person changed their password or was deleted |
| 400 | `invalid_request` | | The body can't be read, is of another type, names a field of a form twice, or lacks a field |
| 400 | `unsupported_grant_type` | | Another `grant_type` |
| 401 | `invalid_client` | | No such client |

An approval is used up by the poll that takes it. If that poll ends in any error or its answer is lost, start over with new codes.

### Answers of the server itself

These can come from either route and don't have the RFC's body:

| Status | Body | When |
|---|---|---|
| 403 | `_tag: "OriginNotAllowed"` | The request has a Blood Oath cookie and isn't from the app's pages |
| 413 | none | The body is over 16 KiB |
| 429 | `_tag: "RateLimited"`, `retryAfterSeconds` | Too many requests from this address, when the app sets `oath.http.Options.client_header`. Wait and go on |
| 500 | `_tag: "ServerError"` | Something broke, also in the app's `Grants`. A `Grants` that fails with another `oath.Error` than `NotAllowed` answers as that error does elsewhere |
| 503 | none | The server is busy. Wait and go on |

## Routes for the app's page

Auth: the session cookie. Each POST needs `content-type: application/json` and the app's own `Origin`, as every Blood Oath route does.

`userCode` is taken as people type it: small letters, spaces and dashes are fine.

### POST /device/look

```json
{ "userCode": "BCDF-GHJK" }
```

Who is asking. Show the answer before anybody approves. It is a POST because it counts as a try. In `verification_uri_complete` the code is in `user_code`.

`200`:

```json
{
  "clientId": "notes-cli",
  "clientName": "Notes command line",
  "deviceName": "laptop or null",
  "askedAt": 0,
  "expiresAt": 0
}
```

`clientName` comes from the app. `deviceName` is what the device says about itself, and anybody can write anything there.

### POST /device/approve

```json
{ "userCode": "BCDF-GHJK", "data": "optional string, at most 1000 bytes" }
```

`data` is the app's own, such as the team the person chose. It reaches the app's `Grants`.

Needs a sign-in from the last 15 minutes (the app's `recent_ms`), and a second step from then too when the person has one. `204`.

### POST /device/deny

```json
{ "userCode": "BCDF-GHJK" }
```

Needs a sign-in from the last 15 minutes. No second step. `204`.

### Errors

```json
{ "_tag": "UnknownCode", "message": "The code is wrong, expired or decided already" }
```

| `_tag` | Status | look | approve | deny | When |
|---|---|---|---|---|---|
| `InvalidRequest` | 400 | yes | yes | yes | The body isn't what the route expects |
| `InvalidData` | 400 | | yes | | `data` is over 1000 bytes or has a zero character |
| `Unauthorized` | 401 | yes | yes | yes | Not signed in |
| `OriginNotAllowed` | 403 | yes | yes | yes | Not from the app's own pages |
| `FreshSignInRequired` | 403 | | yes | yes | Sign in again, then retry |
| `SecondStepRequired` | 403 | | yes | | Pass the second step again (`POST /second-step/again`), then retry |
| `UnknownCode` | 404 | yes | yes | yes | The code is wrong, expired or decided already |
| `RateLimited` | 429 | yes | yes | yes | Has `retryAfterSeconds`. Every look, approval and denial of a person counts as a try, right or wrong: 20 go without a wait, then the waits grow from a minute. Or too many requests from this address |
| `ServerError` | 500 | yes | yes | yes | Unexpected server fault |

`413` and `503` without a body can happen as on every route.

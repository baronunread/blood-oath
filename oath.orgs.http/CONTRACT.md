# oath.orgs.http wire contract (version 0)

This is what `oath.orgs.http.Routes` does. The routes are served under the same `basePath` as the core routes, `/api/auth` by default, on the same threads, with the same limit for each client address, the same cross-site check for POST and the same `Cache-Control: no-store` on every answer. `oath.orgs/rules.blood` has the rules, and `oath.orgs.http/routes_tests.blood` tests this contract through HTTP.

## Conventions

- A successful route answers `200` with a JSON body (`content-type: application/json`), or `204` with no body where the route says so.
- An error answers a non-2xx status and:

```json
{ "_tag": "OrganizationNotFound", "message": "No such organization" }
```

- `_tag` is one of the names in the table below. `message` is plain text for developers and never holds user data, a secret, a token or a link. `RateLimited` also has `retryAfterSeconds`, a whole number, and a `Retry-After` header with the same number of seconds.
- All times are Unix epoch milliseconds as JSON numbers.
- A POST body is a JSON object of at most 16384 bytes. Malformed JSON, a non-object, a missing required field or a field with the wrong type returns `400 InvalidRequest`. Unknown extra fields in the body are ignored. A body larger than 16384 bytes returns `413` with no JSON body. When too many requests wait for a thread, the answer is `503` with no JSON body.
- A route reads and checks its body or query before it calls the database, so a malformed request gets `400 InvalidRequest` even without a session. A well-formed request without a valid session gets `401 Unauthorized`.
- Query parameter names and JSON field names are exact and case-sensitive. A required query parameter that is absent is `400 InvalidRequest`. A present but empty value is passed to the rules as an empty string.

## Error codes

These errors come from this package:

| `_tag` | Status | `message` | Meaning |
|---|---|---|---|
| `OrganizationNotFound` | 404 | `No such organization` | The organization does not exist, or the caller is not a member of it. Both give the same answer. |
| `MemberNotFound` | 404 | `No such member` | The user is not a member of this organization. |
| `InvitationNotFound` | 404 | `No such invitation` | No such invitation for this caller or organization, or it is expired, used, cancelled, rejected, or its inviter may no longer send it. |
| `SlugTaken` | 409 | `That URL name is taken` | Another organization already has this slug. |
| `LastOwner` | 409 | `An organization needs an owner` | The change would leave the organization with no owner. |
| `AlreadyMember` | 409 | `That address is already a member` | The invited address already belongs to a member of this organization. |
| `TooManyOrganizations` | 409 | `Too many organizations` | The user owns or is in as many organizations as the settings allow. |
| `TooManyMembers` | 409 | `Too many members` | The organization has as many members as the settings allow. |
| `TooManyInvitations` | 409 | `Too many invitations` | The organization has as many open invitations as the settings allow. |

These come from the core and `oath.http` around the package:

| `_tag` | Status | `message` | Meaning |
|---|---|---|---|
| `InvalidRequest` | 400 | `The request is not what this route expects` | Malformed JSON, wrong fields, a missing query parameter, both or neither of `id` and `slug`, an invalid slug or name, an invalid email or unknown role, or a too-long value. |
| `Unauthorized` | 401 | `Not signed in` | No valid session cookie. |
| `OriginNotAllowed` | 403 | `The request did not come from the app's own pages` | A POST failed the `Content-Type`, `Origin` or `Sec-Fetch-Site` check. |
| `FreshSignInRequired` | 403 | `Sign in again first` | Signed in, but `session.signedInAt` is older than 15 minutes. |
| `SecondStepRequired` | 403 | `Pass your second step again first` | The user has a second step and `session.secondStepAt` is null or older than 15 minutes. |
| `NotAllowed` | 403 | `This is not allowed` | The caller's role lacks the package permission, or the app's `oath.orgs.Hooks` refused. |
| `RateLimited` | 429 | `Too many attempts` | Too many requests from this client address, on any route, when the app sets `oath.http.Options.client_header`. Too many create, delete or invite attempts, or too many invitations to one mailbox. Has `retryAfterSeconds` and `Retry-After`. |
| `ServerError` | 500 | `Something went wrong` | A database or mailer failure, another unexpected fault, or a failed app hook. Details stay in the server log. |

A `405` is returned for the wrong method on a path. `403 OriginNotAllowed` is checked before the body, query or session on every POST.

## Origin and Content-Type rule (every POST route)

Every POST route below runs the core rule first, before parsing the body or reading the session cookie:

1. `Content-Type` media type must be `application/json` (parameters such as `; charset=utf-8` are allowed), otherwise `403 OriginNotAllowed`.
2. `Origin` must exactly match `oath.Config.origin` or one of `oath.Config.also`, otherwise `403 OriginNotAllowed`.
3. If `Sec-Fetch-Site` is present it must be `same-origin`, otherwise `403 OriginNotAllowed`.

GET routes skip this check. They never change anything. There are no CORS headers.

## Auth

Every route uses the session cookie from `oath.http`: `__Host-blood_oath_session` on HTTPS or `blood_oath_session` on `http://localhost`. The token in it is passed to `oath.orgs.Orgs`, which checks the session on every call. An invalid, expired or unknown session is `401 Unauthorized`.

These also need a sign-in from the last 15 minutes (`403 FreshSignInRequired`; the time is the app's `recent_ms`, here and below) and, when the user has a second step, a second step from the last 15 minutes (`403 SecondStepRequired`). A missing or stale sign-in is answered first.

| Route | When | Where the check comes |
|---|---|---|
| `POST /org/delete` | Always | Before the organization is looked at |
| `POST /org/invitations/create` | `role` is the owner's (`Settings.owner`) | Before the organization is looked at |
| `POST /org/members/role` | `role` is the owner's | Before the organization is looked at |
| `POST /org/members/role` | The member has the owner's role now | After `404 OrganizationNotFound`, `404 MemberNotFound` and `403 NotAllowed` |
| `POST /org/members/remove` | The member has the owner's role now | After `404 OrganizationNotFound`, `404 MemberNotFound` and `403 NotAllowed` |

So somebody who isn't a member never learns who the owners are. Other roles, and `POST /org/leave`, need only a session.

## Shapes

```json
// Organization
{
  "id": "string",
  "slug": "string",
  "name": "string",
  "createdAt": 0,
  "updatedAt": 0
}
```

```json
// Membership
{
  "organization": { "id": "string", "slug": "string", "name": "string", "createdAt": 0, "updatedAt": 0 },
  "role": "string"
}
```

```json
// Access
{
  "role": "string",
  "may": ["resource:action"]
}
```

```json
// Member
{
  "userId": "string",
  "email": "string",
  "name": "string or null",
  "image": "string or null",
  "role": "string",
  "joinedAt": 0
}
```

```json
// Invitation
{
  "id": "string",
  "organizationId": "string",
  "email": "string",
  "role": "string",
  "inviterId": "string",
  "createdAt": 0,
  "expiresAt": 0
}
```

```json
// Received
{
  "id": "string",
  "organization": { "id": "string", "slug": "string", "name": "string", "createdAt": 0, "updatedAt": 0 },
  "role": "string",
  "inviterEmail": "string",
  "inviterName": "string or null",
  "expiresAt": 0
}
```

The server never sends session tokens, hashes, passwords or anything beyond these fields. A member can see the other members' addresses. An invitation is visible only to the address it names and to members who may list invitations.

## Routes

### GET `/org/list`

Auth: valid session.

Success: `200`

```json
[ { "organization": {}, "role": "owner" } ]
```

- The caller's memberships, oldest first. At most 1000.

Errors: `401 Unauthorized`, `429 RateLimited`, `500 ServerError`.

### GET `/org`

Query: exactly one of `id` or `slug`.

Auth: valid session. For `id`, the caller must be a member of that organization. For `slug`, the caller must be a member of the organization with that slug.

Success: `200`

```json
{ "id": "string", "slug": "string", "name": "string", "createdAt": 0, "updatedAt": 0 }
```

- Neither `id` nor `slug`, or both: `400 InvalidRequest`.
- Unknown id, unknown slug, or not a member: `404 OrganizationNotFound`. No answer says whether the organization exists for someone else.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### GET `/org/access`

Query: `organization` (required).

Auth: valid session. The caller must be a member.

Success: `200`

```json
{ "role": "string", "may": ["resource:action"] }
```

Errors: `400 InvalidRequest`, `401 Unauthorized`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### GET `/org/active`

Auth: valid session.

Success: `200` with a `Membership`, or `200` with JSON `null` when this session has no active organization, or the caller is no longer a member of it.

Errors: `401 Unauthorized`, `429 RateLimited`, `500 ServerError`.

### POST `/org/active`

Request body:

```json
{ "organization": "string or null" }
```

Auth: valid session. When `organization` is a string, the caller must be a member of it.

Success when `organization` is a string: `200` with the `Membership`, and the active organization of this session becomes that organization.

```json
{ "organization": {}, "role": "string" }
```

Success when `organization` is `null` or absent: `204` with no body. The active organization of this session is cleared. It also succeeds when none was set.

- Only this session's active organization changes. Creating or accepting an organization does not set it.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/create`

Request body:

```json
{ "name": "string", "slug": "string" }
```

Auth: valid session.

Success: `200` with the `Organization`. The caller becomes its owner, with the role named by `Settings.owner`.

```json
{ "id": "string", "slug": "string", "name": "string", "createdAt": 0, "updatedAt": 0 }
```

- `name` is trimmed, control characters are dropped and it is cut at 100 characters. If nothing is left: `400 InvalidRequest`.
- `slug` is 3 to 48 of `a` to `z`, digits and `-`, not at either end: anything else is `400 InvalidRequest`. The slug is never changed afterwards.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `409 SlugTaken`, `409 TooManyOrganizations`, `429 RateLimited`, `500 ServerError`.

### POST `/org/update`

Request body:

```json
{ "organization": "string", "name": "string" }
```

Auth: valid session. Needs the role permission `organization:update` (`oath.orgs.RENAME`).

Success: `200` with the updated `Organization`. `slug` and `createdAt` stay; `updatedAt` is the new time.

- `name` follows the same rule as for create. An empty name is `400 InvalidRequest`.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/delete`

Request body:

```json
{ "organization": "string" }
```

Auth: valid session, a sign-in from the last 15 minutes, and a second step from the last 15 minutes when the user has one. Needs the role permission `organization:delete` (`oath.orgs.DELETE`).

Success: `204` with no body. The organization, its members, invitations and active choices go.

- A stale sign-in is `403 FreshSignInRequired`; a missing or stale second step is `403 SecondStepRequired`.
- The app's hooks may refuse with `403 NotAllowed`.
- Attempts are limited: `429 RateLimited`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/leave`

Request body:

```json
{ "organization": "string" }
```

Auth: valid session, and the caller must be a member. No role permission is needed.

Success: `204` with no body. The caller's membership goes.

- The last owner cannot leave: `409 LastOwner`.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `404 OrganizationNotFound`, `409 LastOwner`, `429 RateLimited`, `500 ServerError`.

### GET `/org/members`

Query: `organization` (required).

Auth: valid session. The caller must be a member.

Success: `200`

```json
[ { "userId": "string", "email": "string", "name": "string or null", "image": "string or null", "role": "string", "joinedAt": 0 } ]
```

- Members, longest there first, at most 1000. Includes each member's address.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/members/role`

Request body:

```json
{ "organization": "string", "user": "string", "role": "string" }
```

Auth: valid session. Needs the role permission `member:update` (`oath.orgs.CHANGE_ROLE`). Giving the owner's role or taking it also needs a sign-in and a second step from the last 15 minutes.

Success: `204` with no body.

- `role` must be a role in `Settings.roles`, otherwise `400 InvalidRequest`.
- `user` must be a member of the organization, otherwise `404 MemberNotFound`.
- Nobody gives a role that may do more than their own, or touches a member who has more than they do: `403 NotAllowed`. Only an owner gives or takes the owner's role.
- The last owner cannot lose the owner's role: `409 LastOwner`.
- Giving the owner's role when the user already owns as many as `Settings.owned` allows: `409 TooManyOrganizations`.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 OrganizationNotFound`, `404 MemberNotFound`, `409 LastOwner`, `409 TooManyOrganizations`, `429 RateLimited`, `500 ServerError`.

### POST `/org/members/remove`

Request body:

```json
{ "organization": "string", "user": "string" }
```

Auth: valid session. Needs the role permission `member:remove` (`oath.orgs.REMOVE`). Removing an owner also needs a sign-in and a second step from the last 15 minutes.

Success: `204` with no body.

- `user` must be a member, otherwise `404 MemberNotFound`.
- Nobody touches a member who has more than they do, and only an owner removes an owner: `403 NotAllowed`.
- The last owner cannot be removed: `409 LastOwner`.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 OrganizationNotFound`, `404 MemberNotFound`, `409 LastOwner`, `429 RateLimited`, `500 ServerError`.

### GET `/org/invitations`

Query: `organization` (required).

Auth: valid session. Needs the role permission `invitation:create` (`oath.orgs.INVITE`), which also lets a member see open invitations because they hold addresses.

Success: `200`

```json
[ { "id": "string", "organizationId": "string", "email": "string", "role": "string", "inviterId": "string", "createdAt": 0, "expiresAt": 0 } ]
```

- Open invitations only, the latest first, at most 1000.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 NotAllowed`, `404 OrganizationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/invitations/create`

Request body:

```json
{ "organization": "string", "email": "string", "role": "string" }
```

Auth: valid session. Needs the role permission `invitation:create` (`oath.orgs.INVITE`), and the caller's role must be able to give `role`. Inviting with the owner's role also needs a sign-in and a second step from the last 15 minutes.

Success: `200` with the `Invitation`, and a letter is sent to `email` through `oath.Mailer`.

```json
{ "id": "string", "organizationId": "string", "email": "string", "role": "string", "inviterId": "string", "createdAt": 0, "expiresAt": 0 }
```

- `email` must be a valid address after trimming and lower-casing, otherwise `400 InvalidRequest`. The normalized form is stored and sent.
- `role` must be a known role in `Settings.roles`, otherwise `400 InvalidRequest`.
- Inviting an address that already has an open invitation from this organization replaces that invitation and sends a new letter, if the caller may give both the old and the new role. Otherwise `403 NotAllowed`. One whose sender is blocked can be replaced by anybody who may invite.
- An address that already belongs to a member: `409 AlreadyMember`. The check is only among the members of this organization, so the answer never says whether the address has an account.
- At `Settings.members` members: `409 TooManyMembers`. At `Settings.invitations` other open invitations, without those of blocked senders: `409 TooManyInvitations`.
- If the mailer refuses, the answer is `500 ServerError` and the invitation stays.
- Attempts and letters to one mailbox are limited: `429 RateLimited`. `ada+1@` and `ada+2@` count as one mailbox for this limit.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 FreshSignInRequired`, `403 SecondStepRequired`, `403 NotAllowed`, `404 OrganizationNotFound`, `409 AlreadyMember`, `409 TooManyMembers`, `409 TooManyInvitations`, `429 RateLimited`, `500 ServerError`.

### POST `/org/invitations/cancel`

Request body:

```json
{ "organization": "string", "invitation": "string" }
```

Auth: valid session. Needs the role permission `invitation:cancel` (`oath.orgs.CANCEL`).

Success: `204` with no body. The invitation is removed.

- An invitation of another organization, an expired one, or an unknown id: `404 InvitationNotFound`.
- A caller who may not give the offered role: `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `404 OrganizationNotFound`, `404 InvitationNotFound`, `429 RateLimited`, `500 ServerError`.

### GET `/org/invitations/received`

Auth: valid session.

Success: `200`

```json
[ { "id": "string", "organization": {}, "role": "string", "inviterEmail": "string", "inviterName": "string or null", "expiresAt": 0 } ]
```

- Standing invitations to the caller's address, the latest first, at most 100. Expired invitations and those whose inviter may no longer send the offered role are left out.

Errors: `401 Unauthorized`, `429 RateLimited`, `500 ServerError`.

### GET `/org/invitation`

Query: `id` (required).

Auth: valid session.

Success: `200`

```json
{ "id": "string", "organization": {}, "role": "string", "inviterEmail": "string", "inviterName": "string or null", "expiresAt": 0 }
```

- Only an invitation to the caller's address that still stands. Anything else, including another user's invitation, is `404 InvitationNotFound`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `404 InvitationNotFound`, `429 RateLimited`, `500 ServerError`.

### POST `/org/invitations/accept`

Request body:

```json
{ "invitation": "string" }
```

Auth: valid session, and the invitation must be for the caller's address.

Success: `200` with the `Membership`. The invitation is used up and the caller joins with its role.

```json
{ "organization": {}, "role": "string" }
```

- Unknown, expired, used, cancelled, rejected or another user's invitation, or one whose inviter may no longer send that role: `404 InvitationNotFound`.
- The organization is full: `409 TooManyMembers`. The user is in or owns as many organizations as the settings allow: `409 TooManyOrganizations`.
- Accepting does not make the organization active.
- The app's hooks may refuse with `403 NotAllowed`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `403 NotAllowed`, `404 InvitationNotFound`, `409 TooManyMembers`, `409 TooManyOrganizations`, `429 RateLimited`, `500 ServerError`.

### POST `/org/invitations/reject`

Request body:

```json
{ "invitation": "string" }
```

Auth: valid session, and the invitation must be for the caller's address.

Success: `204` with no body. The invitation is removed.

- Unknown, expired, used, already rejected or another user's invitation: `404 InvitationNotFound`.

Errors: `400 InvalidRequest`, `401 Unauthorized`, `403 OriginNotAllowed`, `404 InvitationNotFound`, `429 RateLimited`, `500 ServerError`.

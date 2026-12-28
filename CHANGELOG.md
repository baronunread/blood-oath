# Changelog

The server packages and the browser client carry the same version. Use the same one on both sides.

## Unreleased

- You choose how long things last, with `session_ms`, `idle_ms`, `recent_ms` and `link_ms` in `oath.Config`. [The defaults](https://oath.bloodpkgs.org/reference/options/) are the times of 0.1. The session cookie and the letters follow. `oath.sign_in_as` now also needs `oath.Auth`.
- **If you write your own `oath.Hooks`, add `second_step_changed`.** It is told inside the transaction when two-factor is turned on or off, when recovery codes are replaced, and when a passkey is added or removed, and it can refuse. An app without it no longer compiles; `oath.Hooks.None` needs nothing. `oath.twofactor.TwoFactor.With` now needs `oath.Hooks`, as `oath.Auth.With` does.
- **If you write your own `oath.orgs.Hooks`, add `joined`, `left` and `role_changed`.** They are told inside the transaction of each change to who is in an organization, and can refuse it. `left` says whether the member left, was removed or deleted their account. `oath.orgs.Hooks.None` needs nothing.
- The client lists `NotAllowed` for the calls these hooks can refuse: `orgs.leave`, `orgs.invitations.accept`, `twoFactor.turnOn`, `turnOff` and `newRecoveryCodes`, and `passkeys.add` and `remove`. Code that handles every error of one has to add it.
- The API keys guide shows [a person's key for one team](https://oath.bloodpkgs.org/guides/api-keys/#a-persons-key-for-one-team), which ends with their membership.
- Your app can block a user, for good or until a date: `oath.block_user`, `oath.unblock_user` and `oath.block_of`. Their sessions end at once, no way to sign in works, and their API keys stop. `oath.sign_out_user` ends every session without blocking. [The guide](https://oath.bloodpkgs.org/guides/blocking/). `oath.migrate()` adds three columns to `oath_users`.
- Moving from Better Auth: banned users now move, and are blocked with the same reason and end. They were left behind before. Name `banReason` in `UserTable.ban_reason` to keep the reason. `Why.Banned` is gone.
- New error: `Blocked`, in `oath.Error` and in the client, for somebody who gives the right password, GitHub account or passkey and is blocked. Code that lists every error has to add it.
- API keys: several servers can share the request limit of a key. Set `oath.keys.Settings.count_in_database`, which is off by default, and a restart keeps the counts too. Every request with a key that is let through then writes to the database, and on SQLite those writes queue. `oath.keys.migrate()` adds two columns to `oath_keys`.
- API keys: two requests in the same moment could start a new window over and get a few extra requests through. They no longer can.

## 0.1.1 (2026-12-28)

Needs **Blood 0.0.25**. The browser client is the same as 0.1.0, with the new number.

- Blood 0.0.23 and later no longer read a whole SQLite table again after a rollback. We measured it: 0.03 ms instead of 400 ms on a 420 MB file.
- Moving from Better Auth: the report now lists and counts the members and open invitations of an organization that is left, with the new reason `OrganizationNotMoved`. If your code has a `match` on `oath.better_auth.Why`, add it there.

## 0.1.0 (2026-12-25)

The first release of the server packages. Needs **Blood 0.0.23**.

**Not for real users.** Blood is early pre-alpha, and its cryptography and TLS are unaudited. [What has to change first](https://github.com/baronunread/blood-oath/issues/15).

### Server

- **Accounts** (`oath`, `oath.http`): sign up with a confirmed address, sign in, sign out, forgotten and changed passwords, a list of sessions, and deleting the account.
- **Changing the address of an account.** It asks for the password and a recent sign-in, confirms the new address with a link, and tells the old one.
- **GitHub sign-in** (`oath.github`). It never joins accounts by e-mail address.
- **Two-factor** (`oath.twofactor`): authenticator apps and recovery codes.
- **Passkeys** (`oath.passkeys`): instead of a password, or as the second step.
- **Organizations** (`oath.orgs`): members, invitations, and roles and permissions of your own.
- **API keys** (`oath.keys`) for people and organizations, with permissions, an end and a request limit.
- **Device login** (`oath.device`) for command line tools.
- **Letters** (`oath.mail`, `oath.mail.cloudflare`): a queue in memory that tries again, and Cloudflare Email Sending.
- **Moving from Better Auth** (`oath.better_auth`): users, passwords, second steps, organizations, API keys and passkeys. Tried on databases made by Better Auth 1.7, on SQLite and PostgreSQL.
- **Test helpers** (`oath.testing`) for the tests of your own app.
- SQLite and PostgreSQL. `oath.migrate()` makes the tables and upgrades them.

### Browser client

`blood-oath` on npm. Changes since 0.0.1:

- **Breaking:** `signIn.email` answers `SignedIn` or `SecondStep`. Before, it answered with the session.
- New: `secondStep`, `account.delete`, `email.change` and `email.confirm`.
- New entry points: `blood-oath/passkeys`, `/two-factor`, `/orgs`, `/keys` and `/device`.
- New errors: `InvalidState`, `InvalidAnswer`, `SecondStepRequired`, `NotAllowed` and `NoPassword`.

### Tested on

- Every push: SQLite and PostgreSQL, and the example app in Chrome, Firefox and WebKit.
- Passkeys: Android, Safari on a Mac, and simulated devices and USB keys in Chrome.

Have an iPhone, Windows Hello or a security key? [Tell us how it goes](https://github.com/baronunread/blood-oath/issues/18).

## Client 0.0.1 (2026-12-24)

The first browser client on npm: sign-up, sign-in, passwords, sessions and GitHub.

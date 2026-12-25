# Changelog

The server packages and the browser client carry the same version. Use the same one on both sides.

## 0.1.0 (not released yet)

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

### Not tried yet

- Passkeys worked on Android and in Safari on a Mac. Nobody has tried a physical security key, an iPhone, or a real passkey in Firefox.
- GitHub sign-in was tried with one real account. Adding GitHub to an account with a password, and removing it, ran only against a stand-in.
- No real letter has been sent through Cloudflare.

## Client 0.0.1 (2026-12-24)

The first browser client on npm: sign-up, sign-in, passwords, sessions and GitHub.

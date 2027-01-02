# Changelog

The server packages and the browser client carry the same version. Use the same one on both sides.

## 0.4.0-rc.2 (2027-01-02)

Needs **Blood 0.0.28** or newer; tested on Blood 0.0.28 and Blood 0.0.30.

- **Blood compiler support window.** Oath now builds and passes on Blood 0.0.28 and 0.0.30, with a minimum of 0.0.28. CI runs `blood`, `mongo`, `proofs`, `example`, `demo` and `install` on both compilers. The 0.0.28 cell uses the shipped `package.lock`; the 0.0.30 cell runs `blood pkg update` in the runner checkout. The README app and guide are built as outside consumer apps on both versions, catching manifest mistakes such as a missing `crypto.awslc` cap.
- **MongoDB client v0.3.1.** The vendored `mongo.blood` is now upstream v0.3.1, which includes the `tls.Tls` provider changes and the Blood 0.0.30 fix. Only upstream's `toolchain` line is removed. Workspace packages pin `bson` v0.1.6 and `package.lock` is updated to match. The MongoDB guide shows the direct `tls` dependency and only the `mongo -> tls.io` grant.
- **Keyed recovery codes.** New two-factor recovery codes are stored as `hmac1:<key_id>:<64 hex>`, a keyed HMAC-SHA-256 under a purpose-derived HKDF-SHA-256 subkey of the two-factor key. Legacy bare SHA-256 rows and codes moved from Better Auth still verify and delete one row. Replacing codes moves the person to the current key and the keyed format. New keyed codes fail closed when their key is missing; legacy rows still work without a key. If hashing the replacement codes fails, `new_recovery_codes` rolls back instead of consuming the answer and deleting the old codes.
- **Sealed envelope v2.** New two-factor secrets use the `gcm2:` envelope: AES-256-GCM under a purpose-derived key from HKDF-SHA-256 over `crypto.Crypto`, with purpose and user bound in the AAD. Existing `gcm1:` and legacy ChaCha20-Poly1305 rows still open under the current or an old key; using or rotating a row re-seals it in `gcm2:` under the current key. No schema columns changed.
- **Password hashing decision.** Password hashing stays behind `crypto.Crypto`; there are no custom hash or verify callbacks. Tune Argon2id through `oath.Config.hash` and `hashes_at_once`, and choose the provider at the root (`crypto.awslc`, `crypto.Unaudited` or a custom `crypto.Crypto` layer).
- **Two-factor cutover is one-way.** 0.4 writes two-factor secrets as `gcm2:` when one is used or rotated and writes new recovery codes as `hmac1:`. A 0.3 server cannot read either format, so a rolling deploy or rollback to 0.3 can reject authenticator codes and recovery codes. Back up first, stop all 0.3 servers before any 0.4 server handles authentication, and do not roll back to 0.3 after 0.4 has handled authentication unless you restore the backup. If you need rolling deploys, first ship a release whose readers understand both formats without enabling the new writes.
- **Safer SQL commit failures.** A SQL commit timeout now maps to `StoreError.UnknownOutcome` instead of `Retry`, because the reply may have been lost after PostgreSQL committed. Busy and aborted transactions still retry; migration commits use the same rule.
- **MongoDB hardening.** An API key's `ends_at` accepts only a missing field, null or a BSON integer; another type fails `StoreError.Internal` instead of never expiring. A store whose client is already connected and starts while MongoDB is down answers `StoreError.Unavailable` and checks the topology again until it recovers; standalone servers and sharded clusters stay refused. The store asks for primary reads, so on a connection that discovers the primary sign-out, blocking and credential changes apply at once even with another read preference; a `directConnection` to a secondary or majority reads with `w=1` writes can still see stale data. `oath.block_user`'s doc example now shows the retry-friendly form.
- **Tests.** The suite is now 401 tests, adding RFC 5869 HKDF vectors, keyed recovery-code and rotation tests, legacy format and envelope rotation tests, an AWS-LC parity test, SQL commit-timeout mapping tests, wrong-typed `ends_at`, topology recovery and primary read preference tests. The full suite passes on Blood 0.0.28 and Blood 0.0.30 across SQLite, PostgreSQL and MongoDB.

## 0.3.1 (2027-01-02)

Needs **Blood 0.0.28**.

- **Blood 0.0.30 manifests.** Shipped manifests and the `blood-oath upgrade` 0.3 recipe now declare `caps: [.Random]` on `crypto.awslc`, as Blood 0.0.30 requires; Blood 0.0.28 accepts the same line. The floor stays 0.0.28.
- **One passkey retry budget.** `oath.with_write_tries` and `oath.sign_in_as_with_tries` let passkeys use one 2,145-attempt budget instead of four nested retry loops. `oath.with_write` and `oath.sign_in_as` keep 64 retries by default.
- **Passkey retry classification.** `oath.UseUp` gains `.Retry`, so a transient `StoreError.Retry` from passkey use-up retries the transaction instead of becoming `oath.Error.Internal`. If you match on every `oath.UseUp`, add a `.Retry` arm. `.Failed` still maps to `Error.Internal`.
- **Upgrade command.** Patch and prerelease targets now use the recipe for their release line, so `bunx blood-oath@0.3.1 upgrade` runs the 0.3 recipe.
- **Tests.** Added a 24-contender MongoDB passkey stress test and SQLite retry tests for transient and exhausted `use_passkey` failures. The suite is now 385 tests.

## 0.3.0 (2026-12-31)

Needs **Blood 0.0.28**.

This release separates the rules from the database, adds MongoDB, and moves password hashing and TLS to Blood's `crypto.Crypto` and `tls.Tls` providers. It is a breaking change for every app.

Upgrading from 0.2:

- **Blood 0.0.28.** Add `tls`, `crypto`, `crypto.awslc` and `tls.awslc` to `deps` (AWS-LC needs `allow_ffi: true`), put `.Fs` and `.Random` in explicit `Package.caps`, and provide `crypto.awslc.Sys, crypto.awslc.Live, tls.awslc.Sys, tls.awslc.Live` at the root (or `crypto.Unaudited`/`tls.Unaudited` for pure-Blood backends). Root `Grant`s need `source: .Blood`, `sql.sqlite`/`bsqlite` need `.Random`, the old `http -> tls` and `oath -> sql` grants go away, and `http -> tls.io` stays with a source. Argon2id now uses `crypto.Crypto`; code calling `oath.better_auth` or the moving helpers directly adds `needs { crypto.Crypto }`. Tests can use `crypto.Unaudited` and `tls.Disabled`, and `sql.sqlite.Memory` needs a `std.sys.Random` provider. The crypto service does not expose scrypt, SHA-256, HMAC-SHA-1, legacy ChaCha20-Poly1305 rows, SipKey or constant-time compare, so those stay on `std.crypto` in 0.3.0.
- Rules packages no longer depend on SQL or fail `sql.Error`. Their public functions fail `oath.StoreError` (`Unavailable`, `Conflict`, `Retry`, `UnknownOutcome`, `Internal`). Add the storage providers (`oath.sql` or `oath.mongo`, plus each feature's `.sql` or `.mongo` provider) and provide their layers next to the database driver.
- Transactional hooks in `oath.Hooks` and `oath.orgs.Hooks` take `mut tx: oath.Tx` and fail `{ oath.HookError, oath.StoreError }`. On SQL, write app rows through `provide { sql.InTx(oath.sql.in_tx(tx)) } { ... }` and map `sql.Error` with `oath.sql.store_error(e)`. On MongoDB use the `oath.mongo` document helpers. They may run more than once when their transaction retries (MongoDB write conflicts, SQL serialization failures and deadlocks), so make them idempotent and keep external side effects out: writes through `tx` follow the transaction, while mail, queues and other external effects belong in `signed_in`, `after_create` or after the call returns.
- `oath.block_user`, `oath.unblock_user`, `oath.sign_out_user`, `oath.orgs.user_deleted`, `oath.orgs.cancel_invitations_of`, `oath.keys.delete_all` and `oath.SecondStep.check` take `oath.Tx`; use `oath.with_write` or pass the transaction from a hook. `oath.SecondStep.kinds` fails `StoreError`.
- `oath.sign_in_as` takes a closure `|mut tx: oath.Tx| -> oath.UseUp` instead of `use_up: sql.Query`.
- Moving APIs moved to the SQL providers: `oath.sql.add_moved_user`, `oath.orgs.sql.add_moved*`, `oath.keys.sql.add_moved`, `oath.twofactor.sql.add_moved_secret` and `oath.passkeys.sql.add_moved`. `oath.migrate_package` moved to `oath.sql.migrate_package`. `oath.better_auth` is SQLite and PostgreSQL only in 0.3.
- Tests that call `oath.migrate()` need `oath.sql.Sql` (and the feature `.sql` layers) in their `provide`.
- `blood-oath upgrade` on npm handles the mechanical parts: tags, client version, provider deps and single-line hook signatures. The 0.3 recipe also adds the Blood 0.0.28 crypto/TLS dependencies, fixes simple one-line grants and SQLite caps, and warns about hook replay. It leaves hook bodies, `provide` blocks, provider layers and migrations to you and prints the list. [Upgrading](https://oath.bloodpkgs.org/guides/upgrading/) has the full steps. `blood check` will point at the rest.

What is new:

- **Cleanup.** Write retries across the rules and MongoDB providers now share `oath.with_write`'s rollback, backoff and jitter. The Mongo actor uses one transaction helper, and the SQL and Mongo error and document helpers are centralized. No API changes.
- **Two-factor secrets on AWS-LC.** New two-factor secrets are sealed with AES-256-GCM through `crypto.Crypto`; rows sealed by 0.3.0-rc.1 and earlier still open through the legacy ChaCha20-Poly1305 path. The AES-GCM provider is covered by the native AWS-LC test.
- **Blood 0.0.28 crypto and TLS providers.** `oath` hashes and verifies Argon2id passwords through `crypto.Crypto`; the example, demo and guide entry points wire `crypto.awslc` and `tls.awslc`, while tests use `crypto.Unaudited` and `tls.Disabled`. A native AWS-LC known-answer test proves the provider matches the existing PHC format. HTTP, PostgreSQL and MongoDB store packages require `tls.Tls`; the Mongo client is vendored from `mongo.blood` v0.2.3 and patched for Blood 0.0.28's TLS needs.
- **MongoDB.** A third database, requiring a one-node replica set or larger. Rules stay backend-neutral; `oath.sql` and the feature `.sql` packages keep SQLite and PostgreSQL unchanged, while `oath.mongo` and the feature `.mongo` packages implement the same stores on MongoDB.
- **Safer retries and handles.** SQL busy/deadlock/serialization failures retry as `StoreError.Retry`, failed commits roll back before retrying so connections are not leaked, `Orgs.create` hook conflicts retry, and the core Mongo writes run in bounded transactions so a write conflict cannot stall the whole store actor. Mongo transaction handles are unique across actors and unknown handles fail; body errors that cannot have committed retry instead of surfacing as `UnknownOutcome`.
- **Mongo app setup.** Use `oath.mongo.with_client(client, db, { jobs => ... })` and provide `oath.mongo.Mongo(jobs)` plus the feature `.mongo` layers inside it. Collections match the old tables; `migrate()` creates unique and lookup indexes idempotently and answers how many were newly created, so a repeat call returns 0 like a repeat SQL migration. There is no schema-version table, and index creation is safe to call again.
- **Transactions and hooks on MongoDB.** A session-owning actor task keeps every `mongo.Session` on its own stack, so `oath.Tx` stays neutral and hooks run in the same transaction. App hooks write collections with `oath.mongo.insert_doc`, `find_doc`, `update_doc`, `delete_doc`, `count_docs` and their variants. Write conflicts retry the whole transaction, so keep external side effects outside transactional hooks.
- **Locks and deletes.** MongoDB has no row locks or foreign keys. The Mongo stores use document locks (`_lock` and `oath_locks`), explicit child deletes and checks for non-cascading references instead. Standalone and sharded deployments are refused; `oath.mongo.topology(client)` reports which one it found.
- **Expiry.** All expiry checks stay in code. TTL indexes are optional cleanup only and are not created by the core store.
- **Retries.** `oath.with_write` retries `StoreError.Retry` up to 64 times with bounded spin backoff and per-transaction jitter. `UnknownOutcome` is never retried.
- **Mongo helpers.** `oath.mongo` adds unbound reads, `ensure_index`, `ensure_index_new`, `list_indexes`, `required_i64` and `TxContext.run_unbound`. `ensure_index_new` answers whether an index was missing before creating it, and `required_i64` is the strict decoder used for security-sensitive fields. Unbound writes are not safe while another task may hold an open transaction on the same document.
- **Fail-closed Mongo reads.** A missing or wrong-typed `blocked_until` (or another security field read through `required_i64`) fails `StoreError.Internal` instead of decoding as zero and unblocking a user. This covers core sessions, blocks, sign-in, reset challenges, limits, API-key owner blocks, organization invitations and device approvals.
- **Upgrade command.** `blood-oath upgrade` is dry-run by default, with `--write`, `--to`, `--tag`, `--dir`, `--install`, `--no-lock` and `--no-check`. It covers the 0.1 to 0.2 and 0.2 to 0.3 recipes.
- **Tests and CI.** The whole workspace now runs on SQLite, PostgreSQL and MongoDB: 382 tests. MongoDB 7 runs in CI on a `mongo:7` replica set in the `mongo` job, which sets `MONGO_URL`. The `blood` job has no MongoDB, and MongoDB tests return early and count as passed when `MONGO_URL` is unset. The example app has a local fake GitHub browser test. CI caches the Blood toolchain and package store, builds the README and guide apps in parallel, and no longer makes docs deployment wait for `install`.

## 0.2.0 (2026-12-28)

Needs **Blood 0.0.25**.

Upgrading from 0.1:

- People notice nothing. Sessions, links in letters, second steps, API keys, organizations and invitations carry over. The migrations add columns when the app starts. Call `migrate()` of every package you use before you serve.
- **Your own `oath.Hooks` needs one more function, and your own `oath.orgs.Hooks` three.** Empty ones do:

  ```blood
  // oath.Hooks
  fn second_step_changed(mut _tx: sql.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, sql.Error } {}

  // oath.orgs.Hooks
  fn joined(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _role: str) -> () fails { oath.HookError, sql.Error } {}
  fn left(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _how: oath.orgs.Leaving) -> () fails { oath.HookError, sql.Error } {}
  fn role_changed(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, sql.Error } {}
  ```
- A `match` over every `oath.Error` needs `Blocked`, and one over every `oath.ConfigError` needs `Lasting`. A call of `oath.sign_in_as` needs `oath.Auth`.
- **Block nobody until every server runs this version.** 0.1 knows nothing about blocks and signs a blocked user in. If you go back to 0.1, no block counts while it runs. Afterwards call `oath.sign_out_user` for everybody who is blocked: those in `oath_users` whose `blocked_until` is later than now. It ends the sessions 0.1 gave them, and leaves the block as it is. Also look for API keys and organizations they made meanwhile.
- Did you move from Better Auth with 0.1? It left banned users behind and didn't block them. Look up their addresses in your old `user` table: block whoever has one here, and refuse the others in `may_sign_up`. Don't run the move again for this.
- Update the client too. The one of 0.1 goes on working, but shows a blocked user a failed request.

What is new:

- You choose how long things last, with `session_ms`, `idle_ms`, `recent_ms` and `link_ms` in `oath.Config`. [The defaults](https://oath.bloodpkgs.org/reference/options/) are the times of 0.1. The session cookie and the letters follow. `oath.sign_in_as` now also needs `oath.Auth`.
- `second_step_changed` in `oath.Hooks` is told inside the transaction when two-factor is turned on or off, when recovery codes are replaced, and when a passkey is added or removed, and it can refuse. `oath.twofactor.TwoFactor.With` now needs `oath.Hooks`, as `oath.Auth.With` does.
- `joined`, `left` and `role_changed` in `oath.orgs.Hooks` are told inside the transaction of each change to who is in an organization, and can refuse it. `left` says whether the member left, was removed or deleted their account.
- The client lists `NotAllowed` for the calls these hooks can refuse: `orgs.leave`, `orgs.invitations.accept`, `twoFactor.turnOn`, `turnOff` and `newRecoveryCodes`, and `passkeys.add` and `remove`. Code that handles every error of one has to add it.
- The API keys guide shows [a person's key for one team](https://oath.bloodpkgs.org/guides/api-keys/#a-persons-key-for-one-team), which ends with their membership.
- Your app can block a user, for good or until a date: `oath.block_user`, `oath.unblock_user` and `oath.block_of`. Their sessions end at once, no way to sign in works, and the API keys they own as a user and the invitations they sent stop. `oath.orgs.cancel_invitations_of` cancels those invitations for good. `oath.sign_out_user` ends every session without blocking. [The guide](https://oath.bloodpkgs.org/guides/blocking/). `oath.migrate()` adds three columns to `oath_users`.
- Moving from Better Auth: banned users now move, and are blocked with the same reason and end. They were left behind before. Name `banReason` in `UserTable.ban_reason` to keep the reason. `Report.banned` lists those it couldn't block, such as somebody who never confirmed their address. `Why.Banned` is gone.
- New error: `Blocked`, in `oath.Error` and in the client, for somebody who gives the right password, GitHub account or passkey and is blocked.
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

# Blood Oath: MVP plan

Date: 2026-12-24. Status: steps 0 to 6 of section 10 are built. Decisions are in section 13. Sections 6 and 7 describe the code as it is; the rest is the plan as it was accepted.

## 1. Short version

- **What it is:** accounts and sign-in for Blood apps, in the spirit of Better Auth.
- **MVP:** e-mail and password, sessions, GitHub sign-in, an adapter for Blood's own HTTP server, SQLite and PostgreSQL, a small browser client.
- **Not for real users.** Blood calls itself pre-alpha and says its cryptography and TLS are unaudited. The MVP is for demos and development.
- **The main question:** artery, another Blood project, already has a good login package. Blood-oath only makes sense if it does what artery.login doesn't: work without artery's framework, ship a browser client, and grow towards passkeys, API keys, device login and organizations.
- **Size:** about 5 to 6.5 agent hours, plus your review (section 11).

### How this was checked

- I read source code. I did not build, test or run any of the external code.
- "Blood has X" therefore means "the source has X", not "X works".

| Project | Commit read | Licence |
|---|---|---|
| anomalyco/blood | `accd4634` (`dev`, 2026-12-23) | MIT |
| DavideCarvalho/artery | `1a058a4b` (v0.13.0) | MIT, except its Blood guide cards |
| better-auth/better-auth | `7c1e9f9e` (v1.7.32) | MIT |
| ericfode/blood-oauth | `e4742180` (v0.1.0) | MIT |
| ericfode/blood-passkey | `eb1194db` (v0.1.0) | MIT |
| amandamartin-dev/blood-authkit | `893c28b9` | MIT |

## 2. Better Auth's model

### How it works

- **Four tables:** `user`, `session`, `account`, `verification`. A fifth, `rateLimit`, is optional.
- **Accounts:** one row for each way a user can sign in. The password hash is on an account row, not on the user.
- **Verification:** short-lived values such as e-mail links and OAuth state.
- **Plugins:** objects in a list, each with endpoints, tables, hooks, rate limits and error codes.
- **Database adapters:** one generic interface that takes model and field names as strings, with atomic "take one" and "add one" operations.
- **Client:** turns method calls into request paths and keeps the session in a small reactive store.

### Copy

| What | Why |
|---|---|
| The four-table split | New sign-in methods need no change to the user table |
| One mount path, such as `/api/auth` | Easy to add to any app |
| Atomic take and add | Single-use links and rate limits stay correct when requests race |
| Session freshness | Sensitive actions need a recent sign-in |
| Fixed error codes | Clients don't match on text |
| Checking redirect targets | Stops open redirects. The first version allows local paths only |
| Fetch Metadata checks | Protects sign-in itself against cross-site requests |
| Password length 8 to 128 | A sensible default; the upper limit also bounds hashing input |

### Change

| Better Auth default | Blood-oath |
|---|---|
| Session token stored as is in the database | Store only its SHA-256, so a leaked database gives no usable sessions |
| Verification identifiers stored as is | Store only the hash |
| OAuth tokens stored as is unless an option is on | Don't store them in the MVP: read the profile, then drop the token |
| Reads the client IP from `X-Forwarded-For` | Believe it only when the app names its trusted proxy |
| Can link a new provider to an existing user with the same e-mail | Never link by e-mail; the user signs in first, then links |
| Rate limits off in development | Always on; tests change the numbers |

### Leave out

- **The runtime plugin list.** Blood closures can't be stored in fields, so it can't be ported as it is. Extensions become packages chosen at compile time.
- **The generic adapter.** Blood's `sql.Db` already covers SQLite and PostgreSQL.
- **Session data cached in the cookie.** It delays sign-out and revocation.
- **Renaming tables and fields, a second storage such as Redis, a base URL taken from the request, framework bindings.** They add ways to get it wrong and the MVP doesn't need them.

## 3. Blood today

### Pace

- The repo was created on 2026-12-12 and has about 1,445 open issues.
- v0.0.19, v0.0.20 and v0.0.21 came out within about 26 hours.
- Its docs say there is no backward compatibility before 1.0.
- Artery and the three auth projects say they were tested on 0.0.19.

### What we can use

| Part | State in source | What it means for us |
|---|---|---|
| Argon2id | Present; unit tests with RFC vectors | Our password hash. Returns raw bytes, and I found no standard hash string format in `std/crypto`, so we write that |
| scrypt, PBKDF2 | Present | Not needed. Blood's own docs prefer Argon2id |
| Constant-time compare, SHA-256, HMAC, `Secret`, `Redacted` | Present | Use for tokens and to keep secrets out of logs |
| `std.sys.Random` | Uses the operating system's generator | For every token. Never `std.rand`, which is predictable |
| `sql`, `sql.sqlite`, `sql.pg` | Transactions, `RETURNING`, migrations, typed rows | Our storage layer |
| bsqlite | SQLite written in Blood | Use it through `sql.sqlite`, which turns foreign keys on and sets the clock |
| pg | SCRAM-SHA-256; TLS 1.3 only; IPv4 only | Fine for development |
| http | App service, router, cookies, tests without sockets | Our first adapter |
| ratelimit | In memory, per process | Not enough. We count in the database |
| verify | Property tests, model checking, linearizability | For races on single-use tokens |
| jwt | HS256/384/512 and EdDSA; RS256 and ES256 only through a callback; no key-set fetch | Not needed for GitHub. Needed later for Google |

### Missing or unstable

- **No audit.** Argon2, scrypt and PBKDF2 are also outside Blood's constant-time and Wycheproof CI checks.
- **No client address in `http.Request`** (blood issue #315, open). Per-IP limits need a trusted proxy header or a value from the app.
- **Hashing blocks.** Argon2id runs on the calling thread, and `http.serve` runs handlers on its event loop. A few sign-ins at once can stall the server. This is the first thing to measure.
- **Crashes skip clean-up.** A trap doesn't run `defer`, so secrets may stay in memory.
- **HTTP client:** TLS 1.3 only, IPv4 only, no proxy support. GitHub sign-in depends on it.
- **Predictable hash in `std.Map`.** Use `std.SecureMap` for keys that come from users.
- **SQLite durability:** `sql.sqlite` uses `synchronous = NORMAL`, so a power cut can lose the last commits. A revoked session could come back.
- **Migrations share one number line** between the app and its libraries, and a lower number added later is refused. The app must tell us our first number.
- **I found no cross-site request (CSRF) helper on the server side of `pkg/http`.** We write our own.

## 4. What already exists

| Project | What it is | Use |
|---|---|---|
| **artery.login**, `.sql`, `.oauth` | E-mail and password, reset, TOTP, recovery codes, sessions, account deletion, OAuth. About 2,700 lines without tests. Tied to artery's HTTP, mail and diagnostics packages | Best reference. Reuse its security design, and small parts with credit |
| **artery.authkit** | Argon2id hash strings, access tokens, PKCE, password rules, lockout | Hash string code and PKCE are worth adapting |
| **artery.session** | Stores values and flash messages for a visitor. Its ids are predictable (`sess_1`) | Don't use it for sign-in |
| **blood-passkey** | WebAuthn checks as plain functions, about 830 lines without tests | Best candidate for direct reuse in the passkey step |
| **blood-oauth** | An OAuth 2.1 **server**, for MCP. Not social sign-in | Not needed. Copy its shape: a pure core, a thin HTTP adapter, shared tests for every store |
| **blood-authkit** | A demo of WorkOS hosted login that starts Node to check tokens | Nothing to reuse |

- Artery's README says its OAuth code has never run against Google or GitHub.
- Artery has no passkeys, and I found no browser client, organizations, API keys or device login in its login packages.
- Blood itself is under two weeks old, so everything built on it is new too. Pin exact commits and expect them to move.

**Worth taking from artery.login:**

- Hashed 256-bit tokens, and a new token at every sign-in.
- A version number on the user, so a password change ends sessions and links even if a request races with it.
- The password is asked again when an e-mail address is confirmed. Otherwise someone can register your address with their password and wait for you to click the link.
- Link tokens after `#` in the URL, so they don't reach server logs.
- An attempt is counted before the password is checked, and a limit on how many hashes run at once.

## 5. Scope

### In the MVP

- Sign up with e-mail and password, and confirm the address.
- Sign in, sign out, get the current session.
- Forgot, reset and change password.
- List sessions, end one, end all others.
- GitHub sign-in, link and unlink. The last sign-in method can't be removed.
- Rate limits stored in the database.
- SQLite and PostgreSQL.
- An adapter for `pkg/http`.
- A small typed browser client.
- One example app.

### After the MVP

The list is kept as [issues](https://github.com/baronunread/blood-oath/issues), in three groups:

1. [First](https://github.com/baronunread/blood-oath/issues?q=is%3Aopen+label%3Afirst): installing, real e-mail, a guide.
2. [Next](https://github.com/baronunread/blood-oath/issues?q=is%3Aopen+label%3Anext): e-mail change and account deletion, hooks, OpenID, tokens and a Blood client.
3. [Later](https://github.com/baronunread/blood-oath/issues?q=is%3Aopen+label%3Alater): passkeys, two-factor, organizations and the rest.

[What stops it from being used in production](https://github.com/baronunread/blood-oath/issues/15) has an issue of its own.

### Left out

- Real users, publishing, an artery adapter, SAML, enterprise SSO, SMS, user names, anonymous users, an admin screen, UI components, importing Better Auth data.

## 6. Public API

### Packages

| Package | Holds | Access it needs |
|---|---|---|
| `oath` | Rules, storage, mail interface, the GitHub flow | Clock and random |
| `oath.http` | Routes, cookies, origin checks and serving for `pkg/http` | What `pkg/http` needs: clock, files, network, process, random, scheduler |
| `oath.github` | The three requests to GitHub | The same, for Blood's HTTP client |
| `client/` | Effect browser client | None |

Blood gives each package only the access you grant it. `oath`, which holds the rules, can't reach the network or the disk.

### Setup

See the README and `example/example.blood`. Three things differ from the first sketch:

- `oath.http` is built on `http.Exchange`, not `http.App`, because only that can move a route off the server's own thread.
- Blood's worker handlers can't use a database, because `sql.Db` isn't `shareable`. A forked thread can. `oath.http.serve` hands each auth request to one of a few such threads and lets 16 more wait; the rest get a 503.
- The path and the header with the client's address are in `oath.http.Options`, not in `oath.Config`.

### Services

- `oath.Mailer`: the app writes it. It must queue the letter and return quickly (section 8, point 6).
- `oath.Github`: `oath.github.Live`, or `oath.Github.None` for an app without it.
- `oath.Auth`: every operation. It knows nothing about HTTP, so another server needs only an adapter like `oath.http`.

### Routes, under `/api/auth`

| Method | Path |
|---|---|
| POST | `/sign-up/email`, `/sign-up/confirm`, `/sign-in/email`, `/sign-out` |
| POST | `/password/forgot`, `/password/reset`, `/password/change` |
| GET | `/session`, `/sessions`, `/accounts` |
| POST | `/sessions/revoke`, `/sessions/revoke-others` |
| POST | `/sign-in/github`, `/accounts/link/github`, `/accounts/unlink` |
| GET | `/callback/github` |

### Browser client

- Written for Effect 4: typed errors, redacted passwords, the session as a stream. `effect` is a peer dependency.
- `client/src/Api.ts` defines the whole HTTP API as schemas. The client and its fake test server come from it.
- The token stays in an HttpOnly cookie. The client never sees it.
- See `client/README.md` and `client/CONTRACT.md`.

## 7. Data model

Times are milliseconds and are passed in as values. Ids are UUID v7 text.

**`oath_users`**

| Column | Notes |
|---|---|
| `id` | Primary key |
| `email` | Unique, normalized |
| `name`, `image` | Optional |
| `credential_version` | Goes up when the password changes |
| `created_at`, `updated_at` | |

**`oath_accounts`**: one row per sign-in method

| Column | Notes |
|---|---|
| `id`, `user_id` | Deleted with the user |
| `provider`, `subject` | Unique together. `password` with the user id, or `github` with GitHub's numeric id |
| `password_hash` | Only for `password` |
| `created_at`, `updated_at` | |

**`oath_sessions`**

| Column | Notes |
|---|---|
| `id`, `user_id` | The id is safe to show in a session list |
| `token_hash` | Unique. SHA-256 of the cookie value |
| `credential_version` | Must match the user's, checked at every read |
| `signed_in_at` | For freshness |
| `last_seen_at`, `idle_expires_at`, `expires_at` | 7 days idle, 30 days at most |
| `user_agent` | Shortened, for the session list |

**`oath_challenges`**: anything that can be used once

| Column | Notes |
|---|---|
| `token_hash` | Primary key |
| `kind` | `sign_up`, `reset`, `github`; later `passkey` |
| `user_id` | For `reset`, and for `github` when it is being added to an account |
| `credential_version` | For `reset`: the version the link was made for |
| `email`, `name`, `password_hash` | For `sign_up` |
| `state_hash`, `verifier`, `redirect_to` | For `github` |
| `attempts` | A sign-up link stops working after 10 |
| `created_at`, `expires_at` | |

**`oath_limits`**: `key` (hashed), `count`, `blocked_until`, `expires_at`.

- Passwords: 5 free attempts, then a wait of 1 second that doubles up to 5 minutes. Letters: 3 free, then 1 minute up to 1 hour.
- A stranger can keep an address waiting for as long as they like. So a browser that signed in before, or used a mailed reset link, counts for itself.
- A right password counts like a wrong one. Otherwise the waiting times would say when the owner signs in.
- Sign-up letters are counted by mailbox (`ada+1@` is `ada@`). Reset letters are counted by address, or asking for `ada+1@` would keep `ada@` from getting hers.

**`oath_browsers`**: `token_hash`, `user_id`, `expires_at`. The cookie behind that rule. It opens nothing, and a new password makes it worthless. At most 100 for each user, like sessions.

- **No user exists before the address is confirmed.** Sign-up only writes a challenge. An unconfirmed sign-up can't reserve someone's address, and every user has a confirmed one.
- **Challenges are taken with `DELETE ... RETURNING`.** When two requests race, one gets the row.
- **Unlinking locks the user's row before it counts.** In PostgreSQL a plain transaction would let two unlinks leave no sign-in method.
- **A session is stamped with the `credential_version` read together with the password hash**, never with the one current when the row is written.

These rules, the confirmation link and the GitHub cookie are modelled in `proofs/` and checked in every order of events.

A seventh table, `oath_migrations`, holds the number of the last step that `oath.migrate` applied. The app's own steps stay in Blood's `schema_migrations`: that list refuses a number below its highest, so sharing it would stop an app from starting once both sides add tables.

## 8. Security points that need review

A person or a separate agent who didn't write the code should review each of these.

1. **Blood's own cryptography.** We can't fix this. A warning goes in the README, the docs and the startup log.
2. **Argon2id settings and load.** Start from 19 MiB, 2 passes, 1 lane, as artery does. Cap how many run at once and refuse extra requests quickly.
3. **Password limits.** Check length before hashing.
4. **Cookies.** `__Host-` prefix, HttpOnly, Secure, SameSite=Lax. Plain `http://localhost` needs a different name without the prefix, and that must be impossible for any other origin.
5. **Cross-site requests.** Changing requests need a JSON content type and an allowed `Origin`, and are refused when the browser marks them cross-site. The GitHub callback is a GET, so it relies on its state value.
6. **Finding out who has an account.** Sign-up, sign-in and forgot-password must give the same answer and take similar time for known and unknown addresses. Sending mail during the request would break this, so the mailer has to queue.
7. **Rate limits and lockout.** Counting per address lets an attacker lock someone out. Prefer growing delays to a hard lock, and test it.
8. **Races.** Two uses of one link, a sign-in during a password change, two GitHub callbacks, two unlinks that would leave no sign-in method.
9. **GitHub sign-in.** State and PKCE tied to the browser, exact callback address, no redirects followed, numeric id as the identity, only the primary verified e-mail.
10. **Same e-mail from GitHub and an existing user.** Refuse, and ask the person to sign in and link. Linking needs the same address too. Better Auth can link here in some cases; we don't.
11. **Redirect targets.** Local paths only. Try `//host`, backslashes and encoded forms.
12. **Logs and errors.** No tokens, passwords, hashes or full links. Remember that traps skip clean-up.
13. **Dependencies.** Exact pins, the smallest access per package, and read every update before taking it.

## 9. Tests

- **Where:** a disposable Linux VM. Blood is external code and must not run on the owner's Mac.
- **Unit tests** for hash strings, token parsing, e-mail normalization, redirect checks and configuration, with fixed clock and random.
- **Known answers:** Argon2id compared with values from an established implementation, not only with Blood's own tests.
- **Store tests:** one set, run against both SQLite and a real PostgreSQL.
- **Races:** many threads on one token or counter, with `pkg/verify` checking the results.
- **HTTP tests** without sockets for every route: wrong origin, wrong content type, missing cookie, oversized body.
- **Attack tests:** one for each point in section 8 that can be tested, written before the code it protects.
- **Timing:** compare known and unknown addresses over many requests. This finds large differences, not small ones.
- **GitHub:** a fake GitHub in tests, then one manual run with a test OAuth app. Done on 24 December 2026: signing in made one account with the right numeric id and stored no token, and signing in again found the same account.
- **Browser:** the example app in Chromium, Firefox and WebKit: sign up, confirm, sign in, reload, sign out, reset.
- **CI:** every push runs the Blood tests on both databases, the models, the client and the example app in Chrome, Firefox and WebKit.

## 10. Order of work

| Step | Work | Done when |
|---|---|---|
| 0 | **Spike:** pin a Blood release, compile the setup sketch, mount routes around an app, measure Argon2id under load | We know the API shape works, or we change it |
| 1 | Hash strings, tokens, configuration, errors | Known answers match |
| 2 | Tables, migrations, queries | Store tests pass on both databases |
| 3 | Sign-up, sign-in, sessions, passwords, rate limits | Attack and race tests pass without HTTP |
| 4 | `oath.http`: routes, cookies, origin checks | Every route tested without sockets |
| 5 | Browser client and example app | Browser tests pass |
| 6 | GitHub sign-in, linking | Tests pass with a fake GitHub, plus one real sign-in |
| 7 | Separate security review, then fixes | No serious finding left open |
| 8 | README and short docs | Someone new can run the example |

- **Stop after step 0** if handlers can't hash without stalling the server and there is no clean way around it, or if a wrapping layer can't add its own routes safely.
- The first usable version is after step 5. Step 6 can be dropped without redoing anything.

## 11. Size

These are estimates, not measurements. They assume one agent working through the steps in order.

| Step | Agent hours |
|---|---|
| 0. Spike | 0.5 to 0.75 |
| 1. Basics | 0.25 to 0.5 |
| 2. Storage | 0.5 |
| 3. Main flows | 0.75 to 1 |
| 4. HTTP adapter | 0.5 |
| 5. Client and example | 0.75 |
| 6. GitHub | 0.5 to 0.75 |
| 7. Review and fixes | 1 to 1.5 |
| 8. Docs | 0.25 |
| **Total** | **5 to 6.5** |

- About 1.5 to 2 hours of this is writing. The rest is compiling, testing and fixing, which I can't measure before the spike.
- Expect roughly 5,000 to 6,000 lines with tests. Artery's three login packages have about 6,200.
- Passkeys would add about 1 to 1.5 hours if blood-passkey can be reused.
- Not included: the owner's review, VM setup, an outside audit, and moving to new Blood releases.

## 12. Spike results

**Hashing under load: passed** (2026-12-24, Blood 0.0.21, 4 vCPU VM, 3 for the server).

| Server | `/ping` p99 with 16 clients hashing | Extra requests |
|---|---|---|
| Plain `http.serve` | 369 ms | Queue without a limit |
| Worker pool, 64 waiting | 10 ms | All wait, about 99 ms each |
| Worker pool, 2 at once | 13 ms | Refused at once with 503 |

- One Argon2id hash takes about 13 ms and 19 MiB. Three outputs matched the reference C tool.
- A two-minute run had no errors and memory stayed flat at about 41 MiB.
- **What it changes:** `http.serve` can't use the worker pool. Auth routes must go through `http.serve_exchange` with `BodyPlan.Worker`, so `oath.http` has to be built on `http.Exchange`, not `http.App`.
- Refusing the third sign-in is too strict for a real app. Start with two workers and a short queue, about 16.

## 13. Decisions

The owner accepted every recommendation on 2026-12-24.

| # | Decision | Answer |
|---|---|---|
| 1 | Our own code, artery.login, or stop | Our own small core. Reuse artery's design, and small pieces of its code with credit |
| 2 | GitHub and passkeys in the first MVP | GitHub in, as the last feature. Passkeys later |
| 3 | One package or several | One repo and one setup block, with small packages inside so each gets only the access it needs |
| 4 | Databases | SQLite and PostgreSQL |
| 5 | Link accounts with the same e-mail automatically | Never |
| 6 | Blood version | Started on v0.0.21, now v0.0.28. Upgrade only between steps. 0.3 uses `crypto.Crypto` and `tls.Tls` with the AWS-LC providers; `mongo.blood` v0.2.3 is vendored and patched for the 0.0.28 TLS provider |
| 7 | Password hashing | Argon2id through Blood's `crypto.Crypto` provider (AWS-LC in the example, demo and guide). Still unaudited bindings and no full audit, so not for real users yet |
| 8 | Where Blood runs | A disposable Linux VM, and GitHub's runners |
| 9 | Licence | MIT |
| 10 | Going public | With a finished website and a repo in good shape. Remaining blockers are stated openly |

- The browser client is Effect native.
- The website has its own repo, `baronunread/blood-oath-site`.

## 14. Security review

A separate agent that had not written the code reviewed it on 2026-12-24 and tried its findings on a running server. It found no way into someone else's account from outside. It did find:

| Finding | What we did |
|---|---|
| A stranger could keep someone locked out for good | Browsers that proved themselves count apart (`oath_browsers`) |
| Deleting two million expired rows froze the server for 20 seconds | It now happens every minute in steps of 200 rows |
| One computer could use up all auth threads | A limit per client address, when the proxy names it. `GET /session` no longer waits for a thread |
| A thief with a fresh cookie could add their GitHub account unnoticed | Only a GitHub account with the user's own verified address can be added, and the owner gets a letter |
| A copied cookie survived a password change | The session gets a new token |
| Raising the hash cost made old accounts recognizable | Passwords are hashed again at sign-in. Accounts nobody returns to stay recognizable |
| Slow answers from GitHub could hold every thread | At most two at a time, 5 seconds per request |
| Smaller ones: long redirect targets, a zero character in a name, a public cross-site check, exact versions in the publishing job | Fixed |

Looking into the second one we found a bug in Blood 0.0.21's SQLite: after a rollback, the next write that finds its row through an index reads the whole table and index again ([#3785](https://github.com/anomalyco/blood/issues/3785)). Blood fixed it in 0.0.23, and we measured it on 0.0.25: 0.03 ms instead of 400 ms. Our refusals no longer roll back.

### Second round

Another new agent then attacked the fixes. It found no way into someone else's account either, but four of the fixes had holes:

| Finding | What we did |
|---|---|
| Asking for `ada+1@` used up the reset letters of `ada@`, so a stranger could still lock her out | Reset letters are counted by address |
| Signing out during a password change still rolled back. With a 413 MB file one person froze the server for 28 of 40 seconds | Both are checked before the first write. The same attack on a 380 MB file now leaves pages at 9 ms or less |
| `GET /sessions` had no limit. 10,000 sessions made pages wait for seconds | 100 sessions for each user |
| Behind some proxies all IPv4 addresses counted as one (`::ffff:1.2.3.4`) | Read as IPv4 |
| Someone who knew the old password could save up guesses at the new one | A new password makes every remembered browser worthless |
| Waiting times said when the owner had signed in | A right password counts too |
| Smaller ones: a zero in a session id, a clock set back, a flood of "password changed" letters | Fixed |
| A stranger can keep an address from signing up; two people sharing a browser | Known limits, in the README |

The first two were checked by running the attack again. For the others up to the waiting times, and for the zero, breaking the fix on purpose makes a test fail.

## 15. After the MVP: what a real app needs

The goal is that a multi-user product with teams, API keys and a command-line tool can be built on Blood Oath. Written on 2026-12-25. The order below replaces the "next" and "later" labels where they differ.

**In:** hooks, account deletion, several addresses (#7, #6, #12), a mail queue (#4), organizations (#11), API keys and device login (#9), two-factor (#10), passkeys (#2), moving from Better Auth (#16).

**Not now:** other sign-in providers (#8), admin functions (#12), leaked passwords and e-mail sign-in (#13), React hooks (#14), MongoDB (#1), a cookie shared between subdomains, sessions for devices.

### Rules for every part

- **A package for each feature.** `oath.orgs` has the rules, `oath.orgs.http` the routes. The rules package can reach only the clock and random numbers. An app that doesn't add a package gets none of its tables.
- **Everything works from server code.** The routes are a thin layer over calls an app can make itself, so it can put its own routes around them.
- **Only the core touches `oath_users`, `oath_accounts` and `oath_sessions`.** Other packages may refer to their ids and read them, never write them.
- **Own tables, own counter.** `oath.migrate_package("orgs", steps)` counts in `oath_orgs_migrations`. A step that is on `main` never changes: add another.
- **Secrets are stored as hashes.** What the server has to read again, such as a TOTP secret, is encrypted with a key the app supplies and never stores in the database.
- **The usual checks:** every flow runs on SQLite and PostgreSQL, every race has a test in `checks/`, and a rule about the order of steps gets a model in `proofs/` that breaks without the rule.
- **Refusals that people can cause again and again don't roll back** (#3785, see `refuse` in `oath/auth.blood`).
- **An answer never says whether an address has an account.**
- **Bounded lists.** Whatever a user can add to has a limit.

**Tests of a package** live in its own folder. They take `checks`, `sql.sqlite` and `sql.pg` as `test_deps` and reuse `checks.config`, `checks.Memory` and the like. On PostgreSQL each package has a schema of its own, dropped and made at the start, so tests run side by side. See `checks/moved_password_tests.blood` for the connection.

Route ids: `0x4F41` core, `0x4F42` organizations, `0x4F43` API keys, `0x4F44` device login, `0x4F45` two-factor, `0x4F46` passkeys.

### Core

- **`oath.Hooks`**, a service next to `oath.Mailer`, with `oath.Hooks.None` for apps that need none:
  - `may_sign_up(who)` can refuse. It gets the address, the name and how they sign up. It runs before the database is read, for known and unknown addresses alike, so a refusal says nothing about accounts. It runs again when the account is made, and for GitHub sign-up.
  - `user_created(tx, user)` and `user_deleted(tx, user)` run inside the transaction and can undo it. An app's own rows about a user are made and removed here. They must not wait for anything outside the database.
  - `second_step_changed(tx, user, change)` runs inside the transaction of `oath.twofactor` or `oath.passkeys` that adds or removes a second step or replaces the recovery codes, and can undo it. It never gets a secret.
  - `signed_in(current, how)` runs afterwards and can't refuse.
- **Extra user fields** are the app's own table with `user_id REFERENCES oath_users(id)`, filled in `user_created`. We add no columns for others.
- **Refusal:** a new `Error.NotAllowed`, status 403.
- **`Letter.App { subject, text }`** lets other packages and the app send letters through the same mailer. The text is redacted, because it can hold a link.
- **Public limits:** other packages use the growing waiting times of `limits.blood`.
- **`Auth.delete_account(token)`** needs a fresh sign-in, runs `user_deleted`, removes the user in one transaction and sends a last letter.
- **`Config.shortest_password`**, 8 unless the app asks for more.
- **Several addresses:** `Config.also`, a fixed list checked like `origin`. A request has to come from one of them. Links and the GitHub callback go back to the address the person used. For GitHub it is kept in the challenge, never read from `Host`.
- **Routes of other packages:** a service in `oath.http` through which a package adds its routes and answers them on the same threads, with the same cross-site check, limit for each client, error format and `no-store`. Several packages can be put on top of each other. An app that adds none writes `None`.
- **Second step:** `sign_in` and `github_return` answer either a session or a second step that is still open. The service `oath.SecondStep` says whether a user has one and checks an answer in the transaction that opens the session. `oath.SecondStep.None` for apps without it.
  - The open step is a challenge of its own. It is bound to `credential_version`, lasts 5 minutes, takes 5 wrong answers and is used once.
  - Wrong answers also count for the user, by browser as for passwords. Only someone with the right password can add to that count.
  - A session knows when it last passed a second step, so an app can ask for a recent one before something risky.
  - A password reset leaves two-factor on.

### Mail

`oath.mail`: a mailer that puts letters in a bounded queue **in memory** and returns at once, and a worker that sends them, retries and stops cleanly with the server. The secret link never reaches the database. The price is that a restart loses waiting letters, and people ask for another. Sending is a service of its own, `oath.mail.Sender`, so an app can supply any function. One ready-made sender uses an HTTP API. Apps can change the text of every letter.

### Organizations

- Tables: organizations with a unique URL name that can't be changed later, members with one role each, invitations, and the active organization of a session. Membership is checked again on every read of the active one.
- The app lists its roles and what each may do, as `resource:action` strings. One role is the owner's. Nobody can give a role that may do more than their own, or touch a member who may do more than they do.
- The last owner can't leave, be removed or lose the role. Changes to one organization's members lock its row first. This gets a model.
- Invitations expire, can be cancelled and rejected, and can be accepted only by the user with that address. Our addresses are always confirmed.
- The app can refuse a URL name, and set how many organizations a user can own. The count and the insert happen under the same lock.
- Hooks before and after create, update and delete. Those before can refuse, those that change data run in the transaction.
- Hooks when a member joins, leaves or changes role, in the transaction of the change, also when an account is deleted. They can undo it.

### API keys

- `prefix_` and 256 random bits. Only the hash is stored, with the first characters so people recognize a key in a list. The key is shown once.
- A key belongs to an owner, a kind and an id, such as a user or an organization. The package doesn't know organizations. The app deletes an owner's keys in its hooks.
- Name, permissions, an optional end, and data of the app's own. The caller says which permissions are the most the new key can have, usually those of the person who makes it.
- Checking a key is one read. The limit for each key is counted in memory by each server, because a write for every request would be the slowest part. An app with several servers can count it in the database instead (`Settings.count_in_database`), and pays that write. The last use is written at most once a minute.
- A key is only ever read from `Authorization`. A request with a key never counts as signed in with a cookie, and a cookie route never skips its cross-site check because a key is there.

### Device login

- RFC 8628: ask for a code, poll, approve or deny. The app sets which clients may ask, how long a code lasts and how often to poll.
- Approving keeps who approved it and data of the app's own, such as the team they chose. The next poll takes the approval, once, and the app then makes what it wants, such as an API key. So no usable secret waits in the database. This gets a model.
- Both codes are stored as hashes. Guessing user codes is limited for each signed-in user, and approving needs the cross-site check. The page has to show what is asking.

### Two-factor

- TOTP (RFC 6238), one step of clock difference either way. The last accepted step is stored, so a code works once.
- The secret is encrypted with ChaCha20-Poly1305 under the app's key and bound to the user's id.
- Ten recovery codes, stored as hashes, each works once.
- Turning it on needs a fresh sign-in, the password if there is one, and a first code. Without the password, a stolen cookie could lock the owner out for good. Turning it off needs a fresh sign-in and a code. Both send a letter, and so does the use of a recovery code.
- No trusted devices for now.

### Passkeys

With `ericfode/blood-passkey` (MIT), pinned to `eb1194db63c35273033510c5f1fd85fe0213f97f`. A passkey with user verification counts as sign-in and second step in one.

A reviewer who hadn't written it read all of it on 2026-12-25 and attacked it: look-alike addresses, swapped passkeys and keys, cleared flags, cut-off data, 20,000 rounds of random input. Nothing forged or replayed got through, and its own tests pass on Blood 0.0.22. It is young, has one maintainer and rests on Blood's unaudited P-256, Ed25519 and RSA. What it leaves to us:

- **Access:** it needs `.Fs`, because Blood's `tls` does. So passkeys are the one rules package that can reach more than the clock and random numbers.
- **Site:** `Settings { name, site }`. The site is a domain, by default the host of `Config.origin`. Passkeys work on each of the app's addresses that is on it, and on no other. Always with user verification: the person unlocks the passkey with a finger, a face or a PIN.
- **Challenge:** 32 random bytes, 5 minutes, in a table of our own. Only the hash is stored. The row says what it is for: adding, signing in, or a second step. For adding it is bound to the session, for a second step to the user. It is deleted, and that committed, before an answer to it is checked. As a second step both happen in the core's transaction. The library's own store is in memory only, so we use `check_registration` and `check_sign_in`, not `finish_*`.
- **Which challenge:** we read it from the answer's `clientDataJSON` only to find the row, then hand it to the library, which reads the answer itself and compares. So our reading can't be tricked into more than a refusal.
- **Who it is:** credential ids are unique in the database. The row found by `credential_id()` says who signs in, never the answer itself. As a second step the row also has to be the expected user's.
- **Update:** the counter and the backup flag change in the transaction that opens the session, and only if they are still what was read. Synced passkeys always count 0, so there only the single-use challenge stops a replay.
- One refusal for every reason, and at most 25 passkeys for each user.

**In the core,** `oath.sign_in_as(user, how, use_up, ...)` opens a session for somebody whom another package recognized. `use_up` is one SQL statement that has to change exactly one row in the transaction that makes the session.

**What a passkey means:**

- Adding one needs a recent sign-in, a recent second step from whoever has one, and the password from whoever has one. A passkey survives a password reset, so a stolen cookie must not be enough. Removing one needs the first two. Both send a letter.
- A passkey is an extra way to sign in, next to a password or GitHub. The last of those two can't be removed, so losing every passkey never locks anybody out.
- It never turns on a second step by itself. With two-factor on, it is one more way to pass it, also in a session that is open. So nobody is asked for a passkey they have lost without having recovery codes.

**The review** by an agent who wrote none of it, on 2026-12-25, forged and replayed nothing. It found two holes, both closed with a test:

| Finding | What we did |
|---|---|
| Anybody can ask for sign-in options, and nobody deleted the old ones: `oath.http.serve` cleans up only the core's tables | Asking for options deletes about 200 expired ones first |
| Somebody with only the password could ask to add a passkey, wait until the owner turned two-factor on, and finish within 5 minutes | Finishing is refused when the user has a second step and the session never passed one |

A passkey added before two-factor was turned on stays, and signs in without a code. The guide says to look at the list.

### Routes of the packages

One package for each: `oath.orgs.http`, `oath.keys.http`, `oath.device.http`, `oath.twofactor.http`, `oath.passkeys.http`. Each is a layer called `Routes` (or `Routes.With(settings)`) for `oath.http.Routes`, with a `CONTRACT.md` in its folder that the browser client is written against.

- **Thin.** A route reads the body, makes one call of the rules package and writes the answer. A rule that isn't in the rules package doesn't belong in the route.
- **Paths:** `/org/...`, `/api-key/...`, `/device/...`, `/two-factor/...`, `/passkeys/...`. GET reads, POST changes, ids go in the query or the body, never in the path. JSON names are camelCase.
- **Errors:** each error of the package has one `_tag` and one status in one place. "Not a member" and "no such organization" are the same answer.
- **Device login** has two routes for programs, `/device/code` and `/device/token`, which take JSON or a form as RFC 8628 has it. They use `Route.post_for_tools`: no `Origin`, and refused with a cookie of ours. The first has a limit of its own for each client address. What an approval turns into is the app's: a service `Grants` makes the token, such as an API key.
- **API keys:** the rules package doesn't ask who is calling, so the routes take a service `Managers` that says whether this person may read or change this owner's keys, and which permissions they can give. It is asked again after a key is made, and the key is deleted if the answer has changed. `Managers.Own(permissions)` lets people manage their own.
- **Risky calls ask for the second step too:** deleting an organization, giving or taking the owner's role, approving a device, making a key, and changing what a key opens or how long. That is `signed_in_recently` and `signed_in_with_second_step`.
- **Second steps stack** like routes do: `oath.SecondStep.None`, then `oath.twofactor.Step(settings)`, then `oath.passkeys.Step(settings, config)`. Each adds its kinds to those under it and passes on answers of other kinds.

### Moving from Better Auth

- Passwords: Better Auth's scrypt hashes are stored as they are in a PHC string and replaced by Argon2id at the next sign-in.
- Users, GitHub links, then organizations, keys, two-factor and passkeys, each once we have them. The app names its tables and columns, because Better Auth lets people rename them.
- Second steps: Better Auth encrypts them with the app's secret, so the move takes that secret and our new key. Someone who had a second step gets it in the same transaction as their account.
- A dry run lists what can't be moved. People have to sign in again.
- Better Auth can join accounts by e-mail address. Links that exist are moved. We still never make one by address.

### Order

| Step | What | Waits for | Done |
|---|---|---|---|
| 1 | Core: packages, hooks, limits, letters, deletion | | Yes |
| 1 | `oath.mail` | | Yes |
| 1 | Better Auth's password hashes in `oath.phc` | | Yes |
| 1 | TOTP and recovery codes as plain functions | | Yes |
| 1 | Review of blood-passkey | | Yes, see [Passkeys](#passkeys) |
| 2 | Core: several addresses, second step, routes of other packages | Core, step 1 | Yes |
| 2 | Organizations, API keys, device login: the rules | Core, step 1 | Yes |
| 3 | Their routes | Core, step 2 | Yes |
| 3 | Two-factor, passkeys | Second step | Yes |
| 3 | Routes in the browser client, example, docs | Each feature | Yes |
| 4 | Moving from Better Auth | All of the above | Yes |
| 4 | A security review by someone who wrote none of it | All of the above | Yes |

# blood-oath: MVP plan

Date: 2026-12-24. Status: draft. Nothing is built yet, and the decisions in section 12 are open.

## 1. Short version

- **What it is:** accounts and sign-in for Blood apps, in the spirit of Better Auth.
- **MVP:** e-mail and password, sessions, GitHub sign-in, an adapter for Blood's own HTTP server, SQLite and PostgreSQL, a small browser client. Passkeys come straight after.
- **Not for real users.** Blood calls itself pre-alpha and says its cryptography and TLS are unaudited. The MVP is for demos and development.
- **The main question:** artery, another Blood project, already has a good login package. Blood-oath only makes sense if it does what artery.login doesn't: work without artery's framework, ship a browser client, and grow towards passkeys, API keys, device login and organizations.
- **Size:** about 5 to 6.5 agent hours, plus your review (section 11).

### How this was checked

- I read source code. I did not build, test or run any of the external code.
- "Blood has X" therefore means "the source has X", not "X works".
- The API sketch in section 6 has not been compiled.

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
| A list of allowed redirect origins | Stops open redirects |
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
- A small typed browser client, kept in this repo and not published.
- One example app.

### After the MVP, in this order

1. Passkeys, using blood-passkey if its code passes our review.
2. Two-factor (TOTP and recovery codes).
3. Bearer tokens and API keys.
4. Device login for command-line tools.
5. Organizations with roles and invitations.
6. Google and other OpenID providers, which need RS256 and key-set fetching.

This order ends with the features Sproutboat Cloud uses today. That is a useful target list, not planned work.

### Left out

- Real users, publishing, an artery adapter, SAML, enterprise SSO, SMS, magic links, user names, anonymous users, account deletion, e-mail change, an admin screen, UI components, importing Better Auth data.

## 6. Public API sketch

Not compiled. Names will change.

### Packages

| Package | Holds | Access it needs |
|---|---|---|
| `oath` | Rules, storage, mail interface | Clock and random |
| `oath.http` | Routes, cookies, origin checks for `pkg/http` | None beyond `oath`, if the spike confirms it |
| `oath.github` | GitHub sign-in | Network, through Blood's HTTP client |
| `client/` | TypeScript browser client | None |

Blood gives each package only the access you grant it. With separate packages, an app without GitHub sign-in never gives the auth code network access. It is still one repo and one setup block.

### Setup

```blood
let config = oath.Config {
    origin: "https://app.example.com"   // fixed here, never taken from the request
    base_path: "/api/auth"
    trusted_origins: []
    proxy: .None                        // or the proxies we may believe
}

provide {
    sql.sqlite.Open("app.db", .{}),
    AppMailer,                          // the app's own oath.Mailer
    oath.Auth.With(config),
    MyApp,                              // the app's own http.App
    oath.http.Mount,                    // adds /api/auth/* around MyApp
} {
    sql.migrate(oath.migrations(first: 1, dialect))?
    http.serve(...)?
}
```

### In a handler

```blood
let .Some(current) = oath.http.session(req)? else { return Response.status(401u16) }
current.user.email

oath.http.require_fresh(req)?           // signed in recently
```

### Services

```blood
pub service oath.Mailer {
    // Must queue the message and return quickly. See section 8, point 6.
    fn send(message: oath.Mail) -> () fails { oath.MailError }
}

pub service oath.Auth {
    fn sign_up(input: SignUp) -> () fails { oath.Error }
    fn confirm(token: str, password: str) -> NewSession fails { oath.Error }
    fn sign_in(input: SignIn) -> NewSession fails { oath.Error }
    fn session(token: str) -> Option<Current> fails { oath.Error }
    fn sign_out(token: str) -> () fails { oath.Error }
    // forgot, reset and change password; list and end sessions; link and unlink
}
```

`oath.Auth` knows nothing about HTTP. That is how other servers can be supported: each one needs only an adapter like `oath.http`.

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

```ts
const auth = createAuthClient({ basePath: "/api/auth" })

const result = await auth.signIn.email({ email, password })
if (result.error) show(result.error.code)

auth.session.subscribe((session) => render(session))
await auth.signOut()
```

- Plain `fetch` and one small session store, with no dependencies.
- The token stays in an HttpOnly cookie. The client never sees it.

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
| `user_id` | Empty for sign-up |
| `data` | What the step needs, such as the pending e-mail and password hash |
| `created_at`, `expires_at` | |

**`oath_limits`**: `key` (hashed), `window_start`, `count`, `expires_at`.

- **No user exists before the address is confirmed.** Sign-up only writes a challenge. An unconfirmed sign-up can't reserve someone's address, and every user has a confirmed one.
- **Challenges are taken with `DELETE ... RETURNING`.** When two requests race, one gets the row.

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
10. **Same e-mail from GitHub and an existing user.** Refuse, and ask the person to sign in and link. Better Auth can link here in some cases; we don't.
11. **Redirect targets.** Local paths or listed origins only. Try `//host`, backslashes and encoded forms.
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
- **GitHub:** a fake GitHub in tests, then one manual run with a test OAuth app.
- **Browser:** the example app in Chromium, Firefox and WebKit: sign up, confirm, sign in, reload, sign out, reset.
- **CI:** none for now. GitHub-hosted jobs in a private repo need the owner's approval first.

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

## 12. Open decisions

| # | Decision | Recommendation |
|---|---|---|
| 1 | Build our own, build on artery.login, or stop | Our own small core. Reuse artery's design, and small pieces of its code with credit |
| 2 | GitHub and passkeys in the first MVP? | GitHub in, as the last feature. Passkeys next |
| 3 | One package or several | One repo and one setup block, with small packages inside so each gets only the access it needs |
| 4 | SQLite only, or PostgreSQL too | Both. `sql.Db` covers them, and testing both early shows mistakes |
| 5 | Link accounts with the same e-mail automatically? | No, never |
| 6 | Which Blood version | Pin v0.0.21 in the spike. Upgrade only between steps |
| 7 | Password hashing | Blood's Argon2id for now. Before any real user, require an audit or an established native library |
| 8 | Where Blood runs | A disposable Linux VM. No CI until the owner approves it |
| 9 | Licence | MIT, like Blood and everything we may borrow from |
| 10 | When anything becomes public | After step 7, and only with the owner's approval. Choose the npm name then |

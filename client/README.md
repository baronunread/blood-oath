# Blood Oath

The browser client for [Blood Oath](https://blood-oath.dev): accounts and sign-in for apps written in Blood. [How to use it](https://oath.bloodpkgs.org/guides/pages/).

**Early pre-alpha.** Don't use it for real users. It needs the `oath` server packages for Blood, which live in [the same repository](https://github.com/baronunread/blood-oath).

It is written for [Effect](https://effect.website) 4. Every call is an `Effect` with typed errors, passwords are `Redacted`, and the session is a `Stream`.

```ts
import { Auth, SignIn } from "blood-oath"
import { Effect, Redacted } from "effect"

const signIn = Effect.gen(function*() {
  const auth = yield* Auth
  const result = yield* auth.signIn.email({
    email: "ada@example.com",
    password: Redacted.make("correct horse battery"),
  })
  return SignIn.$match(result, {
    SignedIn: ({ current }) => `Hello ${current.user.email}`,
    SecondStep: () => "Now enter your code.",
  })
}).pipe(
  Effect.catchTags({
    InvalidCredentials: () => Effect.succeed("Wrong e-mail or password."),
    RateLimited: ({ retryAfterSeconds }) => Effect.succeed(`Try again in ${retryAfterSeconds} seconds.`),
  }),
)

Effect.runPromise(signIn.pipe(Effect.provide(Auth.layer())))
```

In an app, build the layer once, for example with `ManagedRuntime.make(Auth.layer())`.

## Who is signed in

```ts
const follow = Auth.use((auth) =>
  Stream.runForEach(auth.changes, (state) =>
    Effect.sync(() => render(state))
  )
)
```

- `state` is `Loading`, `SignedIn`, `SignedOut` or `Unknown`. `Unknown` means the first request failed. It does not mean signed out.
- Tabs keep each other up to date, and coming back to a tab refreshes it at most once every 30 seconds.
- A slow answer from before a sign-in or sign-out is ignored.
- The session token stays in a cookie that scripts can't read.

## Second step

When a user has one, the password alone signs nobody in: `signIn.email` answers `SecondStep` with the `kinds` the server takes, and the state stays as it was.

```ts
const enter = (code: string) =>
  Auth.use((auth) => auth.secondStep.finish({ kind: "code", answer: Redacted.make(code) }))
```

- `kind` is `code`, `recovery` or `passkey`. `kinds` can hold one this version doesn't know, so look for the ones your page can handle.
- After GitHub the person lands on `/second-step`. There `auth.secondStep.open()` says what the server takes and where they were headed.
- `InvalidAnswer` means try again. `InvalidState` means the step is over, so sign in again.
- A risky call can fail with `SecondStepRequired`. Ask for a code, run `auth.secondStep.again`, then make the call again.

## Change the address

```ts
const change = (email: string, password: string) =>
  Auth.use((auth) => auth.email.change({ email, password: Redacted.make(password) }))
```

- It sends a link to the new address. Nothing changes until that link is used, in a session of the same user.
- On your `/new-email` page, take the token with `Browser.takeLinkToken` and give it to `auth.email.confirm({ token })`. It ends every other session.
- `Unauthorized` from `confirm` means nobody is signed in there. Keep the token, sign in, and call it again.
- `NoPassword` means the account only has GitHub. A reset link sets a password.

## Passkeys

Signing in with a passkey is one step: it needs no password and asks for no second step. `Passkeys` needs the `Auth` the page follows, so build both in one runtime.

```ts
import { Auth } from "blood-oath"
import { Passkeys } from "blood-oath/passkeys"
import { Fiber, Layer, ManagedRuntime } from "effect"

const app = ManagedRuntime.make(Passkeys.layer().pipe(Layer.provideMerge(Auth.layer())))

app.runPromise(Passkeys.use((passkeys) => passkeys.signIn))
```

To offer passkeys in the e-mail field, give it `autocomplete="username webauthn"` and run `signInFromAutofill` when the page opens:

```ts
const offered = app.runFork(Passkeys.use((passkeys) => passkeys.signInFromAutofill))
// When the page goes away:
app.runFork(Fiber.interrupt(offered))
```

- `Auth` says `SignedIn` just before this answers. Interrupt it right then and you lose its answer, so give it a moment.
- It waits for as long as the person does, and asks the server for new options every 4 minutes.
- In a browser without it, it never answers and never fails.
- A passkey dialog, such as the one of `signIn`, ends it with `PasskeyCancelled`. Run it again if the person closes the dialog.
- `add({ name, password })` makes one, and `list`, `rename` and `remove` manage them. Leave the password out only for somebody who has none.
- When `signIn.email` answers `SecondStep` and `kinds` has `passkey`, run `finishSecondStep`. When a call fails with `SecondStepRequired`, run `secondStepAgain`.
- `PasskeyCancelled` means the person closed the dialog or it took too long. `PasskeyAlreadyAdded` means this device or password manager has one. `PasskeyRefused` means the server didn't take it, so start again.
- `WebAuthn` is what touches `navigator.credentials`. Give `Passkeys.layerWith` your own for tests.

## Features

Passkeys, two-factor, organizations, API keys and device login are separate entry points. An app that imports none of them doesn't ship them.

```ts
import { Passkeys } from "blood-oath/passkeys"
import { TwoFactor } from "blood-oath/two-factor"
import { Orgs } from "blood-oath/orgs"
import { ApiKeys } from "blood-oath/keys"
import { DeviceLogin } from "blood-oath/device"
```

Each has a `layer({ basePath })` and a `layerWith({ basePath })` like `Auth`, and holds no state. `Passkeys` is the one that also needs `Auth`. So read again when somebody signs in or out:

```ts
const follow = Effect.gen(function*() {
  const auth = yield* Auth
  const orgs = yield* Orgs
  yield* Stream.runForEach(auth.changes, (state) =>
    state._tag === "SignedIn"
      ? Effect.flatMap(orgs.list, (mine) => Effect.sync(() => render(mine)))
      : Effect.void
  )
})
```

## Upgrade an app

The npm package also ships `blood-oath upgrade`, a command for [issue #26](https://github.com/baronunread/blood-oath/issues/26). Run the version you are moving to, so the recipe matches that release:

```sh
bunx blood-oath@0.4.0-rc.2 upgrade            # dry run: prints a diff, snippets and manual steps
bunx blood-oath@0.4.0-rc.2 upgrade --write    # applies the safe edits, then blood pkg lock and blood check
bunx blood-oath@0.4.0-rc.2 upgrade --write --install
```

- Dry run is the default. `--write` shows the same diff first and applies only after printing it.
- `--dir DIR` scans that folder; without it the command scans the current folder, including nested `package.blood` and `package.json` files under it (skipping `node_modules`, `.git`, `.blood`, `dist`, `target` and `.astro`).
- The recipe is chosen by target version: the CLI's own version by default, or `--to VERSION`. A prerelease or patch uses the recipe for its release line, or the newest earlier recipe in the same major when the line has none yet. Git tags are bumped to `v<target>`; `--tag TAG` overrides the tag. Recipes cover 0.1 to 0.2, 0.2 to 0.3 and 0.3 to 0.4 (an app coming straight from 0.1 also lands on 0.4).
- Automated, safe edits: bump `oath*` git tags in `package.blood`; bump exact, `^` or `~` `blood-oath` versions in `package.json` (skipping `file:`, `link:`, `workspace:` and URL specs with a note); for 0.2, add the four empty hook stubs; for 0.3, add matching `oath*.sql` provider deps when the app's `package.blood` shows which feature packages it uses, add the Blood 0.0.28 `tls`, `crypto`, `crypto.awslc` (with `.Random`) and `tls.awslc` deps, add `source: .Blood` to one-line grants and `.Random` to `sql.sqlite`/`bsqlite` caps, remove obsolete `http -> tls`/`oath -> sql` one-line grants while keeping `http -> tls.io` with a source, add missing hook stubs with 0.3 types, and rewrite only simple single-line hook signatures from `sql.Tx`/`sql.Error` to `oath.Tx`/`oath.StoreError`; for 0.4, bump a direct `bson` dependency tag to v0.1.6 and print the stop-all-0.3-servers two-factor cutover warning.
- Never automatic: hook bodies, `match` arms, `provide` blocks, provider layers, migrations, database access, secrets or existing hook logic. A 0.3 hook body that writes its own SQL is printed with an exact snippet and needs `provide { sql.InTx(oath.sql.in_tx(tx)) } { ... }` and `oath.sql.store_error(e)` by hand; a hook signature this command cannot rewrite is printed too. The manual 0.3 gates are printed every time: SQL and Mongo provider layers, `oath.mongo.with_client` and `Mongo(jobs)` on a replica set, `oath.better_auth` staying SQLite/PostgreSQL only, migrations before serving and `blood check`.
- `--write` runs `blood pkg lock` in each folder whose `package.blood` changed (skip with `--no-lock`) and `blood check --json --all-errors` in the app folder (skip with `--no-check`). It does not run `bun install` unless you pass `--install` (`--no-install` keeps it off); changed `package.json` folders are listed for you to install in. Running `bun install` may update `bun.lock` and fetch packages; Bun blocks untrusted lifecycle scripts.
- Exit codes: `0` clean dry run or clean write; `1` write finished but `blood pkg lock` or `blood check` still reports problems, or compile errors remain for you to fix; `2` bad arguments, no `package.blood`, or no recipe for the target version.

The binary is named `blood-oath` (`blood-oath upgrade`); it does not conflict with Blood package names. The CLI has no Effect or browser dependencies; it is built from `cli/upgrade.ts` to `dist/cli.js`.

## What is in it

- `Auth.layer({ basePath })` for a web page. `basePath` defaults to `/api/auth`.
- `Auth.layerWith({ basePath })` when you bring your own `HttpClient` and `Browser`, for example in tests.
- `Browser.takeLinkToken` reads the token of an e-mail link and removes it from the address bar.
- `auth.account.delete` deletes the signed-in account and signs out this tab and the other tabs.
- `OathApi`, the whole API as an Effect `HttpApi`. Effect marks that module unstable, so it may change with Effect.
- [CONTRACT.md](https://github.com/baronunread/blood-oath/blob/main/client/CONTRACT.md) says what the server does.

`effect` is a peer dependency. With Effect included, a small page is about 75 KB gzipped, and most of that is shared with any other Effect code you have.

MIT

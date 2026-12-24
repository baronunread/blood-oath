# blood-oath client

Status: **pre-alpha**. Not published to npm. The package is `private` and is meant for local use and review. It is for demos and development, not for real users.

Typed browser client for blood-oath, with zero runtime dependencies. ESM, strict TypeScript, declarations emitted. It uses plain `fetch` and never reads or stores the session token; the token lives in an HttpOnly cookie.

The server does not exist yet. The wire contract the server must follow is in [CONTRACT.md](CONTRACT.md).

## Usage

```ts
import { createAuthClient, readLinkToken } from "./client/dist/index.js";

const auth = createAuthClient({ basePath: "/api/auth" });

const result = await auth.signIn.email({ email, password });
if (result.error) {
  show(result.error.code);
} else {
  console.log(result.data.user.email);
}

const stop = auth.session.subscribe((state) => {
  render(state); // status: "loading" | "signed-in" | "signed-out", user, session, error
});
await auth.session.refresh();
stop();

await auth.signOut();
```

Options:

- `basePath`: default `"/api/auth"`.
- `fetch`: custom fetch, default `globalThis.fetch`.
- `navigate`: custom navigation for `signIn.github` and `accounts.linkGithub`, default `window.location.assign`.
- `channelName` and `now`: optional overrides for the BroadcastChannel name and clock.

Link tokens for confirm and reset are read from the URL fragment and removed from the address bar:

```ts
const token = readLinkToken(); // reads #token=... and removes it with history.replaceState
if (token) await auth.password.reset({ token, password: newPassword });
```

Methods:

- `signUp.email({ email, password, name? })`, `signUp.confirm({ token, password })`
- `signIn.email({ email, password })`, `signIn.github({ redirectTo? })`
- `signOut()`
- `password.forgot({ email })`, `password.reset({ token, password })`, `password.change({ currentPassword, newPassword })`
- `sessions.list()`, `sessions.revoke({ sessionId })`, `sessions.revokeOthers()`
- `accounts.list()`, `accounts.linkGithub({ redirectTo? })`, `accounts.unlink({ provider })`
- `session.get()`, `session.subscribe(fn)`, `session.refresh()`

Every method returns `{ data, error: null }` or `{ data: null, error: { code, message, status } }` and does not throw for a server or network error.

Session store behavior: it fetches on the first subscribe, shares one request between parallel refreshes, refreshes on tab visibility at most once every 30 seconds, and ignores stale replies that started before a newer sign-in, sign-out or refresh. A signed-in state is kept on network or server errors with the error placed in `state.error`; a `401 unauthorized` reply moves it to `signed-out` with `error: null`. Other tabs get a BroadcastChannel message containing only the string `"changed"` and refresh.

## Error codes

Server codes: `invalid_request`, `weak_password`, `invalid_token`, `invalid_state`, `invalid_credentials`, `unauthorized`, `origin_not_allowed`, `fresh_sign_in_required`, `session_not_found`, `account_not_found`, `email_taken`, `account_taken`, `github_email_unverified`, `last_sign_in_method`, `rate_limited`, `internal_error`, `github_error`, `github_not_configured`.

Client codes: `network_error`, `invalid_response`, `unknown`.

Statuses and meanings for each code are in [CONTRACT.md](CONTRACT.md#error-codes).

## Development

```sh
bun install
bun test
bun run typecheck
bun run build
```

`bun run build` emits ESM and `.d.ts` files into `dist/`.

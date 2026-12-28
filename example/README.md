# The example app

A whole small app with everything turned on: passwords, GitHub, two-factor, passkeys, organizations, API keys and device login.

You need Blood 0.0.25 and [Bun](https://bun.sh). From the top folder of the repository:

```sh
(cd client && bun install && bun run build)
(cd example/web && bun install && bun run build)
blood build example -o example-app && ./example-app
```

Open http://localhost:3000. Letters are printed in the terminal instead of sent. The accounts are in `example.db`.

- [example.blood](example.blood) is the app, and [features.blood](features.blood) puts two-factor, passkeys, organizations, API keys and device login together.
- [package.blood](package.blood) and [workspace.blood](../workspace.blood) show the access each package has to be given.
- [web](web) has the pages.

## GitHub

1. Make an OAuth app under [github.com/settings/developers](https://github.com/settings/developers) with the callback address `http://localhost:3000/api/auth/callback/github`.
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` before you start the app.

## Two-factor

The key that encrypts the secrets is read from `TWO_FACTOR_KEY`, 64 hex characters. Without it, one is made and kept in `example.key`.

## API keys and device login

A program sends its key to `GET /api/hello` as `Authorization: Bearer example_…`. It can also get one through device login, with the client id `example-cli`.

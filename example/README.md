# The example app

A whole small app with everything turned on: passwords, GitHub, two-factor, passkeys, organizations, API keys and device login.

You need Blood 0.0.28 or newer (tested on Blood 0.0.28 and 0.0.30) and [Bun](https://bun.sh). From the top folder of the repository:

On Blood 0.0.30, run `blood pkg update` first. The shipped `package.lock` pins Blood's own packages to 0.0.28; do not commit the updated lock.

```sh
(cd client && bun install && bun run build)
(cd example/web && bun install && bun run build)
blood build example -o example-app && ./example-app
```

Open http://localhost:3000. Letters are printed in the terminal instead of sent. The accounts are in `example.db`.

- [example.blood](example.blood) is the app, and [features.blood](features.blood) puts two-factor, passkeys, organizations, API keys and device login together.
- [package.blood](package.blood) and [workspace.blood](../workspace.blood) show the access each package has to be given. It lists the SQLite/PostgreSQL provider packages (`oath.sql`, `oath.orgs.sql`, `oath.keys.sql`, `oath.device.sql`, `oath.twofactor.sql`, `oath.passkeys.sql`), provided as layers in `main`. For MongoDB, swap them for `oath.mongo` and the `.mongo` providers and open the app inside `oath.mongo.with_client`; see the docs.
- [web](web) has the pages.

## GitHub

1. Make an OAuth app under [github.com/settings/developers](https://github.com/settings/developers) with the callback address `http://localhost:3000/api/auth/callback/github`.
2. Set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` before you start the app.

For the browser tests only, `GITHUB_WEB` and `GITHUB_API` point at a local pretend GitHub. Do not set them for a real app: with `GITHUB_WEB` set, the example's HTTP client allows plain HTTP and loopback addresses so it can reach the fake.

## Two-factor

The key that encrypts the secrets is read from `TWO_FACTOR_KEY`, 64 hex characters. Without it, one is made and kept in `example.key`.

## API keys and device login

A program sends its key to `GET /api/hello` as `Authorization: Bearer example_…`. It can also get one through device login, with the client id `example-cli`.

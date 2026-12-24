# blood-oath

Accounts and sign-in for apps written in [Blood](https://blood-lang.org), in the spirit of Better Auth.

**Not for real users.** Blood is early pre-alpha, and its cryptography and TLS are unaudited. So is this library. Use it for demos and development.

## What works

- Sign up with e-mail and password, confirm the address, sign in, sign out.
- Forgot, reset and change password.
- See where you are signed in. End one session, or all the others.
- GitHub sign-in, and adding or removing it. It never joins accounts by e-mail address.
- Growing waiting times after wrong passwords, kept in the database.
- SQLite and PostgreSQL, next to your own tables.
- An [Effect client](client/README.md) for the browser.

| Folder | What it is | What it can reach |
|---|---|---|
| `oath` | The rules and the tables. Knows nothing about HTTP | Clock, random numbers |
| `oath.http` | Routes, cookies and cross-site checks for Blood's HTTP server | What that server needs |
| `oath.github` | The three requests to GitHub | Network |
| `client` | The browser client, `blood-oath` on npm | |
| `example` | A whole small app | |
| `checks` | Tests against both databases and over HTTP | |
| `proofs` | [Models of the rules](proofs/README.md), checked in every order of events | |

## Run the example

You need Blood 0.0.21 and [Bun](https://bun.sh).

```sh
(cd client && bun install && bun run build)
(cd example/web && bun install && bun run build)
blood build example -o example-app && ./example-app
```

Open http://localhost:3000. Letters are printed in the terminal instead of sent.

For GitHub sign-in, make an OAuth app under [github.com/settings/developers](https://github.com/settings/developers) with the callback address `http://localhost:3000/api/auth/callback/github`, and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

## Add it to an app

This is the setup block of [example/example.blood](example/example.blood):

```blood
provide { log.Stderr(log.Stderr.Config {}), Terminal, http.ClientFetch(http.ClientFetchConfig.default()), oath.github.Live(github()), oath.Auth.With(config()), Pages(html, script) } {
    oath.http.serve(PORT)?
}
```

| You bring | What it is |
|---|---|
| `Terminal` | Your `oath.Mailer`. Put the letter in a queue and return at once. Sending it there and then makes known and unknown addresses take different times |
| `Pages` | Your own pages, an `http.Exchange`. Our routes are added under `/api/auth` |
| `config()` | `oath.Config`. Only `origin` is required: the address people use, such as `https://app.example.com` |
| `github()` | `oath.github.Config`. To leave GitHub out, provide `oath.Github.None` and drop the HTTP client |
| Tables | Add `oath.migrations(100)` after your own and pass both to `sql.migrate` |

In a handler:

```blood
let .Some(now) = oath.http.session(req)? else { return http.Response.status(401) }
// now.user.id, now.user.email
```

- Your page needs routes for `/confirm`, `/reset`, and errors from GitHub (`/?error=...`). `oath.Config` can change all three.
- Route ids from `0x4F41_0000` up are ours. Blood refuses to start on a clash.
- `oath.http.serve` runs the auth routes on threads of their own, so hashing doesn't hold up your pages. `serve_with` is for apps that already use worker routes, event streams or a ticker.
- [example/package.blood](example/package.blood) and [workspace.blood](workspace.blood) show the access each package has to be given.

## What to know

- **No limit by IP address.** Blood's HTTP server doesn't tell a handler who is calling. Limits count by e-mail address only, so put a limit in front of `/api/auth` if strangers can reach it.
- **SQLite can forget the last moment.** After a power cut, a session ended just before may be back.
- **Not tried with a real GitHub account yet**, only against a stand-in.
- One origin per server, no e-mail change and no account deletion yet.
- [client/CONTRACT.md](client/CONTRACT.md) has every route, cookie and error.

## Tests

```sh
PG_URL="postgres://user:password@127.0.0.1:5432/scratch?sslmode=disable" blood test
(cd client && bun test)
```

`PG_URL` must point to a scratch database. **The tests drop its `oath_` tables.**

[Plan](PLAN.md) · [blood-oath.dev](https://blood-oath.dev) · MIT

# blood-oath

Accounts and sign-in for apps written in [Blood](https://blood-lang.org), in the spirit of Better Auth.

**Not for real users.** Blood is early pre-alpha, and its cryptography and TLS are unaudited. So is this library. Use it for demos and development. [What has to change first](https://github.com/baronunread/blood-oath/issues/15).

## What works

- Sign up with e-mail and password, confirm the address, sign in, sign out.
- Forgot, reset and change password.
- See where you are signed in. End one session, or all the others.
- GitHub sign-in, and adding or removing it. It never joins accounts by e-mail address.
- Growing waiting times after wrong passwords. A stranger can't use them to keep someone out: a browser that has signed in since the last password change, or that used a mailed reset link, has a count of its own.
- A letter to the owner when their password or a way to sign in changes.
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
    oath.http.serve(PORT, options)?
}
```

| You bring | What it is |
|---|---|
| `Terminal` | Your `oath.Mailer`. Put the letter in a queue and return at once. Sending it there and then makes known and unknown addresses take different times |
| `Pages` | Your own pages, an `http.Exchange`. Our routes are added under `/api/auth` |
| `config()` | `oath.Config`. Only `origin` is required: the address people use, such as `https://app.example.com` |
| `github()` | `oath.github.Config`. To leave GitHub out, provide `oath.Github.None` and drop the HTTP client |
| `options` | `oath.http.Options`. **Set `client_header`** to the header in which your proxy writes the client's address, such as `CF-Connecting-IP` |
| Tables | Add `oath.migrations(100)` after your own and pass both to `sql.migrate` |

In a handler:

```blood
let .Some(now) = oath.http.session(req)? else { return http.Response.status(401) }
// now.user.id, now.user.email
```

- In a handler that changes something, check `oath.http.from_our_pages(req)` too. Without it another site could send the request for your user.
- Your page needs routes for `/confirm`, `/reset`, and errors from GitHub (`/?error=...`). `oath.Config` can change all three.
- Route ids from `0x4F41_0000` up are ours. Blood refuses to start on a clash.
- `oath.http.serve` runs the auth routes on threads of their own, so hashing doesn't hold up your pages. `serve_with` is for apps that already use worker routes, event streams or a ticker.
- [example/package.blood](example/package.blood) and [workspace.blood](workspace.blood) show the access each package has to be given.

## What to know

- **Put it behind a proxy.** Blood's HTTP server doesn't tell a handler who is calling. With `client_header` each address gets 60 auth requests at once and one a second after that. Without it one computer can use up every thread, try one password on many addresses, send many letters or fill the disk. The proxy must replace the header, and nobody may reach the server around the proxy. Blood's server also stops accepting anyone at about 11,000 open connections, which only a proxy can prevent.
- **A stolen cookie is powerful for 15 minutes after sign-in.** Its thief can remove one of two ways to sign in. The owner gets a letter, and a password reset lets them back in and ends the thief's session.
- **GitHub can be added only when its primary address is the user's.** Otherwise that thief could add a GitHub account of their own and keep it.
- **Avoid failed transactions on a big SQLite file.** After a rollback, Blood's SQLite can read a whole table and its index again before the next write to it. With 420 MB that took 0.4 seconds in a small test, and we saw 3 seconds in ours. [Reported](https://github.com/anomalyco/blood/issues/3785). We avoid it where people can cause it. Your own code may not.
- **A stranger can stop someone from signing up.** The limit on letters to one mailbox is shared by everyone who asks. They would have to keep asking, and GitHub sign-up still works.
- **Two people in one browser:** it remembers only the one who signed in last. The other has to wait like a stranger when somebody is guessing their password.
- **A user has at most 100 sessions.** A new one ends the one unused for longest.
- **SQLite can forget the last moment.** After a power cut, a session ended just before may be back.
- **GitHub sign-in was tried with one real account.** Adding GitHub to an account that has a password, and removing it, ran only against a stand-in.
- One origin per server, no e-mail change and no account deletion yet. [What is planned](https://github.com/baronunread/blood-oath/issues).
- [client/CONTRACT.md](client/CONTRACT.md) has every route, cookie and error.

## Tests

```sh
PG_URL="postgres://user:password@127.0.0.1:5432/scratch?sslmode=disable" blood test
(cd client && bun test)
```

`PG_URL` must point to a scratch database. **The tests drop its `oath_` tables.** [CI](.github/workflows/ci.yml) runs all of this on every push, and the example app in three browsers.

[Plan](PLAN.md) · [Security](SECURITY.md) · [blood-oath.dev](https://blood-oath.dev) · MIT

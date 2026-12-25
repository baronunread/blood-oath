# Blood Oath

Accounts and sign-in for apps written in [Blood](https://blood-lang.org), in the spirit of Better Auth. **[Read the docs](https://oath.bloodpkgs.org)** · **[Try the demo](https://demo.blood-oath.dev)**

**Not for real users.** Blood is early pre-alpha, and its cryptography and TLS are unaudited. So is this library. Use it for demos and development. [What has to change first](https://github.com/baronunread/blood-oath/issues/15).

*Came here to prove theorems and found a login form? You're probably looking for [komplexkonjugat/blood-oath](https://github.com/komplexkonjugat/blood-oath). It proves that Blood functions keep their contracts.*

## What works

- Sign up with e-mail and password, confirm the address, sign in, sign out.
- Forgot, reset and change password.
- Changing the address of an account, with a link to the new one.
- See where you are signed in. End one session, or all the others.
- GitHub sign-in, and adding or removing it. It never joins accounts by e-mail address.
- Several addresses, such as `www` and the bare name. Links and GitHub lead back to the one the person used.
- Growing waiting times after wrong passwords. A stranger can't use them to keep someone out: a browser that has signed in since the last password change, or that used a mailed reset link, has a count of its own.
- Deleting an account, with a last letter.
- Two-factor sign-in with an authenticator app, and recovery codes for a lost phone. [How to add it](https://oath.bloodpkgs.org/guides/two-factor/).
- Passkeys, to sign in without a password or as the second step. [How to add them](https://oath.bloodpkgs.org/guides/passkeys/).
- A letter to the owner when their password or a way to sign in changes.
- Organizations, with roles and permissions of your own, and invitations. [How to add them](https://oath.bloodpkgs.org/guides/organizations/).
- API keys for people and organizations, with permissions, an end and a request limit. [How to add them](https://oath.bloodpkgs.org/guides/api-keys/).
- Device login: a command line tool shows a code, and its user approves it in the browser. [How to add it](https://oath.bloodpkgs.org/guides/device-login/).
- Hooks for your app when an account is made, moved, used or deleted, and it can refuse.
- SQLite and PostgreSQL, next to your own tables.
- An [Effect client](client/README.md) for the browser.

| Folder | What it is | What it can reach |
|---|---|---|
| `oath` | The rules and the tables. Knows nothing about HTTP | Clock, random numbers |
| `oath.http` | Routes, cookies and cross-site checks for Blood's HTTP server | What that server needs |
| `oath.github` | The three requests to GitHub | Network |
| `oath.mail` | Sends letters from a queue in memory, and tries again | Clock, random numbers, threads |
| `oath.mail.cloudflare` | The request to Cloudflare Email Sending | Network |
| `oath.twofactor` | Two-factor: authenticator apps and recovery codes | Clock, random numbers |
| `oath.twofactor.http` | Its routes | What the server needs |
| `oath.passkeys` | Passkeys, checked by [blood-passkey](https://github.com/ericfode/blood-passkey) | Clock, random numbers, and files because Blood's `tls` asks for them |
| `oath.passkeys.http` | Their routes | What the server needs |
| `oath.orgs` | Organizations: members, roles, invitations | Clock, random numbers |
| `oath.orgs.http` | Their routes | What the server needs |
| `oath.keys` | API keys. Stores only their hash | Clock, random numbers |
| `oath.keys.http` | Their routes | What the server needs |
| `oath.device` | Device login, RFC 8628 | Clock, random numbers |
| `oath.device.http` | Its routes | What the server needs |
| `client` | The browser client, `blood-oath` on npm | |
| `oath.better_auth` | Moves users, second steps, organizations, API keys and passkeys over from Better Auth. [How](https://oath.bloodpkgs.org/guides/better-auth/) | Clock, random numbers, and files because `oath.passkeys` asks for them |
| `oath.testing` | Helpers for the [tests of your app](https://oath.bloodpkgs.org/guides/testing/): a signed-in user, the letters and cheap hashing | What `oath.http` can. Name it in `test_deps` |
| `example` | A whole small app | |
| `demo` | The public demo, which keeps everything in memory | |
| `checks` | Tests against both databases and over HTTP | |
| `proofs` | [Models of the rules](proofs/README.md), checked in every order of events | |

## Install

You need Blood 0.0.23, and Clang 16 or newer, which Blood uses to link programs. These two files are a whole app. They use release 0.1.0. [What is in it](https://github.com/baronunread/blood-oath/blob/main/CHANGELOG.md).

`package.blood` says what the app uses and what each package may reach:

```blood
Package {
    name: "app"
    entry: "app.main"
    deps: [
        Dep { name: "oath", source: .Git { url: "https://github.com/baronunread/blood-oath.git", tag: "v0.1.0", path: "oath" }, caps: [.Clock, .Random] }
        Dep { name: "oath.http", source: .Git { url: "https://github.com/baronunread/blood-oath.git", tag: "v0.1.0", path: "oath.http" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "log", source: .Blood, caps: [.Clock, .Env, .Fs, .Stdio] }
        Dep { name: "sql.sqlite", source: .Blood, caps: [.Clock, .Fs, .Stdio] }
    ]
    grants: [
        Grant { via: ["http", "schedule"], caps: [.Clock] }
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
        Grant { via: ["oath", "sql"], caps: [.Clock] }
        Grant { via: ["sql.sqlite", "bsqlite"], caps: [.Clock, .Fs, .Stdio] }
    ]
}
```

`main.blood` is the app:

```blood
namespace app

/// Prints letters instead of sending them. A real app puts them in a queue here.
layer Letters: oath.Mailer needs { std.sys.Stdio } {
    fn send(mail: oath.Mail) -> () fails { oath.MailError } {
        std.sys.Stdio.eprintln("--- to ${mail.to}: ${mail.subject()}\n${mail.text()}---")
    }
}

layer Pages: http.Exchange needs { oath.Auth } {
    fn routes(mut b: http.RouterBuilder) fails { http.RouteConflict } { b.add(.Get, "/", 1)? }

    fn handle(meta: http.RequestMeta, mut req: http.Request, _body: http.CompletedBody) -> http.Outcome {
        .Reply(if meta.route_id == 1 { home(req) } else { http.unmatched_response(req) ?? http.Response.status(404) })
    }
}

fn home(req: http.Request) -> http.Response needs { oath.Auth } {
    try {
        let .Some(now) = oath.http.session(req)? else { return http.Response.text(200, "Nobody is signed in.") }
        http.Response.text(200, "Hello ${now.user.email}")
    } catch { _ => http.Response.status(500) }
}

pub fn main() fails { std.sys.IoError, std.Malformed, sql.Error, oath.Error, oath.ConfigError, http.RouteConflict, http.WorkerLimitExceeded } {
    provide { std.sys.Host, std.tasks.PoolTasks, std.Log.Null, sql.sqlite.Open("app.db", sql.sqlite.OpenOptions {}) } {
        let _ = oath.migrate()?
        let config = oath.Config { origin: "http://localhost:3000" }
        provide { log.Stderr(log.Stderr.Config {}), Letters, oath.Github.None, oath.Hooks.None, oath.SecondStep.None, oath.Auth.With(config), oath.http.Routes.None, Pages } {
            oath.http.serve(3000, oath.http.Options {})?
        }
    }
}
```

```sh
blood pkg lock && blood run app.main
```

For a newer Blood Oath, change the tag in every line and run `blood pkg lock` again. CI builds these two files and signs someone up on every push.

- **GitHub sign-in:** add `oath.github` like `oath.http`, and see the example.
- **PostgreSQL:** take `sql.pg` instead of `sql.sqlite`. Its lines are in [workspace.blood](workspace.blood) and [checks/package.blood](checks/package.blood).
- **Your pages:** `bun add blood-oath effect` gets the [browser client](client/README.md).

## Run the example

You need [Bun](https://bun.sh) as well.

```sh
(cd client && bun install && bun run build)
(cd example/web && bun install && bun run build)
blood build example -o example-app && ./example-app
```

Open http://localhost:3000. Letters are printed in the terminal instead of sent.

The app has two-factor, passkeys, organizations, API keys and device login too, put together in [example/features.blood](example/features.blood). A program sends a key to `GET /api/hello` as `Authorization: Bearer example_…`, and can get one with the device login client `example-cli`. The two-factor key is read from `TWO_FACTOR_KEY` (64 hex characters). Without it, one is made and kept in `example.key`.

For GitHub sign-in, make an OAuth app under [github.com/settings/developers](https://github.com/settings/developers) with the callback address `http://localhost:3000/api/auth/callback/github` (GitHub takes up to 10, one for each address of your app), and set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.

## Set it up

This is the setup of an app with passwords, GitHub and pages of its own. [example/example.blood](example/example.blood) has the rest of it, and two-factor, passkeys, organizations, API keys and device login too:

```blood
provide { log.Stderr(log.Stderr.Config {}), Terminal, http.ClientFetch(http.ClientFetchConfig.default()), oath.github.Live(github()), oath.Hooks.None, oath.SecondStep.None, oath.Auth.With(config()), oath.http.Routes.None, Pages(html, script) } {
    oath.http.serve(PORT, options)?
}
```

| You bring | What it is |
|---|---|
| `Terminal` | Your `oath.Mailer`. Put the letter in a queue and return at once. Sending it there and then makes known and unknown addresses take different times |
| `Pages` | Your own pages, an `http.Exchange`. Our routes are added under `/api/auth` |
| `config()` | `oath.Config`. Only `origin` is required: the address people use, such as `https://app.example.com`. List any others in `also` |
| `oath.http.Routes.None` | The routes of other packages, or none. A package brings a layer that goes after this one |
| `oath.SecondStep.None` | No [second step](client/CONTRACT.md#second-step). `oath.twofactor` brings one, and `oath.passkeys` adds another way to pass it |
| `oath.Hooks.None` | Your say in what happens to accounts, or none. Write an `oath.Hooks` to refuse sign-ups, to make and remove your own rows with the user, and to hear of sign-ins |
| `github()` | `oath.github.Config`. To leave GitHub out, provide `oath.Github.None` and drop the HTTP client |
| `options` | `oath.http.Options`. **Set `client_header`** to the header in which your proxy writes the client's address, such as `CF-Connecting-IP` |
| Tables | Call `oath.migrate()` at every start, before `sql.migrate`. It has a list of its own, so number your tables as you like |

In a handler:

```blood
let .Some(now) = oath.http.session(req)? else { return http.Response.status(401) }
// now.user.id, now.user.email
```

For server code that has the session token, `oath.Auth.signed_in(token)` answers the same, and `oath.Auth.signed_in_recently(token)` also asks for a sign-in from the last 15 minutes. `signed_in_with_second_step(token)` asks whoever has a second step to have passed it that recently, and `signed_in_with_password(token, password)` asks for the password again. `oath.http.session_token(req)` reads the token from the cookie.

- In a handler that changes something, check `oath.http.from_our_pages(req)` too. Without it another site could send the request for your user.
- Your page needs routes for `/confirm`, `/reset`, `/new-email`, and errors from GitHub (`/?error=...`). `oath.Config` can change all four.
- Route ids from `0x4F41_0000` up are ours. Blood refuses to start on a clash.
- `oath.http.serve` runs the auth routes on threads of their own, so hashing doesn't hold up your pages. `serve_with` is for apps that already use worker routes, event streams or a ticker.
- [example/package.blood](example/package.blood) and [workspace.blood](workspace.blood) show the access each package has to be given.

## What to know

- **Put it behind a proxy.** Blood's HTTP server doesn't tell a handler who is calling. With `client_header` each address gets 60 auth requests at once and one a second after that. Without it one computer can use up every thread, try one password on many addresses, send many letters or fill the disk. The proxy must replace the header, and nobody may reach the server around the proxy. Blood's server also stops accepting anyone at about 11,000 open connections, which only a proxy can prevent.
- **A stolen cookie is powerful for 15 minutes after sign-in.** Without a second step, its thief can remove GitHub from an account that has a password too, or delete the account. Where GitHub is the only way in, they can also turn on [two-factor](https://oath.bloodpkgs.org/guides/two-factor/), and then only you can let the owner back in. The owner gets a letter. A deleted account is gone. Otherwise a password reset lets them back in and ends the thief's session.
- **GitHub can be added only when its primary address is the user's.** Otherwise that thief could add a GitHub account of their own and keep it.
- **Avoid failed transactions on a big SQLite file.** After a rollback, Blood's SQLite can read a whole table and its index again before the next write to it. With 420 MB that took 0.4 seconds in a small test, and we saw 3 seconds in ours. [Reported](https://github.com/anomalyco/blood/issues/3785). We avoid it where people can cause it. Your own code may not.
- **A stranger can stop someone from signing up.** The limit on letters to one mailbox is shared by everyone who asks. They would have to keep asking, and GitHub sign-up still works.
- **Two people in one browser:** it remembers only the one who signed in last. The other has to wait like a stranger when somebody is guessing their password.
- **A user has at most 100 sessions.** A new one ends the one unused for longest.
- **SQLite can forget the last moment.** After a power cut, a session ended just before may be back.
- **GitHub sign-in was tried with one real account.** Adding GitHub to an account that has a password, and removing it, ran only against a stand-in.
- [client/CONTRACT.md](client/CONTRACT.md) has every route, cookie and error.

## Tests

```sh
PG_URL="postgres://user:password@127.0.0.1:5432/scratch?sslmode=disable" blood test
(cd client && bun test)
```

`PG_URL` must point to a scratch database. **The tests drop its `oath_` tables.** [CI](.github/workflows/ci.yml) runs all of this on every push, and the example app in three browsers.

[Docs](https://oath.bloodpkgs.org) · [Plan](PLAN.md) · [Security](SECURITY.md) · [blood-oath.dev](https://blood-oath.dev) · MIT

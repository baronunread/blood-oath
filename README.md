# Blood Oath

Accounts and sign-in for apps written in [Blood](https://blood-lang.org), in the spirit of Better Auth.

**[Get started](https://oath.bloodpkgs.org/start/)** · **[Docs](https://oath.bloodpkgs.org)** · **[Demo](https://demo.blood-oath.dev)**

> [!WARNING]
> **Not for real users.** Blood is early pre-alpha, and this library is unaudited. The example wires Blood's AWS-LC backends (`crypto.awslc`, `tls.awslc`) for password hashing and TLS, but those Blood bindings, the primitives Oath still calls directly (SHA-256, HMAC-SHA-1, legacy ChaCha20-Poly1305 rows, scrypt, SipKey), and Blood Oath itself have had no audit. Use it for demos and development. [What has to change first](https://github.com/baronunread/blood-oath/issues/15).

*Came here to prove theorems and found a login form? You're probably looking for [komplexkonjugat/blood-oath](https://github.com/komplexkonjugat/blood-oath). It proves that Blood functions keep their contracts.*

## What it does

- **Passwords:** sign up, confirm the address, sign in, reset, change the password or the address.
- **[GitHub](https://oath.bloodpkgs.org/guides/github/)** and **[passkeys](https://oath.bloodpkgs.org/guides/passkeys/)**.
- **[Two-factor](https://oath.bloodpkgs.org/guides/two-factor/)** with an authenticator app and recovery codes.
- **Sessions:** people see where they are signed in, and can end one or all the others.
- **[Organizations](https://oath.bloodpkgs.org/guides/organizations/)** with roles and invitations.
- **[API keys](https://oath.bloodpkgs.org/guides/api-keys/)** and **[sign-in for command line tools](https://oath.bloodpkgs.org/guides/device-login/)**.
- **[Hooks](https://oath.bloodpkgs.org/reference/options/#oathhooks)**, so your app can refuse a sign-up or keep rows of its own.
- **[A move from Better Auth](https://oath.bloodpkgs.org/guides/better-auth/)**, with everyone's password.

The accounts are in your own database: SQLite, [PostgreSQL](https://oath.bloodpkgs.org/guides/postgres/) or MongoDB (a one-node replica set). Your pages use a [client for the browser](client/README.md), `blood-oath` on npm.

## Install

You need Blood 0.0.28 or newer; the 0.4.0-rc.2 release is tested on Blood 0.0.28 and 0.0.30. On Linux you also need Clang 16 or newer. These two files are a whole app, on release 0.4.0-rc.2. `oath.sql.Sql` is the SQLite/PostgreSQL storage provider for the rules package `oath`; every feature package has its own SQL or MongoDB provider.

`package.blood` says what the app uses and what each package may reach:

```blood
Package {
    name: "app"
    entry: "app.main"
    deps: [
        Dep { name: "oath", source: .Git { url: "https://github.com/baronunread/blood-oath.git", tag: "v0.4.0-rc.2", path: "oath" }, caps: [.Clock, .Random] }
        Dep { name: "oath.http", source: .Git { url: "https://github.com/baronunread/blood-oath.git", tag: "v0.4.0-rc.2", path: "oath.http" }, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "oath.sql", source: .Git { url: "https://github.com/baronunread/blood-oath.git", tag: "v0.4.0-rc.2", path: "oath.sql" }, caps: [.Clock, .Random] }
        Dep { name: "http", source: .Blood, caps: [.Clock, .Fs, .Net, .Process, .Random, .Scheduler] }
        Dep { name: "log", source: .Blood, caps: [.Clock, .Env, .Fs, .Stdio] }
        Dep { name: "sql", source: .Blood, caps: [.Clock] }
        Dep { name: "sql.sqlite", source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }
        Dep { name: "tls", source: .Blood, caps: [.Fs] }
        Dep { name: "crypto", source: .Blood }
        Dep { name: "crypto.awslc", source: .Blood, caps: [.Random], allow_ffi: true }
        Dep { name: "tls.awslc", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }
    ]
    grants: [
        Grant { via: ["http", "schedule"], source: .Blood, caps: [.Clock] }
        Grant { via: ["http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
        Grant { via: ["sql.sqlite", "bsqlite"], source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }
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

pub fn main() fails { std.sys.IoError, std.Malformed, sql.Error, oath.Error, oath.StoreError, oath.ConfigError, http.RouteConflict, http.WorkerLimitExceeded } {
    provide { std.sys.Host, std.tasks.PoolTasks, std.Log.Null, crypto.awslc.Sys, crypto.awslc.Live, tls.awslc.Sys, tls.awslc.Live, sql.sqlite.Open("app.db", sql.sqlite.OpenOptions {}), oath.sql.Sql } {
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

http://localhost:3000 now says "Nobody is signed in." [Sign someone up](https://oath.bloodpkgs.org/start/).

## Before you rely on it

- **Put it behind a proxy** and set `client_header`. Without it, one computer can use up the server or try passwords on many addresses. [How](https://oath.bloodpkgs.org/guides/proxy/).
- **Queue the letters.** Sending them during the request tells strangers who has an account. [How](https://oath.bloodpkgs.org/guides/letters/).
- **Check `from_our_pages`** in every handler of yours that changes something. [Why](https://oath.bloodpkgs.org/guides/protect/#change-something).

[The limits you should know](https://oath.bloodpkgs.org/before/) · [How it is checked](https://oath.bloodpkgs.org/checked/)

## Work on it

- [example](example/README.md) is a whole app with everything turned on.
- [client/CONTRACT.md](client/CONTRACT.md) has every route, cookie and error.
- [proofs](proofs/README.md) has the models of the rules.

```sh
PG_URL="postgres://user:password@127.0.0.1:5432/scratch?sslmode=disable" \
  MONGO_URL="mongodb://127.0.0.1:27017/?replicaSet=rs0" blood test
(cd client && bun test)
```

`PG_URL` must point to a scratch database. **The tests drop its `oath_` tables.** `MONGO_URL` must point to a MongoDB replica set. **The MongoDB tests return early and count as passed when `MONGO_URL` is unset**, so set it to test MongoDB. CI runs them in the `mongo` job with `MONGO_URL`; the `blood` job has no MongoDB and relies on that skip.

[Changelog](CHANGELOG.md) · [Plan](PLAN.md) · [Report a security problem](SECURITY.md) · [blood-oath.dev](https://blood-oath.dev) · MIT

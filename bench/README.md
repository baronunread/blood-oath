# bench

blood-oath next to [Better Auth](https://better-auth.com) on the same machine. [What came out, and what it doesn't show](https://oath.bloodpkgs.org/speed/). The raw lines are in [results.txt](results.txt).

```sh
bash run.sh sqlite blood node bun node-cache node-argon2id bun-argon2id
PG_URL="postgres://user:password@127.0.0.1:5432/scratch?sslmode=disable" bash run.sh pg blood node bun
```

You need Linux with four cores, Blood 0.0.22, Clang, Bun, Node 24.7 or newer, `wrk` and `psql`. **`PG_URL` must point to a scratch database: it is emptied.**

| Server | What it is |
|---|---|
| `blood` | [blood/main.blood](blood/main.blood) |
| `node`, `bun` | [better-auth/server.mjs](better-auth/server.mjs), with Better Auth's defaults |
| `node-cache` | The same, with its cookie cache on |
| `node-argon2id`, `bun-argon2id` | The same, with blood-oath's password hash |

The server gets three cores and `wrk` the fourth. Each round starts with an empty database, signs up 200 people and measures five things for 8 seconds each. `hash/` times the password hashes alone:

```sh
(cd hash && blood build h.main -o hash && ./hash && node hash.mjs)
```

Think a number is unfair to Better Auth? Please [say so](https://github.com/baronunread/blood-oath/issues).

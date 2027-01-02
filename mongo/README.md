# mongo

MongoDB driver for [Blood](https://blood-lang.org/). A single `mongo.Client` shares a connection pool across tasks. Each query can return a [BSON document](https://github.com/infinitytmbots/bson.blood) or decode directly into a Blood struct.

[Documentation](https://mongo.bloodpkgs.org/) · [Skill for agents](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/skills/mongo-blood/SKILL.md) · [API reference](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/docs/reference/index.md) · [Integration tests](#testing) · [Benchmarks](#benchmarks) · [Changelog](CHANGELOG.md)

> [!WARNING]
> **Not for production yet.** The driver relies on the unaudited TLS and cryptography in Blood 0.0.30 for encryption and authentication.

Tested with MongoDB 7.0, 8.0, 8.3 and 9.0 on standalone servers and replica sets, including MongoDB's [shared driver tests](#testing). Atlas and sharded deployments remain unverified. [See the limits](#limits).

## Get started

Start a local MongoDB server. Docker publishes the port on `127.0.0.1`. Press Ctrl+C when you finish.

```sh
docker run --rm -p 127.0.0.1:27017:27017 mongo:7
```

In another terminal, save this as `package.blood` and run `blood pkg lock`. The example uses `bson` directly to build the document and the filter.

```rust
Package {
    name: "app"
    entry: "app.main"
    deps: [
        Dep { name: "bson", source: .Git { url: "https://github.com/infinitytmbots/bson.blood", tag: "v0.1.6" } }
        Dep {
            name: "mongo"
            source: .Git { url: "https://github.com/infinitytmbots/mongo.blood", tag: "v0.3.1" }
            caps: [.Clock, .Fs, .Net, .Random]
        }
        Dep { name: "tls", source: .Blood, caps: [.Fs] }
    ]
    grants: [
        Grant { via: ["mongo", "tls.io"], source: .Blood, caps: [.Fs, .Net] }
    ]
}
```

Save this as `main.blood`. Each run inserts a document into `app.people` and looks up a person by name.

```rust
namespace app

pub fn main() fails { std.sys.IoError, mongo.Error, bson.Error } {
    provide { std.sys.Host, tls.Unaudited } {
        let client = mongo.Client.connect("mongodb://localhost:27017")?
        defer client.close()
        let people = client.collection("app", "people")
        people.insert_one(bson.doc().with("name", "Ada").with("born", 1815i32))?
        let found: Option<bson.Document> = people.find_one(bson.doc().with("name", "Ada"))?
        if found is .Some(ada) { std.sys.Stdio.write_out("${ada.get<str>("name")?} was born in ${ada.get<i32>("born")?}\n")? }
    }
}
```

`main` picks the TLS layer. These examples use `tls.Unaudited`, Blood's own TLS. `tls.Disabled` refuses TLS, for plaintext servers and tests. Blood also has `tls.awslc`, an early layer over AWS-LC. It is native code, so its `Dep` needs `allow_ffi: true`. Provide `tls.awslc.Sys` and `tls.awslc.Live`. The driver's TLS test passes with it, but CI doesn't run that.

Run `blood run`. On an empty database it prints `Ada was born in 1815`. Keep `defer client.close()` in the function that owns the client. Blood also requires you to close cursors, sessions and change streams.

## Benchmarks

<!-- benchmarks:start -->

Median **operations per second** across five rounds on Apple M4 Pro. Each driver sent one operation at a time to a local MongoDB 7.0.28 server.

| Driver | Ping | Find | Insert | Update | Scan |
|---|---:|---:|---:|---:|---:|
| **mongo.blood** | 32,941 | 26,634 | 22,071 | 22,655 | 2,689 |
| Rust | 23,508 | 17,331 | 18,724 | 16,954 | 1,751 |
| Go | 29,529 | 22,864 | 19,874 | 17,972 | 1,246 |
| Node.js | 21,250 | 14,579 | 21,218 | 18,433 | 1,212 |
| PyMongo | 21,370 | 14,469 | 18,114 | 15,272 | 2,040 |

<!-- benchmarks:end -->

A scan reads 256 documents in four batches. Background load varied and the ranges overlap. [Full results and latency](benchmarks/results/results.md) · [Run the benchmarks](benchmarks/README.md)

## Examples

### Find books with fewer than five copies

The cursor borrows `books` and decodes each result as a `Book`. Use a raw string for `r"$lt"` because `$name` in a regular Blood string interpolates a variable.

```rust
@derive(bson.Model)
struct Book {
    @bson.Model(rename: "_id")
    isbn: str,
    title: str,
    stock: i32 = 0,
}

fn low_stock(books: mongo.Collection) -> Vec<str> needs { mongo.Io } fails { mongo.Error } {
    let filter = bson.doc().with("stock", bson.doc().with(r"$lt", 5i32))
    let cursor = books.find(filter, mongo.FindOptions { sort: bson.doc().with("title", 1i32), limit: 100 })?
    defer cursor.close()
    let titles: Vec<str> = []
    while cursor.next<Book>()? is .Some(book) { titles.push(book.title.clone()) }
    titles
}
```

### Add ten copies

```rust
fn restock(books: mongo.Collection, isbn: str) -> bool needs { mongo.Io } fails { mongo.Error } {
    let r = books.update_one(bson.doc().with("_id", isbn), bson.doc().with(r"$inc", bson.doc().with("stock", 10i32)))?
    r.matched == 1
}
```

If the connection drops after MongoDB applies `$inc`, repeating the update could add another ten copies. Check `e.is_outcome_unknown()` before retrying. The [error guide](docs/errors.md) covers lost replies, duplicate keys and partial writes.

## Reference

- [Connection settings](docs/connect.md) include the pool size, timeouts and retry options.
- [Read and write](docs/read-and-write.md) covers cursors, projections, updates, aggregation and indexes.
- [Transactions](docs/transactions.md) require a replica set. Use the session's collections and keep external side effects outside the block because it can run again.
- [Change streams](docs/change-streams.md) can resume from a saved token. Save it after handling the event.
- [Test without a server](docs/testing.md) shows how to script replies with `mongo.Fake`. It records commands but doesn't store documents or evaluate filters.

<details>
<summary>Rust driver equivalents</summary>

| [`mongodb` crate](https://docs.rs/mongodb) | This library |
|---|---|
| `Client::with_uri_str(url).await?` | `mongo.Client.connect(url)?`, which also checks that a server answers |
| `client.database("app").collection::<User>("users")` | `client.collection("app", "users")`, with the type at each read |
| `users.find(doc! {}).sort(..).await?` | `users.find(bson.doc(), mongo.FindOptions { sort: .. })?` |
| `cursor.try_next().await?` | `cursor.next<User>()?` |
| `cursor.advance().await?`, `cursor.current()` | `cursor.advance()?`, `cursor.current()?` |
| `session.start_transaction().and_run(..).await?` | `session.with_transaction { s => .. }?` |
| `users.watch().await?` | `users.watch([])?` |
| `ErrorKind` | `mongo.Error` |

</details>

## Security

The local example uses plain text. For `mongodb://`, add `tls=true` to enable TLS. `mongodb+srv://` enables it by default. The driver checks the server certificate and host name. A malformed option such as `tls=yes` fails the connection.

Build filters from typed values. A JSON object supplied as a filter can contain query operators. Server errors can also disclose document values, including duplicate keys.

[Connection and authentication details](docs/security-and-limits.md) · [Report a vulnerability privately](https://github.com/infinitytmbots/mongo.blood/security/advisories/new)

## Limits

The driver rejects servers older than 4.2. TLS connections require TLS 1.3, and SCRAM-SHA-256 passwords must use printable ASCII. Transactions on sharded clusters, GridFS and load balancers are [unsupported](docs/security-and-limits.md#unsupported-features).

The driver checks servers during operations. After a failover, the first query may take longer while the driver finds the new primary.

## Testing

These testing commands need an upstream `mongo.blood` v0.3.1 checkout; this vendored folder has only the driver source, not its tests, scripts, specifications or benchmarks. In an upstream checkout, run `python3 .github/scripts/sync_specs.py --ensure` once to fetch MongoDB's [specifications](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/specs/README.md) at the pinned revision, then `blood pkg lock`, `blood check`, `blood lint *.blood internal/*.blood` and `blood test`. Without that checkout the tests that read fixtures do nothing. `MONGO_TEST_DNS=1` enables public DNS lookups.

[Linux CI](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/.github/workflows/ci.yml) starts disposable MongoDB 7.0, 8.0, 8.3 and 9.0 servers with [this script](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/.github/scripts/integration.sh). Run it from the repository root with Docker and OpenSSL. Set `MONGO_VERSION` to choose a version. The default is 9.0.

| Command | What it exercises | Loopback ports |
|---|---|---|
| `bash .github/scripts/integration.sh replica` | Replica set operations, injected failures, zstd, snappy and zlib | 37198 |
| `bash .github/scripts/integration.sh shared` | MongoDB's [shared driver tests](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/unified_tests.blood) for CRUD, retries, sessions, transactions and change streams. Needs the specs checkout | 37198 |
| `bash .github/scripts/integration.sh failover` | Secondary reads and a primary election | 37211–37213 |
| `bash .github/scripts/integration.sh tls` | SCRAM login and certificate checks | 37201 |
| `bash .github/scripts/integration.sh app` | The [skill](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/skills/mongo-blood/SKILL.md)'s program and tests in a new project | 37202 |
| `bash .github/scripts/integration.sh specs` | Every specification suite, then prints the [compatibility table](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/specs/README.md) | 37198 |

> [!CAUTION]
> Set `MONGO_TEST_URL` manually only for a **disposable deployment**. The [live tests](https://github.com/infinitytmbots/mongo.blood/blob/v0.3.1/live_tests.blood) write and drop databases named `blood_mongo_*`, configure failpoints and can force a primary stepdown on replica sets with at least three members.

[Issues](https://github.com/infinitytmbots/mongo.blood/issues) · [MIT license](LICENSE) · Independent of MongoDB and the Blood team.

mongo.blood operates solely on a non-profit basis. The license lets you use it for anything, also commercially.

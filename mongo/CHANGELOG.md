# Changelog

## 0.2.3

For Blood 0.0.26 and its connection pool, Snappy and TLS packages. The public API is unchanged.

- Updated `bson` to `v0.1.4`. If your `package.blood` lists `bson` directly, use the same tag.

## 0.2.2

For Blood 0.0.25. The public API is unchanged.

- Updated the connection pool, Snappy and TLS packages to Blood 0.0.25.
- Updated `bson` to `v0.1.3`. If your `package.blood` lists `bson` directly, use the same tag.
- Numeric URI options and DNS labels are checked without copying their bytes. Login messages hand their buffers to BSON.
- Added [benchmarks](benchmarks/README.md) against the official Rust, Go, Node.js and Python drivers, with an interactive chart on the [homepage](https://mongo.bloodpkgs.org/#benchmarks).

## 0.2.1

For Blood 0.0.23.

- Uses `bson` v0.1.2. If your `package.blood` lists `bson`, change its tag to `v0.1.2` too, or `blood pkg lock` fails.
- A server that can't be reached no longer keeps the client from trying the others.
- A server that freezes or drops off the network is noticed even without `timeoutMS`. Before, an operation could wait forever.
- With `timeoutMS`, each batch of a cursor now has the whole limit to itself, as documented. Before, the server counted all batches together.
- `Collection.drop` succeeds if there is no such collection. Before, it failed on MongoDB 6 and older.

## 0.2.0

For Blood 0.0.21.

### Breaking changes since 0.1

- Uses `bson` v0.1.1. If your `package.blood` lists `bson`, change its tag to `v0.1.1` too, or `blood pkg lock` fails.
- `find_one_and_*` returns `Error.WriteDecode` when a write succeeds but decoding the result fails. `is_outcome_unknown()` returns true for this error. Repeating the write could apply it twice.
- If a batch stops after some writes completed, catch `Error.Write`. Its `result` holds the counts and `interrupted` holds the cause. Earlier versions returned only the cause.
- `Error.Network` and `Error.Timeout` gained a `sent` field. Existing patterns ending in `..` still match.

### Queries, tests and retries

- `Cursor.advance` and `Cursor.current` let you [read fields from the current batch](docs/read-and-write.md#read-in-place).
- [`Fake`](docs/testing.md) records commands, returns scripted replies and simulates lost connections.
- `Error.is_outcome_unknown` flags writes whose outcome needs checking. If a retry made no change, the driver now reports the original error.

## 0.1.0

First release, for Blood 0.0.19.

- Validate command-specific options, authentication settings, DNS answers and write replies. Authentication errors omit server messages.
- Counted writes require acknowledgement. Use `bulk_write_unacknowledged` for explicit `w=0` batches. Aggregation writes and database drops report write concern failures.
- Preserve the outer transaction after a rejected nested begin. Uncertain commits can be retried on the same session. Change streams retain events after typed decoding fails.
- Bound encoded batch storage, share deadlines across write batches and transaction retries, and negotiate the handshake.
- Require printable ASCII for SCRAM-SHA-256 pending SASLprep support. The Blood transport and cryptography limitations still apply.

---

[Versioning](https://semver.org/) · Minor releases may break compatibility before 1.0.

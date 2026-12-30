# Vendored MongoDB client

This folder is a copy of [`infinitytmbots/mongo.blood`](https://github.com/infinitytmbots/mongo.blood) at tag `v0.2.3` (commit `5a46bb70756787908fb8c202eae2ae34c50527b9`), MIT licensed. See `LICENSE`.

It is vendored so Blood Oath 0.3 can run on Blood 0.0.28. The upstream v0.2.3 release targets Blood 0.0.26, before `tls.io` and `http` required an explicit `tls.Tls` provider.

Changes from upstream v0.2.3:

- `lib.blood`: `mongo.Io` includes `tls.Tls`.
- `link.blood`: `tls.Tls` added to the needs of functions that drive `tls.io.Stream` or call those that do; `tls.io.Handshake.client_manual` errors are mapped with the existing `tls_error` helper.
- `conn.blood` and `srv.blood`: `tls.Tls` added to the needs of functions that reach the link layer.
- `package.blood`: `toolchain: "0.0.26"` removed.

Only the driver source, not upstream tests or benchmarks, is included. The public API is unchanged.

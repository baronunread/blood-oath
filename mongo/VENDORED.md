# Vendored MongoDB client

This folder is a copy of [`infinitytmbots/mongo.blood`](https://github.com/infinitytmbots/mongo.blood) at tag `v0.3.1` (commit `460fde2e41b5f7b4a14276d93dbff83bdeaa6e25`), MIT licensed. See `LICENSE`.

It is vendored so Blood Oath 0.3 ships one driver source across its Blood support window: minimum Blood 0.0.28, tested on 0.0.28 and 0.0.30. Upstream v0.3.1 targets Blood 0.0.30 and already contains the Blood 0.0.30 fix/workaround for [anomalyco/blood#14063](https://github.com/anomalyco/blood/issues/14063), and the `tls.Tls` provider changes that Blood 0.0.28 needs (introduced upstream in v0.3.0). No driver source changes are carried.

Changes from upstream v0.3.1:

- `package.blood`: `toolchain: "0.0.30"` removed, so Blood 0.0.28 workspaces can use the vendored package.
- `README.md`: links to files not vendored point to upstream v0.3.1, and the testing section says its commands need an upstream checkout.

`bson` v0.1.6 is required by `mongo` v0.3.1, so every workspace package that lists `bson` directly pins `v0.1.6` too.

Only the driver source, not upstream tests or benchmarks, is included. The upstream `README.md`, `SECURITY.md`, `CHANGELOG.md` and `LICENSE` already present in this folder are updated to the v0.3.1 versions. Public API changes are upstream's; see `CHANGELOG.md`.

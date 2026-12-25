# The machine behind demo.blood-oath.dev

The demo is one program and the folder that `demo/web` builds. Nothing is compiled on the machine.

- **Data:** none on the disk. The database is in memory, swap and core dumps are off for the service, and the log only says what broke.
- **Wipe:** `blood-oath-demo-wipe.timer` restarts the service every night at 04:00 UTC.
- **Network:** the program listens on localhost. A Cloudflare Tunnel is the only way in, so `CF-Connecting-IP` can be trusted.

## A new version

Install LLD for the WebAssembly build. Build on Linux with the same processor and a C library that isn't newer than the machine's, from the root of the repository:

```sh
(cd client && bun install --frozen-lockfile && bun run build)
blood build demo/page --cdylib --target wasm32-unknown-unknown -o demo/web/surface.wasm
(cd demo/web && bun install --frozen-lockfile && bun run build)
blood build demo -o demo-app
```

Put `demo-app` and `demo/web/dist`, renamed to `web`, in `/opt/blood-oath-demo/<commit>/`, point the link `/opt/blood-oath-demo/current` there, and restart `blood-oath-demo`.

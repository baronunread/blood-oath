// The same three pages as blood/main.blood, for Node and for Bun.
import { betterAuth } from "better-auth"
import { getMigrations } from "better-auth/db/migration"
import { toNodeHandler, fromNodeHeaders } from "better-auth/node"
const bun = typeof Bun !== "undefined"
let database
if (process.env.PG_URL) { const { default: pg } = await import("pg"); database = new pg.Pool({ connectionString: process.env.PG_URL, max: 10 }) }
else {
  if (bun) { const { Database } = await import("bun:sqlite"); database = new Database("app.db", { create: true }) }
  else { const { default: Database } = await import("better-sqlite3"); database = new Database("app.db") }
  for (const p of ["journal_mode = WAL", "synchronous = NORMAL", "foreign_keys = ON"]) bun ? database.exec("PRAGMA " + p) : database.pragma(p)
}
// The hash that blood-oath uses, for a comparison without that difference.
const { argon2: raw, randomBytes, timingSafeEqual } = await import("node:crypto")
const tag = (password, nonce) => new Promise((ok, no) => raw("argon2id", { message: password, nonce, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 }, (e, r) => e ? no(e) : ok(r)))
const ours = bun
  ? { hash: (p) => Bun.password.hash(p, { algorithm: "argon2id", memoryCost: 19456, timeCost: 2 }), verify: ({ hash, password }) => Bun.password.verify(password, hash) }
  : { hash: async (p) => { const salt = randomBytes(16); return salt.toString("hex") + ":" + (await tag(p, salt)).toString("hex") },
      verify: async ({ hash, password }) => { const [s, h] = hash.split(":"); return timingSafeEqual(await tag(password, Buffer.from(s, "hex")), Buffer.from(h, "hex")) } }
const auth = betterAuth({
  database, baseURL: "http://localhost:3000", secret: "0123456789abcdef0123456789abcdef-bench", telemetry: { enabled: false },
  emailAndPassword: { enabled: true, ...(process.env.ARGON2ID && { password: ours }) }, rateLimit: { enabled: false }, logger: { disabled: true },
  session: { cookieCache: { enabled: !!process.env.CACHE, maxAge: 3600 } },
})
await (await getMigrations(auth.options)).runMigrations()
if (bun) {
  Bun.serve({ port: 3000, async fetch(req) {
    const path = new URL(req.url).pathname
    if (path === "/plain") return new Response("hello")
    if (path === "/me") { const s = await auth.api.getSession({ headers: req.headers }); return s ? new Response("hello " + s.user.email) : new Response(null, { status: 401 }) }
    return auth.handler(req)
  } })
} else {
  const { createServer } = await import("node:http"); const handler = toNodeHandler(auth)
  createServer(async (req, res) => {
    if (req.url === "/plain") return res.end("hello")
    if (req.url === "/me") { const s = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) }); if (!s) { res.statusCode = 401; return res.end() } return res.end("hello " + s.user.email) }
    return handler(req, res)
  }).listen(3000)
}

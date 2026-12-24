// Blood Oath's session check in plain Node, without an auth library: the same database, the same query, the same answer.
// It shows how much of the difference is the language, and how much is what a library does for every request.
import { createServer } from "node:http"; import { createHash } from "node:crypto"; import Database from "better-sqlite3"
const db = new Database("app.db"); for (const p of ["journal_mode = WAL", "synchronous = NORMAL", "foreign_keys = ON"]) db.pragma(p)
const q = db.prepare("SELECT s.id, s.user_id, s.user_agent, s.created_at, s.signed_in_at, s.last_seen_at, s.idle_expires_at, s.expires_at, u.email, u.name, u.image, u.created_at AS user_created_at, u.updated_at AS user_updated_at, u.credential_version FROM oath_sessions s JOIN oath_users u ON u.id = s.user_id AND u.credential_version = s.credential_version WHERE s.token_hash = ? AND s.idle_expires_at > ? AND s.expires_at > ?")
createServer((req, res) => {
  if (req.url === "/plain") return res.end("hello")
  const t = /session=([\w-]{43})/.exec(req.headers.cookie ?? "")?.[1], now = Date.now()
  const s = t && q.get(createHash("sha256").update(t).digest("hex"), now, now)
  if (!s) { res.statusCode = 401; return res.end() } res.end("hello " + s.email)
}).listen(3000)

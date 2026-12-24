// Is a fast answer also the right one? CHECK=1 bash run.sh sqlite blood node bun node-cache
import { Database } from "bun:sqlite"
const [kind, file] = process.argv.slice(2), blood = kind === "blood", cookies = (await Bun.file("/tmp/cookies").text()).trim().split("\n")
const me = async (cookie: string) => { const r = await fetch("http://localhost:3000/me", { headers: { cookie } }); return r.status + " " + (await r.text()) }
const say = (what: string, result: string) => console.log(`check ${kind} ${what}: ${result}`)

// 32 at once for 5 seconds: does everyone get their own name?
let right = 0, wrong = 0; const end = Date.now() + 5000
await Promise.all(Array.from({ length: 32 }, async () => { while (Date.now() < end) { const i = Math.floor(Math.random() * cookies.length); (await me(cookies[i]!)) === `200 hello user${i}@example.com` ? right++ : wrong++ } }))
say("answers", `${right} right, ${wrong} wrong`)

// Change each character of the session cookie in turn.
const whole = cookies[3]!, session = whole.split("; ").find((c) => /session(_token)?=/.test(c))!, at = whole.indexOf(session) + session.indexOf("=") + 1, length = session.length - session.indexOf("=") - 1
let through = 0
for (let i = at; i < at + length; i++) if ((await me(whole.slice(0, i) + (whole[i] === "A" ? "B" : "A") + whole.slice(i + 1))).startsWith("200")) through++
say("changed cookies", `${through} of ${length} got in`)

// Delete a session behind the server's back. The next request should notice.
const db = new Database(file!); db.exec("PRAGMA busy_timeout = 5000"); let noticed = 0
for (let i = 20; i < 25; i++) {
  if (!(await me(cookies[i]!)).startsWith("200")) throw new Error("not signed in before")
  db.query(blood ? "delete from oath_sessions where user_id = (select id from oath_users where email = ?)" : 'delete from session where "userId" = (select id from user where email = ?)').run(`user${i}@example.com`)
  if ((await me(cookies[i]!)).startsWith("401")) noticed++
}
say("deleted sessions", `${noticed} of 5 refused on the next request`)

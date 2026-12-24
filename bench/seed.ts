// 200 users through each server's own sign-up; writes a cookie for each
const [kind, log] = process.argv.slice(2), O = "http://localhost:3000", P = "correct horse battery"
const post = (p: string, b: object) => fetch(O + "/api/auth" + p, { method: "POST", headers: { origin: O, "content-type": "application/json" }, body: JSON.stringify(b) })
const jar = (r: Response) => r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
const out: string[] = []
for (let i = 0; i < 200; i++) {
  const email = `user${i}@example.com`
  let r = await post("/sign-up/email", { email, password: P, name: "User " + i })
  if (kind === "blood") {
    if (r.status !== 204) throw new Error(i + " " + r.status + await r.text())
    let token; for (let k = 0; k < 50 && !token; k++) { token = (await Bun.file(log!).text()).match(new RegExp(email + "[\\s\\S]*?#token=([\\w-]+)"))?.[1]; if (!token) await Bun.sleep(20) }
    r = await post("/sign-up/confirm", { token, password: P })
  }
  if (r.status !== 200) throw new Error(i + " " + r.status + await r.text())
  out.push(jar(r))
}
await Bun.write("/tmp/cookies", out.join("\n") + "\n")
for (const p of ["/plain", "/me", kind === "blood" ? "/api/auth/session" : "/api/auth/get-session"]) { const r = await fetch(O + p, { headers: { cookie: out[7]! } }); console.log(p, r.status, (await r.text()).slice(0, 60)) }
console.log("signed out", (await fetch(O + "/me")).status)

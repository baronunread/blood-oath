// Follows the README's "Install" in an empty folder, then signs someone up. Also builds the app of the guide
// in docs/ from its own package file.
// The only change: the packages come from the commit that is checked out here.
import { mkdtemp } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { $ } from "bun"

const repo = join(import.meta.dir, "..")
const readme = await Bun.file(join(repo, "README.md")).text()
const block = (start: string) => {
  const found = [...readme.matchAll(/^```blood\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).filter((text) => text.startsWith(start))
  if (found.length !== 1) throw new Error(`the README should have one block that starts with "${start}"`)
  return found[0]!
}
const commit = (await $`git -C ${repo} rev-parse HEAD`.text()).trim()
const here = `url: "file://${repo}", rev: "${commit}"`
const build = async (name: string, manifest: string, main: string) => {
  const text = manifest.replaceAll(/url: "https:\/\/github\.com\/baronunread\/blood-oath\.git", (branch|tag): "[^"]+"/g, here)
  if (!text.includes(here) || text.includes("github.com/baronunread")) throw new Error(`the package file of ${name} names its source in another way than this script expects`)
  const folder = await mkdtemp(join(tmpdir(), `${name}-`))
  await Bun.write(join(folder, "package.blood"), text)
  await Bun.write(join(folder, "main.blood"), main)
  await $`blood pkg lock && blood build ${name}.main -o server`.cwd(folder).env({ ...process.env, BLOOD_PKG_ALLOW_LOCAL: "1" })
  return folder
}
// The two apps are independent: build them side by side.
const [, app] = await Promise.all([
  build("guide", await Bun.file(join(repo, "docs/src/snippets/package.blood.txt")).text(), await Bun.file(join(repo, "docs/guide/guide.blood")).text()),
  build("app", block("Package {"), block("namespace app")),
])

const origin = "http://localhost:3000"
const start = () => Bun.spawn(["./server"], { cwd: app, stderr: Bun.file(join(app, "log")), stdout: "ignore" })
const home = async (cookie = "") => {
  for (let i = 0; ; i++) {
    try {
      return await (await fetch(origin, { headers: { cookie } })).text()
    } catch (e) {
      if (i === 50) throw e
      await Bun.sleep(100)
    }
  }
}
const post = async (path: string, body: object, status: number) => {
  const reply = await fetch(`${origin}/api/auth${path}`, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (reply.status !== status) throw new Error(`${path}: ${reply.status} ${await reply.text()}`)
  return reply
}
const expect = (got: string, want: string) => {
  if (got !== want) throw new Error(`"${got}" instead of "${want}"`)
}

let server = start()
try {
  const password = "correct horse battery"
  expect(await home(), "Nobody is signed in.")
  await post("/sign-up/email", { email: "ada@example.com", password }, 204)
  const token = (await Bun.file(join(app, "log")).text()).match(/#token=([\w-]+)/)?.[1]
  const cookie = (await post("/sign-up/confirm", { token, password }, 200)).headers.getSetCookie().map((c) => c.split(";")[0]).join("; ")
  expect(await home(cookie), "Hello ada@example.com")
  // The tables are there at the second start, and so is the session.
  server.kill()
  await server.exited
  server = start()
  expect(await home(cookie), "Hello ada@example.com")
  console.log("The README's app works.")
} catch (e) {
  console.error(await Bun.file(join(app, "log")).text())
  throw e
} finally {
  server.kill()
}

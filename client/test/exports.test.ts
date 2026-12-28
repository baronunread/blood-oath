import { beforeAll, expect, test } from "bun:test"
import { existsSync, readFileSync, statSync } from "node:fs"
import { basename, dirname, join } from "node:path"

const root = join(import.meta.dir, "..")
const dist = join(root, "dist")
const sources = [
  "Api.ts",
  "ApiKeys.ts",
  "Auth.ts",
  "Browser.ts",
  "DeviceLogin.ts",
  "Errors.ts",
  "Orgs.ts",
  "Passkeys.ts",
  "Request.ts",
  "TwoFactor.ts",
  "WebAuthn.ts",
  "index.ts",
]

const newestSource = () => Math.max(...sources.map((name) => statSync(join(root, "src", name)).mtimeMs))

beforeAll(() => {
  const built = join(dist, "index.js")
  if (!existsSync(built) || statSync(built).mtimeMs < newestSource()) {
    const result = Bun.spawnSync(["bun", "run", "build"], { cwd: root, stdout: "inherit", stderr: "inherit" })
    if (result.exitCode !== 0) throw new Error("build failed")
  }
}, 60_000)

// By name, so that type-checking doesn't need a build.
const load = (name: string): Promise<Record<string, unknown>> => import(name)

test("the feature entry points import from the built dist and the main entry does not export them", async () => {
  expect(import.meta.resolve("blood-oath/orgs")).toEndWith("/dist/Orgs.js")
  expect(import.meta.resolve("blood-oath/keys")).toEndWith("/dist/ApiKeys.js")
  expect(import.meta.resolve("blood-oath/device")).toEndWith("/dist/DeviceLogin.js")
  expect(import.meta.resolve("blood-oath")).toEndWith("/dist/index.js")

  const orgs = await load("blood-oath/orgs")
  const keys = await load("blood-oath/keys")
  const device = await load("blood-oath/device")
  expect(typeof orgs.Orgs).toBe("function")
  expect(typeof keys.ApiKeys).toBe("function")
  expect(typeof device.DeviceLogin).toBe("function")

  const twoFactor = await load("blood-oath/two-factor")
  expect(typeof twoFactor.TwoFactor).toBe("function")

  expect(import.meta.resolve("blood-oath/passkeys")).toEndWith("/dist/Passkeys.js")
  const passkeys = await load("blood-oath/passkeys")
  expect(typeof passkeys.Passkeys).toBe("function")
  expect(typeof passkeys.WebAuthn).toBe("function")

  const main = await load("blood-oath")
  expect("Orgs" in main).toBe(false)
  expect("ApiKeys" in main).toBe(false)
  expect("DeviceLogin" in main).toBe(false)
  expect("TwoFactor" in main).toBe(false)
  expect("Passkeys" in main).toBe(false)
  expect("WebAuthn" in main).toBe(false)

  const index = readFileSync(join(dist, "index.js"), "utf8")
  expect(index).not.toContain("Orgs")
  expect(index).not.toContain("ApiKeys")
  expect(index).not.toContain("DeviceLogin")

  const reached = new Set<string>()
  const visit = (file: string) => {
    if (reached.has(file)) return
    reached.add(file)
    const text = readFileSync(file, "utf8")
    for (const match of text.matchAll(/from "(\.[^"]+)"/g)) {
      visit(join(dirname(file), match[1]!))
    }
  }
  visit(join(dist, "index.js"))
  const files = [...reached].map((file) => basename(file))
  expect(files).toContain("Auth.js")
  expect(files).not.toContain("Orgs.js")
  expect(files).not.toContain("ApiKeys.js")
  expect(files).not.toContain("DeviceLogin.js")
  expect(files).not.toContain("TwoFactor.js")
  expect(files).not.toContain("Passkeys.js")
  expect(files).not.toContain("WebAuthn.js")
})

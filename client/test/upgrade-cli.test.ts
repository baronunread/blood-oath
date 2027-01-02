import { expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import {
  REPO,
  UsageError,
  addHookStubs,
  bumpPackageBlood,
  bumpPackageJson,
  parseFlags,
  readCliVersion,
  manualSteps,
  recipeFor,
  RECIPES,
  TX_HOOK_METHODS,
  unifiedDiff,
} from "../cli/upgrade.ts"

const fixtures = join(import.meta.dir, "fixtures", "upgrade")
const cli = join(import.meta.dir, "..", "cli", "upgrade.ts")

const copyFixture = (name: string): string => {
  const dir = mkdtempSync(join(tmpdir(), `oath-upgrade-${name}-`))
  cpSync(join(fixtures, name), dir, { recursive: true })
  return dir
}

const cliRun = (args: string[], cwd?: string, env?: NodeJS.ProcessEnv) => {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    env: env ?? process.env,
  })
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

test("recipes cover the release line and use the settled 0.3 API", () => {
  expect(Object.keys(RECIPES)).toEqual(["0.2.0", "0.3.0", "0.4.0"])
  expect(recipeFor("0.2.0")).toBeDefined()
  expect(recipeFor("0.3.0")).toBeDefined()
  expect(recipeFor("v0.3.0")).toBe(recipeFor("0.3.0"))
  expect(recipeFor("0.3.0-rc.1")).toBe(recipeFor("0.3.0"))
  expect(recipeFor("0.3.1")).toBe(recipeFor("0.3.0"))
  expect(recipeFor("0.3.1-rc.1")).toBe(recipeFor("0.3.0"))
  expect(recipeFor("v0.3.1-rc.1")).toBe(recipeFor("0.3.0"))
  expect(recipeFor("0.4.0")).toBe(RECIPES["0.4.0"])
  expect(recipeFor("0.4.0")).not.toBe(recipeFor("0.3.0"))
  expect(recipeFor("0.4.0-rc.1")).toBe(recipeFor("0.4.0"))
  expect(recipeFor("v0.4.0-rc.1")).toBe(recipeFor("0.4.0"))
  expect(recipeFor("0.4.1")).toBe(recipeFor("0.4.0"))
  expect(recipeFor("0.1.0")).toBeUndefined()
  expect(recipeFor("9.9.9")).toBeUndefined()

  const old = recipeFor("0.2.0")!
  expect(old.hooks.map((stub) => stub.name).sort()).toEqual(["joined", "left", "role_changed", "second_step_changed"])
  for (const stub of old.hooks) {
    expect(stub.signature).toContain("mut _tx: sql.Tx")
    expect(stub.signature).toContain("sql.Error")
  }
  expect(old.newErrors.join(" ")).toContain("Blocked")
  expect(old.newConfigErrors.join(" ")).toContain("Lasting")

  const next = recipeFor("0.3.0")!
  for (const stub of next.hooks) {
    expect(stub.signature).toContain("mut _tx: oath.Tx")
    expect(stub.signature).toContain("oath.StoreError")
    expect(stub.signature).not.toContain("sql.Tx")
    expect(stub.signature).not.toContain("sql.Error")
  }
  expect(next.rewriteHooks).toBe(true)
  expect(next.addSqlProviders).toBe(true)
  expect(next.newErrors.join(" ")).toContain("oath.StoreError")
  const manual = next.manual.join("\n")
  for (const gate of [
    "replica set",
    "standalone MongoDB is refused",
    "oath.mongo.with_client",
    "oath.mongo.Mongo(jobs)",
    "oath.better_auth stays SQLite/PostgreSQL only",
    "provide { sql.InTx(oath.sql.in_tx(tx)) }",
    "oath.sql.store_error(e)",
    "oath.Tx.handle(tx)",
    "migrate()",
    "blood check",
    "backup",
  ]) {
    expect(manual.toLowerCase()).toContain(gate.toLowerCase())
  }
  const snippets = (next.snippets ?? []).map((snippet) => snippet.code).join("\n")
  expect(snippets).toContain("oath.sql.Sql")
  expect(snippets).toContain("provide { sql.InTx(oath.sql.in_tx(tx)) }")
  expect(snippets).toContain("oath.sql.store_error(e)")
  expect(snippets).toContain("oath.mongo.with_client")
  expect(TX_HOOK_METHODS["oath.Hooks"]).toContain("user_created")
  expect(TX_HOOK_METHODS["oath.orgs.Hooks"]).toContain("deleted")

  const next04 = recipeFor("0.4.0")!
  expect(next04.bsonTag).toBe("v0.1.6")
  expect(RECIPES["0.3.0"]!.bsonTag).toBeUndefined()
  const manual04 = manualSteps(next04, "0.4.0-rc.1").join("\n")
  for (const gate of [
    "stop all 0.3 servers",
    "gcm2:",
    "hmac1:",
    "rolling deploy",
    "roll back to 0.3",
    "backup",
    "bson v0.1.6",
    "bun add blood-oath@0.4.0-rc.1",
  ]) {
    expect(manual04.toLowerCase()).toContain(gate.toLowerCase())
  }
  expect(manual04).not.toContain("0.3.0")
  expect(manualSteps(next, "0.3.1").join("\n")).toContain("bun add blood-oath@0.3.1")
})

test("flags parse, default to dry run, and reject bad arguments", () => {
  const cwd = "/tmp/example-cwd"
  const defaults = parseFlags([], cwd)
  expect("help" in defaults).toBe(false)
  if ("help" in defaults || "version" in defaults) throw new Error("unexpected")
  expect(defaults).toEqual({ write: false, check: true, lock: true, install: false, dir: cwd })

  const set = parseFlags(
    ["--to", "v0.3.0", "--tag", "v0.3.0-rc.1", "--dir", "app", "--write", "--install", "--no-check", "--no-lock"],
    cwd,
  )
  if ("help" in set || "version" in set) throw new Error("unexpected")
  expect(set).toEqual({
    write: true,
    check: false,
    lock: false,
    install: true,
    dir: join(cwd, "app"),
    to: "0.3.0",
    tag: "v0.3.0-rc.1",
  })

  const dry = parseFlags(["--write", "--dry-run"], cwd)
  if ("help" in dry || "version" in dry) throw new Error("unexpected")
  expect(dry.write).toBe(false)

  expect(parseFlags(["--help"])).toEqual({ help: true })
  expect(parseFlags(["-h"])).toEqual({ help: true })
  expect(parseFlags(["--version"])).toEqual({ version: true })
  expect(parseFlags(["help"])).toEqual({ help: true })
  expect(parseFlags(["help", "upgrade"])).toEqual({ help: true })
  expect(parseFlags(["upgrade", "--help"])).toEqual({ help: true })
  expect(parseFlags(["upgrade", "--version"])).toEqual({ version: true })

  const subcommand = parseFlags(["upgrade", "--write", "--dir", "app"], cwd)
  if ("help" in subcommand || "version" in subcommand) throw new Error("unexpected")
  expect(subcommand).toEqual({ write: true, check: true, lock: true, install: false, dir: join(cwd, "app") })

  expect(() => parseFlags(["--wat"])).toThrow(UsageError)
  expect(() => parseFlags(["--dir"])).toThrow(UsageError)
  expect(() => parseFlags(["extra"])).toThrow(UsageError)
  expect(() => parseFlags(["help", "extra"])).toThrow(UsageError)
  expect(() => parseFlags(["upgrade", "extra"])).toThrow(UsageError)
})

test("version routing defaults to the CLI package version", () => {
  const version = readCliVersion()
  expect(recipeFor(version)).toBeDefined()
  const result = cliRun(["--version"])
  expect(result.code).toBe(0)
  expect(result.stdout.trim()).toBe(version)
  const help = cliRun(["--help"])
  expect(help.code).toBe(0)
  expect(help.stdout).toContain("usage: blood-oath upgrade")
  expect(help.stdout).toContain("--install")
  expect(help.stdout).toContain("--to VERSION")

  const subVersion = cliRun(["upgrade", "--version"])
  expect(subVersion.code).toBe(0)
  expect(subVersion.stdout.trim()).toBe(version)
  const subHelp = cliRun(["upgrade", "--help"])
  expect(subHelp.code).toBe(0)
  expect(subHelp.stdout).toContain("usage: blood-oath upgrade")

  const dir = copyFixture("oldapp")
  const subDry = cliRun(["upgrade", "--to", "0.2.0"], dir)
  expect(subDry.code).toBe(0)
  expect(subDry.stdout).toContain("Blood Oath upgrade to 0.2.0 (dry run)")

  const defaultDry = cliRun(["upgrade"], dir)
  expect(defaultDry.code).toBe(0)
  expect(defaultDry.stdout).toContain(`Blood Oath upgrade to ${version} (dry run)`)
  expect(defaultDry.stdout).toContain(`tag: "v${version}"`)
})

test("0.2 recipe dry run bumps tags and client, adds the four hooks, and leaves files alone", () => {
  const dir = copyFixture("oldapp")
  const beforeManifest = readFileSync(join(dir, "package.blood"), "utf8")
  const beforeMain = readFileSync(join(dir, "main.blood"), "utf8")
  const result = cliRun(["--to", "0.2.0"], dir)
  expect(result.code).toBe(0)
  expect(result.stdout).toContain("Blood Oath upgrade to 0.2.0 (dry run)")
  expect(result.stdout).toContain("-        Dep { name: \"oath\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.1.0\", path: \"oath\" }, caps: [.Clock, .Random] }")
  expect(result.stdout).toContain("+        Dep { name: \"oath\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.2.0\", path: \"oath\" }, caps: [.Clock, .Random] }")
  expect(result.stdout).toContain("tag: \"v0.2.0\", path: \"oath.orgs\"")
  expect(result.stdout).not.toContain("oath.sql")
  expect(result.stdout).toContain("blood-oath\": \"0.2.0\"")
  expect(result.stdout).toContain("second_step_changed")
  expect(result.stdout).toContain("joined")
  expect(result.stdout).toContain("left")
  expect(result.stdout).toContain("role_changed")
  expect(result.stdout).toContain("mut _tx: sql.Tx")
  expect(result.stdout).toContain("Blocked (oath.Error)")
  expect(result.stdout).toContain("Lasting (oath.ConfigError)")
  expect(result.stdout).toContain("Dry run only")
  expect(readFileSync(join(dir, "package.blood"), "utf8")).toBe(beforeManifest)
  expect(readFileSync(join(dir, "main.blood"), "utf8")).toBe(beforeMain)
})

test("0.2 recipe --write applies, skips bun install unless asked, and is idempotent", () => {
  const dir = copyFixture("oldapp")
  const result = cliRun(["--to", "0.2.0", "--write", "--no-check", "--no-lock"], dir)
  expect(result.code).toBe(0)
  expect(result.stdout).toContain("bun install was not run")
  expect(result.stdout).not.toContain("$ bun install")
  expect(result.stdout).not.toContain("$ blood pkg lock")
  expect(result.stdout).not.toContain("blood check --json")

  const manifest = readFileSync(join(dir, "package.blood"), "utf8")
  expect(manifest).toContain("tag: \"v0.2.0\", path: \"oath\"")
  expect(manifest).toContain("tag: \"v0.2.0\", path: \"oath.orgs\"")
  expect(manifest).not.toContain("v0.1.0")
  const web = readFileSync(join(dir, "web", "package.json"), "utf8")
  expect(web).toContain("\"blood-oath\": \"0.2.0\"")
  const main = readFileSync(join(dir, "main.blood"), "utf8")
  expect(main).toContain("fn second_step_changed(mut _tx: sql.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, sql.Error } {}")
  expect(main).toContain("fn joined(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _role: str) -> () fails { oath.HookError, sql.Error } {}")
  expect(main).toContain("fn left(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _how: oath.orgs.Leaving) -> () fails { oath.HookError, sql.Error } {}")
  expect(main).toContain("fn role_changed(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, sql.Error } {}")

  const again = cliRun(["--to", "0.2.0"], dir)
  expect(again.code).toBe(0)
  expect(again.stdout).toContain("Nothing to change.")
  expect(again.stdout).not.toContain("@@")
  expect(readFileSync(join(dir, "package.blood"), "utf8")).toBe(manifest)
  expect(readFileSync(join(dir, "main.blood"), "utf8")).toBe(main)
  expect(readFileSync(join(dir, "web", "package.json"), "utf8")).toBe(web)
})

test("0.3 recipe dry run on a 0.2 app: manifests, safe annotation rewrites and manual snippets", () => {
  const dir = copyFixture("app02")
  const beforeManifest = readFileSync(join(dir, "package.blood"), "utf8")
  const beforeMain = readFileSync(join(dir, "main.blood"), "utf8")
  const result = cliRun(["--to", "0.3.0"], dir)
  expect(result.code).toBe(0)
  expect(result.stderr).toBe("")
  const out = result.stdout
  expect(out).toContain("Blood Oath upgrade to 0.3.0 (dry run)")

  // Target tag and browser client.
  expect(out).toContain("+        Dep { name: \"oath\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.3.0\", path: \"oath\" }, caps: [.Clock, .Random] }")
  expect(out).toContain("+    \"blood-oath\": \"^0.3.0\"")

  // Provider deps for the detected app shape only.
  expect(out).toContain("+        Dep { name: \"oath.sql\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.3.0\", path: \"oath.sql\" }, caps: [.Clock, .Random] }")
  expect(out).toContain("+        Dep { name: \"oath.orgs.sql\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.3.0\", path: \"oath.orgs.sql\" }, caps: [.Clock, .Random] }")
  expect(out).not.toContain("+        Dep { name: \"oath.keys.sql\"")
  expect(out).not.toContain("+        Dep { name: \"oath.passkeys.sql\"")
  expect(out).toContain("+        Dep { name: \"tls\", source: .Blood, caps: [.Fs] }")
  expect(out).toContain("+        Dep { name: \"crypto\", source: .Blood }")
  expect(out).toContain("+        Dep { name: \"crypto.awslc\", source: .Blood, caps: [.Random], allow_ffi: true }")
  expect(out).toContain("+        Dep { name: \"tls.awslc\", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }")
  expect(out).toContain("Provider dependencies added in package.blood: oath.sql, oath.orgs.sql, tls, crypto, crypto.awslc, tls.awslc")
  expect(out).toContain("Blood 0.0.28: update Blood first")
  expect(out).toContain("crypto.awslc.Sys")
  // 0.0.28 grants need a source, sqlite needs Random, and the old oath -> sql grant goes away.
  expect(out).toContain("+        Grant { via: [\"sql.sqlite\", \"bsqlite\"], source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }")
  expect(out).toContain("-        Grant { via: [\"oath\", \"sql\"], caps: [.Clock] }")
  expect(out).toContain("+        Dep { name: \"sql.sqlite\", source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }")

  // Simple signatures are rewritten, bodies untouched.
  expect(out).toContain("+    fn user_created(mut tx: oath.Tx, user: oath.User) -> () fails { oath.HookError, oath.StoreError } {")
  expect(out).toContain("+    fn user_deleted(mut _tx: oath.Tx, _user: oath.User) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn role_changed(mut tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, oath.StoreError } {")
  expect(out).not.toContain("+        let _ = sql\"INSERT INTO app_profiles")

  // Hooks that need a person: the SQL-writing bodies and the multi-line signature.
  expect(out).toContain("Hook methods that still need a person:")
  expect(out).toContain("oath.Hooks.user_created")
  expect(out).toContain("oath.orgs.Hooks.role_changed")
  expect(out).toContain("oath.orgs.Hooks.created")
  expect(out).toContain("signature spans more than one line")
  expect(out).toContain("mut _tx: sql.Tx,")
  expect(out).toContain("wrap SQL in provide { sql.InTx(oath.sql.in_tx(tx)) } { ... } and map sql.Error with oath.sql.store_error(e)")

  // 0.3 gates and snippets.
  expect(out).toContain("oath.StoreError")
  expect(out).toContain("MongoDB")
  expect(out).toContain("oath.mongo.with_client")
  expect(out).toContain("oath.better_auth")
  expect(out).toContain("oath.sql.Sql")
  expect(out).toContain("provide { sql.InTx(oath.sql.in_tx(tx)) }")
  expect(out).toContain("oath.sql.store_error(e)")
  expect(out).toContain("Dry run only")

  expect(readFileSync(join(dir, "package.blood"), "utf8")).toBe(beforeManifest)
  expect(readFileSync(join(dir, "main.blood"), "utf8")).toBe(beforeMain)
})

test("0.3 recipe --write edits only safe lines and a second write changes nothing", () => {
  const dir = copyFixture("app02")
  const result = cliRun(["--to", "0.3.0", "--write", "--no-check", "--no-lock"], dir)
  expect(result.code).toBe(0)
  expect(result.stdout).toContain("bun install was not run")
  expect(result.stdout).not.toContain("blood check --json")

  const manifest = readFileSync(join(dir, "package.blood"), "utf8")
  expect(manifest).toContain("tag: \"v0.3.0\", path: \"oath\"")
  expect(manifest).toContain("tag: \"v0.3.0\", path: \"oath.http\"")
  expect(manifest).toContain("tag: \"v0.3.0\", path: \"oath.orgs\"")
  expect(manifest).toContain("tag: \"v0.3.0\", path: \"oath.orgs.http\"")
  expect(manifest).not.toContain("v0.2.0")
  expect(manifest).toContain("Dep { name: \"oath.sql\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.3.0\", path: \"oath.sql\" }, caps: [.Clock, .Random] }")
  expect(manifest).toContain("Dep { name: \"oath.orgs.sql\", source: .Git { url: \"https://github.com/baronunread/blood-oath.git\", tag: \"v0.3.0\", path: \"oath.orgs.sql\" }, caps: [.Clock, .Random] }")
  expect(manifest).toContain("Dep { name: \"tls\", source: .Blood, caps: [.Fs] }")
  expect(manifest).toContain("Dep { name: \"crypto.awslc\", source: .Blood, caps: [.Random], allow_ffi: true }")
  expect(manifest).toContain("Dep { name: \"tls.awslc\", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }")
  expect(manifest).toContain("Dep { name: \"sql.sqlite\", source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }")
  expect(manifest).toContain("Grant { via: [\"sql.sqlite\", \"bsqlite\"], source: .Blood, caps: [.Clock, .Fs, .Random, .Stdio] }")
  expect(manifest).not.toContain("Grant { via: [\"oath\", \"sql\"]")
  expect(manifest.match(/name: "oath\.sql"/g)?.length).toBe(1)
  expect(manifest.match(/name: "oath\.orgs\.sql"/g)?.length).toBe(1)
  expect(manifest.match(/name: "crypto\.awslc"/g)?.length).toBe(1)

  const web = readFileSync(join(dir, "web", "package.json"), "utf8")
  expect(web).toContain("\"blood-oath\": \"^0.3.0\"")

  const main = readFileSync(join(dir, "main.blood"), "utf8")
  expect(main).toContain("fn user_created(mut tx: oath.Tx, user: oath.User) -> () fails { oath.HookError, oath.StoreError } {\n        let _ = sql\"INSERT INTO app_profiles(user_id) VALUES(${user.id})\".exec()?\n    }")
  expect(main).not.toContain("provide { sql.InTx(oath.sql.in_tx(tx)) }")
  expect(main).toContain("fn user_deleted(mut _tx: oath.Tx, _user: oath.User) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(main).toContain("fn second_step_changed(mut _tx: oath.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(main).toContain("fn role_changed(mut tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, oath.StoreError } {\n        let _ = sql\"DELETE FROM app_roles WHERE user_id = ${_user_id}\".exec()?\n    }")
  // Multi-line signature is left for a person.
  expect(main).toContain("    fn created(\n        mut _tx: sql.Tx,\n        _organization: oath.orgs.Organization,\n        _owner: oath.User,\n    ) -> () fails { oath.HookError, sql.Error } {}")

  const again = cliRun(["--to", "0.3.0", "--write", "--no-check", "--no-lock"], dir)
  expect(again.code).toBe(0)
  expect(again.stdout).not.toContain("@@")
  expect(again.stdout).toContain("oath.orgs.Hooks.created")
  expect(again.stdout).not.toContain("oath.Hooks.user_created")
  expect(readFileSync(join(dir, "package.blood"), "utf8")).toBe(manifest)
  expect(readFileSync(join(dir, "main.blood"), "utf8")).toBe(main)
  expect(readFileSync(join(dir, "web", "package.json"), "utf8")).toBe(web)
})

test("0.3 recipe from a 0.1 app adds the 0.2 hooks with 0.3 signatures and provider deps", () => {
  const dir = copyFixture("oldapp")
  const result = cliRun(["--to", "0.3.0"], dir)
  expect(result.code).toBe(0)
  const out = result.stdout
  expect(out).toContain("+        Dep { name: \"oath.sql\"")
  expect(out).toContain("+        Dep { name: \"oath.orgs.sql\"")
  expect(out).toContain("Provider dependencies added in package.blood: oath.sql, oath.orgs.sql")
  expect(out).toContain("+    fn user_created(mut _tx: oath.Tx, _user: oath.User) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn deleted(mut _tx: oath.Tx, organization: oath.orgs.Organization) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn second_step_changed(mut _tx: oath.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn joined(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _role: str) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn left(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _how: oath.orgs.Leaving) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).toContain("+    fn role_changed(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, oath.StoreError } {}")
  expect(out).not.toContain("Hook methods that still need a person:")
})

test("--tag overrides only the git tag; a prerelease target keeps its tag and uses the base recipe", () => {
  const dir = copyFixture("app02")
  const explicit = cliRun(["--to", "0.3.0", "--tag", "v0.3.0-rc.1"], dir)
  expect(explicit.code).toBe(0)
  expect(explicit.stdout).toContain("tag: \"v0.3.0-rc.1\", path: \"oath\"")
  expect(explicit.stdout).toContain("tag: \"v0.3.0-rc.1\", path: \"oath.sql\"")
  expect(explicit.stdout).not.toContain("tag: \"v0.3.0\", path: \"oath\"")
  expect(explicit.stdout).toContain("\"blood-oath\": \"^0.3.0\"")

  const prerelease = cliRun(["--to", "0.3.0-rc.1"], dir)
  expect(prerelease.code).toBe(0)
  expect(prerelease.stdout).toContain("Blood Oath upgrade to 0.3.0-rc.1 (dry run)")
  expect(prerelease.stdout).toContain("tag: \"v0.3.0-rc.1\", path: \"oath\"")
  expect(prerelease.stdout).toContain("\"blood-oath\": \"^0.3.0-rc.1\"")
  expect(prerelease.stdout).toContain("oath.mongo.with_client")
})

test("auto-discovery finds a nested package.blood; --dir selects a folder; bad input exits 2", () => {
  const root = mkdtempSync(join(tmpdir(), "oath-upgrade-nested-"))
  const nested = join(root, "services", "webapp")
  cpSync(join(fixtures, "oldapp"), nested, { recursive: true })
  const found = cliRun(["--to", "0.2.0"], root)
  expect(found.code).toBe(0)
  expect(found.stdout).toContain("services/webapp/package.blood")
  expect(found.stdout).toContain("services/webapp/web/package.json")

  const explicit = cliRun(["--to", "0.2.0", "--dir", nested], root)
  expect(explicit.code).toBe(0)
  expect(explicit.stdout).toContain("package.blood")

  const unknown = cliRun(["--to", "9.9.9"], root)
  expect(unknown.code).toBe(2)
  expect(unknown.stderr).toContain("no upgrade recipe for 9.9.9")

  const empty = mkdtempSync(join(tmpdir(), "oath-upgrade-empty-"))
  const none = cliRun(["--to", "0.2.0"], empty)
  expect(none.code).toBe(2)
  expect(none.stderr).toContain("no package.blood")

  const missing = cliRun(["--to", "0.2.0", "--dir", join(empty, "nope")], empty)
  expect(missing.code).toBe(2)
  expect(missing.stderr).toContain("no such folder")

  const badFlag = cliRun(["--wat"], empty)
  expect(badFlag.code).toBe(2)
  expect(badFlag.stderr).toContain("unknown option: --wat")
})

test("--write reports missing blood for lock/check without failing, and --no-lock/--no-check skip them", () => {
  const dir = copyFixture("oldapp")
  const env = { ...process.env, PATH: "/nonexistent-path-for-test" }
  const result = cliRun(["--to", "0.2.0", "--write"], dir, env)
  expect(result.code).toBe(0)
  expect(result.stdout).toContain("blood pkg lock")
  expect(result.stdout).toContain("blood is not on PATH; run blood pkg lock yourself")
  expect(result.stdout).toContain("blood check --json --all-errors")
  expect(result.stdout).toContain("blood is not on PATH; run blood check yourself")
  expect(result.stdout).toContain("bun install was not run")

  const skipped = cliRun(["--to", "0.2.0", "--write", "--no-check", "--no-lock"], copyFixture("oldapp"))
  expect(skipped.code).toBe(0)
  expect(skipped.stdout).not.toContain("blood pkg lock")
  expect(skipped.stdout).not.toContain("blood check --json --all-errors")
})

test("--write runs blood pkg lock, reports blood check diagnostics with exit 1, and runs bun install only with --install", () => {
  const fakeBin = mkdtempSync(join(tmpdir(), "oath-upgrade-bin-"))
  const markers = mkdtempSync(join(tmpdir(), "oath-upgrade-markers-"))
  const script = (name: string, body: string) => {
    const file = join(fakeBin, name)
    writeFileSync(file, body)
    chmodSync(file, 0o755)
  }
  script(
    "blood",
    `#!/bin/sh
if [ "$1" = "pkg" ] && [ "$2" = "lock" ]; then
  echo lock >> "$MARKER_DIR/log"
  exit 0
fi
if [ "$1" = "check" ]; then
  echo check >> "$MARKER_DIR/log"
  echo '{"ok":false,"diagnostics":["[load] rejected unbound_service: Store (main.blood)"]}'
  exit 1
fi
exit 0
`,
  )
  script("bun", `#!/bin/sh\necho "bun $*" >> "$MARKER_DIR/log"\nexit 0\n`)
  const env = { ...process.env, PATH: `${fakeBin}:/usr/bin:/bin`, MARKER_DIR: markers }

  const dir = copyFixture("oldapp")
  const result = cliRun(["--to", "0.2.0", "--write", "--install"], dir, env)
  expect(result.code).toBe(1)
  expect(result.stdout).toContain("$ blood pkg lock")
  expect(result.stdout).toContain("$ bun install")
  expect(result.stdout).toContain("[load] rejected unbound_service: Store (main.blood)")
  expect(result.stdout).toContain("Not finished: fix what is listed above, then run blood check again.")
  expect(readFileSync(join(markers, "log"), "utf8").trim().split("\n")).toEqual(["lock", "bun install", "check"])

  // Weaker check: clean check ends exit 0 even with leftover manual steps, and without --install no bun runs.
  writeFileSync(join(fakeBin, "blood"), `#!/bin/sh\necho "$1 $2" >> "$MARKER_DIR/log2"\nif [ "$1" = "check" ]; then echo '{"ok":true,"diagnostics":[]}'; exit 0; fi\nexit 0\n`)
  chmodSync(join(fakeBin, "blood"), 0o755)
  const clean = cliRun(["--to", "0.2.0", "--write"], copyFixture("oldapp"), env)
  expect(clean.code).toBe(0)
  expect(clean.stdout).toContain("blood check is clean")
  expect(clean.stdout).toContain("Done. Review the diff")
  expect(clean.stdout).toContain("bun install was not run")
  const log2 = readFileSync(join(markers, "log2"), "utf8").trim().split("\n")
  expect(log2).toEqual(["pkg lock", "check --json"])
  expect(existsSync(join(markers, "log"))).toBe(true)
})

test("0.4 recipe bumps a direct bson pin and prints the target client version", () => {
  const dir = mkdtempSync(join(tmpdir(), "oath-upgrade-040-"))
  const path = join(dir, "package.blood")
  const manifest = `Package {
    name: "app"
    deps: [
        Dep { name: "oath", source: .Git { url: "${REPO}", tag: "v0.3.1", path: "oath" }, caps: [.Clock, .Random] }
        Dep { name: "bson", source: .Git { url: "https://github.com/infinitytmbots/bson.blood", tag: "v0.1.4" } }
    ]
}
`
  writeFileSync(path, manifest)

  // 0.3 targets keep the old direct bson pin.
  const old = bumpPackageBlood(path, "0.3.1", "v0.3.1", true)
  expect(old.after).toContain('name: "bson", source: .Git { url: "https://github.com/infinitytmbots/bson.blood", tag: "v0.1.4" }')

  const next = bumpPackageBlood(path, "0.4.0-rc.1", "v0.4.0-rc.1", true, "v0.1.6")
  expect(next.after).toContain('name: "bson", source: .Git { url: "https://github.com/infinitytmbots/bson.blood", tag: "v0.1.6" }')
  expect(next.after).toContain(`tag: "v0.4.0-rc.1", path: "oath"`)

  const run = cliRun(["--to", "0.4.0-rc.1"], dir)
  expect(run.code).toBe(0)
  expect(run.stdout).toContain("Blood Oath upgrade to 0.4.0-rc.1 (dry run)")
  expect(run.stdout).toContain("tag: \"v0.1.6\"")
  expect(run.stdout).toContain("stop all 0.3 servers")
  expect(run.stdout).toContain("bun add blood-oath@0.4.0-rc.1")
  expect(run.stdout).not.toContain("bun add blood-oath@0.3.0")
})

test("provider deps follow the app shape, including better_auth, and passkeys get the Fs cap", () => {
  const dir = mkdtempSync(join(tmpdir(), "oath-upgrade-providers-"))
  const path = join(dir, "package.blood")
  writeFileSync(
    path,
    `Package {
    name: "ba"
    deps: [
        Dep { name: "oath", source: .Git { url: "${REPO}", tag: "v0.2.0", path: "oath" }, caps: [.Clock, .Random] }
        Dep { name: "oath.better_auth", source: .Git { url: "${REPO}", tag: "v0.2.0", path: "oath.better_auth" }, caps: [.Clock, .Fs, .Random] }
    ]
    grants: [
        Grant { via: ["http", "tls"], caps: [.Fs] }
        Grant { via: ["http", "tls.io"], caps: [.Fs, .Net] }
    ]
}
`,
  )
  const result = bumpPackageBlood(path, "0.3.0", "v0.3.0", true)
  expect(result.added).toEqual(["oath.sql", "oath.orgs.sql", "oath.keys.sql", "oath.twofactor.sql", "oath.passkeys.sql", "tls", "crypto", "crypto.awslc", "tls.awslc"])
  for (const added of result.added.filter((name) => name.startsWith("oath."))) expect(result.after).toContain(`Dep { name: "${added}", source: .Git { url: "${REPO}", tag: "v0.3.0", path: "${added}" }`)
  expect(result.after).toContain(`path: "oath.passkeys.sql" }, caps: [.Clock, .Fs, .Random] }`)
  expect(result.after).toContain('Dep { name: "tls", source: .Blood, caps: [.Fs] }')
  expect(result.after).toContain('Dep { name: "crypto", source: .Blood }')
  expect(result.after).toContain('Dep { name: "crypto.awslc", source: .Blood, caps: [.Random], allow_ffi: true }')
  expect(result.after).toContain('Dep { name: "tls.awslc", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }')
  expect(result.after).not.toContain('via: ["http", "tls"]')
  expect(result.after).toContain('Grant { via: ["http", "tls.io"], source: .Blood, caps: [.Fs, .Net] }')
  expect(result.after).not.toContain("oath.device.sql")
  expect(result.after).not.toContain("tag: \"v0.2.0\"")

  // Running again adds nothing and changes nothing.
  writeFileSync(path, result.after)
  const again = bumpPackageBlood(path, "0.3.0", "v0.3.0", true)
  expect(again.after).toBe(result.after)
  expect(again.added).toEqual([])
})

test("package.json bump preserves prefixes, skips the client package and non-version specs, and notes bad JSON", () => {
  const dir = mkdtempSync(join(tmpdir(), "oath-upgrade-json-"))
  const dep = join(dir, "package.json")
  writeFileSync(dep, JSON.stringify({ name: "site", dependencies: { "blood-oath": "~0.2.0" }, devDependencies: { "blood-oath": "^0.1.0" } }, null, 2) + "\n")
  const bumped = bumpPackageJson(dep, "0.3.0")
  expect(bumped.notes).toEqual([])
  expect(bumped.after).toContain("\"blood-oath\": \"~0.3.0\"")
  expect(bumped.after).toContain("\"blood-oath\": \"^0.3.0\"")

  const own = join(dir, "own.json")
  writeFileSync(own, JSON.stringify({ name: "blood-oath", version: "0.2.0" }, null, 2) + "\n")
  expect(bumpPackageJson(own, "0.3.0").after).toBe(readFileSync(own, "utf8"))

  for (const spec of ["file:../client", "link:../client", "workspace:*", "git+https://github.com/baronunread/blood-oath.git"]) {
    const other = join(dir, "other.json")
    writeFileSync(other, JSON.stringify({ name: "other", dependencies: { "blood-oath": spec } }, null, 2) + "\n")
    const result = bumpPackageJson(other, "0.3.0")
    expect(result.after).toBe(readFileSync(other, "utf8"))
    expect(result.notes.join(" ")).toContain(spec)
  }

  const inline = join(dir, "inline.json")
  writeFileSync(inline, "{\"name\":\"inline\",\"dependencies\":{\"blood-oath\":\"^0.2.0\",\"effect\":\"4.2.2\"}}\n")
  const inlineBumped = bumpPackageJson(inline, "0.3.0")
  expect(inlineBumped.notes).toEqual([])
  expect(JSON.parse(inlineBumped.after).dependencies["blood-oath"]).toBe("^0.3.0")
  expect(JSON.parse(inlineBumped.after).dependencies.effect).toBe("4.2.2")

  const broken = join(dir, "broken.json")
  writeFileSync(broken, "{ not json\n")
  const result = bumpPackageJson(broken, "0.3.0")
  expect(result.after).toBe("{ not json\n")
  expect(result.notes.join(" ")).toContain("not valid JSON")
})

test("hook stub insertion reports paths relative to the selected folder", () => {
  const root = mkdtempSync(join(tmpdir(), "oath-upgrade-hooks-root-"))
  const dir = join(root, "nested")
  mkdirSync(dir)
  const path = join(dir, "main.blood")
  const text = "namespace app\n\nlayer Hooks: oath.Hooks {\n}\n"
  const result = addHookStubs(path, text, {
    service: "oath.Hooks",
    name: "second_step_changed",
    signature: "fn second_step_changed(mut _tx: oath.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, oath.StoreError } {}",
  }, root)
  expect(result.added).toEqual(["nested/main.blood: oath.Hooks.second_step_changed"])
  expect(result.text).toContain("fn second_step_changed")
  expect(result.added[0]).not.toContain("..")
})

test("unified diff shows context and only changed lines", () => {
  const before = "one\ntwo\nthree\nfour\n"
  const after = "one\nTWO\nthree\nfour\n"
  const diff = unifiedDiff("app.blood", before, after)
  expect(diff).toContain("--- app.blood\n+++ app.blood")
  expect(diff).toContain("-two\n+TWO")
  expect(diff).toContain(" one")
  expect(unifiedDiff("same", before, before)).toBe("")
})

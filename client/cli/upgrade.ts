#!/usr/bin/env bun
// `blood-oath upgrade` (issue #26).
//
// Published with the `blood-oath` npm package, so `bunx blood-oath@0.3.0 upgrade` runs the recipe
// of the version being moved to. Dry run by default: it shows a diff and what a person still has to
// do. `--write` edits the safe manifest and hook-annotation lines, runs `blood pkg lock`, optionally
// `bun install` with `--install`, then `blood check`. It never rewrites a hook body, chooses a match
// arm, opens a database, or changes secrets.
import { existsSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

export const REPO = "https://github.com/baronunread/blood-oath.git"
export const SKIP_DIRS = new Set(["node_modules", ".git", ".blood", "dist", "target", ".astro"])

export type ServiceName = "oath.Hooks" | "oath.orgs.Hooks"
export type HookStub = { service: ServiceName; name: string; signature: string }
export type Snippet = { title: string; code: string }

export type Recipe = {
  hooks: HookStub[]
  newErrors: string[]
  newConfigErrors: string[]
  manual: string[]
  snippets?: Snippet[]
  /** 0.3: rewrite simple single-line hook signatures from sql.Tx/sql.Error to oath.Tx/oath.StoreError. */
  rewriteHooks?: boolean
  /** 0.3: add the matching oath*.sql provider deps to package.blood, if a clear shape is present. */
  addSqlProviders?: boolean
  /** 0.4: required tag for a direct bson dependency, when one is present. */
  bsonTag?: string
}

const HOOK_SQL_SNIPPET: Snippet = {
  title: "A SQL hook writing its own rows inside the transaction",
  code: `try {
    provide { sql.InTx(oath.sql.in_tx(tx)) } {
        let _ = sql"INSERT INTO app_profiles(user_id) VALUES(\${user.id})".exec()?
    }
} catch { e => fail oath.sql.store_error(e) }`,
}

const SQL_PROVIDERS_SNIPPET: Snippet = {
  title: "SQL provider layers (SQLite or PostgreSQL)",
  code: `provide {
    oath.sql.Sql, oath.orgs.sql.Sql, oath.keys.sql.Sql,
    oath.device.sql.Sql, oath.twofactor.sql.Sql, oath.passkeys.sql.Sql
} {
    // Provide only the .sql providers for the oath packages your app uses.
    let _ = oath.migrate()?
    let _ = oath.orgs.migrate()?
    // ...call migrate() of every feature package you use before serving.
    provide { /* your Auth.With, Orgs.With, hooks and other service layers */ } { ... }
}`,
}

const MONGO_SNIPPET: Snippet = {
  title: "MongoDB construction (one-node replica set minimum)",
  code: `oath.mongo.with_client<(), oath.StoreError>(client, "app", { jobs =>
    provide { oath.mongo.Mongo(jobs), /* feature .mongo layers, e.g. oath.orgs.mongo.Mongo */ } {
        // migrate() creates the collections' indexes; serve inside this scope.
        // Return a Result; see oath.mongo.with_client in the mongo guide.
    }
})`,
}

const BLOOD_028_SNIPPET: Snippet = {
  title: "Blood 0.0.28 crypto and TLS providers (AWS-LC)",
  code: `provide {
    crypto.awslc.Sys, crypto.awslc.Live,
    tls.awslc.Sys, tls.awslc.Live,
    /* your sql.Db, oath.sql.Sql and service layers */
} {
    // ...
}`,
}

// Recipes are data per release line. The recipe is selected by the target version: by default the
// version of this CLI package (so `bunx blood-oath@0.3.0 upgrade` always matches the tag being
// installed), or `--to VERSION`. A pre-release or patch uses the recipe for its release line, or
// the newest earlier recipe in the same major when the line has no recipe of its own yet, while the
// default git tag stays v<target>. 0.4 has its own recipe built on the 0.3 one.
export const RECIPES: Record<string, Recipe> = {
  "0.2.0": {
    hooks: [
      {
        service: "oath.Hooks",
        name: "second_step_changed",
        signature: "fn second_step_changed(mut _tx: sql.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, sql.Error } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "joined",
        signature: "fn joined(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _role: str) -> () fails { oath.HookError, sql.Error } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "left",
        signature: "fn left(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _how: oath.orgs.Leaving) -> () fails { oath.HookError, sql.Error } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "role_changed",
        signature: "fn role_changed(mut _tx: sql.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, sql.Error } {}",
      },
    ],
    newErrors: ["Blocked (oath.Error)"],
    newConfigErrors: ["Lasting (oath.ConfigError)"],
    manual: [
      "Back up your database first.",
      "Call migrate() of every package you use before serving.",
      "Block nobody until every server runs the new version. Going back to 0.2 lets a blocked user sign in again.",
      "oath.sign_in_as now needs oath.Auth. Add it to the caller's needs and the surrounding provide.",
      "A match over every oath.Error needs Blocked; over every oath.ConfigError needs Lasting. Pick what each arm should do yourself.",
      "Update the client: run bun install in the page folder after its version changed.",
    ],
  },
  "0.3.0": {
    // No new hook methods in 0.3. These are the 0.2 additions, with 0.3 signatures, so an app coming
    // straight from 0.1 gets compiling empty stubs; existing methods are handled by rewriteHooks or
    // listed for a person.
    hooks: [
      {
        service: "oath.Hooks",
        name: "second_step_changed",
        signature: "fn second_step_changed(mut _tx: oath.Tx, _user: oath.User, _change: oath.StepChange) -> () fails { oath.HookError, oath.StoreError } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "joined",
        signature: "fn joined(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _role: str) -> () fails { oath.HookError, oath.StoreError } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "left",
        signature: "fn left(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _how: oath.orgs.Leaving) -> () fails { oath.HookError, oath.StoreError } {}",
      },
      {
        service: "oath.orgs.Hooks",
        name: "role_changed",
        signature: "fn role_changed(mut _tx: oath.Tx, _organization: oath.orgs.Organization, _user_id: str, _old: str, _new: str) -> () fails { oath.HookError, oath.StoreError } {}",
      },
    ],
    newErrors: [
      "oath.StoreError { Unavailable, Conflict, Retry, UnknownOutcome, Internal } replaces sql.Error in public oath* functions and hooks; sql.Error stays for your own raw SQL",
    ],
    newConfigErrors: [],
    rewriteHooks: true,
    addSqlProviders: true,
    snippets: [BLOOD_028_SNIPPET, SQL_PROVIDERS_SNIPPET, HOOK_SQL_SNIPPET, MONGO_SNIPPET],
    manual: [
      "Back up your database (SQLite file, PostgreSQL dump, or MongoDB backup) first.",
      "Blood 0.0.28: update Blood first. Add tls, crypto and the AWS-LC providers crypto.awslc and tls.awslc to package.blood (this command adds them; crypto.awslc needs caps: [.Random]), then provide { crypto.awslc.Sys, crypto.awslc.Live, tls.awslc.Sys, tls.awslc.Live } at the root next to your storage layers. Provide crypto.Unaudited and tls.Unaudited instead only to keep the pure-Blood backends. If you call oath.better_auth or moving helpers directly, add needs { crypto.Crypto } to the calling functions. Add .Random to sql.sqlite/bsqlite caps, remove the old http -> tls grant and keep http -> tls.io with source: .Blood; this command updates simple one-line deps and grants. If your Package.caps lists capabilities, include .Fs and .Random there too (plus .Net for HTTP or PostgreSQL).",
      "Add provider layers before migrate() and your service layers: oath.sql.Sql, plus oath.<feature>.sql.Sql for every oath feature package you use (orgs, keys, device, twofactor, passkeys). This command can add the matching package.blood deps; it does not edit your provide block.",
      "Replace sql.Error with oath.StoreError in your own signatures and exhaustive matches (Unavailable, Conflict, Retry, UnknownOutcome, Internal). Do not retry UnknownOutcome silently, and keep refusals that people can cause again and again returning values rather than rolling back.",
      "Hooks: transactional methods take mut tx: oath.Tx and fail oath.StoreError. A hook body that writes its own rows with sql must wrap that SQL in provide { sql.InTx(oath.sql.in_tx(tx)) } { ... } and map sql.Error with oath.sql.store_error(e). oath.sql.in_tx(tx) is oath.Tx.handle(tx). Read and write through tx only, keep external side effects out of hooks, and make each hook idempotent: a retried transaction can run it more than once.",
      "oath.sign_in_as no longer takes a raw sql.Query: pass a closure |mut tx: oath.Tx| -> oath.UseUp returning Changed, Unchanged, Retry or Failed. Custom oath.SecondStep layers take oath.Tx and fail oath.StoreError.",
      "oath.migrate_package and the add_moved* helpers moved to the SQL provider packages (oath.sql, oath.orgs.sql, oath.keys.sql, oath.twofactor.sql, oath.passkeys.sql). oath.better_auth stays SQLite/PostgreSQL only and needs SQL providers.",
      "MongoDB only: one-node replica set is the minimum and standalone MongoDB is refused. Add oath.mongo and the matching oath.<feature>.mongo packages, construct with oath.mongo.with_client and provide { oath.mongo.Mongo(jobs) } plus feature .mongo layers and the driver grants. Call migrate() before serving; expiry is checked in code and TTL indexes are only cleanup.",
      "Call migrate() of every package you use before serving. On MongoDB it creates collections and indexes; never change the schema or indexes by hand.",
      "Deploy every server on the new version before relying on the new guarantees: 0.2 servers do not understand the new hook and error contract. A rollback leaves new schema and indexes in place.",
      "Run blood pkg lock and blood check, and fix every diagnostic yourself. This command never rewrites hook bodies, chooses match arms, touches a database, or changes secrets.",
      "Browser client: after its version bump, install it in the page folder (for example bun install, or bun add blood-oath@{{version}}).",
    ],
  },
}

const cutover040 = "Two-factor cutover: stop all 0.3 servers before any 0.4 server handles authentication. 0.4 writes gcm2: two-factor secrets when a code is used or rotated and hmac1: recovery codes when they are turned on or replaced; 0.3 cannot read either format, so a rolling deploy or rollback can reject authenticator and recovery codes. Back up first, and do not roll back to 0.3 after 0.4 has handled authentication unless you restore the backup. If you need rolling deploys, first ship a release whose readers understand gcm2: and hmac1: without enabling the new writes."
RECIPES["0.4.0"] = {
  ...RECIPES["0.3.0"]!,
  bsonTag: "v0.1.6",
  manual: [
    "Back up your database (SQLite file, PostgreSQL dump, or MongoDB backup) first, and check that you can restore it.",
    cutover040,
    "MongoDB: the vendored driver is v0.3.1 and requires bson v0.1.6. If package.blood lists bson directly, this command bumps its tag to v0.1.6; keep it at v0.1.6 before blood pkg lock.",
    ...RECIPES["0.3.0"]!.manual.slice(1, 9),
    "Run blood pkg lock and blood check, and fix every diagnostic yourself. This command never rewrites hook bodies, chooses match arms, touches a database, or changes secrets.",
    "Browser client: after its version bump, install it in the page folder (for example bun install, or bun add blood-oath@{{version}}).",
  ],
}

const SERVICE_NAMES: ServiceName[] = ["oath.Hooks", "oath.orgs.Hooks"]

/** Hook methods that run inside a transaction and changed from sql.Tx/sql.Error to oath.Tx/oath.StoreError in 0.3. */
export const TX_HOOK_METHODS: Record<ServiceName, string[]> = {
  "oath.Hooks": ["user_created", "user_deleted", "email_changed", "second_step_changed"],
  "oath.orgs.Hooks": ["created", "joined", "left", "role_changed", "deleted"],
}

type SqlProviderSpec = { pkg: string; caps: string; rules: string[] }
const SQL_PROVIDERS: SqlProviderSpec[] = [
  { pkg: "oath.sql", caps: ".Clock, .Random", rules: ["oath"] },
  { pkg: "oath.orgs.sql", caps: ".Clock, .Random", rules: ["oath.orgs"] },
  { pkg: "oath.keys.sql", caps: ".Clock, .Random", rules: ["oath.keys"] },
  { pkg: "oath.device.sql", caps: ".Clock, .Random", rules: ["oath.device"] },
  { pkg: "oath.twofactor.sql", caps: ".Clock, .Random", rules: ["oath.twofactor"] },
  { pkg: "oath.passkeys.sql", caps: ".Clock, .Fs, .Random", rules: ["oath.passkeys"] },
]
const BETTER_AUTH_RULES = ["oath.orgs", "oath.keys", "oath.twofactor", "oath.passkeys"]
type BloodDepSpec = { pkg: string; line: string }
const BLOOD_PROVIDERS: BloodDepSpec[] = [
  { pkg: "tls", line: 'Dep { name: "tls", source: .Blood, caps: [.Fs] }' },
  { pkg: "crypto", line: 'Dep { name: "crypto", source: .Blood }' },
  { pkg: "crypto.awslc", line: 'Dep { name: "crypto.awslc", source: .Blood, caps: [.Random], allow_ffi: true }' },
  { pkg: "tls.awslc", line: 'Dep { name: "tls.awslc", source: .Blood, caps: [.Fs, .Random], allow_ffi: true }' },
]
const CAP_ORDER = [".Clock", ".Env", ".Fs", ".Net", ".Process", ".Random", ".Scheduler", ".Stdio"]

/** Adds .Random to a one-line dep/grant caps list when missing, preserving a canonical order. */
const addRandomCap = (line: string): string => {
  if (line.includes(".Random")) return line
  return line.replace(/caps: \[([^\]]*)\]/, (_whole: string, caps: string) => {
    const parts = caps.split(",").map((part) => part.trim()).filter((part) => part !== "")
    if (!parts.includes(".Random")) parts.push(".Random")
    const ranked = parts.map((cap) => ({ cap, at: CAP_ORDER.indexOf(cap) }))
    ranked.sort((a, b) => (a.at < 0 ? CAP_ORDER.length : a.at) - (b.at < 0 ? CAP_ORDER.length : b.at))
    return `caps: [${ranked.map((entry) => entry.cap).join(", ")}]`
  })
}

/** Removes single-line grants that 0.3 replaced with direct deps: http -> tls and oath* -> sql. The http -> tls.io grant stays: http still depends on tls.io. */
const obsoleteGrant = (line: string): boolean => {
  const text = line.trim()
  return /^Grant \{ via: \["http", "tls"\]/.test(text) || /^Grant \{ via: \["oath(?:\.[a-z0-9_]+)?", "sql"\]/.test(text)
}

/** Blood 0.0.27+ requires a source on every root Grant. All old standard grants are `.Blood`. */
const ensureGrantSource = (line: string): string => {
  const text = line.trim()
  if (!text.startsWith("Grant {") || /\bsource\s*:/.test(line)) return line
  return line.replace(/^(.*?Grant \{ via: \[[^\]]*\],)\s*/, "$1 source: .Blood, ")
}

export class UsageError extends Error {}

export type Flags = {
  write: boolean
  check: boolean
  lock: boolean
  install: boolean
  dir: string
  to?: string
  tag?: string
}

export const HELP = `usage: blood-oath upgrade [options]

Moves a Blood Oath app to the version of this CLI (or --to VERSION).
Dry run by default: prints a diff, snippets and manual steps, and changes nothing.

Options:
  --write          apply the safe edits (shows the diff first)
  --dry-run        change nothing (the default)
  --dir DIR        app folder to scan (default: current folder, including nested manifests)
  --to VERSION     target version to choose the recipe and default tag (default: this CLI's version)
  --tag TAG        git tag for oath* dependencies (default: v<target>)
  --install        with --write, run bun install in every folder whose package.json changed
  --no-install     never run bun install (the default; package.json edits are reported)
  --no-lock        with --write, skip blood pkg lock
  --no-check       with --write, skip blood check --json --all-errors
  --help, -h       show this help
  --version, -v    print this CLI's version

Without --write nothing is changed. With --write the command edits package.blood and package.json
manifests, adds empty missing hook stubs, rewrites only simple hook annotations where unambiguous,
runs blood pkg lock, runs bun install only with --install, then runs blood check and prints every
diagnostic. It never rewrites hook bodies, chooses match arms, touches a database or changes secrets.

Exit codes: 0 clean dry run or clean write; 1 write done but lock/check still reports problems;
2 bad arguments, no package.blood, or no recipe for the target version.`

const normalizeVersion = (value: string): string => (value.startsWith("v") ? value.slice(1) : value)

/** Manual steps with the target version filled in, so 0.4 upgrades do not say 0.3.0. */
export const manualSteps = (recipe: Recipe, version: string): string[] =>
  recipe.manual.map((line) => line.replaceAll("{{version}}", normalizeVersion(version)))

export const recipeFor = (version: string): Recipe | undefined => {
  const exact = normalizeVersion(version)
  const direct = RECIPES[exact]
  if (direct) return direct
  const stable = exact.split("-")[0] ?? exact
  const directStable = RECIPES[stable]
  if (directStable) return directStable
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(stable)
  if (!match) return undefined
  const parts = (value: string) => value.split(".").map((part) => Number(part)) as [number, number, number]
  const target = parts(stable)
  const earlier = Object.keys(RECIPES)
    .map((key) => [key, parts(key)] as const)
    .filter(([, version]) =>
      version[0] === target[0] &&
      (version[1] < target[1] || (version[1] === target[1] && version[2] <= target[2]))
    )
    .sort((a, b) => a[1][1] - b[1][1] || a[1][2] - b[1][2])
  return earlier.length > 0 ? RECIPES[earlier[earlier.length - 1]![0]] : undefined
}

const cliDir = dirname(fileURLToPath(import.meta.url))
/** `client/` in the source tree and the installed package (`dist/cli.js` is one level down too). */
export const packageRoot = resolve(cliDir, "..")

export const readCliVersion = (): string => {
  const parsed = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { version?: unknown }
  if (typeof parsed.version !== "string" || parsed.version === "") throw new Error("client package.json has no version")
  return parsed.version
}

export const parseFlags = (argv: string[], cwd = process.cwd()): Flags | { help: true } | { version: true } => {
  let args = argv
  if (args[0] === "upgrade") args = args.slice(1)
  else if (args[0] === "help") {
    if (args.length === 1 || (args.length === 2 && args[1] === "upgrade")) return { help: true }
    throw new UsageError(`unexpected argument: ${args[1]}`)
  }
  const flags: Flags = { write: false, check: true, lock: true, install: false, dir: resolve(cwd) }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    const value = (name: string): string => {
      const next = args[++i]
      if (next === undefined || next === "") throw new UsageError(`missing value for ${name}`)
      return next
    }
    if (arg === "--write") flags.write = true
    else if (arg === "--dry-run") flags.write = false
    else if (arg === "--no-check") flags.check = false
    else if (arg === "--no-lock") flags.lock = false
    else if (arg === "--install") flags.install = true
    else if (arg === "--no-install") flags.install = false
    else if (arg === "--dir") flags.dir = resolve(cwd, value("--dir"))
    else if (arg === "--to") flags.to = normalizeVersion(value("--to"))
    else if (arg === "--tag") flags.tag = value("--tag")
    else if (arg === "--help" || arg === "-h") return { help: true }
    else if (arg === "--version" || arg === "-v") return { version: true }
    else if (arg.startsWith("-")) throw new UsageError(`unknown option: ${arg}`)
    else throw new UsageError(`unexpected argument: ${arg}`)
  }
  return flags
}

export const walk = (root: string, names: Set<string> | null): string[] => {
  const out: string[] = []
  const visit = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(join(dir, entry.name))
      } else if (entry.isFile() && (names === null ? entry.name.endsWith(".blood") : names.has(entry.name))) {
        out.push(join(dir, entry.name))
      }
    }
  }
  visit(root)
  return out.sort()
}

type DiffOp = { kind: " " | "-" | "+"; text: string }

const diffOps = (before: string, after: string): DiffOp[] => {
  const a = before.split("\n")
  const b = after.split("\n")
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre++
  let suf = 0
  while (suf < a.length - pre && suf < b.length - pre && a[a.length - 1 - suf] === b[b.length - 1 - suf]) suf++
  const am = a.slice(pre, a.length - suf)
  const bm = b.slice(pre, b.length - suf)
  const ops: DiffOp[] = []
  for (let i = 0; i < pre; i++) ops.push({ kind: " ", text: a[i]! })
  const n = am.length
  const m = bm.length
  if (n > 0 && m > 0) {
    const table: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        table[i]![j] = am[i] === bm[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)
      }
    }
    let i = 0
    let j = 0
    while (i < n && j < m) {
      if (am[i] === bm[j]) {
        ops.push({ kind: " ", text: am[i]! })
        i++
        j++
      } else if (table[i + 1]![j]! >= table[i]![j + 1]!) {
        ops.push({ kind: "-", text: am[i]! })
        i++
      } else {
        ops.push({ kind: "+", text: bm[j]! })
        j++
      }
    }
    while (i < n) {
      ops.push({ kind: "-", text: am[i]! })
      i++
    }
    while (j < m) {
      ops.push({ kind: "+", text: bm[j]! })
      j++
    }
  } else {
    for (const line of am) ops.push({ kind: "-", text: line })
    for (const line of bm) ops.push({ kind: "+", text: line })
  }
  for (let i = a.length - suf; i < a.length; i++) ops.push({ kind: " ", text: a[i]! })
  return ops
}

/** Unified diff with context, enough for a terminal. Empty when the texts are equal. */
export const unifiedDiff = (name: string, before: string, after: string, context = 3): string => {
  if (before === after) return ""
  const ops = diffOps(before, after)
  const changed: number[] = []
  for (let i = 0; i < ops.length; i++) if (ops[i]!.kind !== " ") changed.push(i)
  if (changed.length === 0) return ""
  const ranges: Array<[number, number]> = []
  for (const index of changed) {
    const start = Math.max(0, index - context)
    const end = Math.min(ops.length - 1, index + context)
    const last = ranges[ranges.length - 1]
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end)
    else ranges.push([start, end])
  }
  const out: string[] = [`--- ${name}`, `+++ ${name}`]
  for (const [start, end] of ranges) {
    let oldBefore = 0
    let newBefore = 0
    for (let i = 0; i < start; i++) {
      if (ops[i]!.kind !== "+") oldBefore++
      if (ops[i]!.kind !== "-") newBefore++
    }
    let oldCount = 0
    let newCount = 0
    const body: string[] = []
    for (let i = start; i <= end; i++) {
      const op = ops[i]!
      if (op.kind !== "+") oldCount++
      if (op.kind !== "-") newCount++
      body.push(`${op.kind === " " ? " " : op.kind}${op.text}`)
    }
    out.push(`@@ -${oldBefore + 1},${oldCount} +${newBefore + 1},${newCount} @@`)
    out.push(...body)
  }
  return out.join("\n")
}

// ---------------------------------------------------------------------------
// package.blood and package.json
// ---------------------------------------------------------------------------

type DepBlock = { start: number; end: number }

const depBlocks = (lines: string[]): DepBlock[] => {
  const blocks: DepBlock[] = []
  for (let i = 0; i < lines.length; i++) {
    const row = lines[i]!
    if (row.trimStart().startsWith("//")) continue
    const pos = row.search(/\bDep\s*\{/)
    if (pos === -1) continue
    let depth = 0
    let seen = false
    let end = -1
    for (let lineNo = i; lineNo < lines.length && end === -1; lineNo++) {
      const r = lines[lineNo]!
      let inString = false
      for (let c = lineNo === i ? pos : 0; c < r.length; c++) {
        const ch = r[c]!
        if (ch === "\"" && r[c - 1] !== "\\") inString = !inString
        if (inString) continue
        if (ch === "/" && r[c + 1] === "/") break
        if (ch === "{") {
          depth++
          seen = true
        } else if (ch === "}") {
          depth--
          if (seen && depth === 0) {
            end = lineNo
            break
          }
        }
      }
    }
    if (end !== -1) {
      blocks.push({ start: i, end })
      i = end
    }
  }
  return blocks
}

export type BloodBump = { after: string; notes: string[]; added: string[] }

export const bumpPackageBlood = (path: string, target: string, tag: string, addSqlProviders: boolean, bsonTag = ""): BloodBump => {
  const before = readFileSync(path, "utf8")
  const lines = before.split("\n")
  const blocks = depBlocks(lines)
  const next = [...lines]
  const notes: string[] = []
  const added: string[] = []
  const depNames = new Set<string>()
  const repoBlocks: DepBlock[] = []
  for (const block of blocks) {
    const text = lines.slice(block.start, block.end + 1).join("\n")
    const name = /\bname\s*:\s*"([^"]+)"/.exec(text)?.[1]
    if (name) depNames.add(name)
    if (name === "bson" && bsonTag !== "") {
      let replaced = false
      for (let l = block.start; l <= block.end; l++) {
        const row = next[l]!
        if (!replaced && /\btag\s*:\s*"[^"]*"/.test(row)) {
          next[l] = row.replace(/\btag\s*:\s*"[^"]*"/, `tag: "${bsonTag}"`)
          replaced = true
        }
      }
      if (!replaced) notes.push(`${path}: a direct bson dependency has no tag; set it to ${bsonTag} before blood pkg lock`)
    }
    if (!text.includes(REPO)) continue
    repoBlocks.push(block)
    if (!/\btag\s*:\s*"[^"]*"/.test(text)) {
      notes.push(`${path}: an oath dependency names the repository but has no tag; left alone`)
      continue
    }
    let replaced = false
    for (let l = block.start; l <= block.end; l++) {
      const row = next[l]!
      if (!replaced && /\btag\s*:\s*"[^"]*"/.test(row)) {
        next[l] = row.replace(/\btag\s*:\s*"[^"]*"/, `tag: "${tag}"`)
        replaced = true
      }
    }
  }
  if (repoBlocks.length === 0 || !addSqlProviders) return { after: next.join("\n"), notes, added }

  const hasBetterAuth = depNames.has("oath.better_auth")
  const hasOathDep = [...depNames].some((name) => name === "oath" || name.startsWith("oath."))
  const needed: Array<{ pkg: string; line: string }> = []
  for (const spec of SQL_PROVIDERS) {
    if (depNames.has(spec.pkg)) continue
    const core = spec.rules.includes("oath")
    const uses = core
      ? hasOathDep
      : spec.rules.some(
          (rule) =>
            [...depNames].some((name) => name === rule || name.startsWith(`${rule}.`)) ||
            (hasBetterAuth && BETTER_AUTH_RULES.includes(rule)),
        )
    if (uses) {
      needed.push({
        pkg: spec.pkg,
        line: `Dep { name: "${spec.pkg}", source: .Git { url: "${REPO}", tag: "${tag}", path: "${spec.pkg}" }, caps: [${spec.caps}] }`,
      })
    }
  }
  for (const spec of BLOOD_PROVIDERS) {
    if (!depNames.has(spec.pkg)) needed.push({ pkg: spec.pkg, line: spec.line })
  }

  if (needed.length > 0) {
    const last = repoBlocks[repoBlocks.length - 1]!
    const firstRow = lines[last.start]!.trim()
    const lastRow = lines[last.end]!.trim()
    const singleLine = /^Dep\s*\{/.test(firstRow) && /^}[,]?$/.test(lastRow) || (last.start === last.end && /^Dep\s*\{.*\}[,]?$/.test(firstRow))
    const multilineOk = last.start !== last.end && /^Dep\s*\{/.test(firstRow) && /^}[,]?$/.test(lastRow)
    if (!singleLine && !multilineOk) {
      notes.push(`${path}: oath dependency lines are not one per line; add these provider deps by hand: ${needed.map((spec) => spec.pkg).join(", ")}`)
    } else {
      const indent = (lines[last.start]!.match(/^\s*/)?.[0] ?? "        ") || "        "
      const insert = needed.map((spec) => `${indent}${spec.line}`)
      const out: string[] = []
      for (let i = 0; i < next.length; i++) {
        out.push(next[i]!)
        if (i === last.end) out.push(...insert)
      }
      next.splice(0, next.length, ...out)
      for (const spec of needed) added.push(spec.pkg)
    }
  }

  const out: string[] = []
  for (const line of next) {
    if (obsoleteGrant(line)) continue
    let row = ensureGrantSource(line)
    if (/(Dep \{.*name: "(?:sql\.sqlite|bsqlite|sql\.pg)")|(Grant \{ via: \["sql\.sqlite", "bsqlite"\])/.test(row)) {
      row = addRandomCap(row)
    }
    out.push(row)
  }
  return { after: out.join("\n"), notes, added }
}

export type JsonBump = { after: string; notes: string[] }

export const bumpPackageJson = (path: string, target: string): JsonBump => {
  const before = readFileSync(path, "utf8")
  const notes: string[] = []
  try {
    if ((JSON.parse(before) as { name?: unknown }).name === "blood-oath") return { after: before, notes }
  } catch {
    notes.push(`${path}: not valid JSON; left alone`)
    return { after: before, notes }
  }
  const after = before.replace(/("blood-oath"\s*:\s*")([^"]+)(")/g, (whole: string, prefix: string, version: string, suffix: string) => {
    if (/^(file:|link:|workspace:|git\+|https?:|github:)/.test(version)) {
      notes.push(`${path}: blood-oath uses "${version}"; left alone`)
      return whole
    }
    const matchVersion = /^([\^~]?)([0-9]+\.[0-9]+\.[0-9]+.*)$/.exec(version)
    if (!matchVersion) {
      notes.push(`${path}: blood-oath uses "${version}", not a bumpable version; left alone`)
      return whole
    }
    const bumped = `${matchVersion[1] ?? ""}${target}`
    if (bumped === version) return whole
    return `${prefix}${bumped}${suffix}`
  })
  return { after, notes }
}

// ---------------------------------------------------------------------------
// Hooks in .blood files
// ---------------------------------------------------------------------------

type LayerBody = { start: number; end: number; head: string }

/** Bodies of layers implementing `service` in one file. Header is one line; braces are counted
 *  outside strings and // comments. */
export const layerBodies = (text: string, service: string): LayerBody[] => {
  const lines = text.split("\n")
  const found: LayerBody[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const head = /^\s*(?:pub\s+)?layer\s+\w+(?:\([^)]*\))?\s*:\s*([A-Za-z0-9_.]+)/.exec(line)
    if (!head || head[1] !== service) continue
    const open = line.lastIndexOf("{")
    if (open === -1) continue
    let depth = 1
    let end = -1
    for (let lineNo = i; lineNo < lines.length && end === -1; lineNo++) {
      const row = lines[lineNo]!
      let inString = false
      for (let c = lineNo === i ? open + 1 : 0; c < row.length; c++) {
        const ch = row[c]!
        if (ch === "\"" && row[c - 1] !== "\\") inString = !inString
        if (inString) continue
        if (ch === "/" && row[c + 1] === "/") break
        if (ch === "{") depth++
        else if (ch === "}") {
          depth--
          if (depth === 0) {
            end = lineNo
            break
          }
        }
      }
    }
    if (end !== -1) found.push({ start: i, end, head: line })
  }
  return found
}

/** Last line of a layer method. A `fails { ... }` clause before the body has braces too, so skip it
 *  and count the body braces only. */
const methodRange = (lines: string[], start: number): number => {
  let stage: "sig" | "fails" | "body" = "sig"
  let depth = 0
  for (let lineNo = start; lineNo < lines.length; lineNo++) {
    const row = lines[lineNo]!
    let inString = false
    for (let c = 0; c < row.length; c++) {
      const ch = row[c]!
      if (ch === "\"" && row[c - 1] !== "\\") inString = !inString
      if (inString) continue
      if (ch === "/" && row[c + 1] === "/") break
      if (stage === "sig") {
        if (ch === "{") {
          if (/\bfails\s*$/.test(row.slice(0, c))) {
            stage = "fails"
            depth = 1
          } else {
            stage = "body"
            depth = 1
          }
        }
      } else if (stage === "fails") {
        if (ch === "{") depth++
        else if (ch === "}") {
          depth--
          if (depth === 0) stage = "sig"
        }
      } else {
        if (ch === "{") depth++
        else if (ch === "}") {
          depth--
          if (depth === 0) return lineNo
        }
      }
    }
  }
  return lines.length - 1
}

export type ManualHook = { path: string; service: ServiceName; name: string; snippet: string; reason: string }

const RAW_SQL_USAGE = /(?<![\w.])sql\s*"|(?<![\w.])sql\.(?!Tx\b|Error\b|InTx\b)[A-Za-z_]/
const IN_TX_USAGE = /\bsql\.InTx\b|\.InTx\s*\(/

export const rewriteHookAnnotations = (path: string, text: string): { text: string; changed: boolean; manual: ManualHook[] } => {
  const lines = text.split("\n")
  let changed = false
  const manual: ManualHook[] = []
  for (const service of SERVICE_NAMES) {
    const txNames = TX_HOOK_METHODS[service]
    for (const body of layerBodies(text, service)) {
      for (let i = body.start + 1; i < body.end; i++) {
        const row = lines[i]!
        if (row.trimStart().startsWith("//")) continue
        const decl = /^\s*(?:pub\s+)?fn\s+(\w+)\s*\(/.exec(row)
        if (!decl || !txNames.includes(decl[1]!)) continue
        const name = decl[1]!
        const end = methodRange(lines, i)
        const methodText = lines.slice(i, end + 1).join("\n")
        // Already on 0.3 types, or not one of the changed annotations: leave it alone.
        if (!/\bsql\.(Tx|Error)\b/.test(methodText)) {
          i = end
          continue
        }
        const trimmed = row.trim()
        const singleLine = trimmed.endsWith("{") || end === i
        const oneLineBody = end === i && !/\{\s*\}\s*$/.test(trimmed)
        const otherSqlType = /\bsql\.(?!Tx\b|Error\b)[A-Za-z_]/.test(row)
        if (!singleLine || otherSqlType || oneLineBody) {
          manual.push({
            path,
            service,
            name,
            snippet: methodText,
            reason: singleLine
              ? `signature or body is on one line, or uses a SQL type this command does not rewrite automatically; change it by hand to take mut tx: oath.Tx and fail oath.StoreError`
              : `signature spans more than one line (or is unusual); change it by hand to take mut tx: oath.Tx and fail oath.StoreError`,
          })
          i = end
          continue
        }
        const rewritten = row.replace(/\bsql\.Tx\b/g, "oath.Tx").replace(/\bsql\.Error\b/g, "oath.StoreError")
        if (rewritten !== row) {
          lines[i] = rewritten
          changed = true
        }
        const bodyText = end > i ? lines.slice(i + 1, end + 1).join("\n") : /\{\s*\}\s*$/.test(trimmed) ? "" : row
        const mentionsOldTypes = /\bsql\.(Tx|Error)\b/.test(bodyText)
        const rawSql = RAW_SQL_USAGE.test(bodyText.replace(/\boath\.sql\.[A-Za-z_]+/g, ""))
        if (mentionsOldTypes) {
          manual.push({
            path,
            service,
            name,
            snippet: lines.slice(i, end + 1).join("\n"),
            reason: `signature was updated, but the body still mentions sql.Tx or sql.Error; convert the body by hand`,
          })
        } else if (rawSql && !IN_TX_USAGE.test(bodyText)) {
          manual.push({
            path,
            service,
            name,
            snippet: lines.slice(i, end + 1).join("\n"),
            reason: `signature was updated, but the body writes SQL directly; wrap SQL in provide { sql.InTx(oath.sql.in_tx(tx)) } { ... } and map sql.Error with oath.sql.store_error(e)`,
          })
        }
        i = end
      }
    }
  }
  return { text: lines.join("\n"), changed, manual }
}

export const addHookStubs = (path: string, text: string, stub: HookStub, root = process.cwd()): { text: string; added: string[] } => {
  const added: string[] = []
  // Bottom-up so earlier line numbers stay valid after insertions.
  for (const body of layerBodies(text, stub.service).reverse()) {
    const lines = text.split("\n")
    const chunk = lines.slice(body.start, body.end + 1).join("\n")
    if (new RegExp(`\\bfn\\s+${stub.name}\\s*\\(`).test(chunk)) continue
    const closing = lines[body.end]!
    const indent = (closing.match(/^\s*/)?.[0] ?? "") + "    "
    lines.splice(body.end, 0, indent + stub.signature)
    text = lines.join("\n")
    added.push(`${relative(root, path)}: ${stub.service}.${stub.name}`)
  }
  return { text, added }
}

const snippetLine = (text: string, snippet: string): number => {
  const hay = text.split("\n")
  const needle = snippet.split("\n")
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return i + 1
  }
  return 0
}

// ---------------------------------------------------------------------------
// Running the upgrade
// ---------------------------------------------------------------------------

type EditKind = "package.blood" | "package.json" | "hooks"
type Edit = { path: string; kind: EditKind; before: string; after: string; added?: string[] }

const run = (command: string, args: string[], cwd: string) => {
  const result = spawnSync(command, args, { cwd, encoding: "utf8" })
  if (result.error) {
    const missing = (result.error as NodeJS.ErrnoException).code === "ENOENT"
    return { ok: false, missing, stdout: result.stdout ?? "", stderr: missing ? "" : String(result.error) }
  }
  return { ok: result.status === 0, missing: false, stdout: result.stdout ?? "", stderr: result.stderr ?? "" }
}

const runUpgrade = (argv: string[]): number => {
  const parsed = parseFlags(argv)
  if ("help" in parsed) {
    console.log(HELP)
    return 0
  }
  if ("version" in parsed) {
    console.log(readCliVersion())
    return 0
  }
  const flags = parsed
  const cliVersion = readCliVersion()
  const target = flags.to ?? normalizeVersion(cliVersion)
  const recipe = recipeFor(target)
  if (!recipe) {
    throw new UsageError(`no upgrade recipe for ${target}; this CLI knows ${Object.keys(RECIPES).join(", ")}. Run the CLI version you are moving to (bunx blood-oath@<version> upgrade).`)
  }
  const tag = flags.tag ?? `v${target}`
  const root = flags.dir
  if (!existsSync(root) || !statSync(root).isDirectory()) throw new UsageError(`no such folder: ${root}`)
  const manifests = walk(root, new Set(["package.blood"]))
  if (manifests.length === 0) throw new UsageError(`no package.blood under ${root}`)

  const edits: Edit[] = []
  const notes: string[] = []
  for (const path of manifests) {
    const before = readFileSync(path, "utf8")
    const result = bumpPackageBlood(path, target, tag, recipe.addSqlProviders === true, recipe.bsonTag ?? "")
    notes.push(...result.notes)
    if (result.after !== before) edits.push({ path, kind: "package.blood", before, after: result.after, added: result.added })
  }
  for (const path of walk(root, new Set(["package.json"]))) {
    const before = readFileSync(path, "utf8")
    const result = bumpPackageJson(path, target)
    notes.push(...result.notes)
    if (result.after !== before) edits.push({ path, kind: "package.json", before, after: result.after })
  }

  const bloodFiles = walk(root, null)
  const presentServices = new Set<ServiceName>()
  for (const path of bloodFiles) {
    const text = readFileSync(path, "utf8")
    for (const service of SERVICE_NAMES) if (layerBodies(text, service).length > 0) presentServices.add(service)
  }
  const manualHooks: ManualHook[] = []
  const hookTexts = new Map<string, { before: string; after: string }>()
  for (const path of bloodFiles) {
    const before = readFileSync(path, "utf8")
    let text = before
    const added: string[] = []
    if (recipe.rewriteHooks === true) {
      const rewritten = rewriteHookAnnotations(path, text)
      text = rewritten.text
      manualHooks.push(...rewritten.manual)
    }
    for (const stub of recipe.hooks) {
      const result = addHookStubs(path, text, stub, root)
      if (result.text !== text) {
        text = result.text
        added.push(...result.added)
      }
    }
    if (text !== before) {
      edits.push({ path, kind: "hooks", before, after: text, added })
      hookTexts.set(path, { before, after: text })
    }
  }
  for (const stub of recipe.hooks) {
    if (!presentServices.has(stub.service)) {
      const note = `note: no layer implements ${stub.service}; no stubs were added for it`
      if (!notes.includes(note)) notes.push(note)
    }
  }

  console.log(`Blood Oath upgrade to ${target} (${flags.write ? "write" : "dry run"}) in ${root}`)
  if (edits.length === 0 && manualHooks.length === 0) console.log("Nothing to change.")
  else if (edits.length === 0) console.log("Nothing to change automatically.")
  for (const edit of edits) {
    const name = relative(root, edit.path)
    console.log("")
    console.log(unifiedDiff(name, edit.before, edit.after))
    if (edit.kind === "hooks" && edit.added && edit.added.length > 0) {
      for (const added of edit.added) console.log(`  added ${added}`)
    }
  }
  for (const note of notes) console.log(`note: ${note}`)
  if (manualHooks.length > 0) {
    console.log("\nHook methods that still need a person:")
    for (const item of manualHooks) {
      const finalText = hookTexts.get(item.path)?.after ?? readFileSync(item.path, "utf8")
      const line = snippetLine(finalText, item.snippet)
      console.log(`\n${relative(root, item.path)}:${line || "?"}  ${item.service}.${item.name}`)
      console.log(`  why: ${item.reason}`)
      for (const snippetLineText of item.snippet.split("\n")) console.log(`  | ${snippetLineText}`)
    }
  }
  const breaking = [...recipe.newErrors, ...recipe.newConfigErrors]
  console.log(`\nBreaking errors to handle yourself: ${breaking.join("; ") || "none listed"}`)
  console.log("\nManual steps:")
  for (const line of manualSteps(recipe, target)) console.log(`- ${line}`)
  if (recipe.snippets && recipe.snippets.length > 0) {
    for (const snippet of recipe.snippets) {
      console.log(`\n${snippet.title}:`)
      for (const codeLine of snippet.code.split("\n")) console.log(`    ${codeLine}`)
    }
  }
  for (const edit of edits) {
    if (edit.kind === "package.blood" && edit.added && edit.added.length > 0) {
      console.log(`\nProvider dependencies added in ${relative(root, edit.path)}: ${edit.added.join(", ")}`)
    }
  }

  if (!flags.write) {
    if (edits.some((edit) => edit.kind === "package.json")) {
      console.log("\nnote: --write updates package.json but runs bun install only if you pass --install.")
    }
    console.log("\nDry run only. Re-run with --write to apply these edits.")
    return 0
  }

  for (const edit of edits) writeFileSync(edit.path, edit.after)
  let remaining = 0
  const touchedManifests = [...new Set(edits.filter((one) => one.kind === "package.blood").map((one) => dirname(one.path)))]
  if (flags.lock) {
    for (const dir of touchedManifests) {
      console.log(`\n$ blood pkg lock  (in ${relative(root, dir) || "."})`)
      const result = run("blood", ["pkg", "lock"], dir)
      if (result.missing) console.log("blood is not on PATH; run blood pkg lock yourself")
      else if (!result.ok) {
        console.log(`blood pkg lock failed:\n${result.stdout}${result.stderr}`)
        remaining++
      } else console.log("ok")
    }
  }
  const touchedClient = [...new Set(edits.filter((one) => one.kind === "package.json").map((one) => dirname(one.path)))]
  if (flags.install) {
    for (const dir of touchedClient) {
      console.log(`\n$ bun install  (in ${relative(root, dir) || "."})`)
      const result = run("bun", ["install"], dir)
      if (result.missing) console.log("bun is not on PATH; run bun install yourself")
      else if (!result.ok) {
        console.log(`bun install failed:\n${result.stdout}${result.stderr}`)
        remaining++
      } else console.log("ok")
    }
  } else if (touchedClient.length > 0) {
    console.log("\nbun install was not run (pass --install to run it). Run it in:")
    for (const dir of touchedClient) console.log(`- ${relative(root, dir) || "."}`)
  }
  if (flags.check) {
    console.log("\n$ blood check --json --all-errors")
    const result = run("blood", ["check", "--json", "--all-errors"], root)
    if (result.missing) console.log("blood is not on PATH; run blood check yourself")
    else {
      try {
        const report = JSON.parse(result.stdout) as { ok?: boolean; diagnostics?: string[]; error?: string; message?: string }
        if (report.ok) console.log("blood check is clean")
        else {
          const diagnostics = report.diagnostics ?? [report.message ?? report.error ?? "blood check failed"]
          for (const diagnostic of diagnostics) console.log(diagnostic)
          remaining = Math.max(remaining, 1)
        }
      } catch {
        console.log(result.stdout + result.stderr)
        if (!result.ok) remaining = Math.max(remaining, 1)
      }
    }
  }
  if (remaining > 0) {
    console.log("\nNot finished: fix what is listed above, then run blood check again.")
    return 1
  }
  console.log("\nDone. Review the diff, then deploy following the manual steps.")
  return 0
}

/** Entry point; returns the process exit code: 0 clean, 1 write left problems, 2 usage error. */
export const main = (argv: string[]): number => {
  try {
    return runUpgrade(argv)
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(error.message)
      return 2
    }
    console.error(String((error as Error).message ?? error))
    return 2
  }
}

const invokedDirectly = (): boolean => {
  const entry = process.argv[1]
  if (!entry) return false
  const self = fileURLToPath(import.meta.url)
  try {
    return realpathSync(entry) === realpathSync(self)
  } catch {
    return resolve(entry) === self
  }
}

if (invokedDirectly()) process.exit(main(process.argv.slice(2)))

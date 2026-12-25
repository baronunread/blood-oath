// "What the server keeps": beside each thing the database holds, what the person has.
import type { Kept } from "./demo.ts"
import { at, make } from "./ui.ts"

const yours: Record<string, string> = {
  "session": "in a cookie scripts can't read",
  "browser": "the name of your browser",
  "passkey": "stays in your device",
  "two-factor": "in your app",
  "recovery codes": "shown to you once",
  "API key": "shown to you once",
  "link": "in your e-mail",
  "organization": "its name",
}

/** Long strings without words. */
const hashed = new Set(["password", "session", "passkey", "two-factor", "recovery codes", "API key", "link"])

let seen: Map<string, number[]> | undefined
let nextId = 0
let drawn = ""

export const drawKept = (kept: ReadonlyArray<Kept>, passwordOf: (address: string) => string | null) => {
  // The rows of an account follow the row of its address.
  let address = ""
  const rows = kept.map(({ what, value }) => {
    if (what === "address") address = value
    const mine = what === "address" ? value : what === "password" ? passwordOf(address) ?? "your password" : yours[what] ?? ""
    return { what, mine, value }
  })
  const now = JSON.stringify(rows)
  if (now === drawn) return
  drawn = now
  const before = seen
  const ids = new Map<string, number[]>()
  seen = ids
  const changed: HTMLElement[] = []
  at("rows").replaceChildren(...rows.map(({ what, mine, value }) => {
    // Two sessions may have identical browser descriptions.
    const key = JSON.stringify([what, value])
    const previous = before?.get(key)?.shift()
    const id = previous ?? ++nextId
    const matches = ids.get(key) ?? []
    matches.push(id)
    ids.set(key, matches)
    const row = make("div", { "data-id": String(id), class: hashed.has(what) ? "hash" : "" },
      make("dt", {}, what), make("dd", {}, mine), make("dd", {}, value))
    if (before && !previous) {
      row.classList.add("new")
      changed.push(row)
    }
    return row
  }))
  if (changed.length) setTimeout(() => {
    for (const row of changed) row.classList.remove("new")
  }, 1800)
  if (rows.length === 0) at("rows").append(make("div", {}, make("dt", {}, "nothing")))
}

/** After a wipe there is nothing to compare with. */
export const forgetKept = () => { seen = new Map() }

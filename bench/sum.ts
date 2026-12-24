// The numbers on the speed page, from results.txt: the middle round of each server, then the middle server.
// A table only counts the servers where everything in it ran.
const middle = (list: number[]) => { const a = [...list].sort((x, y) => x - y), h = a.length >> 1; return a.length % 2 ? a[h]! : (a[h - 1]! + a[h]!) / 2 }
const runs = (await Bun.file(import.meta.dir + "/results.txt").text()).split("\n# ").slice(1).map((part) => {
  const all = new Map<string, number[]>(), add = (key: string, value: string) => all.set(key, [...(all.get(key) ?? []), +value])
  for (const line of part.split("\n")) {
    const [db, who, , what] = line.split(" "), get = (name: string) => new RegExp(` ${name}=([\\d.]+)`).exec(line)?.[1]
    if (!db || !/^(sqlite|pg)$/.test(db)) continue
    if (get("rps")) { add(`${db} ${who} ${what}`, get("rps")!); if (what === "signin-1") add(`${db} ${who} wait-ms`, get("p50")!) }
    else for (const name of ["startup", "memory_first", "memory_after"]) add(`${db} ${who} ${name}`, get(name)!)
  }
  return new Map([...all].map(([key, values]) => [key, middle(values)]))
})
const table = (title: string, db: string, who: string[], what: string[]) => {
  const has = runs.filter((run) => who.every((w) => what.every((x) => run.has(`${db} ${w} ${x}`))))
  console.log(`\n${title} (${has.length} servers)`)
  for (const x of what) {
    const of = (w: string) => has.map((run) => run.get(`${db} ${w} ${x}`)!), ours = of(who[0]!)
    console.log(`  ${x}`)
    for (const w of who) { const v = of(w), k = v.map((n, i) => ours[i]! / n); console.log(`    ${w.padEnd(16)}${middle(v).toFixed(0).padStart(7)}   from ${Math.min(...v).toFixed(0)} to ${Math.max(...v).toFixed(0)}${w === who[0] ? "" : `   ${who[0]} is ${middle(k).toFixed(1)}x, from ${Math.min(...k).toFixed(1)}x to ${Math.max(...k).toFixed(1)}x`}`) }
  }
}
const own = ["blood", "node", "bun"], same = ["blood", "node-argon2id", "bun-argon2id"]
table("SQLite", "sqlite", own, ["page", "signin-8", "wait-ms", "startup", "memory_first", "memory_after"])
table("SQLite, plain Node", "sqlite", ["blood", "by-hand", "node"], ["page"])
table("SQLite, cookie cache", "sqlite", ["blood", "node-cache", "node"], ["page"])
table("SQLite, the same hash", "sqlite", same, ["signin-8", "wait-ms"])
table("SQLite, the same hash", "sqlite", same, ["page"])
table("PostgreSQL", "pg", own, ["page", "signin-8"])

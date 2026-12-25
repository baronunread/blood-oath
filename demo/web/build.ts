// Writes `dist/`, everything the server of the demo serves.
import { copyFile, mkdir, rm } from "node:fs/promises"

const here = (path: string) => new URL(path, import.meta.url).pathname

await rm(here("dist"), { recursive: true, force: true })
await mkdir(here("dist"))
const built = await Bun.build({ entrypoints: [here("app.ts")], outdir: here("dist"), minify: true, target: "browser" })
if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}
for (const file of ["index.html", "privacy.html", "terms.html", "style.css", "favicon.svg"]) await copyFile(here(file), here(`dist/${file}`))
for (const [name, from] of [
  ["pirata.woff2", "@fontsource/pirata-one/files/pirata-one-latin-400-normal.woff2"],
  ["geist.woff2", "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"],
  ["geist-mono.woff2", "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"],
] as const) {
  await copyFile(here(`node_modules/${from}`), here(`dist/${name}`))
}

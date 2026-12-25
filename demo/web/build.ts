// Writes `dist/`, everything the server of the demo serves.
import { copyFile, mkdir, rm } from "node:fs/promises"

import { fetchBloodUi } from "./blood-ui.ts"

const here = (path: string) => new URL(path, import.meta.url).pathname

if (!await Bun.file(here("surface.wasm")).exists()) {
  throw new Error("From the repository root run blood build demo/page --cdylib --target wasm32-unknown-unknown -o demo/web/surface.wasm")
}
await fetchBloodUi(here(".blood-ui"))
await rm(here("dist"), { recursive: true, force: true })
await mkdir(here("dist"))
const built = await Bun.build({ entrypoints: [here("app.ts"), here("theme.ts")], outdir: here("dist"), minify: true, target: "browser" })
if (!built.success) {
  for (const log of built.logs) console.error(log)
  process.exit(1)
}
for (const file of ["surface.wasm", "index.html", "privacy.html", "terms.html", "style.css", "favicon.svg"]) await copyFile(here(file), here(`dist/${file}`))
for (const [name, from] of [
  ["geist.woff2", "@fontsource-variable/geist/files/geist-latin-wght-normal.woff2"],
  ["geist-mono.woff2", "@fontsource-variable/geist-mono/files/geist-mono-latin-wght-normal.woff2"],
] as const) {
  await copyFile(here(`node_modules/${from}`), here(`dist/${name}`))
}
await copyFile(here(".blood-ui/ui.wgsl"), here("dist/ui.wgsl"))

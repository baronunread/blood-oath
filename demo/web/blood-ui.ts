// Fetches the browser half of Blood's own `ui`, as released with the Blood that builds the page, and
// makes the few changes the demo needs. A file or a line that is not as expected stops the build.
import { mkdir } from "node:fs/promises"

const BLOOD = "v0.0.23"
const FROM = `https://raw.githubusercontent.com/anomalyco/blood/${BLOOD}/pkg/ui`

const files = {
  "abi.js": ["web/js/abi.js", "1763924f470cf185e3664046b4fc3b0dc7dcce6f6da2926d76f478080d4292e9"],
  "trap.js": ["web/js/trap.js", "b15b8615350ac233ab4683d7dc1cffe09e19bb938b9bd2dbac726eed774de260"],
  "host.js": ["web/js/host.js", "8be8991608d6307725a47dd97792fc27e83b834d60de2e35592cbc8a1c5228af"],
  "window.js": ["web/js/window.js", "32179fdb53d4eb597748ff8c8f00b2542c4fe3a924528a3a62f49ff55e92b5ee"],
  "render.js": ["web/js/render.js", "381adc86bd144bde684ca715c5eab2a8d8125617c6132640423836da9ef9fdf9"],
  "editor.js": ["web/js/editor.js", "4d91aab651ea47ae55c2888cb21154d05db535785e6ea256674937c2bc4b0cd3"],
  "ui.wgsl": ["linux/shaders.wgsl.inc", "ca6fe22d75da5661a29075faae152e68fc44f506eb202bf587656900af1635c7"],
} as const

/** Each `from` is in its file exactly once. */
const changes: Partial<Record<keyof typeof files, ReadonlyArray<readonly [from: string, to: string]>>> = {
  // The page needs the exports that show a screen and take an event.
  "window.js": [["  return {\n    get dead() { return dead },", "  return {\n    exports: e, handle,\n    get dead() { return dead },"]],
  // The demo's own fonts.
  "render.js": [
    ["  [FACE.regular]: '400 {s}px system-ui,", "  [FACE.regular]: '400 {s}px \"Geist Variable\",system-ui,"],
    ["  [FACE.medium]: '500 {s}px system-ui,", "  [FACE.medium]: '500 {s}px \"Geist Variable\",system-ui,"],
    ["  [FACE.semibold]: '600 {s}px system-ui,", "  [FACE.semibold]: '600 {s}px \"Geist Variable\",system-ui,"],
    ["  [FACE.mono]: '400 {s}px ui-monospace,", "  [FACE.mono]: '400 {s}px \"Geist Mono Variable\",ui-monospace,"],
  ],
  "host.js": [
    // The existing form elements replace the generated accessibility mirror.
    ["      sync(frame, type === ev.down)\n", "      opts.onFrame?.(frame, ui)\n"],
    ["    teardown.announce = announcer.announce\n", "    teardown.announce = announcer.announce\n    teardown.send = send\n    teardown.ui = ui\n"],
    ["  function failRuntime(err, forceTeardown = false) {", "  function failRuntime(err, forceTeardown = false) {\n    opts.onFailure?.(err)"],
    // A long page on a sharp phone would be more than a browser draws on.
    ["Math.min(rawDpr || 1, 3)", "Math.min(rawDpr || 1, 3, 8000 / Math.max(nextW, nextH))"],
    // The page starts it, and says so if it can't.
    ["if (typeof document !== 'undefined' && document.getElementById('surface')) {\n  start().catch(fail)\n}", ""],
    // The demo's own style sheet has these rules. Its security policy forbids a style made by a script.
    ["    releaseHostStyle = ensureHostStyle()\n", ""],
  ],
}

export const fetchBloodUi = async (folder: string) => {
  await mkdir(folder, { recursive: true })
  await Promise.all(Object.entries(files).map(async ([name, [path, sha256]]) => {
    const kept = Bun.file(`${folder}/${name}.orig`)
    let text = await kept.exists() ? await kept.text() : ""
    const hash = (of: string) => new Bun.CryptoHasher("sha256").update(of).digest("hex")
    if (hash(text) !== sha256) {
      const reply = await fetch(`${FROM}/${path}`)
      text = await reply.text()
      if (!reply.ok || hash(text) !== sha256) throw new Error(`${path} of Blood ${BLOOD} is not the file it was`)
      await Bun.write(kept, text)
    }
    for (const [from, to] of changes[name as keyof typeof files] ?? []) {
      if (text.split(from).length !== 2) throw new Error(`can't change ${name}: ${from}`)
      text = text.replace(from, () => to)
    }
    await Bun.write(`${folder}/${name}`, text)
  }))
}

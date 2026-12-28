// The code on the pages comes from files that CI compiles and runs.
import guide from "../guide/guide.blood?raw"
import blocks from "../guide/blocking.blood?raw"
import readme from "../../README.md?raw"
import page from "./snippets/page.ts?raw"

const region = (text: string, name: string) => {
  const found = text.match(new RegExp(`// #region ${name}\\n([\\s\\S]*?)// #endregion`))
  if (!found) throw new Error(`no region called ${name}`)
  return found[1]!.trim().replace(/^export /gm, "")
}
const block = (start: string) => {
  const found = [...readme.matchAll(/^```blood\n([\s\S]*?)^```$/gm)].map((m) => m[1]!).find((text) => text.startsWith(start))
  if (!found) throw new Error(`the README has no block that starts with ${start}`)
  return found.trim()
}

/** A part of `guide/guide.blood`. */
export const blood = (name: string) => region(guide, name)
/** A part of `guide/blocking.blood`. */
export const blocking = (name: string) => region(blocks, name)
/** A part of `snippets/page.ts`. */
export const ts = (name: string) => region(page, name)
/** The two files of the README's "Install". */
export const manifest = block("Package {")
export const main = block("namespace app")

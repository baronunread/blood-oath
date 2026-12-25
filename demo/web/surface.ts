// Blood lays out the page and paints it. The browser owns the semantic tree and form controls,
// including selection, focus, validation, password managers and the authenticator link.
// @ts-expect-error The pinned JS host is prepared at build time.
import { start } from "./.blood-ui/host.js"

type Kind = "title" | "heading" | "note" | "body" | "code" | "error" | "line"
  | "mail" | "record" | "fresh" | "panel" | "end"
  | "button" | "primary" | "tab" | "selected" | "field" | "image"
type Part = { kind: Kind; text: string; slot: number }
type Surface = {
  handle: bigint
  exports: {
    memory: WebAssembly.Memory
    screen_height(handle: bigint): number
    blood_alloc(size: number, alignment: number): number
    blood_free(address: number, size: number): void
    show_screen(handle: bigint, address: number, size: number): boolean
  }
}
type Control = { value: string; rect: Float32Array }

/** How wide the letters from space to `~` are in each face, in thousandths of the size. */
const measure = async () => {
  const faces = ['400 100px "Geist Variable"', '500 100px "Geist Variable"', '600 100px "Geist Variable"', '400 100px "Geist Mono Variable"']
  await Promise.all(faces.map((face) => document.fonts.load(face).catch(() => [])))
  const ink = document.createElement("canvas").getContext("2d")!
  return faces.map((face) => {
    ink.font = `${face}, ${face.includes("Mono") ? "monospace" : "system-ui, sans-serif"}`
    return Array.from({ length: 95 }, (_, i) => Math.ceil(ink.measureText(String.fromCharCode(32 + i)).width * 10))
  })
}

// The same forms work without WebAssembly. Keep values out of the paint data and pass slot
// numbers instead of selectors so repeated controls and user-supplied names cannot collide.
const parts = (root: Element, slots: (HTMLElement | SVGElement)[]) => {
  const list: Part[] = []
  const add = (kind: Kind, text = "", slot = 0) => list.push({ kind, text, slot })
  const visit = (node: Node) => {
    if (node instanceof Text) {
      if (node.data.trim()) add("body", node.data.trim())
      return
    }
    if (!(node instanceof HTMLElement || node instanceof SVGElement) || node.hasAttribute("hidden")) return
    if (node.matches(".panel:empty")) return
    if (node.matches("dd:first-of-type") && node.nextElementSibling?.textContent === node.textContent) return
    const text = node.textContent?.trim() ?? ""
    if (node.matches("input,select,svg")) {
      add(node.matches("svg") ? "image" : "field", "", slots.push(node))
    } else if (node.matches("button,summary,a")) {
      if (node.id === "bye") add("line")
      const selected = node.getAttribute("aria-selected")
      const kind = selected !== null ? selected === "true" ? "selected" : "tab"
        : node.matches(".m,.go:not(.used .go)") ? "primary" : "button"
      const prefix = node.matches("summary") ? node.parentElement?.hasAttribute("open") ? "− " : "+ " : ""
      add(kind, prefix + text, slots.push(node))
    } else if (node.matches("h2,h3,label,small,dt,dd,li,code,p:not(:has(a))")) {
      if (!text) return
      const kind = node.matches("h2") ? "title" : node.matches("h3,dt") ? "heading"
        : node.matches("code,li,dd") ? "code" : node.matches(".bad") ? "error"
        : node.matches("small,.hint,.sub,.to,.empty,.letter p") ? "note" : "body"
      const prefix = node.matches("dd") ? node.matches("dd + dd") ? "Stored: " : "Yours: " : ""
      add(kind, prefix + text)
    } else {
      // Keep each animated region keyed independently of its position in the card.
      const group = node.matches(".letter") ? "mail" : node.matches(".panel") ? "panel"
        : node.matches(".rows > div") ? node.classList.contains("new") ? "fresh" : "record" : null
      if (group) add(group, node.id || (group === "mail" ? "mail-" : "row-") + node.getAttribute("data-id"))
      if (node.matches(".letter,.item,.tabs,.panel,#again") && list.at(-1)?.kind !== "line") add("line")
      for (const child of node.childNodes) {
        if (node instanceof HTMLDetailsElement && !node.open && child !== node.firstElementChild) continue
        visit(child)
      }
      if (group) add("end")
    }
  }
  visit(root)
  return list
}

export const mount = async () => {
  const forms = document.getElementById("forms")!
  const stage = document.getElementById("stage")!
  const surface = document.getElementById("surface")!
  const faces = await measure()
  const scheme = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!
  const system = matchMedia("(prefers-color-scheme: dark)")
  const reduced = matchMedia("(prefers-reduced-motion: reduce)")
  let keyboard = false
  forms.addEventListener("keydown", () => { keyboard = true }, true)
  document.addEventListener("pointerdown", () => { keyboard = false }, true)
  let slots: (HTMLElement | SVGElement)[] = []
  let failed = false
  const onFailure = (error: unknown) => {
    failed = true
    stage.removeAttribute("aria-busy")
    stage.classList.remove("ready")
    for (const node of forms.querySelectorAll("[style]")) node.removeAttribute("style")
    console.error("Blood UI stopped", error)
  }
  const onFrame = (frame: { controls: Control[] }, ui: Surface) => {
    if (failed) return
    const height = Math.ceil(ui.exports.screen_height(ui.handle))
    if (!height) return
    const resized = surface.clientHeight !== height
    surface.style.height = height + "px"
    for (const { value, rect: [x, y, w, h] } of frame.controls) {
      const node = slots[Number(value) - 1]
      if (!node) continue
      Object.assign(node.style, { left: x + "px", top: y + "px", width: w + "px", height: h + "px" })
    }
    // A resize schedules another frame. Wait for it before exposing the canvas and inputs.
    if (resized || stage.classList.contains("ready")) return
    const account = forms.querySelector("#in:not([hidden])")
    const populated = account
      ? account.querySelector(".panel:not([hidden]) > *")
      : forms.querySelector("#out:not([hidden]), #link:not([hidden]), #second:not([hidden])")
    if (!populated && !forms.querySelector("#say")?.textContent) return
    stage.classList.add("ready")
    stage.removeAttribute("aria-busy")
  }
  const host: { ui: Surface; send(): void } = await start({ onFrame, onFailure })
  const paint = () => {
    slots = []
    const screen = {
      motion: stage.classList.contains("ready") && !reduced.matches && !keyboard,
      view: forms.querySelector("#in:not([hidden]), #out:not([hidden]), #link:not([hidden]), #second:not([hidden])")?.id ?? "",
      faces, dark: scheme.content === "light dark" ? system.matches : scheme.content === "dark",
      account: parts(forms.querySelector(".two > section")!, slots),
      inbox: parts(forms.querySelector(".two > section + section")!, slots),
      stored: parts(forms.querySelector(".led")!, slots),
    }
    const { exports: wasm, handle } = host.ui
    const bytes = new TextEncoder().encode(JSON.stringify(screen))
    const at = wasm.blood_alloc(bytes.length, 16) >>> 0
    new Uint8Array(wasm.memory.buffer, at, bytes.length).set(bytes)
    const taken = wasm.show_screen(handle, at, bytes.length)
    wasm.blood_free(at, bytes.length)
    if (!taken) throw new Error("Invalid demo screen")
    host.send()
  }
  const show = () => {
    if (failed) return
    try { paint() } catch (error) { onFailure(error) }
  }
  show()
  const changes = new MutationObserver(show)
  changes.observe(forms, { subtree: true, childList: true, characterData: true,
    attributeFilter: ["hidden", "class", "open", "aria-selected"] })
  changes.observe(scheme, { attributeFilter: ["content"] })
  system.addEventListener("change", show)
  reduced.addEventListener("change", show)
}

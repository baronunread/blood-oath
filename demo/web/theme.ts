// Light or dark. The page follows the system until somebody clicks, and again once their choice is
// what the system has. Runs before the page is drawn, so it never flashes.
const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')!
const system = matchMedia("(prefers-color-scheme: dark)")
const show = (chosen: string | null) => { meta.content = chosen ?? "light dark" }

try { show(localStorage.getItem("color-scheme")) } catch {}
addEventListener("storage", (event) => { if (event.key === "color-scheme") show(event.newValue) })
addEventListener("DOMContentLoaded", () => {
  document.getElementById("theme")!.addEventListener("click", () => {
    const now = meta.content === "light dark" ? (system.matches ? "dark" : "light") : meta.content
    const next = now === "dark" ? "light" : "dark"
    const chosen = next === (system.matches ? "dark" : "light") ? null : next
    show(chosen)
    // A browser that keeps nothing still switches this page.
    try { if (chosen) localStorage.setItem("color-scheme", chosen); else localStorage.removeItem("color-scheme") } catch {}
  })
})
export {}

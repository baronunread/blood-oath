// The letters the server would have sent, as paper with a wax seal.
import type { Letter } from "./demo.ts"
import { nameOf } from "./people.ts"
import { at, make } from "./ui.ts"

export type Purpose = "confirm" | "reset" | "new-email" | "accept-invitation" | "other"

/** Where a link leads, whatever address it was written for. */
export const readLink = (link: string) => {
  const url = new URL(link, location.origin)
  const parts = new URLSearchParams(url.hash.slice(1))
  const page = url.pathname.slice(1)
  const purpose: Purpose = page === "confirm" || page === "reset" || page === "new-email" || page === "accept-invitation" ? page : "other"
  return { purpose, token: parts.get("token"), id: parts.get("id") }
}

const labels: Record<Purpose, string> = {
  "confirm": "Confirm and sign in",
  "reset": "Choose a new password",
  "new-email": "Use this address",
  "accept-invitation": "See the invitation",
  "other": "",
}

/** The text without the line that is the link: the button stands for it. */
const paragraphs = (letter: Letter) =>
  letter.text.split("\n").filter((line) => line.trim() !== letter.link).join("\n").split(/\n{2,}/).map((part) => part.trim()).filter(Boolean)

const draw = (letter: Letter, open: (letter: Letter) => void) => {
  const paper = make("article", { class: "letter", "data-id": String(letter.id) })
  paper.style.setProperty("--tilt", letter.id % 2 ? "-.7deg" : ".5deg")
  const seal = at<HTMLTemplateElement>("seal").content.firstElementChild!.cloneNode(true)
  paper.append(seal, make("p", { class: "to" }, `to ${nameOf(letter.to)}`), make("h3", {}, letter.subject))
  paper.append(...paragraphs(letter).map((text) => make("p", {}, text)))
  const label = letter.link === null ? "" : labels[readLink(letter.link).purpose]
  if (label) {
    const go = make("button", { type: "button", class: "go" }, label, make("span", { class: "quiet" }))
    go.addEventListener("click", () => open(letter))
    paper.append(go)
  }
  return paper
}

export const drawLetters = (
  letters: ReadonlyArray<Letter>,
  { used, several, open }: { used: ReadonlyArray<number>; several: boolean; open: (letter: Letter) => void },
) => {
  const box = at("letters")
  const shown = new Map([...box.querySelectorAll<HTMLElement>(".letter")].map((paper) => [Number(paper.dataset.id), paper]))
  for (const [id, paper] of shown) if (!letters.some((letter) => letter.id === id)) paper.remove()
  // A letter that is on the page stays where it is, so only a new one falls in.
  for (const letter of [...letters].reverse()) if (!shown.has(letter.id)) box.prepend(draw(letter, open))
  box.querySelector(".empty")?.remove()
  if (letters.length === 0) box.append(make("p", { class: "empty" }, "None yet. Sign up and one arrives."))
  for (const paper of box.querySelectorAll<HTMLElement>(".letter")) {
    const spent = used.includes(Number(paper.dataset.id))
    paper.classList.toggle("used", spent)
    paper.querySelector<HTMLElement>(".to")!.hidden = !several
    const note = paper.querySelector(".go .quiet")
    if (note) note.textContent = spent ? " (used)" : ""
  }
}

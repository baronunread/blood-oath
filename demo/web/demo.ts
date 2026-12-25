// The demo's own three routes, beside those of the library.

export type Letter = {
  readonly id: number
  readonly to: string
  readonly subject: string
  readonly text: string
  readonly link: string | null
  readonly at: number
}
export type Kept = { readonly what: string; readonly value: string }
export type Mine = {
  readonly wipeAt: number
  readonly addresses: ReadonlyArray<string>
  /** The newest first. */
  readonly letters: ReadonlyArray<Letter>
  readonly kept: ReadonlyArray<Kept>
}

export class Refused extends Error {
  constructor(readonly status: number) {
    super(`the server answered ${status}`)
  }
}

const post = async (path: string) => {
  const reply = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
  if (!reply.ok) throw new Refused(reply.status)
  return reply
}

/** One more made-up address for this browser. */
export const invent = async () => (await (await post("/demo/address")).json() as { address: string }).address

export const mine = async () => {
  const reply = await fetch("/demo/mine", { cache: "no-store" })
  if (!reply.ok) throw new Refused(reply.status)
  return await reply.json() as Mine
}

export const wipe = async () => { await post("/demo/wipe") }

export const explainDemo = (error: unknown) => {
  if (!(error instanceof Refused)) return "Can't reach the server. Try again."
  if (error.status === 429) return "No more made-up people for now. “Delete my data” starts over."
  if (error.status === 503) return "The demo is full right now. Try again tomorrow."
  return "Something went wrong on the server."
}

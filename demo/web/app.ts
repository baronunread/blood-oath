// The public demo. The server makes up this browser's addresses, keeps its letters for the page to
// show, and forgets everything each night. Text from the server only ever goes into `textContent`.
import { Auth, Browser, type Kind, type State } from "blood-oath"
import { Passkeys } from "blood-oath/passkeys"
import { Effect, Fiber, Redacted, Stream } from "effect"
import * as demo from "./demo.ts"
import { drawKept, forgetKept } from "./kept.ts"
import { drawLetters, readLink } from "./letters.ts"
import { asPasskey, auth, call, must, onSecondStepRequired, passkeys, runtime } from "./oath.ts"
import { setUpPanels } from "./panels.ts"
import { empty, forgetAll, load, makePassword, nameOf, type Person, save } from "./people.ts"
import { mount } from "./surface.ts"
import { at, explain, say } from "./ui.ts"

// Keep the native forms available if the renderer fails or its download stalls.
const revealForms = () => at("stage").removeAttribute("aria-busy")
setTimeout(revealForms, 8000)
void mount().catch((error) => {
  revealForms()
  console.error("Could not start Blood UI", error)
})

let saved = load()
let mine: demo.Mine | undefined
let state: State | undefined

/** A mailed link that waits for the person: for a password, or for them to sign in. */
type Step = {
  readonly purpose: "confirm" | "reset" | "new-email"
  readonly token: string
  readonly address: string | undefined
  readonly letter: number | undefined
  /** The user who was asked already. */
  triedBy?: string
  /** The password of this tab was not the one of this letter. */
  wrong?: boolean
}
let step: Step | undefined
/** An invitation whose letter was opened, until the invited person is signed in. */
let invited: { readonly id: string; readonly address: string | undefined } | undefined
/** The kinds of the second step that is open. */
let second: ReadonlyArray<string> | undefined

const signedIn = () => state?._tag === "SignedIn" ? state.current : undefined
const hasAccount = (address: string) => mine?.kept.some((row) => row.what === "address" && row.value === address) ?? false
const personAt = (address: string | undefined) => saved.people.find((person) => person.address === address)
const chosen = () => personAt(saved.who) ?? saved.people[0]
const store = () => save(saved)

const focus = (id: string) => at(id).focus()
const focusLetter = () => document.querySelector<HTMLElement>("#letters .letter .go")?.focus()
const value = (id: string) => at<HTMLInputElement>(id).value

// One thing at a time, so that an older answer never undoes a newer one.
let queue: Promise<unknown> = Promise.resolve()
const queued = <A>(work: () => Promise<A>) => {
  const next = queue.then(work)
  queue = next.catch(() => {})
  return next
}

/** Does it in turn, then shows what changed. */
const run = (work: () => Promise<void>) =>
  queued(async () => {
    try {
      await work()
    } catch (error) {
      say(demo.explainDemo(error), true)
    }
    await refresh().catch((error) => say(demo.explainDemo(error), true))
    await panels.refresh()
  })

// A second press of a button whose work still runs does nothing.
const pressed = new Set<Element>()
let clicked: Element | undefined
document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest("button")
  if (button && pressed.has(button)) {
    event.preventDefault()
    event.stopImmediatePropagation()
    return
  }
  clicked = button ?? undefined
  // A form is sent before this runs.
  setTimeout(() => { clicked = undefined })
}, true)

/** What a person asked for. */
const act = (work: () => Promise<void>) => {
  const from = clicked
  if (from) pressed.add(from)
  void run(work).finally(() => { if (from) pressed.delete(from) })
}

const addPerson = async (): Promise<Person | undefined> => {
  try {
    const person = { address: await demo.invent(), password: makePassword() }
    saved.people.push(person)
    store()
    return person
  } catch (error) {
    say(demo.explainDemo(error), true)
    return undefined
  }
}

/** Everything of the people here goes. The server has forgotten them, or is about to. */
const startOver = async () => {
  forgetAll()
  saved = empty()
  step = invited = second = undefined
  if (location.pathname !== "/") history.replaceState(null, "", "/")
  panels.close()
  forgetKept()
  // The server knows no session of ours anymore, so ask it who is signed in.
  await auth((api) => api.refresh)
  await sync()
}

/** Reads the letters and the ledger again, and drops the people the server no longer knows. */
const refresh = async () => {
  let found = await demo.mine()
  let news = ""
  const known = saved.people.filter((person) => found.addresses.includes(person.address))
  if (saved.people.length > 0 && known.length === 0) {
    const overnight = mine !== undefined && Date.now() >= mine.wipeAt
    news = overnight ? "The demo was reset." : "Your data was deleted."
    await startOver()
  } else {
    saved.people = known
  }
  // Addresses this browser got in another tab. Their passwords are in that tab.
  for (const address of found.addresses) {
    if (personAt(address)) continue
    const theirs = found.kept.some((row) => row.what === "address" && row.value === address)
      || found.letters.some((letter) => letter.to === address)
    saved.people.push({ address, password: theirs ? null : makePassword() })
  }
  if (saved.people.length === 0 && await addPerson()) found = await demo.mine()
  mine = found
  store()
  render()
  tick()
  // Said once the page shows the new person.
  if (news) say(news)
}

const switcher = () => {
  const select = at<HTMLSelectElement>("person")
  at("who").hidden = saved.people.length < 2 || view() === "link" || view() === "second"
  const wanted = saved.people.map((person) => person.address)
  if ([...select.options].map((option) => option.value).join() !== wanted.join()) {
    select.replaceChildren(...wanted.map((address) => new window.Option(nameOf(address), address)))
  }
  select.value = chosen()?.address ?? ""
}

const view = () => {
  if (step && step.purpose !== "new-email") return "link"
  if (second) return "second"
  if (signedIn()) return step ? "link" : "in"
  return state?._tag === "SignedOut" && chosen() ? "out" : ""
}

/** Suggestions for a password this tab doesn't know, one for each address. */
const suggestions = new Map<string, string>()
let filled = ""

const signedOutForm = () => {
  const person = chosen()
  if (!person) return
  const account = hasAccount(person.address)
  let password = person.password ?? ""
  if (person.password === null && !account) {
    password = suggestions.get(person.address) ?? makePassword()
    suggestions.set(person.address, password)
  }
  at("out-title").textContent = at("up").textContent = account ? "Sign in" : "Sign up"
  at("out-sub").textContent = account && person.password === null
    ? "This tab doesn't know the password. Ask for a new one, or use a passkey."
    : "We made these up for you."
  at("more").hidden = !account
  // Filled once, so that a change by hand stays.
  const now = `${person.address} ${password} ${account}`
  if (now === filled) return
  filled = now
  at<HTMLInputElement>("address").value = person.address
  const input = at<HTMLInputElement>("password")
  input.value = password
  input.autocomplete = (account ? "current-password webauthn" : "new-password") as AutoFill
}

const titles = {
  "confirm": ["Confirm your address", "Confirm and sign in"],
  "reset": ["Choose a new password", "Save"],
  "new-email": ["Your new address", "Use this address"],
} as const

/** Fills the form of a link that waits. */
const linkForm = (shown: Step) => {
  const [title, go] = titles[shown.purpose]
  const known = personAt(shown.address)?.password
  at("link-title").textContent = title
  at("link-go").textContent = go
  at("link-sub").textContent = shown.address ? `For ${shown.address}` : ""
  at("link-field").hidden = shown.purpose === "new-email" || shown.purpose === "confirm" && !!known && !shown.wrong
  at("link-label").textContent = shown.purpose === "reset" ? "New password" : "The password you chose"
  const input = at<HTMLInputElement>("link-password")
  input.required = !at("link-field").hidden
  input.autocomplete = shown.purpose === "reset" ? "new-password" : "current-password"
}

/** Waits for the person with a link. */
const ask = (next: Step) => {
  step = next
  at<HTMLInputElement>("link-password").value = next.purpose === "reset" ? makePassword() : ""
  // A field is asked for when the password is not known, or was wrong.
  render()
  if (view() === "link") focus(at("link-field").hidden ? "link-go" : "link-password")
}

const closeStep = () => {
  step = undefined
  if (location.pathname !== "/") history.replaceState(null, "", "/")
  render()
}

const render = () => {
  const now = view()
  const current = signedIn()
  if (current && personAt(current.user.email)) saved.who = current.user.email
  for (const id of ["out", "link", "second", "in"]) at(id).hidden = id !== now
  switcher()
  if (now === "out") signedOutForm()
  if (now === "link" && step) linkForm(step)
  if (current) at("hi").textContent = `Hello, ${nameOf(current.user.email)}`
  if (mine) {
    drawLetters(mine.letters, { used: saved.used, several: saved.people.length > 1, open: openLetter })
    drawKept(mine.kept, (address) => personAt(address)?.password ?? null)
  }
  offering(now === "out" && (mine?.kept.some((row) => row.what === "passkey") ?? false))
}

// Passkeys in the autofill of the fields, for as long as the sign-in form is shown.
let offer: Fiber.Fiber<void> | undefined
const interrupt = (fiber: Fiber.Fiber<void>) => void runtime.runPromise(Fiber.interrupt(fiber))
const offering = (on: boolean) => {
  if (!on) {
    const old = offer
    offer = undefined
    // The offer may be what signed in. It gets a moment to say so.
    if (old) setTimeout(() => interrupt(old), signedIn() ? 2000 : 0)
    return
  }
  offer ??= runtime.runFork(Passkeys.use((api) => api.signInFromAutofill).pipe(
    Effect.matchEffect({
      onSuccess: () => Effect.sync(() => {
        say("Signed in.")
        void sync().then(() => focus("hi"))
      }),
      // Nobody asked for the offer. A browser that ends it, or can't make it, is no news.
      onFailure: (error) => error._tag === "PasskeyCancelled" || error._tag === "PasskeyUnavailable"
        ? Effect.never
        : Effect.sync(() => {
          say(explain(error), true)
          // The server used the options up, so ask for new ones.
          offer = undefined
          render()
        }),
    }),
  ))
}
/** After a dialog of passkeys, which ends the offer. */
const offerAgain = () => {
  const old = offer
  offer = undefined
  if (old) interrupt(old)
  render()
}

const onState = (next: State) => {
  const before = signedIn()?.user.id
  const inside = at("in").contains(document.activeElement)
  state = next
  const current = signedIn()
  const changed = current?.user.id !== before
  if (changed) {
    panels.close()
    if (current) {
      second = undefined
      // A letter of sign-up or reset says nothing about somebody who is signed in by other means.
      if (step && step.purpose !== "new-email" && step.address === current.user.email) closeStep()
    }
  }
  if (next._tag === "Unknown") say("Can't reach the server.", true)
  render()
  if (!changed) return
  if (current) {
    panels.open()
    if (invited && (invited.address === undefined || invited.address === current.user.email)) {
      panels.invitation(invited.id)
      invited = undefined
    }
    if (step?.purpose === "new-email" && step.triedBy !== current.user.id) {
      step.triedBy = current.user.id
      void run(takeAddress)
    }
  } else if (inside) {
    focus("up")
  }
  // Another tab may have done it, and then the ledger is old.
  void queued(refresh).catch(() => {})
}

/** Catches up with the client now, without waiting for its stream. */
const sync = async () => {
  const now = await auth((api) => api.state)
  if (now.ok) onState(now.value)
}

const signOutUnless = async (address: string | undefined) => {
  const current = signedIn()
  if (!current || current.user.email === address) return
  must(await auth((api) => api.signOut))
  await sync()
}

const spend = (letter: number | undefined) => {
  if (letter !== undefined && !saved.used.includes(letter)) saved.used.push(letter)
  store()
}

const welcome = async (email: string, words: string) => {
  saved.who = email
  store()
  await sync()
  say(words)
  focus("hi")
}

const confirm = async (token: string, address: string | undefined, letter: number | undefined, typed?: string) => {
  const person = personAt(address)
  const password = typed || person?.password
  if (!password) return ask({ purpose: "confirm", token, address, letter })
  // A used link is only asked about, so nobody has to sign out for it.
  if (letter === undefined || !saved.used.includes(letter)) await signOutUnless(address)
  const done = await auth((api) => api.signUp.confirm({ token: Redacted.make(token), password: Redacted.make(password) }))
  if (!done.ok) {
    say(explain(done.error), true)
    if (done.error._tag === "InvalidToken") {
      spend(letter)
      closeStep()
    } else if (done.error._tag === "InvalidCredentials") {
      // Such as an older letter, from before the password was changed by hand. Ask for that one.
      ask({ purpose: "confirm", token, address, letter, wrong: true })
    }
    return
  }
  spend(letter)
  if (person) person.password = password
  closeStep()
  await welcome(done.value.user.email, "Welcome.")
}

const reset = async (token: string, address: string | undefined, letter: number | undefined, password: string) => {
  const done = await auth((api) => api.password.reset({ token: Redacted.make(token), password: Redacted.make(password) }))
  if (!done.ok) {
    say(explain(done.error), true)
    if (done.error._tag === "InvalidToken") {
      spend(letter)
      closeStep()
    }
    return
  }
  spend(letter)
  const person = personAt(address)
  if (person) {
    person.password = password
    saved.who = person.address
  }
  store()
  await sync()
  closeStep()
  say("Saved. Sign in with your new password.")
  focus("up")
}

/** The account moved from one of this browser's addresses to another, so the two swap. */
const swap = (from: string, to: string) => {
  const account = personAt(from)
  const free = personAt(to)
  if (account) account.address = to
  if (free) {
    free.address = from
    free.password = makePassword()
  }
  saved.who = to
  delete saved.moving[to]
  store()
}

/** Takes the new address with the link that waits, signed in as the one who asked. */
const takeAddress = async () => {
  const current = signedIn()
  if (!step || step.purpose !== "new-email") return
  const { token, letter } = step
  const done = await auth((api) => api.email.confirm({ token: Redacted.make(token) }))
  if (!done.ok) {
    say(explain(done.error), true)
    if (done.error._tag === "Unauthorized") return void await auth((api) => api.refresh).then(sync)
    if (done.error._tag === "InvalidToken") spend(letter)
    return closeStep()
  }
  spend(letter)
  if (current) swap(current.user.email, done.value.user.email)
  closeStep()
  await welcome(done.value.user.email, "Your address was changed.")
}

const openLetter = (letter: demo.Letter) =>
  act(async () => {
    const { purpose, token, id } = readLink(letter.link!)
    const spent = saved.used.includes(letter.id)
    const current = signedIn()
    second = undefined
    if (purpose === "accept-invitation" && id) {
      if (current?.user.email === letter.to) {
        closeStep()
        panels.invitation(id)
        return focus("tab-orgs")
      }
      await signOutUnless(letter.to)
      saved.who = letter.to
      invited = { id, address: letter.to }
      store()
      closeStep()
      say(hasAccount(letter.to) ? `Sign in as ${nameOf(letter.to)} to see the invitation.` : `Sign up as ${nameOf(letter.to)} first, then accept.`)
      return focus("up")
    }
    if (!token) return
    if (purpose === "confirm") return confirm(token, letter.to, letter.id)
    if (purpose === "reset") {
      // The server is asked about a used link, and refuses it whatever the password.
      if (spent) return reset(token, letter.to, letter.id, makePassword())
      return ask({ purpose, token, address: letter.to, letter: letter.id })
    }
    if (purpose !== "new-email") return
    const from = saved.moving[letter.to]
    step = { purpose, token, address: letter.to, letter: letter.id, ...(current && { triedBy: current.user.id }) }
    if (current && (spent || from === undefined || current.user.email === from)) return takeAddress()
    await signOutUnless(from)
    if (from) saved.who = from
    store()
    render()
    say("Sign in to use the new address.")
    focus("up")
  })

const panels = setUpPanels({
  act,
  person: () => {
    const email = signedIn()?.user.email ?? ""
    return personAt(email) ?? { address: email, password: null }
  },
  others: () =>
    saved.people.filter((person) => person.address !== signedIn()?.user.email)
      .map((person) => ({ ...person, account: hasAccount(person.address) })),
  addPerson,
  save: store,
  moving: (from, to) => {
    saved.moving[to] = from
    store()
  },
  answered: (invitation) => {
    for (const letter of mine?.letters ?? []) {
      if (letter.link && readLink(letter.link).id === invitation) spend(letter.id)
    }
    render()
  },
})

/** After a right password for somebody with a second step. */
const askSecond = (kinds: ReadonlyArray<string>) => {
  second = kinds
  const typed = ([["code", "Code from your app"], ["recovery", "Recovery code"]] as const).filter(([kind]) => kinds.includes(kind))
  at("second-kind").replaceChildren(...typed.map(([kind, label]) => new window.Option(label, kind)))
  at<HTMLInputElement>("second-answer").value = ""
  at<HTMLInputElement>("second-answer").required = typed.length > 0
  at("second-typed").hidden = at("second-go").hidden = typed.length === 0
  at("second-passkey").hidden = !kinds.includes("passkey")
  render()
  focus(typed.length ? "second-answer" : "second-passkey")
}

const onSubmit = (id: string, work: () => Promise<void>) =>
  at(id).addEventListener("submit", (event) => {
    event.preventDefault()
    act(work)
  })
const onClick = (id: string, work: () => Promise<void>) => at(id).addEventListener("click", () => act(work))

onSubmit("out", async () => {
  const person = chosen()
  if (!person) return
  const password = value("password")
  const email = person.address
  // Remembered once the server takes it, so that a slip of the hand doesn't lose the one that works.
  const remember = () => {
    person.password = password
    store()
  }
  if (hasAccount(email)) {
    const done = must(await auth((api) => api.signIn.email({ email, password: Redacted.make(password) })))
    if (!done) return
    remember()
    if (done.value._tag === "SecondStep") {
      say("Enter your code.")
      return askSecond(done.value.kinds)
    }
    return welcome(email, "Welcome back.")
  }
  if (!must(await auth((api) => api.signUp.email({ email, password: Redacted.make(password) })))) return
  remember()
  await refresh()
  say("Open the email in your inbox and choose Confirm and sign in.")
  focusLetter()
})

onClick("forgot", async () => {
  const person = chosen()
  if (!person || !must(await auth((api) => api.password.forgot({ email: person.address })))) return
  await refresh()
  say("Check your inbox.")
  focusLetter()
})

onClick("use-passkey", async () => {
  const done = asPasskey(await passkeys((api) => api.signIn))
  offerAgain()
  if (must(done) && done.ok) await welcome(done.value.user.email, "Signed in.")
})

onClick("else", async () => {
  await signOutUnless(undefined)
  const person = await addPerson()
  if (!person) return
  saved.who = person.address
  store()
  closeStep()
  say(`Meet ${nameOf(person.address)}.`)
  focus("up")
})

at("person").addEventListener("change", () => {
  const address = value("person")
  act(async () => {
    await signOutUnless(address)
    saved.who = address
    second = undefined
    store()
    closeStep()
    say(signedIn() ? "" : `Now you are ${nameOf(address)}.`)
    focus("person")
  })
})

onSubmit("link", async () => {
  if (!step) return
  const { purpose, token, address, letter } = step
  if (purpose === "confirm") return confirm(token, address, letter, at("link-field").hidden ? undefined : value("link-password"))
  if (purpose === "reset") return reset(token, address, letter, value("link-password"))
  return takeAddress()
})

onClick("link-cancel", async () => {
  closeStep()
  say("")
  if (view() === "out") focus("up")
})

const passed = async <A extends { readonly user: { readonly email: string } }>(done: { ok: true; value: A } | { ok: false; error: { _tag: string } }) => {
  if (done.ok) {
    second = undefined
    return welcome(done.value.user.email, "Signed in.")
  }
  must(done)
  // The step is over, so the only way on is to sign in again.
  if (done.error._tag === "InvalidState") {
    second = undefined
    render()
    focus("up")
  }
}

onSubmit("second", async () => {
  const kind = value("second-kind") as Kind
  const answer = Redacted.make(value("second-answer").trim())
  await passed(await auth((api) => api.secondStep.finish({ kind, answer })))
})
onClick("second-passkey", async () => passed(asPasskey(await passkeys((api) => api.finishSecondStep))))
onClick("second-cancel", async () => {
  second = undefined
  say("")
  render()
  focus("up")
})

// A risky call asks for the second step once more.
onSecondStepRequired(() => {
  at("again").hidden = false
  at("again-passkey").hidden = !mine?.kept.some((row) => row.what === "passkey")
  at<HTMLInputElement>("again-answer").value = ""
  focus("again-answer")
})
const again = (done: { ok: boolean }) => {
  if (!done.ok) return
  at("again").hidden = true
  say("Done. Now try again.")
  focus("hi")
}
onSubmit("again", async () => {
  const kind = value("again-kind") as Kind
  const done = await auth((api) => api.secondStep.again({ kind, answer: Redacted.make(value("again-answer").trim()) }))
  must(done)
  again(done)
})
onClick("again-passkey", async () => {
  const done = asPasskey(await passkeys((api) => api.secondStepAgain))
  must(done)
  again(done)
})

onClick("bye", async () => {
  if (!must(await auth((api) => api.signOut))) return
  await sync()
  say("Signed out. The session is gone from the server too.")
  focus("up")
})

onClick("now", async () => {
  await demo.wipe()
  await startOver()
  await refresh()
  say("Your data was deleted.")
  focus("up")
})

/** The wipe that was passed already, so the server is asked about it once. */
let asked = 0
const tick = () => {
  if (!mine) return
  const left = Math.max(0, mine.wipeAt - Date.now())
  const seconds = Math.floor(left / 1000)
  at("clock").textContent = [seconds / 3600, (seconds / 60) % 60, seconds % 60]
    .map((part) => String(Math.floor(part)).padStart(2, "0")).join(":")
  if (left > 0 || asked === mine.wipeAt) return
  asked = mine.wipeAt
  // The restart takes a moment, and a timer may be a little late.
  for (const after of [5_000, 60_000]) setTimeout(() => void run(async () => {}), after)
}

// The token of a mailed link leaves the address bar before anything else.
const link = await call(Browser.use((browser) => browser.takeLinkToken))
const path = location.pathname.slice(1)
const token = link.ok && link.value._tag === "Some" ? Redacted.value(link.value.value) : undefined
const invitation = path === "accept-invitation" ? new URLSearchParams(location.hash.slice(1)).get("id") : null
if (invitation) history.replaceState(null, "", "/")

await queued(refresh).catch((error) => say(demo.explainDemo(error), true))

const letterWith = (part: "token" | "id", wanted: string) => mine?.letters.find((letter) => letter.link && readLink(letter.link)[part] === wanted)
if (token && (path === "confirm" || path === "reset" || path === "new-email")) {
  const letter = letterWith("token", token)
  if (letter) saved.who = letter.to
  ask({ purpose: path, token, address: letter?.to, letter: letter?.id })
  if (path === "new-email") say("Sign in to use the new address.")
}
if (invitation) {
  const to = letterWith("id", invitation)?.to
  if (to) saved.who = to
  invited = { id: invitation, address: to }
}

runtime.runFork(Auth.use((api) => Stream.runForEach(api.changes, (next) => Effect.sync(() => onState(next)))))

if (path === "second-step") {
  void run(async () => {
    const open = must(await auth((api) => api.secondStep.open()))
    if (open) askSecond(open.value.kinds)
  })
}

setInterval(tick, 1000)
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") void run(async () => {})
})

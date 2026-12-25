import { Auth, Browser, type Kind, SignIn, type State } from "blood-oath"
import { Effect, Layer, ManagedRuntime, Option, Redacted, Stream } from "effect"
import { type Failure, type Fields, layer, type Services, setUp } from "./features"

const runtime = ManagedRuntime.make(Layer.mergeAll(Auth.layer(), Browser.layer, layer))
const at = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const say = (text: string) => { at("said").textContent = text }

const explain = (error: Failure) => {
  switch (error._tag) {
    case "InvalidCredentials": return "Wrong e-mail or password."
    case "InvalidToken": return "This link is wrong, used or expired."
    case "WeakPassword": return "Use 8 to 128 characters."
    case "EmailTaken": return "This address already has an account."
    case "GithubNotConfigured": return "GitHub sign-in is not set up here."
    case "GithubEmailUnverified": return "GitHub has no verified address for this account."
    case "GithubEmailMismatch": return "That GitHub account has a different e-mail address than yours here."
    case "AccountTaken": return "That GitHub account, or yours here, is already linked to another."
    case "InvalidState": return "That sign-in was used, expired or started in another browser."
    case "InvalidAnswer": return "That code is wrong or already used."
    case "SecondStepRequired": return "Answer your second step again, then retry."
    case "FreshSignInRequired": return "Sign in again first."
    case "RateLimited": return `Too many attempts. Try again in ${error.retryAfterSeconds} seconds.`
    case "InvalidRequest": return "Check what you typed."
    case "NotAllowed": return "You are not allowed to do that."
    case "SlugTaken": return "That URL name is taken."
    case "AlreadyMember": return "That address is already a member."
    case "LastOwner": return "An organization needs an owner."
    case "InvitationNotFound": return "This invitation is not for you, or is used or expired."
    case "KeyNotFound": return "There is no such key, or you may not touch it."
    case "UnknownCode": return "That code is wrong, expired or decided already."
    default: return `That didn't work (${error._tag}).`
  }
}

const run = (effect: Effect.Effect<string, Failure, Services>) =>
  runtime.runPromise(Effect.match(effect, {
    onSuccess: say,
    onFailure: (error) => {
      if (error._tag === "SecondStepRequired") features.askAgain()
      say(explain(error))
    },
  }))

const onSubmit = (id: string, act: (fields: Fields) => Effect.Effect<string, Failure, Services>) =>
  at<HTMLFormElement>(id).addEventListener("submit", (event) => {
    event.preventDefault()
    const form = event.target as HTMLFormElement
    const data = new FormData(form)
    const text = (name: string) => String(data.get(name) ?? "")
    const button = (event.submitter as HTMLButtonElement | null)?.value ?? ""
    run(act({ text, secret: (name) => Redacted.make(text(name)), button }).pipe(Effect.tap(() => Effect.sync(() => form.reset()))))
  })
const features = setUp({ at, run, onSubmit })

// The open second step of a sign-in, and where to go after it.
let step: { readonly redirectTo: string | null } | undefined
const labels = [["code", "Code from your app"], ["recovery", "Recovery code"]] as const
const ask = (kinds: ReadonlyArray<string>, redirectTo: string | null) => {
  // A passkey needs more than a text field, so this page leaves it out.
  const options = labels.filter(([kind]) => kinds.includes(kind)).map(([kind, label]) => new window.Option(label, kind))
  if (options.length === 0) return "This page can't do your second step."
  at("second-step").querySelector("select")!.replaceChildren(...options)
  step = { redirectTo }
  if (latest) render(latest)
  return "Enter your code."
}
const closeStep = () => {
  step = undefined
  if (location.pathname === "/second-step") history.replaceState(null, "", "/")
  if (latest) render(latest)
}
onSubmit("sign-in", ({ text, secret }) =>
  Auth.use((auth) => auth.signIn.email({ email: text("email"), password: secret("password") })).pipe(
    Effect.map(SignIn.$match({ SignedIn: () => "Signed in.", SecondStep: ({ kinds }) => ask(kinds, null) })),
  ))
onSubmit("second-step", ({ text, secret }) =>
  Auth.use((auth) => auth.secondStep.finish({ kind: text("kind") as Kind, answer: secret("answer") })).pipe(
    Effect.tap(() =>
      Effect.sync(() => {
        const to = step?.redirectTo
        closeStep()
        if (to && to !== "/") location.assign(to)
      })
    ),
    // The step is over, so the only way on is to sign in again.
    Effect.tapError((error) => Effect.sync(() => { if (error._tag === "InvalidState") closeStep() })),
    Effect.as("Signed in."),
  ))
onSubmit("sign-up", ({ text, secret }) =>
  Auth.use((auth) => auth.signUp.email({ email: text("email"), password: secret("password"), ...(text("name") && { name: text("name") }) }))
    .pipe(Effect.as("Check your e-mail for a link.")))
onSubmit("forgot", ({ text }) =>
  Auth.use((auth) => auth.password.forgot({ email: text("email") })).pipe(Effect.as("If that address has an account, a link is on its way.")))
onSubmit("change", ({ secret }) =>
  Auth.use((auth) => auth.password.change({ currentPassword: secret("currentPassword"), newPassword: secret("newPassword") }))
    .pipe(Effect.as("Password changed. Your other sessions have ended.")))
at("sign-out").addEventListener("click", () => run(Auth.use((auth) => auth.signOut).pipe(Effect.as("Signed out."))))
at("end-others").addEventListener("click", () =>
  run(Auth.use((auth) => auth.sessions.revokeOthers).pipe(
    Effect.tap(() => Effect.promise(showSessions)),
    Effect.map((ended) => `Ended ${ended}.`),
  )))

at("github").addEventListener("click", () => run(Auth.use((auth) => auth.signIn.github({})).pipe(Effect.as("Going to GitHub."))))
at("add-github").addEventListener("click", () => run(Auth.use((auth) => auth.accounts.linkGithub({})).pipe(Effect.as("Going to GitHub."))))
// GitHub sign-in comes back here with an error when it fails.
const failed = new URLSearchParams(location.search).get("error")
if (failed) {
  say(explain({ _tag: failed }))
  history.replaceState(null, "", location.pathname + location.hash)
}

// The token of a mailed link is taken out of the address bar before anything else.
let link = await runtime.runPromise(Browser.use((browser) => browser.takeLinkToken))
const token = () => Option.getOrElse(link, () => Redacted.make(""))
const spend = () => {
  link = Option.none()
  history.replaceState(null, "", "/")
  if (latest) render(latest)
}
onSubmit("confirm", ({ secret }) =>
  Auth.use((auth) => auth.signUp.confirm({ token: token(), password: secret("password") })).pipe(
    Effect.tap(() => Effect.sync(spend)), Effect.as("Welcome.")))
onSubmit("reset", ({ secret }) =>
  Auth.use((auth) => auth.password.reset({ token: token(), password: secret("password") })).pipe(
    Effect.tap(() => Effect.sync(spend)), Effect.as("Saved. Sign in with your new password.")))

const showSessions = () =>
  runtime.runPromise(Auth.use((auth) => Effect.all([auth.sessions.list, auth.state])).pipe(
    Effect.map(([sessions, state]) => {
      const mine = state._tag === "SignedIn" ? state.current.session.id : ""
      at("sessions").replaceChildren(...sessions.map((session) => {
        const item = document.createElement("li")
        item.textContent = `${session.userAgent ?? "Unknown browser"}${session.id === mine ? " (this one) " : " "}`
        const end = document.createElement("button")
        end.textContent = "End"
        end.addEventListener("click", () =>
          run(Auth.use((auth) => auth.sessions.revoke({ sessionId: session.id })).pipe(
            Effect.tap(() => Effect.sync(() => item.remove())), Effect.as("Ended."))))
        item.append(end)
        return item
      }))
    }),
    Effect.ignore,
  ))

let latest: State | undefined
const render = (state: State) => {
  latest = state
  features.show(state, (effect) => void runtime.runPromise(effect))
  const page = Option.isSome(link) && (location.pathname === "/confirm" || location.pathname === "/reset") ? location.pathname.slice(1) : ""
  at("confirm").hidden = page !== "confirm"
  at("reset").hidden = page !== "reset"
  at("second-step").hidden = page !== "" || step === undefined
  at("signed-out").hidden = page !== "" || step !== undefined || state._tag !== "SignedOut"
  at("signed-in").hidden = page !== "" || step !== undefined || state._tag !== "SignedIn"
  if (state._tag === "Unknown") say("Can't reach the server.")
  if (state._tag === "SignedOut" && at("said").textContent === "Loading") say("Not signed in.")
  if (state._tag !== "SignedIn") return
  if (at("said").textContent === "Loading") say("Signed in.")
  void fetch("/note").then((reply) => reply.text()).then((text) => { at("note").textContent = text })
  void showSessions()
}
runtime.runFork(Auth.use((auth) => Stream.runForEach(auth.changes, (state) => Effect.sync(() => render(state)))))
// GitHub sends a person with a second step here.
if (location.pathname === "/second-step") {
  run(Auth.use((auth) => auth.secondStep.open()).pipe(Effect.map(({ kinds, redirectTo }) => ask(kinds, redirectTo))))
}

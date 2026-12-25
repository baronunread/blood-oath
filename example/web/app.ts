import { Auth, Browser, type Kind, SignIn, type State } from "blood-oath"
import { Effect, Layer, ManagedRuntime, Option, Redacted, Stream } from "effect"

const runtime = ManagedRuntime.make(Layer.merge(Auth.layer(), Browser.layer))
const at = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E
const say = (text: string) => { at("said").textContent = text }

type Failure = { readonly _tag: string; readonly retryAfterSeconds?: number }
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
    case "SecondStepRequired": return "Sign in again, with your code."
    case "FreshSignInRequired": return "Sign in again first."
    case "RateLimited": return `Too many attempts. Try again in ${error.retryAfterSeconds} seconds.`
    default: return `That didn't work (${error._tag}).`
  }
}

const run = (effect: Effect.Effect<string, Failure, Auth | Browser>) =>
  runtime.runPromise(Effect.match(effect, { onSuccess: say, onFailure: (error) => say(explain(error)) }))

type Fields = { readonly text: (name: string) => string; readonly secret: (name: string) => Redacted.Redacted<string> }
const onSubmit = (id: string, act: (fields: Fields) => Effect.Effect<string, Failure, Auth | Browser>) =>
  at<HTMLFormElement>(id).addEventListener("submit", (event) => {
    event.preventDefault()
    const form = event.target as HTMLFormElement
    const data = new FormData(form)
    const text = (name: string) => String(data.get(name) ?? "")
    run(act({ text, secret: (name) => Redacted.make(text(name)) }).pipe(Effect.tap(() => Effect.sync(() => form.reset()))))
  })

// The open second step, and where to go after it. The example server has none yet, see `SecondStep.None`.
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

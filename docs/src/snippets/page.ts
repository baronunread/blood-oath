import { Auth, Browser } from "blood-oath"
import { Effect, Layer, ManagedRuntime, Option, Redacted, Stream } from "effect"

// #region runtime
const runtime = ManagedRuntime.make(Layer.merge(Auth.layer(), Browser.layer))
// #endregion

// #region sign-in
const signIn = (email: string, password: string) =>
  Auth.use((auth) => auth.signIn.email({ email, password: Redacted.make(password) })).pipe(
    Effect.as("Signed in."),
    Effect.catchTags({
      InvalidCredentials: () => Effect.succeed("Wrong e-mail or password."),
      RateLimited: ({ retryAfterSeconds }) => Effect.succeed(`Try again in ${retryAfterSeconds} seconds.`),
    }),
    Effect.catch(() => Effect.succeed("That didn't work. Try again.")),
  )
// #endregion

// #region sign-in-form
const form = document.querySelector<HTMLFormElement>("#sign-in")!
form.addEventListener("submit", async (event) => {
  event.preventDefault()
  const fields = new FormData(form)
  const message = await runtime.runPromise(signIn(String(fields.get("email")), String(fields.get("password"))))
  document.querySelector("#message")!.textContent = message
})
// #endregion

// #region sign-up
export const signUp = (email: string, password: string) =>
  Auth.use((auth) => auth.signUp.email({ email, password: Redacted.make(password) })).pipe(
    Effect.as("Check your e-mail for a link."),
    Effect.catchTag("WeakPassword", () => Effect.succeed("Use 8 to 128 characters.")),
  )
// #endregion

// #region confirm
// Do this first, when the page loads. It also takes the token out of the address bar.
const token = await runtime.runPromise(Browser.use((browser) => browser.takeLinkToken))

export const confirm = (password: string) =>
  Auth.use((auth) =>
    auth.signUp.confirm({
      token: Option.getOrElse(token, () => Redacted.make("")),
      password: Redacted.make(password),
    })
  ).pipe(
    Effect.as("Welcome."),
    Effect.catchTags({
      InvalidCredentials: () => Effect.succeed("That is not the password you chose when you signed up."),
      InvalidToken: () => Effect.succeed("This link is used or older than 30 minutes. Sign up again."),
    }),
  )
// #endregion

// #region forgot
export const forgot = (email: string) => Auth.use((auth) => auth.password.forgot({ email }))

export const reset = (password: string) =>
  Auth.use((auth) =>
    auth.password.reset({
      token: Option.getOrElse(token, () => Redacted.make("")),
      password: Redacted.make(password),
    })
  )
// #endregion

// #region changes
const show = (text: string) => { document.querySelector("#who")!.textContent = text }

runtime.runFork(Auth.use((auth) =>
  Stream.runForEach(auth.changes, (state) =>
    Effect.sync(() => {
      switch (state._tag) {
        case "Loading": return show("...")
        case "SignedIn": return show(state.current.user.email)
        case "SignedOut": return show("Not signed in")
        case "Unknown": return show("Can't reach the server")
      }
    }))
))
// #endregion

// #region save
export const saveNote = (text: string) =>
  fetch("/note", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text }),
  })
// #endregion

// #region github
export const withGithub = Auth.use((auth) => auth.signIn.github({ redirectTo: "/notes" }))

// When it fails, the person comes back to `/?error=EmailTaken`.
export const failure = new URLSearchParams(location.search).get("error")
// #endregion

// #region sessions
export const sessions = Effect.gen(function*() {
  const auth = yield* Auth
  const state = yield* auth.state
  const mine = state._tag === "SignedIn" ? state.current.session.id : undefined
  const all = yield* auth.sessions.list
  return all.map((session) => ({
    id: session.id,
    browser: session.userAgent ?? "Unknown browser",
    lastSeen: session.lastSeenAt,
    here: session.id === mine,
  }))
})

export const end = (sessionId: string) => Auth.use((auth) => auth.sessions.revoke({ sessionId }))
export const endOthers = Auth.use((auth) => auth.sessions.revokeOthers)
// #endregion

// #region password
export const changePassword = (currentPassword: string, newPassword: string) =>
  Auth.use((auth) =>
    auth.password.change({
      currentPassword: Redacted.make(currentPassword),
      newPassword: Redacted.make(newPassword),
    })
  ).pipe(
    Effect.as("Changed. Your other sessions have ended."),
    Effect.catchTag("FreshSignInRequired", () => Effect.succeed("Sign in again first.")),
  )
// #endregion

// #region accounts
export const waysIn = Auth.use((auth) => auth.accounts.list)
export const addGithub = Auth.use((auth) => auth.accounts.linkGithub({ redirectTo: "/settings" }))
export const removeGithub = Auth.use((auth) => auth.accounts.unlink({ provider: "github" })).pipe(
  Effect.catchTag("LastSignInMethod", () => Effect.succeed("Set a password first, or you could not come back.")),
)
// #endregion

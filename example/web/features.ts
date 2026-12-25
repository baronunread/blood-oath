// Two-factor, passkeys, organizations, API keys and device login, on the same page as the rest.
// Text from the server only ever goes into `textContent`.
import { Auth, type Browser, type Kind, type State } from "blood-oath"
import { DeviceLogin } from "blood-oath/device"
import { ApiKeys, type Key } from "blood-oath/keys"
import { Orgs } from "blood-oath/orgs"
import { Passkeys } from "blood-oath/passkeys"
import { TwoFactor } from "blood-oath/two-factor"
import { DateTime, type Duration, Effect, Layer, Redacted } from "effect"

/** `Passkeys` signs in, so it takes the `Auth` that the page follows. */
export const layer = Layer.mergeAll(TwoFactor.layer(), Passkeys.layer(), Orgs.layer(), ApiKeys.layer(), DeviceLogin.layer())
export type Services = Auth | Browser | TwoFactor | Passkeys | Orgs | ApiKeys | DeviceLogin

export type Failure = { readonly _tag: string; readonly retryAfterSeconds?: number }
export type Fields = {
  readonly text: (name: string) => string
  readonly secret: (name: string) => Redacted.Redacted<string>
  /** The `value` of the button that sent the form. */
  readonly button: string
}
/** What this file needs from the page around it. */
export type Page = {
  readonly at: <E extends HTMLElement = HTMLElement>(id: string) => E
  /** Runs it and says how it went. */
  readonly run: (effect: Effect.Effect<string, Failure, Services>) => Promise<void>
  /** The same for what may wait for as long as the page is open. What it answers ends it, after that long. */
  readonly fork: (effect: Effect.Effect<string, Failure, Services>) => (after: Duration.Input) => void
  readonly onSubmit: (id: string, act: (fields: Fields) => Effect.Effect<string, Failure, Services>) => void
}

/** The roles of the server. No route lists them, so the page has to know. */
const roles = ["owner", "admin", "member"]
/** What a key of this app may open. */
const permissions = ["hello:read"]

const element = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
  const made = document.createElement(tag)
  made.textContent = text
  return made
}

/** The core calls a refused passkey a wrong answer, as it does a wrong code. */
export const asPasskey = <A, E extends Failure, R>(answer: Effect.Effect<A, E, R>) =>
  Effect.mapError(answer, (error): Failure => error._tag === "InvalidAnswer" ? { _tag: "PasskeyRefused" } : error)

export const setUp = ({ at, run, fork, onSubmit }: Page) => {
  const list = (id: string, items: ReadonlyArray<HTMLLIElement>) => at(id).replaceChildren(...items)
  const row = (text: string, ...rest: ReadonlyArray<HTMLElement>) => {
    const item = element("li", `${text} `)
    item.append(...rest)
    return item
  }
  const button = (text: string, act: () => Effect.Effect<string, Failure, Services>) => {
    const made = element("button", text)
    made.type = "button"
    made.addEventListener("click", () => run(act()))
    return made
  }

  // The id in the link of an invitation letter.
  let linked = location.pathname === "/accept-invitation" ? new URLSearchParams(location.hash.slice(1)).get("id") : null
  let active: string | undefined
  let user: string | undefined

  // Firefox and Safari end what is still being read when the page is left. That is no news either.
  let leaving = false
  window.addEventListener("beforeunload", () => { leaving = true })
  window.addEventListener("pageshow", () => { leaving = false })

  /** One part of the page. Each read counts against the server's limit, so it is read on its own. */
  const part = <A>(read: Effect.Effect<A, Failure, Services>, draw: (found: A) => void) => {
    // Only the latest read is shown. An older one can arrive after it, or after signing out.
    let latest = 0
    return {
      forget: () => { latest++ },
      refresh: Effect.suspend(() => {
        const mine = ++latest
        return read.pipe(
          Effect.map((found) => { if (mine === latest) draw(found) }),
          // Signing out while reading is no news. Anything else is said, never swallowed.
          Effect.catch((error) => Effect.sync(() => {
            if (mine === latest && !leaving && error._tag !== "Unauthorized") at("said").textContent = `Couldn't read your settings (${error._tag}).`
          })),
        )
      }),
    }
  }

  const twoFactorPart = part(TwoFactor.use((twoFactor) => twoFactor.status), ({ onSince, recoveryCodesLeft }) => {
    at("two-factor-status").textContent = onSince === null
      ? "Off."
      : `On since ${DateTime.formatIso(onSince)}. ${recoveryCodesLeft} recovery codes left.`
    at("two-factor-start").hidden = onSince !== null
    at("two-factor-manage").hidden = onSince === null
  })

  const passkeysPart = part(
    Effect.gen(function*() {
      const passkeys = yield* Passkeys
      const auth = yield* Auth
      const mine = yield* passkeys.list
      const accounts = yield* auth.accounts.list
      return { mine, hasPassword: accounts.some((account) => account.provider === "password") }
    }),
    ({ mine, hasPassword }) => {
      // Somebody who only uses GitHub has no password to give.
      at("passkey-password").hidden = !hasPassword
      at("again-passkey").hidden = mine.length === 0
      list("passkeys", mine.map(({ id, name, createdAt, lastUsedAt, synced }) => {
        const called = element("input")
        called.value = name
        called.maxLength = 100
        called.setAttribute("aria-label", `New name of ${name}`)
        const used = lastUsedAt === null ? "never used" : `last used ${DateTime.formatIso(lastUsedAt)}`
        return row(
          `${name} (added ${DateTime.formatIso(createdAt)}, ${used}${synced ? ", synced" : ""})`,
          called,
          button("Rename", () =>
            Passkeys.use((passkeys) => passkeys.rename({ id, name: called.value })).pipe(
              Effect.tap(() => passkeysPart.refresh), Effect.as("Passkey renamed."))),
          button("Remove", () =>
            Passkeys.use((passkeys) => passkeys.remove({ id })).pipe(
              Effect.tap(() => passkeysPart.refresh), Effect.as("Passkey removed."))),
        )
      }))
    },
  )

  const accept = (invitation: string, name: string) =>
    Orgs.use((orgs) => orgs.invitations.accept({ invitation })).pipe(
      Effect.tap(() => Effect.sync(() => {
        if (invitation !== linked) return
        linked = null
        history.replaceState(null, "", "/")
      })),
      Effect.tap(() => organizationsPart.refresh),
      Effect.as(`You joined ${name}.`),
    )

  const organizationsPart = part(
    Effect.gen(function*() {
      const orgs = yield* Orgs
      const memberships = yield* orgs.list
      const chosen = yield* orgs.active.get
      const members = chosen ? yield* orgs.members.list({ organization: chosen.organization.id }) : []
      const received = yield* orgs.invitations.received
      // A link to somebody else's invitation, or a used one, is no reason to show nothing.
      const invitation = linked === null
        ? undefined
        : yield* orgs.invitations.get({ id: linked }).pipe(Effect.catchTag("InvitationNotFound", () => Effect.succeed(null)))
      return { memberships, chosen, members, received, invitation }
    }),
    ({ memberships, chosen, members, received, invitation }) => {
      active = chosen?.organization.id
      list("organizations", memberships.map(({ organization, role }) =>
        row(`${organization.name} (${role})`, organization.id === active
          ? element("strong", "Active")
          : button("Make active", () =>
            Orgs.use((orgs) => orgs.active.set({ organization: organization.id })).pipe(
              Effect.tap(() => organizationsAndKeys), Effect.as(`Active: ${organization.name}.`))))))
      at("active").hidden = chosen === null
      at("active-name").textContent = chosen?.organization.name ?? ""
      list("members", members.map((member) => {
        const organization = chosen!.organization.id
        const choice = element("select")
        choice.setAttribute("aria-label", `Role of ${member.email}`)
        choice.append(...roles.map((role) => new window.Option(role, role, false, role === member.role)))
        return row(
          `${member.email} (${member.role})`,
          choice,
          button("Change role", () =>
            Orgs.use((orgs) => orgs.members.changeRole({ organization, user: member.userId, role: choice.value })).pipe(
              Effect.tap(() => organizationsPart.refresh), Effect.as("Role changed."))),
          button("Remove", () =>
            Orgs.use((orgs) => orgs.members.remove({ organization, user: member.userId })).pipe(
              Effect.tap(() => organizationsPart.refresh), Effect.as("Member removed."))),
        )
      }))
      list("received", received.filter(({ id }) => id !== linked).map((one) =>
        row(`${one.inviterEmail} invites you to ${one.organization.name} as ${one.role}`,
          button("Accept", () => accept(one.id, one.organization.name)))))

      at("invitation").hidden = invitation === undefined
      if (invitation === null) {
        at("invitation").replaceChildren(element("p", "This invitation is not for you, or is used or expired."))
      } else if (invitation) {
        at("invitation").replaceChildren(
          element("p", `${invitation.inviterEmail} invites you to join ${invitation.organization.name} as ${invitation.role}.`),
          button("Accept the invitation", () => accept(invitation.id, invitation.organization.name)),
        )
      }
    },
  )

  const keyRows = (keys: ReadonlyArray<Key>) =>
    keys.map((key) =>
      row(`${key.name} (${key.start}…, ${key.permissions.join(" ")})`, button("Delete", () =>
        ApiKeys.use((api) => api.delete({ id: key.id, owner: key.owner })).pipe(
          Effect.tap(() => keysPart.refresh), Effect.as("Key deleted.")))))

  const keysPart = part(
    Effect.gen(function*() {
      const api = yield* ApiKeys
      const mine = yield* api.list()
      const theirs = active ? yield* api.list({ kind: "organization", id: active }) : []
      return { mine, theirs }
    }),
    ({ mine, theirs }) => {
      list("my-keys", keyRows(mine))
      list("organization-keys", keyRows(theirs))
    },
  )

  // Which keys to list depends on the active organization.
  const organizationsAndKeys = Effect.suspend(() => organizationsPart.refresh.pipe(Effect.andThen(keysPart.refresh)))
  const everything = Effect.suspend(() =>
    twoFactorPart.refresh.pipe(Effect.andThen(passkeysPart.refresh), Effect.andThen(organizationsAndKeys)))

  const showCodes = (codes: ReadonlyArray<Redacted.Redacted<string>>) => {
    list("recovery-codes", codes.map((code) => element("li", Redacted.value(code))))
    at("recovery").hidden = codes.length === 0
  }
  const showSecret = (secret: string, address: string) => {
    at("totp-secret").textContent = secret
    at("totp-address").textContent = address
    at("two-factor-secret").hidden = secret === ""
  }
  const showKey = (key: string) => {
    at("new-key").textContent = key
    at("new-key-box").hidden = key === ""
  }

  /** Shows a secret only to whoever asked for it. Its answer can arrive after signing out. */
  const showing = <A>(ask: Effect.Effect<A, Failure, Services>, show: (answer: A) => void) =>
    Effect.suspend(() => {
      const asker = user
      return ask.pipe(Effect.tap((answer) => Effect.sync(() => { if (user === asker) show(answer) })))
    })

  onSubmit("two-factor-start", ({ text, secret }) =>
    showing(
      TwoFactor.use((twoFactor) => twoFactor.start(text("password") ? { password: secret("password") } : {})),
      (started) => showSecret(Redacted.value(started.secret), Redacted.value(started.address)),
    ).pipe(
      Effect.as("Enter the first code of your app."),
    ))
  onSubmit("two-factor-turn-on", ({ secret }) =>
    showing(TwoFactor.use((twoFactor) => twoFactor.turnOn({ code: secret("code") })), (codes) => {
      showSecret("", "")
      showCodes(codes)
    }).pipe(
      Effect.tap(() => twoFactorPart.refresh),
      Effect.as("Two-factor is on. Keep your recovery codes."),
    ))
  onSubmit("two-factor-manage", ({ text, secret, button }) => {
    const proof = { kind: text("kind") as "code" | "recovery", answer: secret("answer") }
    return button === "off"
      ? TwoFactor.use((twoFactor) => twoFactor.turnOff(proof)).pipe(
        Effect.tap(() => Effect.sync(() => showCodes([]))), Effect.tap(() => twoFactorPart.refresh), Effect.as("Two-factor is off."))
      : showing(TwoFactor.use((twoFactor) => twoFactor.newRecoveryCodes(proof)), showCodes).pipe(
        Effect.tap(() => twoFactorPart.refresh),
        Effect.as("New recovery codes. The old ones stopped working."))
  })
  // For what answers `SecondStepRequired`. The form shows up then.
  onSubmit("again", ({ text, secret }) =>
    Auth.use((auth) => auth.secondStep.again({ kind: text("kind") as Kind, answer: secret("answer") })).pipe(
      Effect.tap(() => Effect.sync(() => { at("again").hidden = true })),
      Effect.as("Done. Now try again."),
    ))

  onSubmit("passkey-add", ({ text, secret }) =>
    Passkeys.use((passkeys) => passkeys.add({ name: text("name"), ...(text("password") && { password: secret("password") }) })).pipe(
      Effect.tap(() => passkeysPart.refresh), Effect.as("Passkey added.")))
  at("again-passkey").addEventListener("click", () =>
    run(asPasskey(Passkeys.use((passkeys) => passkeys.secondStepAgain)).pipe(
      Effect.tap(() => Effect.sync(() => { at("again").hidden = true })),
      Effect.as("Done. Now try again."),
    )))

  // The offer of passkeys in the autofill of the e-mail field. It waits as long as the sign-in form
  // is shown.
  let formShown = false
  let endOffer: ((after: Duration.Input) => void) | undefined
  const end = (after: Duration.Input) => {
    endOffer?.(after)
    endOffer = undefined
  }
  const offer = (shown: boolean, signedIn: boolean) => {
    formShown = shown
    // The offer may be what signed in. It gets a moment to say so.
    if (!shown) end(signedIn ? "2 seconds" : 0)
    else endOffer ??= fork(fromAutofill)
  }
  /** After an offer or a dialog ended without a sign-in, so that the field offers passkeys again. */
  const offerAgain = () => {
    // It may be the offer itself that asks for this, and it has yet to say why.
    end("2 seconds")
    offer(formShown, false)
  }
  const fromAutofill = Passkeys.use((passkeys) => passkeys.signInFromAutofill).pipe(
    Effect.as("Signed in."),
    // Nobody asked for the offer. A browser that ends it, or can't make it, is no news.
    Effect.catchTag(["PasskeyCancelled", "PasskeyUnavailable"], () => Effect.never),
    // The person picked one and the server refused it. That used the options up.
    Effect.tapError((error) => Effect.sync(() => { if (error._tag === "PasskeyRefused") offerAgain() })),
  )
  // The dialog ends the offer in the field.
  at("passkey-sign-in").addEventListener("click", () =>
    run(Passkeys.use((passkeys) => passkeys.signIn).pipe(
      Effect.as("Signed in."),
      Effect.tapError(() => Effect.sync(offerAgain)),
    )))

  onSubmit("organization-create", ({ text }) =>
    Orgs.use((orgs) => orgs.create({ name: text("name"), slug: text("slug") })).pipe(
      Effect.tap(() => organizationsPart.refresh), Effect.as("Organization created.")))
  onSubmit("invite", ({ text }) =>
    Orgs.use((orgs) => orgs.invitations.create({ organization: active ?? "", email: text("email"), role: text("role") })).pipe(
      Effect.as("Invitation sent.")))
  at("organization-delete").addEventListener("click", () =>
    run(Orgs.use((orgs) => orgs.delete({ organization: active ?? "" })).pipe(
      Effect.tap(() => organizationsAndKeys), Effect.as("Organization deleted."))))
  at("invite").querySelector("select")!.replaceChildren(...roles.map((role) => new window.Option(role, role, role === "member", role === "member")))

  onSubmit("key-create", ({ text }) => {
    if (text("for") === "organization" && !active) return Effect.succeed("Choose an active organization first.")
    const owner = text("for") === "organization" ? { kind: "organization", id: active! } : null
    return showing(
      ApiKeys.use((api) => api.create({ name: text("name"), permissions, owner })),
      (made) => showKey(Redacted.value(made.key)),
    ).pipe(
      Effect.tap(() => keysPart.refresh),
      Effect.as("Copy the key now: it is shown once."),
    )
  })

  // Approve and deny answer what was looked at, not what is in the field by then.
  let asked = ""
  const hideAsking = () => {
    asked = ""
    at("device-asking").hidden = true
  }
  const userCode = at<HTMLFormElement>("device-look").querySelector("input")!
  userCode.defaultValue = location.pathname === "/device" ? new URLSearchParams(location.search).get("user_code") ?? "" : ""
  userCode.addEventListener("input", hideAsking)
  onSubmit("device-look", ({ text }) => {
    const code = text("userCode")
    hideAsking()
    return DeviceLogin.use((device) => device.look({ userCode: code })).pipe(
      Effect.tap((asking) => Effect.sync(() => {
        asked = code
        const name = asking.deviceName === null ? "It gave no name." : `It calls itself "${asking.deviceName}".`
        at("device-who").textContent =
          `${asking.clientName} asks to sign in as you. ${name} Asked at ${DateTime.formatIso(asking.askedAt)}.`
        at("device-asking").hidden = false
      })),
      Effect.as("Check who is asking, then approve or deny."),
    )
  })
  at("device-approve").addEventListener("click", () =>
    run(DeviceLogin.use((device) => device.approve({ userCode: asked })).pipe(
      Effect.tap(() => Effect.sync(hideAsking)), Effect.as("Approved. Go back to your device."))))
  at("device-deny").addEventListener("click", () =>
    run(DeviceLogin.use((device) => device.deny({ userCode: asked })).pipe(
      Effect.tap(() => Effect.sync(hideAsking)), Effect.as("Denied."))))

  /** Everything here is one person's, and some of it is secret. */
  const clear = () => {
    for (const one of [twoFactorPart, passkeysPart, organizationsPart, keysPart]) one.forget()
    active = undefined
    showSecret("", "")
    showCodes([])
    showKey("")
    hideAsking()
    at("again").hidden = true
    at("again-passkey").hidden = true
    at("passkey-password").hidden = true
    for (const id of ["passkeys", "organizations", "members", "received", "my-keys", "organization-keys", "invitation"]) at(id).replaceChildren()
    at("active").hidden = true
    at("invitation").hidden = true
    at("two-factor-status").textContent = ""
  }

  return {
    /** Call it with every state of `auth`. Reads once for each person who signs in. */
    show: (state: State, start: (effect: Effect.Effect<void, never, Services>) => void) => {
      const now = state._tag === "SignedIn" ? state.current.user.id : undefined
      const changed = now !== user
      if (changed) clear()
      user = now
      at("why").textContent = now !== undefined
        ? ""
        : location.pathname === "/device"
        ? "Sign in to approve your device."
        : linked !== null
        ? "Sign in with the invited address to accept. With no account yet, sign up with it first."
        : ""
      if (changed && now !== undefined) start(everything)
    },
    askAgain: () => { at("again").hidden = false },
    /** Call it with whether the sign-in form is on the page, and whether somebody is signed in. */
    offer,
  }
}

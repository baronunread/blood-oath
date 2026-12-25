// The tabs of somebody who is signed in. Each is read only when it is shown, because every read counts
// against the server's limit for this browser.
import { type Passkey } from "blood-oath/passkeys"
import { DateTime, Redacted } from "effect"
import { auth, keys, must, orgs, passkeys, twoFactor } from "./oath.ts"
import { makePassword, nameOf, type Person, pickOne } from "./people.ts"
import { qrImage } from "./qr.ts"
import { ago, at, type Child, explain, make, say } from "./ui.ts"

/** What the tabs need from the page around them. */
export type Page = {
  /** Runs one thing at a time, and reads the letters and the ledger again afterwards. */
  readonly act: (work: () => Promise<void>) => void
  /** Who is signed in. */
  readonly person: () => Person
  /** The other made-up people of this browser, and whether each has an account. */
  readonly others: () => ReadonlyArray<Person & { readonly account: boolean }>
  /** Makes one more person, without switching to them. */
  readonly addPerson: () => Promise<Person | undefined>
  readonly save: () => void
  /** A new address is on its way: a letter at `to` confirms it. */
  readonly moving: (from: string, to: string) => void
  /** An invitation was answered, so its letter is spent. */
  readonly answered: (invitation: string) => void
}

const copy = (text: string, label: string) => {
  const action = make("button", { type: "button", class: "b", "aria-label": "Copy " + label }, "Copy")
  let reset: number | undefined
  action.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text)
      action.textContent = "✓ Copied"
      say("Copied " + label + ".")
      clearTimeout(reset)
      reset = window.setTimeout(() => { action.textContent = "Copy" }, 1800)
    } catch {
      // A painted secret cannot be selected. Offer a native, selectable copy instead.
      if (!action.isConnected) return
      const field = make("textarea", { readonly: true, "aria-label": label, rows: "6" })
      field.value = text
      const close = make("button", { type: "button", class: "b" }, "Done")
      const dialog = make("dialog", { "aria-label": "Copy " + label }, field, close)
      document.body.append(dialog)
      close.addEventListener("click", () => dialog.close())
      dialog.addEventListener("close", () => dialog.remove(), { once: true })
      dialog.showModal()
      field.select()
    }
  })
  return action
}

const roles = ["member", "admin", "owner"]
const HELLO = "hello:read"
const TABS = ["passkeys", "two-factor", "sessions", "keys", "orgs", "account"] as const
export type Tab = typeof TABS[number]

/** An item of a list: what it is, a line below, and what can be done with it. */
const item = (title: string, note: string, ...actions: ReadonlyArray<Child>) =>
  make("div", { class: "item" },
    make("div", {}, title, make("small", {}, note)),
    make("div", { class: "acts" }, ...actions))

/** `data-key` finds the button again after a tab is drawn anew, so that focus stays. */
const button = (label: string, key: string, act: () => void, kind = "", name = "") => {
  const made = make("button", { type: "button", class: `b ${kind}`.trim(), "data-key": key }, label)
  if (name) made.setAttribute("aria-label", name)
  made.addEventListener("click", act)
  return made
}

const field = (label: string, name: string, attributes: Record<string, string | boolean> = {}) => {
  const id = `field-${name}`
  return [
    make("label", { class: "f", for: id }, label),
    make("input", { id, name, "data-key": id, type: "text", spellcheck: "false", autocapitalize: "off", autocomplete: "off", ...attributes }),
  ]
}

const select = (name: string, label: string, options: ReadonlyArray<readonly [string, string]>, selected?: string) => {
  const made = make("select", { name, "aria-label": label, "data-key": `select-${name}` })
  made.append(...options.map(([value, text]) => new window.Option(text, value, value === selected, value === selected)))
  return made
}

const form = (act: (data: (name: string) => string) => void, ...children: ReadonlyArray<Child>) => {
  const made = make("form", {}, ...children)
  made.addEventListener("submit", (event) => {
    event.preventDefault()
    const data = new FormData(made)
    act((name) => String(data.get(name) ?? ""))
  })
  return made
}

const submit = (label: string, key: string, kind = "m") => make("button", { class: `b ${kind}`, "data-key": key }, label)
const row = (...children: ReadonlyArray<Child>) => make("div", { class: "row" }, ...children)

/** A name of the browser, from what it says about itself. */
const browserName = (userAgent: string | null) => {
  const found = (from: ReadonlyArray<readonly [string, string]>) => from.find(([sign]) => userAgent?.includes(sign))?.[1]
  const browser = found([["Edg/", "Edge"], ["Firefox/", "Firefox"], ["Chrome/", "Chrome"], ["Safari/", "Safari"]])
  const system = found([["iPhone", "iPhone"], ["iPad", "iPad"], ["Android", "Android"], ["Windows", "Windows"], ["Mac OS", "macOS"], ["Linux", "Linux"]])
  return browser ? `${browser}${system ? ` on ${system}` : ""}` : "Another browser"
}

export const setUpPanels = (page: Page) => {
  let tab: Tab = "passkeys"
  let open = false
  /** Only the latest read is drawn. */
  let latest = 0
  let drawn = ""

  // What a tab is in the middle of. All of it is one person's, and some of it is secret.
  const fresh = () => ({
    renaming: "",
    setup: undefined as { secret: string; address: string } | undefined,
    codes: [] as string[],
    turningOff: false,
    newKey: "",
    reply: "",
    organization: "",
    invitation: "",
    deleting: false,
    expanded: "",
  })
  let state = fresh()

  /** Draws a tab, unless it would draw what is there. So what somebody is typing stays. */
  const show = (data: unknown, draw: () => ReadonlyArray<Child>) => {
    const now = JSON.stringify([tab, data, { ...state, expanded: "" }])
    if (now === drawn) return
    drawn = now
    const panel = at(`panel-${tab}`)
    const focused = panel.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key ?? "" : undefined
    panel.replaceChildren(...draw().filter((child): child is Node | string => !!child))
    if (focused === undefined) return
    const again = focused ? panel.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`) : null
    ;(again ?? panel.querySelector<HTMLElement>("input, button, select, summary") ?? panel).focus()
  }

  const focus = (key: string) => at(`panel-${tab}`).querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`)?.focus()
  /** Draws again and moves focus to what the person will want next. */
  const then = async (key: string) => {
    await refresh()
    focus(key)
  }

  const passwordField = () =>
    page.person().password === null
      ? field("Your password", "password", { autocomplete: "current-password", required: true })
      : []
  const passwordOr = (typed: string) => Redacted.make(page.person().password ?? typed)

  const passkeysTab = async (mine: number) => {
    const found = must(await passkeys((api) => api.list))
    if (!found || mine !== latest) return
    const used = (passkey: Passkey) =>
      `Added ${ago(DateTime.toEpochMillis(passkey.createdAt)).toLowerCase()}, ${
        passkey.lastUsedAt === null ? "never used" : `used ${ago(DateTime.toEpochMillis(passkey.lastUsedAt)).toLowerCase()}`
      }`
    const rows = () =>
      found.value.map((passkey) => {
        const { id, name } = passkey
        if (state.renaming === id) {
          return form((data) => page.act(async () => {
            if (!must(await passkeys((api) => api.rename({ id, name: data("name") })))) return
            state.renaming = ""
            say("Passkey renamed.")
            await then(`rename-${id}`)
          }),
            ...field("New name", "name", { value: name, maxlength: "100", required: true }),
            row(submit("Save", "rename-save"), button("Cancel", "rename-cancel", () => {
              state.renaming = ""
              void then(`rename-${id}`)
            }, "l")))
        }
        return item(name, used(passkey),
          button("Rename", `rename-${id}`, () => {
            state.renaming = id
            void then("field-name")
          }, "", `Rename ${name}`),
          button("Remove", `remove-${id}`, () => page.act(async () => {
            if (!must(await passkeys((api) => api.remove({ id })))) return
            say("Passkey removed.")
            await then("add-passkey")
          }), "l", `Remove ${name}`))
      })
    const add = () => {
      const needs = passwordField()
      const label = found.value.length === 0 ? "Add one" : "Add another"
      const press = submit(label, "add-passkey")
      return form((data) => page.act(async () => {
        const added = must(await passkeys((api) => api.add({ name: "This device", password: passwordOr(data("password")) })))
        if (!added) return
        say("Passkey added.")
        await then("add-passkey")
      }), ...needs, found.value.length === 0
        ? item("No passkeys yet", "Use your finger, face or PIN", press)
        : row(press))
    }
    // While a name is typed, a minute that passes is no reason to draw again.
    show([found.value.map((one) => [one.id, one.name, state.renaming ? "" : used(one)]), page.person().password === null], () => [...rows(), add()])
  }

  const codesList = () => [
    make("p", { class: "sub" }, "Your recovery codes, for when the app is gone. Keep them: they are shown once."),
    make("ul", { class: "codes" }, ...state.codes.map((code) => make("li", {}, code))),
    copy(state.codes.join("\n"), "recovery codes"),
    row(button("I kept them", "codes-done", () => {
      state.codes = []
      void then("two-factor-off")
    })),
  ]

  const twoFactorTab = async (mine: number) => {
    const found = must(await twoFactor((api) => api.status))
    if (!found || mine !== latest) return
    const on = found.value.onSince !== null
    const left = found.value.recoveryCodesLeft
    const turnOn = () => {
      const needs = passwordField()
      return form((data) => page.act(async () => {
        const started = must(await twoFactor((api) => api.start({ password: passwordOr(data("password")) })))
        if (!started) return
        state.setup = { secret: Redacted.value(started.value.secret), address: Redacted.value(started.value.address) }
        say("Enter the first code of your app.")
        await then("field-code")
      }), ...needs, item("Two-factor is off", "Codes from an authenticator app", submit("Turn on", "two-factor-on", "")))
    }
    const setUp = () => [
      make("p", { class: "sub" }, "Scan this with your authenticator app, or type the secret into it."),
      qrImage(state.setup!.address),
      make("code", { class: "secret", "data-testid": "secret" }, state.setup!.secret),
      copy(state.setup!.secret, "authenticator secret"),
      make("p", { class: "sub" }, make("a", { href: state.setup!.address }, "Open it in an app on this device")),
      form((data) => page.act(async () => {
        const codes = must(await twoFactor((api) => api.turnOn({ code: Redacted.make(data("code").replace(/\s/g, "")) })))
        if (!codes) return
        state.setup = undefined
        state.codes = codes.value.map((code) => Redacted.value(code))
        say("Two-factor is on. Keep your recovery codes.")
        await then("codes-done")
      }),
        ...field("The first code of your app", "code", { inputmode: "numeric", autocomplete: "one-time-code", required: true }),
        row(submit("Confirm", "two-factor-confirm"), button("Cancel", "two-factor-cancel", () => {
          state.setup = undefined
          say("")
          void then("two-factor-on")
        }, "l"))),
    ]
    const turnOff = () =>
      form((data) => page.act(async () => {
        const proof = { kind: data("kind") as "code" | "recovery", answer: Redacted.make(data("answer").trim()) }
        if (!must(await twoFactor((api) => api.turnOff(proof)))) return
        state.turningOff = false
        state.codes = []
        say("Two-factor is off.")
        await then("two-factor-on")
      }),
        make("label", { class: "f", for: "field-kind" }, "With"),
        Object.assign(select("kind", "With", [["code", "Code from your app"], ["recovery", "Recovery code"]]), { id: "field-kind" }),
        ...field("Code", "answer", { autocomplete: "one-time-code", required: true }),
        row(submit("Turn off", "two-factor-confirm-off"), button("Cancel", "two-factor-keep", () => {
          state.turningOff = false
          void then("two-factor-off")
        }, "l")))
    show([on, left, page.person().password === null], () => {
      if (!on) return state.setup ? setUp() : [turnOn()]
      return [
        item("Two-factor is on", `${left} recovery codes left`, !state.turningOff && button("Turn off", "two-factor-off", () => {
          state.turningOff = true
          void then("field-answer")
        })),
        ...(state.turningOff ? [turnOff()] : []),
        ...(state.codes.length ? codesList() : []),
      ]
    })
  }

  const sessionsTab = async (mine: number) => {
    const found = must(await auth((api) => api.sessions.list))
    const current = must(await auth((api) => api.state))
    if (!found || !current || current.value._tag !== "SignedIn" || mine !== latest) return
    const own = current.value.current.session.id
    const rows = [...found.value]
      .sort((a, b) => Number(b.id === own) - Number(a.id === own) || DateTime.toEpochMillis(b.lastSeenAt) - DateTime.toEpochMillis(a.lastSeenAt))
      .map((session) => ({
        id: session.id,
        title: session.id === own ? "This browser" : browserName(session.userAgent),
        note: session.id === own ? "Now" : ago(DateTime.toEpochMillis(session.lastSeenAt)),
      }))
    show(rows, () => [
      ...rows.map(({ id, title, note }) =>
        item(title, note, id !== own && button("End", `end-${id}`, () => page.act(async () => {
          if (!must(await auth((api) => api.sessions.revoke({ sessionId: id })))) return
          say("Session ended.")
          await then("end-others")
        })))),
      row(button("End all others", "end-others", () => page.act(async () => {
        const ended = must(await auth((api) => api.sessions.revokeOthers))
        if (!ended) return
        say(ended.value === 1 ? "Ended 1 session." : `Ended ${ended.value} sessions.`)
        await then("end-others")
      }), "l")),
    ])
  }

  const tryKey = () => page.act(async () => {
    const reply = await fetch("/api/hello", { headers: { Authorization: `Bearer ${state.newKey}` }, credentials: "omit" }).catch(() => undefined)
    state.reply = reply ? `${reply.status} ${(await reply.text()) || (reply.status === 401 ? "This key opens nothing." : "")}` : "Can't reach the server."
    say("The server answered.")
    await then("try-key")
  })

  const keysTab = async (mine: number) => {
    const found = must(await keys((api) => api.list()))
    if (!found || mine !== latest) return
    const create = () => button("Create", "create-key", () => page.act(async () => {
      const made = must(await keys((api) => api.create({ name: `Script key ${found.value.length + 1}`, permissions: [HELLO] })))
      if (!made) return
      state.newKey = Redacted.value(made.value.key)
      state.reply = ""
      say("Copy the key now: it is shown once.")
      await then("try-key")
    }), found.value.length === 0 ? "m" : "")
    const created = () => [
      make("p", { class: "sub" }, "Your new key, shown once. A script sends it as ", make("code", {}, "Authorization: Bearer …")),
      make("code", { class: "secret", "data-testid": "key" }, state.newKey),
      row(
        copy(state.newKey, "API key"),
        button("Try it", "try-key", tryKey, "m"),
        button("Done", "key-done", () => {
          state.newKey = ""
          state.reply = ""
          void then("create-key")
        }, "l")),
      ...(state.reply ? [make("code", { class: "secret", "data-testid": "reply" }, state.reply)] : []),
    ]
    show(found.value.map((key) => [key.id, key.name, key.start]), () => [
      ...found.value.map((key) =>
        item(key.name, `${key.start}… may ${key.permissions.join(", ")}`,
          button("Delete", `delete-${key.id}`, () => page.act(async () => {
            if (!must(await keys((api) => api.delete({ id: key.id })))) return
            say("Key deleted.")
            await then("create-key")
          }), "l", `Delete ${key.name}`))),
      found.value.length === 0 ? item("No keys yet", "For your scripts", create()) : row(create()),
      ...(state.newKey ? created() : []),
    ])
  }

  const answer = (invitation: string, accept: boolean, name: string) => page.act(async () => {
    const done = accept
      ? await orgs((api) => api.invitations.accept({ invitation }))
      : await orgs((api) => api.invitations.reject({ invitation }))
    if (!done.ok && done.error._tag !== "InvitationNotFound") return void must(done)
    page.answered(invitation)
    if (done.ok) say(accept ? `You joined ${name}.` : "Invitation declined.")
    else say(explain(done.error), true)
    if (state.invitation === invitation) state.invitation = ""
    await then("organization-name")
  })

  const slugFor = (name: string) => {
    const plain = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)
    const tail = crypto.getRandomValues(new Uint32Array(1))[0]!.toString(36).slice(0, 6)
    return `${plain || "team"}-${tail}`
  }

  const orgsTab = async (mine: number) => {
    const memberships = must(await orgs((api) => api.list))
    const received = must(await orgs((api) => api.invitations.received))
    if (!memberships || !received || mine !== latest) return
    const chosen = memberships.value.find((one) => one.organization.id === state.organization) ?? memberships.value[0]
    const members = chosen ? must(await orgs((api) => api.members.list({ organization: chosen.organization.id }))) : undefined
    if (mine !== latest) return
    // The invitation of a letter that was opened. A used one is no reason to show nothing else.
    if (state.invitation && !received.value.some((one) => one.id === state.invitation)) {
      const linked = await orgs((api) => api.invitations.get({ id: state.invitation }))
      if (mine !== latest) return
      if (!linked.ok) {
        page.answered(state.invitation)
        say(explain(linked.error), true)
        state.invitation = ""
      }
    }
    const organization = chosen?.organization.id ?? ""
    const user = must(await auth((api) => api.state))
    if (!user || user.value._tag !== "SignedIn" || mine !== latest) return
    const self = user.value.current.user.id
    const list = members?.value ?? []
    const about = (role: string) => `You are ${role === "owner" ? "the owner" : `${role === "admin" ? "an" : "a"} ${role}`}`

    const invitations = () =>
      received.value.map((one) =>
        item(`Invitation to ${one.organization.name}`, `From ${nameOf(one.inviterEmail)}, as ${one.role}`,
          button("Accept", `accept-${one.id}`, () => answer(one.id, true, one.organization.name), "m"),
          button("Decline", `decline-${one.id}`, () => answer(one.id, false, one.organization.name), "l")))

    const member = (one: typeof list[number]) => {
      if (one.userId === self) return item(nameOf(one.email), `${one.role}, that's you`)
      const choice = select(`role-${one.userId}`, `Role of ${nameOf(one.email)}`, roles.map((role) => [role, role] as const), one.role)
      return item(nameOf(one.email), one.role, choice,
        button("Change role", `role-${one.userId}`, () => page.act(async () => {
          if (!must(await orgs((api) => api.members.changeRole({ organization, user: one.userId, role: choice.value })))) return
          say("Role changed.")
          await then(`role-${one.userId}`)
        })),
        button("Remove", `remove-${one.userId}`, () => page.act(async () => {
          if (!must(await orgs((api) => api.members.remove({ organization, user: one.userId })))) return
          say("Member removed.")
          await then("organization-name")
        }), "l", `Remove ${nameOf(one.email)}`))
    }

    const inMembers = new Set(list.map((one) => one.email))
    const invitable = page.others().filter((person) => !inMembers.has(person.address))
    const invite = () => {
      if (invitable.length === 0) {
        return [
          make("p", { class: "sub" }, page.others().length ? "Everybody you made up is in. Make one more to invite." : "To invite somebody, make a second person."),
          row(button("Make one", "make-person", () => page.act(async () => {
            const made = await page.addPerson()
            if (!made) return
            say(`Meet ${nameOf(made.address)}.`)
            drawn = ""
            await then("select-person")
          }))),
        ]
      }
      return [form((data) => page.act(async () => {
        const to = data("person")
        if (!must(await orgs((api) => api.invitations.create({ organization, email: to, role: data("role") })))) return
        say(`An e-mail is waiting for ${nameOf(to)}.${invitable.find((one) => one.address === to)?.account ? "" : " They have to sign up first."}`)
        await then("invite")
      }),
        make("h3", {}, "Invite"),
        row(
          select("person", "Who to invite", invitable.map((person) => [person.address, nameOf(person.address)] as const)),
          select("role", "Their role", roles.map((role) => [role, role] as const), "member"),
          submit("Invite", "invite")))]
    }

    const manage = () => {
      if (!chosen) return []
      const owner = chosen.role === "owner"
      return [
        make("h3", {}, `Members of ${chosen.organization.name}`),
        ...list.map(member),
        ...(chosen.role === "member" ? [] : invite()),
        row(
          button("Leave", "leave", () => page.act(async () => {
            if (!must(await orgs((api) => api.leave({ organization })))) return
            say(`You left ${chosen.organization.name}.`)
            state.organization = ""
            await then("organization-name")
          }), "l"),
          owner && button("Delete organization", "delete-organization", () => page.act(async () => {
            if (!must(await orgs((api) => api.delete({ organization })))) return
            say("Organization deleted.")
            state.organization = ""
            await then("organization-name")
          }), "l")),
      ]
    }

    const create = () =>
      form((data) => page.act(async () => {
        const name = data("organization")
        const made = must(await orgs((api) => api.create({ name, slug: slugFor(name) })))
        if (!made) return
        state.organization = made.value.id
        say("Organization created.")
        await then("select-person")
      }),
        ...field(memberships.value.length ? "Another one, called" : "Found one, called", "organization", { value: pickOne(["Acme", "Night Shift", "Blue Door", "Corner Store"]), maxlength: "64", required: true, "data-key": "organization-name" }),
        row(submit("Create", "create-organization", memberships.value.length ? "" : "m")))

    show(
      [memberships.value.map((one) => [one.organization.id, one.role]), received.value.map((one) => one.id), list.map((one) => [one.userId, one.role]), invitable.map((one) => [one.address, one.account])],
      () => [
        ...invitations(),
        ...memberships.value.map((one) =>
          item(one.organization.name,
            `${about(one.role)}${one === chosen ? `. ${list.length} ${list.length === 1 ? "member" : "members"}` : ""}`,
            one !== chosen && button("Open", `open-${one.organization.id}`, () => {
              state.organization = one.organization.id
              void then("leave")
            }, "", `Open ${one.organization.name}`))),
        ...manage(),
        create(),
      ],
    )
  }

  const accountTab = async () => {
    const free = page.others().filter((person) => !person.account)
    const known = page.person().password
    const details = (name: string, label: string, ...children: ReadonlyArray<Child>) => {
      const made = make("details", {}, make("summary", { "data-key": `open-${name}` }, label), ...children)
      made.open = state.expanded === name
      // Kept without drawing again, so that the next draw leaves it open.
      made.addEventListener("toggle", () => {
        if (made.open) state.expanded = name
        else if (state.expanded === name) state.expanded = ""
      })
      return made
    }
    const current = () => known === null ? field("Current password", "current", { autocomplete: "current-password", required: true }) : []

    const password = () =>
      form((data) => page.act(async () => {
        const currentPassword = Redacted.make(known ?? data("current"))
        const next = data("next")
        if (!must(await auth((api) => api.password.change({ currentPassword, newPassword: Redacted.make(next) })))) return
        page.person().password = next
        page.save()
        say("Password changed. Your other sessions have ended.")
        drawn = ""
        await then("open-password")
      }),
        ...current(),
        ...field("New password", "next", { value: makePassword(), autocomplete: "new-password", required: true, minlength: "8", maxlength: "128" }),
        row(submit("Change", "change-password")))

    const address = () =>
      form((data) => page.act(async () => {
        let to = data("address")
        if (to === "") {
          const made = await page.addPerson()
          if (!made) return
          to = made.address
        }
        const from = page.person().address
        if (!must(await auth((api) => api.email.change({ email: to, password: passwordOr(data("current")) })))) return
        page.moving(from, to)
        say(`An e-mail is waiting at ${nameOf(to)}'s address.`)
        drawn = ""
        await then("open-address")
      }),
        ...current(),
        make("label", { class: "f", for: "field-address" }, "New address"),
        Object.assign(select("address", "New address", [...free.map((person) => [person.address, person.address] as const), ["", "A new made-up one"]]), { id: "field-address" }),
        row(submit("Send a link", "change-address")))

    const remove = () =>
      make("div", {},
        make("p", { class: "sub" }, state.deleting ? "This can't be undone. Delete it?" : "Your account, sessions, passkeys and keys go."),
        state.deleting
          ? row(
            button("Yes, delete it", "delete-account", () => page.act(async () => {
              if (!must(await auth((api) => api.account.delete))) return
              say("Your account is gone.")
            }), "m"),
            button("Keep it", "keep-account", () => {
              state.deleting = false
              void then("ask-delete")
            }, "l"))
          : row(button("Delete account", "ask-delete", () => {
            state.deleting = true
            void then("keep-account")
          }, "l")))

    show([free.map((person) => person.address), known === null], () => [
      details("password", "Change password", password()),
      details("address", "Change address", address()),
      details("delete", "Delete account", remove()),
    ])
  }

  const tabs: Record<Tab, (mine: number) => Promise<void>> = {
    "passkeys": passkeysTab,
    "two-factor": twoFactorTab,
    "sessions": sessionsTab,
    "keys": keysTab,
    "orgs": orgsTab,
    "account": accountTab,
  }

  const refresh = async () => {
    if (open) await tabs[tab](++latest)
  }

  const sources: Record<Tab, string> = {
    passkeys: "tree/main/oath.passkeys", "two-factor": "tree/main/oath.twofactor",
    sessions: "blob/main/oath/auth.blood", keys: "tree/main/oath.keys",
    orgs: "tree/main/oath.orgs", account: "tree/main/oath",
  }
  const choose = (next: Tab) => {
    at<HTMLAnchorElement>("feature-source").href = "https://github.com/baronunread/blood-oath/" + sources[next]
    tab = next
    drawn = ""
    for (const name of TABS) {
      const control = at(`tab-${name}`)
      control.setAttribute("aria-selected", String(name === tab))
      control.tabIndex = name === tab ? 0 : -1
      at(`panel-${name}`).hidden = name !== tab
    }
    at(`tab-${tab}`).scrollIntoView({ block: "nearest", inline: "nearest" })
    void refresh()
  }

  for (const name of TABS) {
    const control = at(`tab-${name}`)
    control.addEventListener("click", () => choose(name))
    control.addEventListener("keydown", (event) => {
      const here = TABS.indexOf(name)
      const to = { ArrowRight: here + 1, ArrowLeft: here - 1 + TABS.length, Home: 0, End: TABS.length - 1 }[event.key]
      if (to === undefined) return
      event.preventDefault()
      const next = TABS[to % TABS.length]!
      choose(next)
      at(`tab-${next}`).focus()
    })
  }

  return {
    refresh,
    /** For somebody who has just signed in. */
    open: () => {
      open = true
      choose(tab)
    },
    /** Forgets everything of the person who was here. */
    close: () => {
      open = false
      latest++
      drawn = ""
      tab = "passkeys"
      state = fresh()
      for (const name of TABS) at(`panel-${name}`).replaceChildren()
      at("again").hidden = true
    },
    /** Shows an invitation, the one of a letter. */
    invitation: (id: string) => {
      state.invitation = id
      state.organization = ""
      choose("orgs")
    },
  }
}

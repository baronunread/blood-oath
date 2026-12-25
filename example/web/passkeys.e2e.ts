// Passkeys: the real client in a real browser against the real server. `e2e.ts` runs it after its
// own checks. In Chromium the passkeys are those of a virtual authenticator. Playwright has none for
// Firefox and WebKit, so there it only looks that the page asks the server.
import type { Browser, Page } from "playwright-core"
import { check, does, fromBase32, has, home, letter, link, password, submit, totp } from "./features.e2e.ts"

const added = "A new way to sign in was added"
const removed = "A way to sign in was removed"
const nothingUsed = "No passkey was used. Try again."

/** A browser of one person, who has signed up and is signed in. */
const person = async (browser: Browser, name: string) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors: string[] = []
  /** Every passkey request, and what the server said when it said no. */
  const sent: string[] = []
  const refused: string[] = []
  /** What counts for a sign-in and must not be kept: challenges and the browser's answers. */
  const fleeting = new Set<string>()
  page.on("pageerror", (error) => errors.push(`${name}: ${error}`))
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname.replace("/api/auth", "")
    if (!/passkey|second-step/.test(path)) return
    sent.push(path)
    const body = request.postDataJSON() as { answer?: string; kind?: string } | null
    if (body?.answer && (body.kind ?? "passkey") === "passkey") {
      fleeting.add(body.answer)
      for (const part of Object.values((JSON.parse(body.answer) as { response: Record<string, string> }).response)) fleeting.add(part)
    }
  })
  page.on("response", async (response) => {
    const path = new URL(response.url()).pathname.replace("/api/auth", "")
    if (!/passkey|second-step/.test(path)) return
    // A page that is left takes the body with it.
    const body = await response.json().catch(() => null) as { challenge?: string; _tag?: string } | null
    if (body?.challenge) fleeting.add(body.challenge)
    if (body?._tag) refused.push(`${path} ${response.status()} ${body._tag}`)
  })
  const email = `${name.toLowerCase()}.passkeys${Date.now()}@example.com`
  await page.goto(home)
  await has(page, "#said", "Not signed in.")
  await does(page, submit(page, "sign-up", { name, email, password }), "Check your e-mail for a link.")
  await page.goto(await link(email, "Confirm"))
  await does(page, submit(page, "confirm", { password }), "Welcome.")
  return { context, page, email, errors, sent, refused, fleeting }
}

/** Who the server says is signed in here, if anybody. */
const session = (page: Page) =>
  page.evaluate(() => fetch("/api/auth/session").then((reply) => reply.ok ? reply.json() as Promise<{ session: { secondStepAt: number | null } }> : null))
const passedSecondStep = async (page: Page) => typeof (await session(page))?.session.secondStepAt === "number"

/** Signs out and waits for the sign-in form to offer passkeys again. */
const signOut = async (page: Page) => {
  const offered = page.waitForResponse((reply) => reply.url().endsWith("/api/auth/sign-in/passkey/start"))
  await does(page, () => page.click("#sign-out"), "Signed out.")
  await offered
  // From the options to the browser's request there is no event to wait for.
  await Bun.sleep(500)
}

const withoutAuthenticator = async (browser: Browser) => {
  const { context, page, errors } = await person(browser, "Kim")
  await does(page, () => page.click("#sign-out"), "Signed out.")
  const asked = page.waitForRequest((request) => request.url().endsWith("/api/auth/sign-in/passkey/start"))
  await page.click("#passkey-sign-in")
  await asked
  check("the passkey request is made", true)
  check(`no script errors ${errors.join(" ")}`, errors.length === 0)
  await context.close()
  console.log(`skipped: the rest of the passkey checks, Playwright has no virtual authenticator for ${browser.browserType().name()}`)
}

/** Keys on USB, as Chromium simulates them. One is plugged in at a time, and somebody touches it. */
const securityKeys = async (browser: Browser) => {
  const { context, page, errors } = await person(browser, "Uma")
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  const plugIn = async (can: { hasResidentKey: boolean; hasUserVerification: boolean }) =>
    (await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "usb", ...can, isUserVerified: can.hasUserVerification, automaticPresenceSimulation: true },
    })).authenticatorId
  const unplug = (authenticatorId: string) => cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId })
  const stored = async (authenticatorId: string) => (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials.length
  const add = (name: string, text: string) => does(page, submit(page, "passkey-add", { name, password }), text)
  const rows = () => page.locator("#passkeys li")
  await page.locator("#passkey-password").waitFor()

  // A touch alone proves that somebody is there, not who. A key without a PIN or a fingerprint makes
  // no passkey, and neither does one that can't keep it.
  for (const [what, can] of [
    ["without a PIN", { hasResidentKey: true, hasUserVerification: false }],
    ["that keeps no passkeys", { hasResidentKey: false, hasUserVerification: true }],
  ] as const) {
    const old = await plugIn(can)
    await add("Old key", nothingUsed)
    check(`a security key ${what} makes no passkey`, await rows().count() === 0 && await stored(old) === 0)
    await unplug(old)
  }

  const key = await plugIn({ hasResidentKey: true, hasUserVerification: true })
  await add("Security key", "Passkey added.")
  await has(page, "#passkeys li", "Security key (added ")
  await add("Again", "This device already has a passkey for you.")
  check("a security key keeps one passkey", await rows().count() === 1 && await stored(key) === 1)

  // Signing out without it: it is touched all the time, so it could answer the offer in the e-mail
  // field at once.
  const [credential] = (await cdp.send("WebAuthn.getCredentials", { authenticatorId: key })).credentials
  await unplug(key)
  await does(page, () => page.click("#sign-out"), "Signed out.")
  const again = await plugIn({ hasResidentKey: true, hasUserVerification: true })
  await cdp.send("WebAuthn.addCredential", { authenticatorId: again, credential: credential! })
  await does(page, () => page.click("#passkey-sign-in"), "Signed in.")
  check("a security key signs in, and counts as a second step", await passedSecondStep(page))
  await has(page, "#passkeys li", "last used ")
  check(`no script errors ${errors.join(" ")}`, errors.length === 0)
  await context.close()
}

export const passkeys = async (browser: Browser) => {
  if (browser.browserType().name() !== "chromium") return withoutAuthenticator(browser)
  await securityKeys(browser)

  const { context, page, email, errors, sent, refused, fleeting } = await person(browser, "Pia")
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  // Nobody touches it until `touching` says so. Otherwise the offer in the e-mail field would sign in
  // by itself, as soon as the sign-in form shows.
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: false,
    },
  })
  const present = (enabled: boolean) => cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled })
  const unlocks = (isUserVerified: boolean) => cdp.send("WebAuthn.setUserVerified", { authenticatorId, isUserVerified })
  const stored = async () => (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials
  const credentials = async () => (await stored()).length
  /** Does it with the person there to touch the authenticator. */
  const touching = async (action: () => Promise<unknown>) => {
    await present(true)
    try {
      await action()
    } finally {
      await present(false)
    }
  }
  const press = (button: string, text: string) => touching(() => does(page, () => page.click(button), text))
  const rows = () => page.locator("#passkeys li")
  const signInWithPassword = (text: string) => does(page, submit(page, "sign-in", { email, password }), text)

  // Adding.
  await page.locator("#passkey-password").waitFor()
  check("the e-mail field offers passkeys", await page.getAttribute("#sign-in [name=email]", "autocomplete") === "username webauthn")
  await does(page, submit(page, "passkey-add", { name: "Laptop", password: "not my password" }), "Wrong e-mail or password.")
  check("a wrong password makes no passkey", await rows().count() === 0 && await credentials() === 0)
  await touching(() => does(page, submit(page, "passkey-add", { name: "Laptop", password }), "Passkey added."))
  await has(page, "#passkeys li", "Laptop (added ")
  check("the list shows it, never used", await rows().count() === 1 && (await rows().textContent())!.includes("never used"))
  check("the owner hears of it", (await letter(email, added)).includes("a passkey"))
  await touching(() => does(page, submit(page, "passkey-add", { name: "Again", password }), "This device already has a passkey for you."))
  check("the device keeps one", await rows().count() === 1 && await credentials() === 1)

  // The passkey alone.
  await signOut(page)
  await press("#passkey-sign-in", "Signed in.")
  check("a passkey counts as a second step too", await passedSecondStep(page))
  await has(page, "#passkeys li", "last used ")

  // The same from the autofill of the e-mail field. The virtual authenticator picks it by itself.
  await signOut(page)
  await touching(() => does(page, () => page.reload(), "Signed in."))
  check("the offer in the e-mail field signs in", await passedSecondStep(page))

  // Two-factor. A session from before it has not passed it: the passkey does that too.
  await signOut(page)
  await signInWithPassword("Signed in.")
  await does(page, submit(page, "two-factor-start", { password }), "Enter the first code of your app.")
  const secret = fromBase32((await page.textContent("#totp-secret"))!)
  await does(page, submit(page, "two-factor-turn-on", { code: totp(secret, Math.floor(Date.now() / 30_000)) }),
    "Two-factor is on. Keep your recovery codes.")
  const recovery = await page.locator("#recovery-codes li").allTextContents()
  await does(page, submit(page, "key-create", { name: "early" }), "Answer your second step again, then retry.")
  await unlocks(false)
  await press("#again-passkey", nothingUsed)
  check("no unlock, no second step", !(await passedSecondStep(page)))
  await unlocks(true)
  await press("#again-passkey", "Done. Now try again.")
  check("the passkey answers it in an open session", await passedSecondStep(page) && await page.locator("#again").isHidden())
  await does(page, submit(page, "key-create", { name: "early" }), "Copy the key now: it is shown once.")

  // Password, then the passkey.
  await signOut(page)
  await signInWithPassword("Enter your code.")
  await unlocks(false)
  await press("#second-step-passkey", nothingUsed)
  check("nobody is signed in without unlocking", await session(page) === null)
  await unlocks(true)
  // A copy of the passkey has a counter that is behind.
  const [real] = await stored()
  const counted = async (signCount: number) => {
    await cdp.send("WebAuthn.removeCredential", { authenticatorId, credentialId: real!.credentialId })
    await cdp.send("WebAuthn.addCredential", { authenticatorId, credential: { ...real!, signCount } })
  }
  await counted(0)
  await press("#second-step-passkey", "This passkey can't be used here.")
  check("a counter that goes back signs nobody in", await session(page) === null)
  await counted(real!.signCount)
  await press("#second-step-passkey", "Signed in.")
  check("the passkey is the second step", await passedSecondStep(page) && sent.includes("/passkeys/second-step"))

  // The passkey alone, with two-factor on.
  await signOut(page)
  const before = sent.length
  await press("#passkey-sign-in", "Signed in.")
  check("no second step is asked for", await page.locator("#second-step").isHidden() && await passedSecondStep(page)
    && !sent.slice(before).some((path) => path.includes("second-step")))

  // Somebody who fails to unlock, at the button and at the offer in the field.
  await signOut(page)
  await unlocks(false)
  const tried = sent.filter((path) => path === "/sign-in/passkey").length
  const asked = () => sent.filter((path) => path === "/sign-in/passkey/start").length
  const offers = asked()
  await press("#passkey-sign-in", nothingUsed)
  await Bun.sleep(1000)
  check("after the dialog, the e-mail field offers passkeys again", asked() === offers + 2)
  await touching(async () => {
    const offered = page.waitForResponse((reply) => reply.url().endsWith("/api/auth/sign-in/passkey/start"))
    await page.reload()
    await offered
    await Bun.sleep(1000)
  })
  check("nobody is signed in, and no answer was sent", await session(page) === null
    && sent.filter((path) => path === "/sign-in/passkey").length === tried)
  await unlocks(true)

  // Rename and remove.
  await press("#passkey-sign-in", "Signed in.")
  await rows().getByRole("textbox").fill("Old laptop")
  await does(page, () => rows().getByRole("button", { name: "Rename" }).click(), "Passkey renamed.")
  await has(page, "#passkeys li", "Old laptop (added ")
  await does(page, () => rows().getByRole("button", { name: "Remove" }).click(), "Passkey removed.")
  await page.waitForFunction(() => !document.querySelector("#passkeys li"))
  check("the owner hears of that too", (await letter(email, removed)).includes("a passkey"))
  check("the device still has it", await credentials() === 1)
  await signOut(page)
  await press("#passkey-sign-in", "This passkey can't be used here.")
  check("a removed passkey signs nobody in", await session(page) === null)
  await page.reload()
  await has(page, "#said", "Not signed in.")
  await signInWithPassword("Enter your code.")
  check("and is no second step", await page.locator("#second-step-passkey").isHidden())
  await does(page, submit(page, "second-step", { kind: "recovery", answer: recovery[0]! }), "Signed in.")

  // Nothing fleeting is kept, and the server refused only what it was meant to.
  const kept = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]) + document.documentElement.outerHTML)
  check(`no challenge or answer is stored (${fleeting.size} seen)`, fleeting.size > 10 && ![...fleeting].some((one) => kept.includes(one)))
  const expected = new Set(["/passkeys/add/start 401 InvalidCredentials", "/second-step 401 InvalidAnswer", "/sign-in/passkey 401 PasskeyRefused"])
  check(`no other refusal: ${refused.join(", ")}`, refused.length >= 3 && refused.every((one) => expected.has(one)))
  check(`no script errors ${errors.join(" ")}`, errors.length === 0)
  await context.close()
}

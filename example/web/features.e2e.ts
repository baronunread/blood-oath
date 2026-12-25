// Two-factor, organizations, API keys and device login: the real client in a real browser against
// the real server. `e2e.ts` runs it after its own checks. Everything goes through the page, except
// where a program would be asking (`fetch`) and where a check needs an id.
import type { Browser, Page } from "playwright-core"
import { createHmac, randomBytes } from "node:crypto"

export const home = "http://localhost:3000"
export const password = "correct horse"
const wrongAnswer = "That code is wrong or already used."

export const check = (what: string, ok: boolean) => {
  if (!ok) throw new Error(`failed: ${what}`)
  console.log(`ok  ${what}`)
}
/** Every letter to this address with this subject, the newest last. */
export const letters = async (to: string, subject: string) =>
  (await Bun.file(process.env.LOG!).text()).split("--- to ").filter((part) => part.startsWith(`${to}: ${subject}`))
export const letter = async (to: string, subject: string) => {
  for (let i = 0; i < 50; i++) {
    const found = (await letters(to, subject)).at(-1)
    if (found) return found
    await Bun.sleep(100)
  }
  throw new Error(`no letter: ${subject}`)
}
export const link = async (to: string, subject: string) => (await letter(to, subject)).match(/http\S+#\S+/)![0]

/** Does it, and waits for the page to say `text` about it. */
export const does = async (page: Page, action: () => Promise<unknown>, text: string) => {
  await page.evaluate(() => { document.getElementById("said")!.textContent = "" })
  await action()
  await page.waitForFunction((text) => document.getElementById("said")?.textContent === text, text, { timeout: 10_000 })
    .catch(async () => { throw new Error(`wanted "${text}", got "${await page.textContent("#said")}"`) })
  console.log(`ok  the page says: ${text}`)
}
const fill = async (page: Page, form: string, fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) {
    const field = page.locator(`#${form} [name=${name}]`)
    if (await field.evaluate((element) => element.tagName === "SELECT")) await field.selectOption(value)
    else await field.fill(value)
  }
}
export const submit = (page: Page, form: string, fields: Record<string, string>, button = "button") => async () => {
  await fill(page, form, fields)
  await page.click(`#${form} ${button}`)
}
const textOf = async (page: Page, selector: string) => (await page.textContent(selector)) ?? ""
export const has = (page: Page, selector: string, text: string) => page.locator(selector, { hasText: text }).waitFor()
const gone = (page: Page, selector: string) => page.waitForFunction((selector) => !document.querySelector(selector), selector)

/** RFC 6238 as `oath.twofactor` has it: HMAC-SHA-1, 30 seconds, six digits. */
export const totp = (secret: Buffer, step: number) => {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(step))
  const mac = createHmac("sha1", secret).update(message).digest()
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}
export const fromBase32 = (text: string) => {
  const bits = [...text].map((letter) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0")).join("")
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
}

const hello = async (key?: string) => {
  const reply = await fetch(`${home}/api/hello`, key === undefined ? {} : { headers: { Authorization: `Bearer ${key}` } })
  return { status: reply.status, body: reply.status === 200 ? await reply.json() as { owner: { kind: string; id: string }; name: string } : undefined }
}
/** What a command line tool sends. */
const tool = async (path: string, fields: Record<string, string>) => {
  const reply = await fetch(`${home}/api/auth${path}`, { method: "POST", body: new URLSearchParams(fields) })
  return { status: reply.status, body: await reply.json() as Record<string, string> }
}
const poll = (device_code: string) =>
  tool("/device/token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id: "example-cli", device_code })

export const features = async (browser: Browser) => {
  const errors: string[] = []
  const unread: string[] = []
  const person = async (name: string) => {
    const page = await (await browser.newContext()).newPage()
    page.on("pageerror", (error) => errors.push(`${name}: ${error}`))
    // A list that could not be read says so only until the next message, so keep note of it.
    await page.exposeFunction("unread", (text: string) => unread.push(`${name}: ${text}`))
    await page.addInitScript(() => {
      addEventListener("DOMContentLoaded", () => {
        const said = document.getElementById("said")!
        new MutationObserver(() => {
          if (said.textContent?.startsWith("Couldn't read")) (window as unknown as { unread: (text: string) => void }).unread(said.textContent)
        }).observe(said, { childList: true })
      })
    })
    const email = `${name.toLowerCase()}.features${Date.now()}@example.com`
    await page.goto(home)
    await has(page, "#said", "Not signed in.")
    await does(page, submit(page, "sign-up", { name, email, password }), "Check your e-mail for a link.")
    await page.goto(await link(email, "Confirm"))
    await does(page, submit(page, "confirm", { password }), "Welcome.")
    return { page, email }
  }
  const signIn = (page: Page, email: string) => does(page, submit(page, "sign-in", { email, password }), "Enter your code.")
  const signOut = (page: Page) => does(page, () => page.click("#sign-out"), "Signed out.")

  /** Signs out while the answer to `url` is on its way, then lets it arrive. */
  const signOutBefore = async (page: Page, url: string, action: () => Promise<unknown>) => {
    const arrived = Promise.withResolvers<void>()
    const released = Promise.withResolvers<void>()
    await page.route(url, async (route) => {
      const response = await route.fetch()
      arrived.resolve()
      await released.promise
      await route.fulfill({ response })
    })
    await action()
    await arrived.promise
    await signOut(page)
    released.resolve()
    // What was asked for says this once its answer is in.
    await has(page, "#said", "Copy the key now")
    await page.unroute(url)
  }

  const { page: ada, email: adaEmail } = await person("Ada")
  const { page: ben, email: benEmail } = await person("Ben")
  const secrets: string[] = []

  // Two-factor.
  await does(ada, submit(ada, "two-factor-start", { password: "not my password" }), "Wrong e-mail or password.")
  check("a wrong password shows no secret", await textOf(ada, "#totp-secret") === "")
  await does(ada, submit(ada, "two-factor-start", { password }), "Enter the first code of your app.")
  const shown = await textOf(ada, "#totp-secret")
  const address = await textOf(ada, "#totp-address")
  check("the address for the QR code holds the secret", address.startsWith("otpauth://totp/") && address.includes(shown))
  secrets.push(shown)
  const secret = fromBase32(shown)
  let used = 0
  // The server takes the step before, this one and the next, each only once and only forwards.
  const code = async () => {
    for (;;) {
      const now = Math.floor(Date.now() / 30_000)
      const step = Math.max(used + 1, now - 1)
      // The step before this one counts only until this one ends.
      const tight = step === now - 1 && Date.now() % 30_000 > 25_000
      if (step <= now + 1 && !tight) {
        used = step
        return totp(secret, step)
      }
      await Bun.sleep(500)
    }
  }
  const wrongCode = () => {
    const now = Math.floor(Date.now() / 30_000)
    const right = [-1, 0, 1, 2].map((offset) => totp(secret, now + offset))
    return ["000000", "111111", "222222", "333333", "444444"].find((one) => !right.includes(one))!
  }
  await does(ada, submit(ada, "two-factor-turn-on", { code: await code() }), "Two-factor is on. Keep your recovery codes.")
  const recovery = await ada.locator("#recovery-codes li").allTextContents()
  check("ten recovery codes are shown", recovery.length === 10 && new Set(recovery).size === 10)
  secrets.push(...recovery)
  await has(ada, "#two-factor-status", "10 recovery codes left.")
  await letter(adaEmail, "Two-factor sign-in was turned on")

  // The session that turned it on has not passed it, so a risky call asks first.
  await does(ada, submit(ada, "key-create", { name: "early" }), "Answer your second step again, then retry.")
  await does(ada, submit(ada, "again", { kind: "code", answer: wrongCode() }), wrongAnswer)
  await does(ada, submit(ada, "again", { kind: "code", answer: await code() }), "Done. Now try again.")
  check("the form for it is gone", await ada.locator("#again").isHidden())
  await does(ada, submit(ada, "key-create", { name: "early" }), "Copy the key now: it is shown once.")
  secrets.push(await textOf(ada, "#new-key"))
  await does(ada, () => ada.locator("#my-keys li", { hasText: "early" }).getByRole("button", { name: "Delete" }).click(), "Key deleted.")

  await signOut(ada)
  const left = await ada.content()
  check("signing out takes every secret off the page", !secrets.some((one) => left.includes(one)))
  await signIn(ada, adaEmail)
  await does(ada, submit(ada, "second-step", { kind: "code", answer: wrongCode() }), wrongAnswer)
  await does(ada, submit(ada, "second-step", { kind: "code", answer: await code() }), "Signed in.")
  await signOut(ada)
  await signIn(ada, adaEmail)
  await does(ada, submit(ada, "second-step", { kind: "recovery", answer: recovery[0]! }), "Signed in.")
  await letter(adaEmail, "A recovery code was used")
  check("Ada hears that a recovery code was used", true)
  await has(ada, "#two-factor-status", "9 recovery codes left.")
  await signOut(ada)
  await signIn(ada, adaEmail)
  await does(ada, submit(ada, "second-step", { kind: "recovery", answer: recovery[0]! }), wrongAnswer)
  await does(ada, submit(ada, "second-step", { kind: "recovery", answer: recovery[1]! }), "Signed in.")
  await does(ada, submit(ada, "two-factor-manage", { kind: "recovery", answer: recovery[2]! }, "button[value=codes]"), "New recovery codes. The old ones stopped working.")
  const newer = await ada.locator("#recovery-codes li").allTextContents()
  check("ten others", newer.length === 10 && !newer.some((one) => recovery.includes(one)))
  secrets.push(...newer)
  await does(ada, submit(ada, "two-factor-manage", { kind: "recovery", answer: recovery[3]! }, "button[value=off]"), wrongAnswer)

  // Organizations.
  const slug = `acme-${Date.now()}`
  await does(ada, submit(ada, "organization-create", { name: "Acme", slug }), "Organization created.")
  await does(ada, submit(ada, "organization-create", { name: "Again", slug }), "That URL name is taken.")
  await has(ada, "#organizations li", "Acme (owner)")
  await does(ada, () => ada.locator("#organizations").getByRole("button", { name: "Make active" }).click(), "Active: Acme.")
  await has(ada, "#members li", `${adaEmail} (owner)`)
  await does(ada, submit(ada, "invite", { email: benEmail, role: "member" }), "Invitation sent.")
  const invitation = await link(benEmail, "You are invited to join Acme")
  check("the letter leads to the app's page", invitation.startsWith(`${home}/accept-invitation#id=`))
  await ada.goto(invitation)
  await has(ada, "#invitation", "This invitation is not for you, or is used or expired.")
  await ada.goto(home)

  await ben.goto(invitation)
  await has(ben, "#invitation", `${adaEmail} invites you to join Acme as member.`)
  await does(ben, () => ben.getByRole("button", { name: "Accept the invitation" }).click(), "You joined Acme.")
  check("the invitation is gone from the address bar", ben.url() === `${home}/`)
  await has(ben, "#organizations li", "Acme (member)")
  await does(ben, () => ben.locator("#organizations").getByRole("button", { name: "Make active" }).click(), "Active: Acme.")
  const friend = `friend${Date.now()}@example.com`
  const refused = ben.waitForResponse((reply) => reply.url().endsWith("/api/auth/org/invitations/create"))
  await does(ben, submit(ben, "invite", { email: friend, role: "member" }), "You are not allowed to do that.")
  check("the server refused it, and sent nothing", (await refused).status() === 403 && (await letters(friend, "You are invited")).length === 0)

  await ada.reload()
  const benRow = ada.locator("#members li", { hasText: benEmail })
  await benRow.locator("select").selectOption("admin")
  await does(ada, () => benRow.getByRole("button", { name: "Change role" }).click(), "Role changed.")
  await has(ada, "#members li", `${benEmail} (admin)`)
  await does(ben, submit(ben, "invite", { email: friend, role: "member" }), "Invitation sent.")
  await letter(friend, "You are invited to join Acme")
  await does(ada, () => benRow.getByRole("button", { name: "Remove" }).click(), "Member removed.")
  await gone(ada, "#members li:nth-child(2)")
  const reread = ben.waitForResponse((reply) => reply.url().endsWith("/api/auth/org/active"))
  await ben.reload()
  check("Ben has no active organization", await (await reread).json() === null)
  await has(ben, "#two-factor-status", "Off.")
  check("Ben's page no longer has it", await ben.locator("#organizations li").count() === 0 && await ben.locator("#active").isHidden())

  // API keys.
  await does(ada, submit(ada, "key-create", { name: "laptop", for: "user" }), "Copy the key now: it is shown once.")
  const mine = await textOf(ada, "#new-key")
  await does(ada, submit(ada, "key-create", { name: "deploy", for: "organization" }), "Copy the key now: it is shown once.")
  const theirs = await textOf(ada, "#new-key")
  secrets.push(mine, theirs)
  await has(ada, "#my-keys li", "laptop")
  await has(ada, "#organization-keys li", "deploy")
  const { user } = await ada.evaluate(() => fetch("/api/auth/session").then((reply) => reply.json())) as { user: { id: string } }
  const { organization } = await ada.evaluate(() => fetch("/api/auth/org/active").then((reply) => reply.json())) as { organization: { id: string } }
  const asAda = await hello(mine)
  check("Ada's key says it is hers", asAda.status === 200 && asAda.body!.owner.kind === "user" && asAda.body!.owner.id === user.id)
  const asAcme = await hello(theirs)
  check("the organization's key says whose it is", asAcme.status === 200 && asAcme.body!.owner.kind === "organization" && asAcme.body!.owner.id === organization.id)
  check("a made-up key is 401", (await hello(`example_${randomBytes(32).toString("base64url")}`)).status === 401)
  check("no key is 401", (await hello()).status === 401)
  check("a session cookie alone is 401", await ada.evaluate(() => fetch("/api/hello").then((reply) => reply.status)) === 401)
  await ada.reload()
  await has(ada, "#my-keys li", "laptop")
  check("a key is not shown again", !(await ada.content()).includes(mine) && !(await ada.content()).includes(theirs))
  await does(ada, () => ada.locator("#my-keys li", { hasText: "laptop" }).getByRole("button", { name: "Delete" }).click(), "Key deleted.")
  check("a deleted key is 401, the other still works", (await hello(mine)).status === 401 && (await hello(theirs)).status === 200)

  // Device login. The test is the tool.
  const asked = (await tool("/device/code", { client_id: "example-cli", device_name: "test laptop" })).body
  check("the code leads to the app's page", asked.verification_uri_complete === `${home}/device?user_code=${asked.user_code}`)
  const waiting = await poll(asked.device_code!)
  check("the tool waits", waiting.status === 400 && waiting.body.error === "authorization_pending")
  await ada.goto(asked.verification_uri_complete!)
  await ada.waitForSelector("#device-look", { state: "visible" })
  check("the code is filled in", await ada.inputValue("#device-look input") === asked.user_code)
  check("nothing can be approved before it is shown", await ada.locator("#device-approve").isHidden())
  await does(ada, () => ada.click("#device-look button"), "Check who is asking, then approve or deny.")
  const who = await textOf(ada, "#device-who")
  check("the page says who asks", who.includes("Example command line") && who.includes(`"test laptop"`))
  await does(ada, () => ada.click("#device-approve"), "Approved. Go back to your device.")
  const approved = await poll(asked.device_code!)
  check("the tool gets a key", approved.status === 200 && approved.body.token_type === "Bearer" && approved.body.scope === "hello:read")
  secrets.push(approved.body.access_token!)
  const asDevice = await hello(approved.body.access_token)
  check("and it works", asDevice.status === 200 && asDevice.body!.owner.id === user.id && asDevice.body!.name === "example-cli")
  await ada.reload()
  await has(ada, "#my-keys li", "example-cli")

  const second = (await tool("/device/code", { client_id: "example-cli" })).body
  await ada.goto(`${home}/device`)
  // As people type it.
  await does(ada, submit(ada, "device-look", { userCode: second.user_code!.toLowerCase().replace("-", " ") }), "Check who is asking, then approve or deny.")
  await does(ada, () => ada.click("#device-deny"), "Denied.")
  const denied = await poll(second.device_code!)
  check("the tool hears no", denied.status === 400 && denied.body.error === "access_denied")
  await does(ada, submit(ada, "device-look", { userCode: second.user_code! }), "That code is wrong, expired or decided already.")

  // The organization goes, and its key with it.
  await ada.goto(home)
  await does(ada, () => ada.click("#organization-delete"), "Organization deleted.")
  await gone(ada, "#organizations li")
  check("its key stops working", (await hello(theirs)).status === 401)

  await does(ada, submit(ada, "two-factor-manage", { kind: "recovery", answer: newer[0]! }, "button[value=off]"), "Two-factor is off.")
  await has(ada, "#two-factor-status", "Off.")
  await letter(adaEmail, "Two-factor sign-in was turned off")

  // A slow answer must not put anything back on a page that has signed out.
  await signOutBefore(ada, "**/api/auth/api-key/create", submit(ada, "key-create", { name: "late", for: "user" }))
  check("a key that arrives after signing out is not shown", await textOf(ada, "#new-key") === "")
  await does(ada, submit(ada, "sign-in", { email: adaEmail, password }), "Signed in.")
  await has(ada, "#my-keys li", "late")
  await signOutBefore(ada, "**/api/auth/api-key/list*", submit(ada, "key-create", { name: "later", for: "user" }))
  check("a list that arrives after signing out is not drawn", await ada.locator("#my-keys li").count() === 0)

  for (const page of [ada, ben]) {
    const stored = await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))
    check("no secret is stored in the browser", !secrets.some((one) => stored.includes(one)))
  }
  check(`no script errors ${errors.join(" ")}`, errors.length === 0)
  check(`every list could be read ${unread.join(" ")}`, unread.length === 0)
}

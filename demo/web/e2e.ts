// The page in a real browser against the real demo server. Build both, start the server with
// `ORIGIN=http://localhost:3000`, then: bun e2e.ts
// SHOTS=folder also takes screenshots. A server takes a limited number of runs, so restart it now and then.
import { createHmac } from "node:crypto"
import jsQR from "jsqr"
import { type BrowserContext, chromium, type Page } from "playwright-core"

const home = "http://localhost:3000"
const shots = process.env.SHOTS

const check = (what: string, ok: boolean) => {
  if (!ok) throw new Error(`failed: ${what}`)
  console.log(`ok  ${what}`)
}

/** Every refusal the test causes on purpose, or that is how the page learns that nobody is signed in. */
const expected = new Set([
  "GET /api/auth/session 401",
  "POST /api/auth/sign-up/confirm 400",
  "POST /api/auth/second-step 401",
  // Two-factor turned on in a session that never passed it.
  "POST /api/auth/api-key/create 403",
  // The only owner can't leave.
  "POST /api/auth/org/leave 409",
  // A wrong password, on purpose.
  "POST /api/auth/sign-in/email 401",
  // A used invitation.
  "GET /api/auth/org/invitation 404",
])
const problems: string[] = []

const watch = async (context: BrowserContext) => {
  // A browser writes this to the console too, but not in every version.
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => console.error(`policy: ${event.violatedDirective} ${event.blockedURI}`))
  })
  context.on("page", (page) => {
    page.on("pageerror", (error) => problems.push(`script: ${error}`))
    page.on("console", (message) => {
      // Refusals are judged by their status below, where the address is known.
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(`console: ${message.text()}`)
    })
    page.on("requestfailed", (request) => {
      const why = request.failure()?.errorText
      if (why !== "net::ERR_ABORTED") problems.push(`request: ${request.url()} ${why}`)
    })
    page.on("response", (response) => {
      const what = `${response.request().method()} ${new URL(response.url()).pathname} ${response.status()}`
      if (response.status() >= 400 && !expected.has(what)) problems.push(`refused: ${what}`)
    })
  })
}

/** Does it and waits for what the status line then says. */
const does = async (page: Page, action: () => Promise<unknown>, text: string | RegExp) => {
  await page.evaluate(() => { document.getElementById("say")!.textContent = "" })
  await action()
  const wanted = typeof text === "string" ? { text, pattern: "" } : { text: "", pattern: text.source }
  await page.waitForFunction(({ text, pattern }) => {
    const said = document.getElementById("say")?.textContent ?? ""
    return pattern ? new RegExp(pattern).test(said) : said === text
  }, wanted, { timeout: 15_000 }).catch(async () => { throw new Error(`wanted "${text}", got "${await page.textContent("#say")}"`) })
  console.log(`ok  the page says: ${await page.textContent("#say")}`)
}

const has = async (page: Page, selector: string, text: string) => {
  await page.locator(selector, { hasText: text }).first().waitFor({ timeout: 10_000 })
    .catch(async () => { throw new Error(`wanted "${text}" in ${selector}, got "${await page.locator(selector).allTextContents()}"`) })
}

const narrow = async (page: Page, where: string) => {
  const before = page.viewportSize()!
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    if (await page.locator("#stage").count()) await page.locator("#stage.ready").waitFor()
    await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
    const over = await page.evaluate(() => {
      const root = document.documentElement
      return root.scrollWidth - root.clientWidth
    })
    check(`no sideways scrolling at ${width} px: ${where}`, over <= 0)
  }
  await page.setViewportSize(before)
}

/** Everything a finger presses is 44 px high and wide. Links inside a sentence are text. */
const targets = async (page: Page, where: string) => {
  const small = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>("button, input, select, summary, .foot a, .back")].flatMap((element) => {
      const { width, height } = element.getBoundingClientRect()
      if (height && element.matches("#forms button, #forms summary")) {
        const ink = document.createElement("canvas").getContext("2d")!
        ink.font = '500 14px "Geist Variable"'
        if (width < ink.measureText(element.textContent!.trim()).width) return ["clipped " + element.textContent]
      }
      return height && (height < 44 || width < 44) ? [`${element.outerHTML.slice(0, 80)} ${width}x${height}`] : []
    }))
  check(`targets of 44 px: ${where} ${small.join(", ")}`, small.length === 0)
}

const shot = async (page: Page, name: string) => {
  if (!shots) return
  const before = page.viewportSize()!
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    // Let the canvas resize before capturing the page.
    await page.waitForTimeout(700)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: true })
    await page.emulateMedia({ colorScheme: "dark" })
    await page.waitForTimeout(150)
    await page.screenshot({ path: `${shots}/${name}-${width}-dark.png`, fullPage: true })
    await page.emulateMedia({ colorScheme: "light" })
  }
  await page.setViewportSize(before)
}

const totp = (secret: Buffer, step: number) => {
  const message = Buffer.alloc(8)
  message.writeBigUInt64BE(BigInt(step))
  const mac = createHmac("sha1", secret).update(message).digest()
  return String((mac.readUInt32BE(mac[19]! & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0")
}
const fromBase32 = (text: string) => {
  const bits = [...text].map((letter) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0")).join("")
  return Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)))
}

/** Reads the QR code that the page drew, the way a phone would. */
const scan = async (page: Page) => {
  const image = page.locator("#panel-two-factor svg.qr")
  const size = Number((await image.getAttribute("viewBox"))!.split(" ")[2])
  const path = (await image.locator("path").getAttribute("d"))!
  const scale = 4
  const width = size * scale
  const pixels = new Uint8ClampedArray(width * width * 4).fill(255)
  for (const [, x, y] of path.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) {
    for (let row = 0; row < scale; row++) {
      for (let column = 0; column < scale; column++) {
        const at = ((Number(y) * scale + row) * width + Number(x) * scale + column) * 4
        pixels.set([0, 0, 0], at)
      }
    }
  }
  return jsQR(pixels, width, width)?.data
}

const address = (page: Page) => page.inputValue("#address")
const password = (page: Page) => page.inputValue("#password")
const nameOf = (of: string) => of.split("@")[0]!.split("-").slice(0, 2).join(" ")
const signedInAs = async (page: Page, of: string) => { await has(page, "#hi", `Hello, ${nameOf(of)}`) }
const newest = (page: Page, subject: string) => page.locator("#letters .letter", { hasText: subject }).first()
const open = (page: Page, subject: string) => newest(page, subject).locator(".go").click()
const panel = (page: Page, tab: string) => page.locator(`#panel-${tab}`)
const press = (page: Page, tab: string, name: string | RegExp) => panel(page, tab).getByRole("button", { name, exact: true }).click()
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true }).click()
const kept = (page: Page, what: string) => page.locator("#rows > div", { has: page.locator("dt", { hasText: new RegExp(`^${what}$`) }) })
const signOut = (page: Page) => does(page, () => page.click("#bye"), "Signed out. The session is gone from the server too.")

const browser = await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] })
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: home })
  await watch(context)
  const page = await context.newPage()

  /** The same account in another browser, which is another visitor of the demo. */
  const elsewhere = async (userAgent: string, email: string, secret: string) => {
    const context = await browser.newContext({ userAgent })
    await watch(context)
    const other = await context.newPage()
    await other.goto(`${home}/privacy`)
    await other.evaluate(([email, password]) =>
      fetch("/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password }) }),
    [email, secret] as const)
    await other.goto(home)
    await signedInAs(other, email)
    return { context, page: other }
  }

  // First visit.
  await page.goto(home)
  await page.locator("#stage.ready").waitFor()
  await page.waitForFunction(() => (document.getElementById("address") as HTMLInputElement | null)?.value)
  const ada = await address(page)
  const first = await password(page)
  check("an address is made up", /^[a-z]+-[a-z]+-[a-z0-9]{6}@demo\.blood-oath\.dev$/.test(ada))
  check("a password of three words and a number is made up", /^[a-z]+-[a-z]+-[a-z]+-\d\d$/.test(first))
  const form = page.locator("#out")
  check("the fields have labels", await form.getByLabel("Address").count() === 1 && await form.getByLabel("Password", { exact: true }).count() === 1)
  check("the address can't be changed", !await page.locator("#address").isEditable())
  check("the fields say what they are", await page.getAttribute("#address", "autocomplete") === "username webauthn"
    && await page.getAttribute("#password", "autocomplete") === "new-password")
  await has(page, "#out", "Don't use a password of your own.")
  const scheme = () => page.evaluate(() => getComputedStyle(document.documentElement).colorScheme)
  check("light, as the system", await scheme() === "light dark")
  await page.click("#theme")
  await page.reload()
  check("a chosen dark stays after a reload", await scheme() === "dark")
  await page.click("#theme")
  check("and light again", await scheme() === "light dark" && await page.evaluate(() => localStorage.length) === 0)
  check("the countdown runs", /^\d\d:\d\d:\d\d$/.test((await page.textContent("#clock"))!))
  await has(page, "#letters", "No e-mails yet.")
  await narrow(page, "first visit")
  await targets(page, "first visit")
  await shot(page, "first-visit")

  await page.reload()
  await page.locator("#stage.ready").waitFor()
  await page.waitForFunction(() => (document.getElementById("address") as HTMLInputElement | null)?.value)
  check("a reload keeps the person", await address(page) === ada && await password(page) === first)

  // Sign up, and open the letter. A second press while it works does nothing.
  await does(page, () => page.dblclick("#up"), "Open the email in your inbox and choose Confirm and sign in.")
  await page.locator("#rows .new").first().waitFor({ state: "attached" })
  await page.locator("#rows .new").first().waitFor({ state: "detached", timeout: 5000 })
  check("two presses, one letter", await page.locator("#letters .letter").count() === 1)
  check("focus is on the letter", await page.evaluate(() => document.activeElement?.classList.contains("go") === true))
  const letter = newest(page, "Confirm your address")
  check("the letter shows no raw link", !(await letter.textContent())!.includes("http"))
  await has(page, "#rows", "in your e-mail")
  await does(page, () => open(page, "Confirm your address"), "Welcome.")
  await signedInAs(page, ada)
  await page.locator("#letters .letter.used").waitFor()
  await has(page, "#rows", "$argon2id$")
  check("the ledger has both sides", (await kept(page, "password").textContent())!.includes(first))
  await has(page, "#rows", "in a cookie scripts can't read")
  await narrow(page, "signed in")
  await targets(page, "signed in")
  await shot(page, "signed-in")

  await does(page, () => open(page, "Confirm your address"), "This link is wrong, used or expired.")
  await signedInAs(page, ada)

  // The tabs, by keyboard.
  await page.getByRole("tab", { name: "Passkeys" }).focus()
  await page.keyboard.press("ArrowRight")
  check("an arrow moves to the next tab", await page.getAttribute("#tab-two-factor", "aria-selected") === "true" && await panel(page, "two-factor").isVisible())
  await page.keyboard.press("End")
  check("End goes to the last tab", await page.evaluate(() => document.activeElement?.id === "tab-account"))
  await page.keyboard.press("Home")

  // Passkeys. Nobody touches the authenticator unless `touching` says so, or the offer in the fields
  // would sign in by itself.
  const cdp = await context.newCDPSession(page)
  await cdp.send("WebAuthn.enable")
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
      isUserVerified: true, automaticPresenceSimulation: false,
    },
  })
  const touching = async (action: () => Promise<unknown>) => {
    await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: true })
    try { await action() } finally {
      await cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled: false })
    }
  }
  check("passkey source", (await page.getAttribute("#feature-source", "href"))?.endsWith("/oath.passkeys") === true)
  await has(page, "#panel-passkeys", "No passkeys yet")
  await touching(() => does(page, () => press(page, "passkeys", "Add one"), "Passkey added."))
  await has(page, "#panel-passkeys", "This device")
  await has(page, "#rows", "stays in your device")
  await press(page, "passkeys", "Rename This device")
  await page.getByLabel("New name").fill("Old laptop")
  await does(page, () => press(page, "passkeys", "Save"), "Passkey renamed.")
  await has(page, "#panel-passkeys", "Old laptop")

  const started = () => page.waitForResponse((reply) => reply.url().endsWith("/sign-in/passkey/start"))
  let offered = started()
  await signOut(page)
  await offered
  check("after signing out, the button says sign in", await page.textContent("#up") === "Sign in"
    && await page.getAttribute("#password", "autocomplete") === "current-password webauthn")
  check("focus is on it", await page.evaluate(() => document.activeElement?.id === "up"))
  await narrow(page, "signed out")
  await page.fill("#password", "a-slip-of-the-hand-1")
  await does(page, () => page.click("#up"), "Wrong address or password.")
  offered = started()
  await page.reload()
  await offered
  await page.waitForFunction(() => (document.getElementById("password") as HTMLInputElement | null)?.value)
  check("a wrong password doesn't replace the right one", await password(page) === first)
  await touching(() => does(page, () => page.click("#use-passkey"), "Signed in."))
  await signedInAs(page, ada)
  offered = started()
  await signOut(page)
  await offered
  // The same from the autofill of the fields. The virtual authenticator picks it by itself. The page is
  // left first, or the offer that is open would be answered before the new one.
  await page.goto(`${home}/privacy`)
  await touching(async () => {
    await page.goto(home)
    await has(page, "#say", "Signed in.")
  })
  await signedInAs(page, ada)

  // Another browser, signed in as the same person before two-factor is on.
  const early = await elsewhere("Early bird", ada, first)

  // Two-factor.
  await tab(page, "2FA")
  await does(page, () => press(page, "two-factor", "Turn on"), "Enter the first code of your app.")
  const shown = (await panel(page, "two-factor").locator("[data-testid=secret]").textContent())!
  const link = (await panel(page, "two-factor").locator("a").getAttribute("href"))!
  check("the address is for authenticator apps", link.startsWith("otpauth://totp/") && link.includes(shown))
  check("the QR code holds that address", await scan(page) === link)
  await narrow(page, "two-factor setup")
  await shot(page, "two-factor")
  await press(page, "two-factor", "Copy authenticator secret")
  check("the secret copies exactly", await page.evaluate(() => navigator.clipboard.readText()) === shown)
  const secret = fromBase32(shown)
  let step = Math.floor(Date.now() / 30_000)
  await page.getByLabel("The first code of your app").fill(totp(secret, step))
  await does(page, () => press(page, "two-factor", "Confirm"), "Two-factor is on. Keep your recovery codes.")
  await panel(page, "two-factor").locator(".codes li").first().waitFor()
  const codes = await panel(page, "two-factor").locator(".codes li").allTextContents()
  check("ten recovery codes, shown once", codes.length === 10)
  await press(page, "two-factor", "Copy recovery codes")
  check("the ten codes copy on separate lines", await page.evaluate(() => navigator.clipboard.readText()) === codes.join("\n"))
  await has(page, "#rows", "in your app")
  await has(page, "#rows", "shown to you once")
  await press(page, "two-factor", "I kept them")
  await panel(page, "two-factor").locator(".codes").waitFor({ state: "detached" })
  await has(page, "#panel-two-factor", "Two-factor is on")
  check("and then gone", !(await panel(page, "two-factor").textContent())!.includes(codes[0]!))
  // A session from before two-factor never passed the second step, so a risky call asks for it.
  await tab(early.page, "API keys")
  await does(early.page, () => press(early.page, "keys", "Create"), "Answer your second step again, then retry.")
  check("focus is on the question", await early.page.evaluate(() => document.activeElement?.id === "again-answer"))
  await early.page.selectOption("#again-kind", "recovery")
  await early.page.fill("#again-answer", codes[0]!)
  await targets(early.page, "a second step again")
  await does(early.page, () => early.page.locator("#again").getByRole("button", { name: "Continue" }).click(), "Done. Now try again.")
  await does(early.page, () => press(early.page, "keys", "Create"), "Copy the key now: it is shown once.")
  await does(early.page, () => press(early.page, "keys", "Delete Script key 1"), "Key deleted.")
  await signOut(early.page)
  await early.context.close()
  await signOut(page)
  await does(page, () => page.click("#up"), "Enter your code.")
  await page.fill("#second-answer", totp(secret, step) === "000000" ? "111111" : "000000")
  await does(page, () => page.click("#second-go"), "That code is wrong or already used.")
  step += 1
  await page.fill("#second-answer", totp(secret, step))
  await does(page, () => page.click("#second-go"), "Signed in.")
  await signedInAs(page, ada)
  // The passkey is a second step too.
  await signOut(page)
  await does(page, () => page.click("#up"), "Enter your code.")
  await narrow(page, "second step")
  await targets(page, "second step")
  await touching(() => does(page, () => page.click("#second-passkey"), "Signed in."))
  await signedInAs(page, ada)
  await tab(page, "2FA")
  await press(page, "two-factor", "Turn off")
  await panel(page, "two-factor").locator("select").selectOption("recovery")
  await page.getByLabel("Code", { exact: true }).locator("visible=true").fill(codes[1]!)
  await does(page, () => press(page, "two-factor", "Turn off"), "Two-factor is off.")
  await tab(page, "Passkeys")
  await press(page, "passkeys", "Remove Old laptop")
  await has(page, "#panel-passkeys", "No passkeys yet")

  // An API key.
  await tab(page, "API keys")
  await has(page, "#panel-keys", "No keys yet")
  await does(page, () => press(page, "keys", "Create"), "Copy the key now: it is shown once.")
  const key = (await panel(page, "keys").locator("[data-testid=key]").textContent())!
  check("the key is shown", key.startsWith("demo_"))
  await press(page, "keys", "Copy API key")
  await has(page, 'button[aria-label="Copy API key"]', "✓ Copied")
  check("the copied key is complete", await page.evaluate(() => navigator.clipboard.readText()) === key)
  await does(page, () => press(page, "keys", "Try it"), "The server answered.")
  await has(page, "#panel-keys [data-testid=reply]", "200")
  await has(page, "#panel-keys [data-testid=reply]", "Script key 1")
  await narrow(page, "a new key")
  await shot(page, "api-key")
  await does(page, () => press(page, "keys", "Delete Script key 1"), "Key deleted.")
  check("a deleted key opens nothing", (await fetch(`${home}/api/hello`, { headers: { Authorization: `Bearer ${key}` } })).status === 401)

  // Sessions: the same person in another browser, then ended from here.
  await (await elsewhere("Somewhere else", ada, first)).context.close()
  await tab(page, "Sessions")
  await has(page, "#panel-sessions", "Another browser")
  await narrow(page, "sessions")
  await shot(page, "sessions")
  await targets(page, "sessions")
  await does(page, () => panel(page, "sessions").locator(".item", { hasText: "Another browser" }).getByRole("button", { name: "End", exact: true }).click(), "Session ended.")
  await does(page, () => press(page, "sessions", "End all others"), "Ended 0 sessions.")

  // A second person, and an invitation between the two.
  await signOut(page)
  await does(page, () => page.click("#else"), /^Meet /)
  const bea = await address(page)
  check("another address", bea !== ada)
  await does(page, () => page.click("#up"), "Open the email in your inbox and choose Confirm and sign in.")
  check("letters say whom they are for", (await newest(page, "Confirm your address").textContent())!.includes(`to ${nameOf(bea)}`))
  await does(page, () => open(page, "Confirm your address"), "Welcome.")
  await signedInAs(page, bea)

  await does(page, () => page.selectOption("#person", ada), `Now you are ${nameOf(ada)}.`)
  check("switching signs out", await page.locator("#in").isHidden() && await address(page) === ada)
  await does(page, () => page.click("#up"), "Welcome back.")
  await tab(page, "Orgs")
  await page.getByLabel("Found one, called").fill("The Coven")
  await does(page, () => press(page, "orgs", "Create"), "Organization created.")
  await has(page, "#panel-orgs", "You are the owner. 1 member")
  await has(page, "#rows", "its name")
  await panel(page, "orgs").getByLabel("Who to invite").selectOption(bea)
  await does(page, () => press(page, "orgs", "Invite"), `An e-mail is waiting for ${nameOf(bea)}.`)
  await does(page, () => open(page, "You are invited to join The Coven"), `Sign in as ${nameOf(bea)} to see the invitation.`)
  check("the invited person's form", await address(page) === bea)
  await does(page, () => page.click("#up"), "Welcome back.")
  await has(page, "#panel-orgs", "Invitation to The Coven")
  await does(page, () => press(page, "orgs", "Accept"), "You joined The Coven.")
  await has(page, "#panel-orgs", "You are a member. 2 members")
  await page.locator("#letters .letter.used", { hasText: "You are invited" }).waitFor()
  await does(page, () => open(page, "You are invited to join The Coven"), "This invitation is not for you, or is used or expired.")

  await does(page, () => page.selectOption("#person", ada), `Now you are ${nameOf(ada)}.`)
  await does(page, () => page.click("#up"), "Welcome back.")
  await tab(page, "Orgs")
  await panel(page, "orgs").getByLabel(`Role of ${nameOf(bea)}`).selectOption("admin")
  await does(page, () => press(page, "orgs", "Change role"), "Role changed.")
  await has(page, "#panel-orgs", "admin")
  await narrow(page, "organizations")
  await targets(page, "organizations")
  await shot(page, "orgs")
  await does(page, () => press(page, "orgs", `Remove ${nameOf(bea)}`), "Member removed.")
  await has(page, "#panel-orgs", "You are the owner. 1 member")
  await does(page, () => press(page, "orgs", "Leave"), "An organization needs an owner.")

  // Declined, then accepted and left again.
  const become = async (of: string) => {
    await does(page, () => page.selectOption("#person", of), `Now you are ${nameOf(of)}.`)
    await does(page, () => page.click("#up"), "Welcome back.")
    await tab(page, "Orgs")
  }
  const invite = async () => {
    await panel(page, "orgs").getByLabel("Who to invite").selectOption(bea)
    await does(page, () => press(page, "orgs", "Invite"), `An e-mail is waiting for ${nameOf(bea)}.`)
  }
  await invite()
  await become(bea)
  await does(page, () => press(page, "orgs", "Decline"), "Invitation declined.")
  await has(page, "#panel-orgs", "Found one, called")
  await become(ada)
  await invite()
  await become(bea)
  await does(page, () => press(page, "orgs", "Accept"), "You joined The Coven.")
  await does(page, () => press(page, "orgs", "Leave"), "You left The Coven.")
  await has(page, "#panel-orgs", "Found one, called")
  await become(ada)
  await does(page, () => press(page, "orgs", "Delete organization"), "Organization deleted.")
  await has(page, "#panel-orgs", "Found one, called")

  // The account: another password, another address, a forgotten password, and gone.
  await tab(page, "Account")
  await panel(page, "account").getByText("Change password").click()
  const changed = await page.getByLabel("New password").inputValue()
  await does(page, () => press(page, "account", "Change"), "Password changed. Your other sessions have ended.")
  await signOut(page)
  check("the form has the new password", await password(page) === changed && changed !== first)
  await does(page, () => page.click("#up"), "Welcome back.")

  await tab(page, "Account")
  await panel(page, "account").getByText("Change address").click()
  await narrow(page, "account")
  await shot(page, "account")
  await targets(page, "account")
  await panel(page, "account").getByLabel("New address").selectOption("")
  await does(page, () => press(page, "account", "Send a link"), /^An e-mail is waiting at /)
  // Opened while signed out: it waits until the one who asked signs in.
  await signOut(page)
  await does(page, () => open(page, "Confirm your new address"), "Sign in to use the new address.")
  await does(page, () => page.click("#up"), "Your address was changed.")
  const moved = await page.locator("#person").inputValue()
  check("the account is at the new address", moved !== ada && moved !== bea)
  await signedInAs(page, moved)

  await signOut(page)
  await does(page, () => page.click("#forgot"), "Check your inbox.")
  await open(page, "Reset your password")
  await page.locator("#link").waitFor()
  const next = await page.inputValue("#link-password")
  check("a new password is made up", /^[a-z]+-[a-z]+-[a-z]+-\d\d$/.test(next))
  await narrow(page, "a new password")
  await does(page, () => page.click("#link-go"), "Saved. Sign in with your new password.")
  await does(page, () => page.click("#up"), "Welcome back.")
  await tab(page, "Account")
  await panel(page, "account").getByText("Delete account", { exact: true }).first().click()
  await press(page, "account", "Delete account")
  await does(page, () => press(page, "account", "Yes, delete it"), "Your account is gone.")
  // The ledger is read again, and then the form knows that there is no account.
  await page.getByRole("button", { name: "Sign up", exact: true }).waitFor()

  // Signed up twice with two passwords: the older letter asks for the older one.
  await does(page, () => page.click("#else"), /^Meet /)
  const older = await password(page)
  await does(page, () => page.click("#up"), "Open the email in your inbox and choose Confirm and sign in.")
  await page.fill("#password", "another-made-up-one-11")
  await does(page, () => page.click("#up"), "Open the email in your inbox and choose Confirm and sign in.")
  // A wrong password, on purpose.
  expected.add("POST /api/auth/sign-up/confirm 401")
  await does(page, () => page.locator("#letters .letter").nth(1).locator(".go").click(), "Wrong address or password.")
  await page.fill("#link-password", older)
  await does(page, () => page.click("#link-go"), "Welcome.")
  await signOut(page)

  // A link opened in a new tab, which doesn't know the password.
  await does(page, () => page.click("#else"), /^Meet /)
  const cy = await address(page)
  const chosen = await password(page)
  await does(page, () => page.click("#up"), "Open the email in your inbox and choose Confirm and sign in.")
  const mine = await page.evaluate(() => fetch("/demo/mine").then((reply) => reply.json())) as { letters: { to: string; link: string | null }[] }
  const confirm = mine.letters.find((one) => one.to === cy)!.link!
  const second = await context.newPage()
  await second.goto(confirm)
  await second.locator("#link-password").waitFor()
  check("the token is gone from the address bar", !second.url().includes("token"))
  await second.fill("#link-password", "not-my-password-1")
  await does(second, () => second.click("#link-go"), "Wrong address or password.")
  await second.fill("#link-password", chosen)
  await does(second, () => second.click("#link-go"), "Welcome.")
  await signedInAs(second, cy)
  check("and the page is at home again", second.url() === `${home}/`)
  await second.close()

  // The same tab knows it, so one press is enough.
  await signedInAs(page, cy)
  await signOut(page)
  await does(page, () => page.click("#forgot"), "Check your inbox.")

  // Wiped somewhere else: the tab hears of it when it is looked at again.
  await does(page, async () => {
    await page.evaluate(async () => {
      await fetch("/demo/wipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      document.dispatchEvent(new Event("visibilitychange"))
    })
  }, "Your data was deleted.")
  check("with somebody new", await address(page) !== cy)

  // Keyboard submission must use this form, even when there are earlier buttons.
  await page.focus("#address")
  await page.keyboard.press("Tab")
  check("Tab reaches the password", await page.evaluate(() => document.activeElement?.id === "password"))
  await does(page, () => page.keyboard.press("Enter"), "Open the email in your inbox and choose Confirm and sign in.")
  const gone = await address(page)
  await does(page, () => page.click("#now"), "Your data was deleted.")
  check("a new address", await address(page) !== gone)
  check("no letters and nothing kept", await page.locator("#letters .letter").count() === 0 && (await page.textContent("#rows"))!.trim() === "nothing")
  check("the tab holds only the new one", !(await page.evaluate(() => JSON.stringify({ ...sessionStorage }))).includes(gone))
  check("focus is on sign up", await page.evaluate(() => document.activeElement?.id === "up"))

  // The night passes: the server forgets, and the page hears of it when its countdown ends.
  const late = await browser.newContext()
  await watch(late)
  const night = await late.newPage()
  await night.clock.install()
  await night.goto(home)
  await night.waitForFunction(() => (document.getElementById("address") as HTMLInputElement | null)?.value)
  const before = await address(night)
  await night.evaluate(() => fetch("/demo/wipe", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }))
  await does(night, async () => {
    await night.clock.fastForward("24:00:00")
    await night.clock.runFor(10_000)
  }, "The demo was reset.")
  check("somebody new in the morning", await address(night) !== before)
  await late.close()

  // The two pages of text.
  for (const [path, heading] of [["privacy", "Privacy"], ["terms", "Terms"]] as const) {
    await page.goto(`${home}/${path}`)
    check(`the ${path} page`, await page.textContent("h1") === heading)
    await narrow(page, path)
    await targets(page, path)
    await shot(page, path)
  }

  check(`no errors, refusals or policy violations:\n${problems.join("\n")}`, problems.length === 0)
} catch (error) {
  console.error(problems.join("\n"))
  throw error
} finally {
  await browser.close()
}

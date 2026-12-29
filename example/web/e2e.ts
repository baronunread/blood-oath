// The real client in a real browser against the real server.
// Start the example with its output in a file, then: LOG=that-file bun e2e.ts
// BROWSER=firefox or webkit uses Playwright's own, after `bunx playwright-core install`.
import { chromium, firefox, webkit, type Page } from "playwright-core"
import { features } from "./features.e2e.ts"
import { passkeys } from "./passkeys.e2e.ts"
import { github } from "./github.e2e.ts"

const home = "http://localhost:3000"
const email = `ada${Date.now()}@example.com`
const check = (what: string, ok: boolean) => {
  if (!ok) throw new Error(`failed: ${what}`)
  console.log(`ok  ${what}`)
}
/** The link in the newest letter with this subject. */
const link = async (subject: string, to = email) => {
  for (let i = 0; i < 50; i++) {
    const letter = (await Bun.file(process.env.LOG!).text()).split("--- to ").findLast((part) => part.startsWith(`${to}: ${subject}`))
    const found = letter?.match(/http\S+#token=\S+/)
    if (found) return found[0]
    await Bun.sleep(100)
  }
  throw new Error(`no letter: ${subject}`)
}
const said = async (page: Page, text: string) => {
  await page.waitForFunction((text) => document.getElementById("said")?.textContent === text, text, { timeout: 10_000 })
    .catch(async () => { throw new Error(`wanted "${text}", got "${await page.textContent("#said")}"`) })
  console.log(`ok  the page says: ${text}`)
}
const fill = async (page: Page, form: string, fields: Record<string, string>) => {
  for (const [name, value] of Object.entries(fields)) await page.fill(`#${form} [name=${name}]`, value)
  await page.click(`#${form} button`)
}

// With the test environment set, the example points at a local pretend GitHub and `github` below
// runs the sign-in and linking checks. Without it the button must say GitHub is not set up.
const pretendGithub = Boolean(process.env.GITHUB_CLIENT_ID)

const browser = process.env.BROWSER === "firefox" ? await firefox.launch()
  : process.env.BROWSER === "webkit" ? await webkit.launch()
  : await chromium.launch({ executablePath: process.env.CHROME ?? "/usr/bin/google-chrome", args: ["--no-sandbox"] })
try {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  await page.goto(home)
  await said(page, "Not signed in.")

  if (!pretendGithub) {
    await page.click("#github")
    await said(page, "GitHub sign-in is not set up here.")
  }
  await page.goto(`${home}/api/auth/callback/github?code=x&state=y`)
  await said(page, "That sign-in was used, expired or started in another browser.")
  check("the error is gone from the address bar", page.url() === `${home}/`)

  await fill(page, "sign-up", { name: "Ada", email, password: "correct horse" })
  await said(page, "Check your e-mail for a link.")
  await fill(page, "sign-in", { email, password: "correct horse" })
  await said(page, "Wrong e-mail or password.")

  await page.goto(await link("Confirm"))
  await page.waitForSelector("#confirm:not([hidden])")
  check("the token is gone from the address bar", !page.url().includes("token"))
  await fill(page, "confirm", { password: "not my password" })
  await said(page, "Wrong e-mail or password.")
  await fill(page, "confirm", { password: "correct horse" })
  await said(page, "Welcome.")
  await page.waitForFunction((email) => document.getElementById("note")?.textContent?.startsWith(`Only ${email}`), email)
  check("the app's own page knows the user", true)

  const cookies = await context.cookies()
  check("two cookies, hidden from scripts", cookies.length === 2 && cookies.every((cookie) => cookie.httpOnly && cookie.sameSite === "Lax"))
  check("scripts can't find the token anywhere", await page.evaluate((tokens) =>
    !tokens.some((token) => [document.cookie, JSON.stringify({ ...localStorage }), JSON.stringify({ ...sessionStorage }), document.documentElement.outerHTML].join().includes(token)), cookies.map((cookie) => cookie.value)))

  // A second browser, and a second tab in the first.
  const other = await (await browser.newContext({ userAgent: "Other" })).newPage()
  await other.goto(home)
  await fill(other, "sign-in", { email: email.toUpperCase(), password: "correct horse" })
  await said(other, "Signed in.")
  const tab = await context.newPage()
  await tab.goto(home)
  await tab.waitForSelector("#signed-in:not([hidden])")
  // The list arrives after the page has said who is signed in.
  await tab.waitForSelector("#sessions li:nth-child(2)")
  check("both sessions are listed", (await tab.locator("#sessions li").count()) === 2)

  await fill(page, "change", { currentPassword: "correct horse", newPassword: "a new password" })
  await said(page, "Password changed. Your other sessions have ended.")
  await other.reload()
  await said(other, "Not signed in.")

  await page.click("#sign-out")
  await said(page, "Signed out.")
  await tab.waitForSelector("#signed-out:not([hidden])", { timeout: 10_000 })
  check("the other tab noticed", true)

  await fill(page, "forgot", { email })
  await said(page, "If that address has an account, a link is on its way.")
  const reset = await link("Reset")
  await page.goto(reset)
  await fill(page, "reset", { password: "the third password" })
  await said(page, "Saved. Sign in with your new password.")
  await page.goto("about:blank")
  await page.goto(reset)
  await fill(page, "reset", { password: "the fourth password" })
  await said(page, "This link is wrong, used or expired.")
  await page.goto(home)
  await fill(page, "sign-in", { email, password: "the third password" })
  await said(page, "Signed in.")

  // Another site can't act for the user, though the browser is signed in.
  const evil = await context.newPage()
  await evil.route("http://evil.test/*", (route) => route.fulfill({ contentType: "text/html", body: "<form method=post enctype=text/plain><input name=x value=y></form>" }))
  await evil.goto("http://evil.test/")
  await evil.evaluate((home) => fetch(`${home}/api/auth/sign-out`, { method: "POST", mode: "no-cors", credentials: "include", body: "{}" }).catch(() => {}), home)
  await evil.evaluate((home) => { const form = document.forms[0]!; form.action = `${home}/api/auth/sign-out`; form.submit() }, home)
  await evil.waitForURL(`${home}/**`)
  check("another site's form is refused", (await evil.textContent("body"))!.includes("OriginNotAllowed"))
  await page.reload()
  await said(page, "Signed in.")

  // Another address. Signed in, the link is used at once, and every other session ends.
  const second = `second${email}`
  await fill(page, "change-email", { email: second, password: "not my password" })
  await said(page, "Wrong e-mail or password.")
  await fill(page, "change-email", { email: second, password: "the third password" })
  await said(page, "Check the new address for a link.")
  const elsewhere = await (await browser.newContext()).newPage()
  await elsewhere.goto(home)
  await fill(elsewhere, "sign-in", { email, password: "the third password" })
  await said(elsewhere, "Signed in.")
  await page.goto(await link("Confirm your new address", second))
  await said(page, "Your address was changed.")
  check("the link and its page are gone from the address bar", page.url() === `${home}/`)
  await page.waitForFunction((second) => document.getElementById("note")?.textContent?.startsWith(`Only ${second}`), second)
  await elsewhere.reload()
  await said(elsewhere, "Not signed in.")

  // Not signed in where the link opens: sign in there first. Somebody else's sign-in doesn't use it.
  const third = `third${email}`
  await fill(page, "change-email", { email: third, password: "the third password" })
  await said(page, "Check the new address for a link.")
  const stranger = `eve${email}`
  await fill(elsewhere, "sign-up", { name: "Eve", email: stranger, password: "correct horse" })
  await said(elsewhere, "Check your e-mail for a link.")
  await elsewhere.goto(await link("Confirm your address", stranger))
  await fill(elsewhere, "confirm", { password: "correct horse" })
  await said(elsewhere, "Welcome.")
  await elsewhere.click("#sign-out")
  await said(elsewhere, "Signed out.")
  const opened = await (await browser.newContext()).newPage()
  opened.on("pageerror", (error) => errors.push(String(error)))
  let tries = 0
  opened.on("request", (request) => { if (request.url().endsWith("/email/confirm")) tries++ })
  await opened.goto(await link("Confirm your new address", third))
  await opened.waitForSelector("#signed-out:not([hidden])")
  check("it asks to sign in", (await opened.textContent("#why")) === "Sign in to use the new address.")
  check("the token is gone from the address bar", !opened.url().includes("token"))
  check("GitHub is not offered, as it would lose the link", await opened.locator("#github").isHidden())
  await fill(opened, "sign-in", { email: stranger, password: "correct horse" })
  await said(opened, "This link is wrong, used or expired.")
  // Another tab makes the page read again who is signed in. That doesn't try the link again.
  const read = opened.waitForResponse((reply) => reply.url().endsWith("/api/auth/session"))
  await opened.evaluate(() => new BroadcastChannel("blood-oath").postMessage("changed"))
  await read
  await opened.waitForTimeout(500)
  check("the link is tried once for each sign-in", tries === 1)
  await opened.click("#sign-out")
  await said(opened, "Signed out.")

  // The session ends under the page. It asks to sign in again, and then uses the link.
  await opened.route("**/api/auth/email/confirm", async (route) => {
    await opened.context().clearCookies()
    await route.fulfill({ status: 401, json: { _tag: "Unauthorized", message: "Not signed in" } })
  }, { times: 1 })
  await fill(opened, "sign-in", { email: second, password: "the third password" })
  await said(opened, "Sign in first.")
  await opened.waitForSelector("#signed-out:not([hidden])")
  await fill(opened, "sign-in", { email: second, password: "the third password" })
  await said(opened, "Your address was changed.")
  await opened.waitForFunction((third) => document.getElementById("note")?.textContent?.startsWith(`Only ${third}`), third)
  check("no script errors", errors.length === 0)
  await features(browser)
  await passkeys(browser)
  if (pretendGithub) await github(browser)
} finally {
  await browser.close()
}

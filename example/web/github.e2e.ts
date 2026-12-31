// GitHub sign-in and linking: the real client and server against a local pretend GitHub.
// `e2e.ts` runs it when GITHUB_CLIENT_ID is set. CI sets GITHUB_WEB and GITHUB_API to the fake
// and both to http://127.0.0.1:4010, so no secret and no network are needed.
import type { Browser, Page } from "playwright-core"
import { check, does, has, home, letter, link, password, submit } from "./features.e2e.ts"
import { startFakeGithub, type FakeAccount, type FakeGitHub } from "./fake-github.ts"

const says = async (page: Page, text: string) => {
  await page.waitForFunction((text) => document.getElementById("said")?.textContent === text, text, { timeout: 10_000 })
    .catch(async () => { throw new Error(`wanted "${text}", got "${await page.textContent("#said")}" at ${page.url()}`) })
  console.log(`ok  the page says: ${text}`)
}

/** Clicks a button that leaves for GitHub, and waits for the app's page that comes back. */
const leaves = async (page: Page, selector: string, text: string) => {
  const loaded = page.waitForEvent("load")
  await page.click(selector)
  await loaded
  await says(page, text)
}

/** Waits until the page of the signed-in person names this address. */
const noteNames = async (page: Page, email: string) => {
  await page.waitForFunction((email) => document.getElementById("note")?.textContent?.startsWith(`Only ${email}`), email, { timeout: 10_000 })
    .catch(async () => { throw new Error(`the note does not name ${email}: "${await page.textContent("#note")}"`) })
  console.log(`ok  the app's own page knows ${email}`)
}

const cleanAddress = (page: Page) => {
  check("the error is gone from the address bar", page.url() === `${home}/`)
}

const signOut = (page: Page) => does(page, () => page.click("#sign-out"), "Signed out.")

const person = async (browser: Browser) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  const errors: string[] = []
  page.on("pageerror", (error) => errors.push(String(error)))
  return { context, page, errors }
}

/** A visitor who has not signed in. */
const visitor = async (browser: Browser) => {
  const one = await person(browser)
  await one.page.goto(home)
  await has(one.page, "#said", "Not signed in.")
  return one
}

/** A person with a confirmed address and a password, signed in. */
const withPassword = async (browser: Browser, name: string, email: string) => {
  const one = await person(browser)
  await one.page.goto(home)
  await has(one.page, "#said", "Not signed in.")
  await does(one.page, submit(one.page, "sign-up", { name, email, password }), "Check your e-mail for a link.")
  await one.page.goto(await link(email, "Confirm"))
  await does(one.page, submit(one.page, "confirm", { password }), "Welcome.")
  return one
}

export const github = async (browser: Browser) => {
  const web = new URL(process.env.GITHUB_WEB ?? "http://127.0.0.1:4010")
  if (web.hostname !== "127.0.0.1") throw new Error(`GITHUB_WEB must be loopback in tests, not ${web.hostname}`)
  const fake = startFakeGithub({
    port: Number(web.port || "80"),
    clientId: process.env.GITHUB_CLIENT_ID ?? "fake-client-id",
    clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "fake-client-secret",
  })
  try {
    const run = Date.now() * 100

    // 1. A new person signs in with GitHub. The account is made, the session works, and the
    //    requests are the four of the OAuth trip with PKCE and the verifier.
    const octoEmail = `octo${run}@example.com`
    const octo: FakeAccount = { id: run + 1, login: "octo", name: "Octo", emails: [{ email: octoEmail, primary: true, verified: true }] }
    fake.reset()
    fake.actAs(octo)
    const first = await visitor(browser)
    await leaves(first.page, "#github", "Signed in.")
    await noteNames(first.page, octoEmail)
    check("the new GitHub account is signed in", await first.page.locator("#signed-in").isVisible())
    const made = fake.requests.map((one) => `${one.method} ${one.path}`)
    check("GitHub was asked in order", made.join(", ") === "GET /login/oauth/authorize, POST /login/oauth/access_token, GET /user, GET /user/emails")
    const authorize = fake.requests[0]!
    check("the authorization asks only for user:email with PKCE S256",
      authorize.query["scope"] === "user:email"
      && authorize.query["code_challenge_method"] === "S256"
      && (authorize.query["code_challenge"] ?? "").length > 20
      && authorize.query["redirect_uri"] === `${home}/api/auth/callback/github`)
    const exchange = new URLSearchParams(fake.requests[1]!.body)
    check("the token exchange sends the client secret and the verifier",
      exchange.get("client_id") === process.env.GITHUB_CLIENT_ID && exchange.get("code_verifier") !== null && exchange.get("redirect_uri") === `${home}/api/auth/callback/github`)
    check("both profile calls carry the bearer token",
      fake.requests[2]!.headers["authorization"]?.startsWith("Bearer gho_fake_") === true
      && fake.requests[3]!.headers["authorization"] === fake.requests[2]!.headers["authorization"])

    // Signing in again with the same GitHub account finds the same user.
    await signOut(first.page)
    fake.reset()
    fake.actAs(octo)
    await leaves(first.page, "#github", "Signed in.")
    await noteNames(first.page, octoEmail)
    check("the same GitHub account signs in again", true)
    check("no script errors", first.errors.length === 0)
    await first.context.close()

    // 2. GitHub has no verified primary address: no account is made.
    fake.reset()
    fake.actAs({ id: run + 2, name: "No Mail", emails: [{ email: `unverified${run}@example.com`, primary: true, verified: false }] })
    const second = await visitor(browser)
    await leaves(second.page, "#github", "GitHub has no verified address for this account.")
    check("GitHub without a verified address stays signed out", await second.page.locator("#signed-out").isVisible())
    cleanAddress(second.page)
    check("no account was made without an address",
      await second.page.evaluate(() => fetch("/api/auth/session").then((reply) => reply.status)) === 401)
    await second.context.close()

    // 3. The address already has an account here: GitHub never joins the two by itself.
    const takenEmail = `taken${run}@example.com`
    const taken = await withPassword(browser, "Ada", takenEmail)
    await signOut(taken.page)
    fake.reset()
    fake.actAs({ id: run + 3, name: "Almost Ada", emails: [{ email: takenEmail, primary: true, verified: true }] })
    await leaves(taken.page, "#github", "This address already has an account.")
    check("GitHub did not join an existing account by its address", await taken.page.locator("#signed-out").isVisible())
    cleanAddress(taken.page)
    await does(taken.page, submit(taken.page, "sign-in", { email: takenEmail, password }), "Signed in.")
    check("the password still signs the person in", true)
    await taken.context.close()

    // 4. A signed-in person adds GitHub. After that the same GitHub account signs in as them.
    const adaEmail = `ada${run}@example.com`
    const ada = await withPassword(browser, "Ada", adaEmail)
    const linked: FakeAccount = { id: run + 4, login: "ada-gh", name: "Ada at GitHub", emails: [{ email: adaEmail, primary: true, verified: true }] }
    fake.reset()
    fake.actAs(linked)
    await leaves(ada.page, "#add-github", "Signed in.")
    await letter(adaEmail, "A new way to sign in was added")
    check("linking GitHub tells the person's address", true)
    await noteNames(ada.page, adaEmail)
    await signOut(ada.page)
    fake.reset()
    fake.actAs(linked)
    await leaves(ada.page, "#github", "Signed in.")
    await noteNames(ada.page, adaEmail)
    check("the linked GitHub account signs in as the same person", true)

    // A GitHub account with another address must not be added, and Bob stays signed in.
    const bobEmail = `bob${run}@example.com`
    const bob = await withPassword(browser, "Bob", bobEmail)
    fake.reset()
    fake.actAs({ id: run + 5, name: "Thief", emails: [{ email: `thief${run}@example.com`, primary: true, verified: true }] })
    await leaves(bob.page, "#add-github", "That GitHub account has a different e-mail address than yours here.")
    check("Bob is still signed in after the mismatch", await bob.page.locator("#signed-in").isVisible())
    cleanAddress(bob.page)

    // A GitHub account that already belongs to someone else is refused too.
    fake.reset()
    fake.actAs(linked)
    await leaves(bob.page, "#add-github", "That GitHub account, or yours here, is already linked to another.")
    check("Bob is still signed in after the refused link", await bob.page.locator("#signed-in").isVisible())
    cleanAddress(bob.page)
    await signOut(bob.page)
    await does(bob.page, submit(bob.page, "sign-in", { email: bobEmail, password }), "Signed in.")
    check("Bob's account is unchanged", await bob.page.locator("#signed-in").isVisible())
    check("no script errors", ada.errors.length === 0 && bob.errors.length === 0)
    await ada.context.close()
    await bob.context.close()

    // 5. GitHub answers badly: a refused code, a tampered state, and a profile call that says no.
    //    Every one comes back to the app's own page with its message, and signs nobody in.
    const third = await visitor(browser)
    fake.reset()
    fake.fail({ kind: "token_error", error: "bad_verification_code" })
    fake.actAs({ id: run + 6, name: "Octo", emails: [{ email: `bad${run}@example.com`, primary: true, verified: true }] })
    await leaves(third.page, "#github", "That didn't work (GithubError).")
    check("a refused code signs nobody in", await third.page.locator("#signed-out").isVisible())
    cleanAddress(third.page)

    fake.reset()
    fake.fail({ kind: "wrong_state" })
    fake.actAs({ id: run + 6, name: "Octo", emails: [{ email: `state${run}@example.com`, primary: true, verified: true }] })
    await leaves(third.page, "#github", "That sign-in was used, expired or started in another browser.")
    check("a changed state signs nobody in", await third.page.locator("#signed-out").isVisible())
    cleanAddress(third.page)

    fake.reset()
    fake.fail({ kind: "user_status", status: 403 })
    fake.actAs({ id: run + 6, name: "Octo", emails: [{ email: `forbidden${run}@example.com`, primary: true, verified: true }] })
    await leaves(third.page, "#github", "That didn't work (GithubError).")
    cleanAddress(third.page)

    fake.reset()
    fake.fail({ kind: "emails_body", body: "{}" })
    fake.actAs({ id: run + 6, name: "Octo", emails: [{ email: `strange${run}@example.com`, primary: true, verified: true }] })
    await leaves(third.page, "#github", "That didn't work (GithubError).")
    check("a strange answer from GitHub signs nobody in", await third.page.locator("#signed-out").isVisible())
    cleanAddress(third.page)
    check("no script errors", third.errors.length === 0)
    await third.context.close()
  } finally {
    fake.stop()
  }
}

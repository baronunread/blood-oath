// A pretend GitHub for browser tests, on loopback only. It speaks the four endpoints that
// `oath.github.Live` uses and enforces the OAuth steps the app must get right: the state comes
// back unchanged, the PKCE verifier matches the S256 challenge, a code works once, and the two
// profile calls carry the bearer token. No network and no secrets are involved.
import { createHash, randomBytes } from "node:crypto"

export type FakeEmail = {
  email: string
  primary?: boolean
  verified?: boolean
  visibility?: string | null
}

/** A GitHub account as the profile and address endpoints describe it. */
export type FakeAccount = {
  id: number
  login?: string
  name?: string | null
  avatar_url?: string | null
  emails?: FakeEmail[]
}

export type FakeFault =
  | { kind: "deny" }
  | { kind: "wrong_state" }
  | { kind: "token_error"; error: string }
  | { kind: "token_status"; status: number; body?: string }
  | { kind: "token_body"; body: string }
  | { kind: "user_status"; status: number; body?: string }
  | { kind: "user_body"; body: string }
  | { kind: "emails_status"; status: number; body?: string }
  | { kind: "emails_body"; body: string }
  | null

/** One request the app made to the fake, for assertions. */
export type Recorded = {
  method: string
  path: string
  query: Record<string, string>
  headers: Record<string, string>
  body: string
}

export type FakeGitHub = {
  readonly url: string
  /** Who the next trip to `/login/oauth/authorize` signs in as. */
  actAs(account: FakeAccount): void
  /** Make the next trip fail in a particular way; `null` behaves like GitHub. */
  fail(fault: FakeFault): void
  requests: Recorded[]
  reset(): void
  stop(): void
}

type Pending = {
  account: FakeAccount
  redirectUri: string
  challenge: string
  used: boolean
}

type Started = { server: ReturnType<typeof Bun.serve>; fake: FakeGitHub }

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8" } })

const text = (status: number, body: string) => new Response(body, { status, headers: { "Content-Type": "text/html; charset=utf-8" } })

const redirect = (location: string) => new Response(null, { status: 302, headers: { Location: location } })

const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url")

/**
 * Starts the fake on `port`, bound to 127.0.0.1. `clientId` and `clientSecret` are what the app
 * under test was given in its environment; the fake refuses a token request with anything else.
 */
export const startFakeGithub = (options: {
  port: number
  clientId?: string
  clientSecret?: string
}): FakeGitHub => {
  const clientId = options.clientId ?? "fake-client-id"
  const clientSecret = options.clientSecret ?? "fake-client-secret"
  let account: FakeAccount = { id: 1, login: "octo", name: "Octo", emails: [] }
  let fault: FakeFault = null
  const codes = new Map<string, Pending>()
  const tokens = new Map<string, FakeAccount>()
  const requests: Recorded[] = []

  const ask = (req: Request, url: URL, body = ""): Recorded => {
    const headers: Record<string, string> = {}
    req.headers.forEach((value, name) => { headers[name.toLowerCase()] = value })
    const query: Record<string, string> = {}
    url.searchParams.forEach((value, name) => { query[name] = value })
    const one: Recorded = { method: req.method, path: url.pathname, query, headers, body }
    requests.push(one)
    return one
  }

  const signer = (req: Request): FakeAccount | undefined => {
    const auth = req.headers.get("authorization") ?? ""
    const match = /^Bearer (.+)$/.exec(auth)
    if (!match) return undefined
    return tokens.get(match[1]!)
  }

  const fetch = async (req: Request): Promise<Response> => {
    const url = new URL(req.url)
    if (req.method === "GET" && url.pathname === "/login/oauth/authorize") {
      ask(req, url)
      const redirectUri = url.searchParams.get("redirect_uri") ?? ""
      const state = url.searchParams.get("state") ?? ""
      const challenge = url.searchParams.get("code_challenge") ?? ""
      const method = url.searchParams.get("code_challenge_method") ?? ""
      if (url.searchParams.get("client_id") !== clientId || redirectUri === "" || state === "" || challenge === "" || method !== "S256") {
        return text(400, "the fake GitHub wants client_id, redirect_uri, state, code_challenge and code_challenge_method=S256")
      }
      if (url.searchParams.get("scope") !== "user:email") return text(400, "the fake GitHub only grants user:email")
      const back = new URL(redirectUri)
      if (fault?.kind === "deny") {
        back.searchParams.set("error", "access_denied")
        back.searchParams.set("state", state)
        return redirect(back.toString())
      }
      const code = randomBytes(18).toString("base64url")
      codes.set(code, {
        account: { ...account, emails: account.emails?.map((one) => ({ ...one })) },
        redirectUri,
        challenge,
        used: false,
      })
      back.searchParams.set("code", code)
      back.searchParams.set("state", fault?.kind === "wrong_state" ? `wrong-${state}` : state)
      return redirect(back.toString())
    }

    if (req.method === "POST" && url.pathname === "/login/oauth/access_token") {
      const raw = await req.text()
      const one = ask(req, url, raw)
      if (!(one.headers["content-type"] ?? "").startsWith("application/x-www-form-urlencoded")) return text(400, "expected a form")
      if (fault?.kind === "token_status") return text(fault.status, fault.body ?? "upstream error")
      if (fault?.kind === "token_body") return text(200, fault.body)
      if (fault?.kind === "token_error") return json(200, { error: fault.error, error_description: "the fake refused the code" })
      const form = new URLSearchParams(raw)
      const code = form.get("code") ?? ""
      const pending = codes.get(code)
      const good = pending !== undefined && !pending.used
        && form.get("client_id") === clientId
        && form.get("client_secret") === clientSecret
        && form.get("redirect_uri") === pending.redirectUri
        && form.get("code_verifier") !== null
        && s256(form.get("code_verifier")!) === pending.challenge
      if (!good) return json(200, { error: "bad_verification_code", error_description: "The code passed is incorrect or expired." })
      pending.used = true
      const token = `gho_fake_${randomBytes(18).toString("base64url")}`
      tokens.set(token, pending.account)
      return json(200, { access_token: token, token_type: "bearer", scope: "user:email" })
    }

    if (req.method === "GET" && url.pathname === "/user") {
      ask(req, url)
      const who = signer(req)
      if (!who) return json(401, { message: "Bad credentials" })
      if (fault?.kind === "user_status") return text(fault.status, fault.body ?? "{\"message\":\"Forbidden\"}")
      if (fault?.kind === "user_body") return text(200, fault.body)
      return json(200, {
        login: who.login ?? "octo",
        id: who.id,
        name: who.name ?? null,
        avatar_url: who.avatar_url ?? null,
      })
    }

    if (req.method === "GET" && url.pathname === "/user/emails") {
      ask(req, url)
      const who = signer(req)
      if (!who) return json(401, { message: "Bad credentials" })
      if (fault?.kind === "emails_status") return text(fault.status, fault.body ?? "{\"message\":\"Forbidden\"}")
      if (fault?.kind === "emails_body") return text(200, fault.body)
      return json(200, (who.emails ?? []).map((one) => ({
        email: one.email,
        primary: one.primary ?? false,
        verified: one.verified ?? false,
        visibility: one.visibility ?? null,
      })))
    }

    ask(req, url)
    return json(404, { message: "Not Found" })
  }

  const server = Bun.serve({ hostname: "127.0.0.1", port: options.port, fetch })
  const fake: FakeGitHub = {
    url: `http://127.0.0.1:${server.port}`,
    actAs(next) { account = { ...next, emails: next.emails?.map((one) => ({ ...one })) } },
    fail(next) { fault = next },
    requests,
    reset() { requests.length = 0; codes.clear(); tokens.clear(); fault = null },
    stop() { server.stop(true) },
  }
  return fake
}

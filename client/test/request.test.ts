import { expect, test } from "bun:test";
import { type Account, type AuthClient, type AuthError } from "../src/index.js";
import {
  bodyOf,
  createFakeFetch,
  errorResponse,
  expectOk,
  headersOf,
  jsonResponse,
  makeAuthSession,
  sampleSession,
  sampleUser,
  testClient,
  textResponse,
  type FetchCall,
  type FetchHandler,
} from "./helpers.js";

const BASE = "/api/auth";

const sampleAccounts: Account[] = [
  { id: "acc_password", provider: "password", createdAt: 10, updatedAt: 20 },
  { id: "acc_github", provider: "github", createdAt: 30, updatedAt: 40 },
];

function routeHandler(call: FetchCall): Response {
  const route = `${call.init.method} ${call.url}`;
  switch (route) {
    case `POST ${BASE}/sign-up/email`:
      return jsonResponse({ status: "verification_sent" });
    case `POST ${BASE}/sign-up/confirm`:
      return jsonResponse(makeAuthSession({}, { id: "ses_confirm" }));
    case `POST ${BASE}/sign-in/email`:
      return jsonResponse(makeAuthSession({}, { id: "ses_email" }));
    case `POST ${BASE}/sign-in/github`:
      return jsonResponse({ url: "https://github.com/login/oauth/authorize?state=s1" });
    case `POST ${BASE}/sign-out`:
      return jsonResponse({ ok: true });
    case `POST ${BASE}/password/forgot`:
      return jsonResponse({ ok: true });
    case `POST ${BASE}/password/reset`:
      return jsonResponse({ ok: true });
    case `POST ${BASE}/password/change`:
      return jsonResponse(makeAuthSession({}, { id: "ses_changed" }));
    case `GET ${BASE}/sessions`:
      return jsonResponse({ sessions: [{ ...sampleSession, current: true }] });
    case `POST ${BASE}/sessions/revoke`:
      return jsonResponse({ ok: true });
    case `POST ${BASE}/sessions/revoke-others`:
      return jsonResponse({ revoked: 2 });
    case `GET ${BASE}/accounts`:
      return jsonResponse({ accounts: sampleAccounts });
    case `POST ${BASE}/accounts/link/github`:
      return jsonResponse({ url: "https://github.com/login/oauth/authorize?state=l1" });
    case `POST ${BASE}/accounts/unlink`:
      return jsonResponse({ ok: true });
    case `GET ${BASE}/session`:
      return jsonResponse(makeAuthSession());
    default:
      return errorResponse("invalid_request", 400, `unexpected route ${route}`);
  }
}

test("every method calls the documented route with JSON and same-origin credentials", async () => {
  const fake = createFakeFetch(routeHandler);
  const navigated: string[] = [];
  const client = testClient({ fetch: fake.fetch, navigate: (url) => navigated.push(url) });

  const email = { email: "ada@example.com", password: "correct horse battery" };
  const signUp = { email: "ada@example.com", password: "correct horse battery", name: "Ada" };

  expect(await expectOk(client.signUp.email(signUp))).toEqual({ status: "verification_sent" });
  const confirmed = await expectOk(client.signUp.confirm({ token: "tok_confirm", password: "pw" }));
  expect(confirmed.session.id).toBe("ses_confirm");

  const signedIn = await expectOk(client.signIn.email(email));
  expect(signedIn.session.id).toBe("ses_email");

  const github = await expectOk(client.signIn.github({ redirectTo: "/welcome" }));
  expect(github).toEqual({ url: "https://github.com/login/oauth/authorize?state=s1" });
  expect(navigated).toEqual([github.url]);

  expect(await expectOk(client.signOut())).toEqual({ ok: true });
  expect(await expectOk(client.password.forgot({ email: email.email }))).toEqual({ ok: true });
  expect(await expectOk(client.password.reset({ token: "tok_reset", password: "new password" }))).toEqual({
    ok: true,
  });
  const changed = await expectOk(
    client.password.change({ currentPassword: "old password", newPassword: "new password" }),
  );
  expect(changed.session.id).toBe("ses_changed");
  expect(await expectOk(client.sessions.list())).toEqual({
    sessions: [{ ...sampleSession, current: true }],
  });
  expect(await expectOk(client.sessions.revoke({ sessionId: "ses_other" }))).toEqual({ ok: true });
  expect(await expectOk(client.sessions.revokeOthers())).toEqual({ revoked: 2 });
  expect(await expectOk(client.accounts.list())).toEqual({ accounts: sampleAccounts });
  const linked = await expectOk(client.accounts.linkGithub({ redirectTo: "/settings" }));
  expect(linked).toEqual({ url: "https://github.com/login/oauth/authorize?state=l1" });
  expect(navigated).toEqual([
    "https://github.com/login/oauth/authorize?state=s1",
    "https://github.com/login/oauth/authorize?state=l1",
  ]);
  expect(await expectOk(client.accounts.unlink({ provider: "github" }))).toEqual({ ok: true });

  const expected: Array<{ method: string; url: string; body: unknown }> = [
    { method: "POST", url: `${BASE}/sign-up/email`, body: signUp },
    { method: "POST", url: `${BASE}/sign-up/confirm`, body: { token: "tok_confirm", password: "pw" } },
    { method: "POST", url: `${BASE}/sign-in/email`, body: email },
    { method: "POST", url: `${BASE}/sign-in/github`, body: { redirectTo: "/welcome" } },
    { method: "POST", url: `${BASE}/sign-out`, body: {} },
    { method: "POST", url: `${BASE}/password/forgot`, body: { email: email.email } },
    { method: "POST", url: `${BASE}/password/reset`, body: { token: "tok_reset", password: "new password" } },
    {
      method: "POST",
      url: `${BASE}/password/change`,
      body: { currentPassword: "old password", newPassword: "new password" },
    },
    { method: "GET", url: `${BASE}/sessions`, body: null },
    { method: "POST", url: `${BASE}/sessions/revoke`, body: { sessionId: "ses_other" } },
    { method: "POST", url: `${BASE}/sessions/revoke-others`, body: {} },
    { method: "GET", url: `${BASE}/accounts`, body: null },
    { method: "POST", url: `${BASE}/accounts/link/github`, body: { redirectTo: "/settings" } },
    { method: "POST", url: `${BASE}/accounts/unlink`, body: { provider: "github" } },
  ];

  expect(fake.calls).toHaveLength(expected.length);
  expected.forEach((want, index) => {
    const call = fake.calls[index]!;
    const headers = headersOf(call);
    expect(call.url).toBe(want.url);
    expect(call.init.method).toBe(want.method);
    expect(call.init.credentials).toBe("same-origin");
    expect(headers.get("accept")).toBe("application/json");
    if (want.method === "POST") {
      expect(headers.get("content-type")).toBe("application/json");
      expect(bodyOf(call)).toEqual(want.body as never);
    } else {
      expect(headers.get("content-type")).toBeNull();
      expect(call.init.body).toBeUndefined();
    }
    expect(call.url).not.toContain("token");
    expect(call.url).not.toContain("?");
  });
});

test("tokens travel only in the POST body, never in the URL", async () => {
  const fake = createFakeFetch(routeHandler);
  const client = testClient({ fetch: fake.fetch });

  await expectOk(client.signUp.confirm({ token: "secret_confirm_token", password: "pw" }));
  await expectOk(client.password.reset({ token: "secret_reset_token", password: "new password" }));

  expect(fake.calls[0]!.url).toBe(`${BASE}/sign-up/confirm`);
  expect(fake.calls[0]!.url).not.toContain("secret_confirm_token");
  expect(bodyOf(fake.calls[0]!)).toEqual({ token: "secret_confirm_token", password: "pw" });
  expect(fake.calls[1]!.url).toBe(`${BASE}/password/reset`);
  expect(fake.calls[1]!.url).not.toContain("secret_reset_token");
  expect(bodyOf(fake.calls[1]!)).toEqual({ token: "secret_reset_token", password: "new password" });
});

test("basePath defaults to /api/auth and normalizes trailing slashes", async () => {
  const handler: FetchHandler = (call) => {
    if (call.url.endsWith("/accounts")) return jsonResponse({ accounts: [] });
    if (call.url.endsWith("/sign-out")) return jsonResponse({ ok: true });
    if (call.url.endsWith("/sign-in/github")) {
      return jsonResponse({ url: "https://github.com/login/oauth/authorize" });
    }
    return errorResponse("invalid_request", 400, `unexpected ${call.url}`);
  };

  {
    const fake = createFakeFetch(handler);
    const client = testClient({ fetch: fake.fetch });
    const result = await client.signIn.github();
    expect(result.error).toBeNull();
    expect(bodyOf(fake.calls[0]!)).toEqual({});
    expect(fake.calls[0]!.url).toBe(`${BASE}/sign-in/github`);
  }
  {
    const fake = createFakeFetch(handler);
    const client = testClient({ basePath: "/custom/auth/", fetch: fake.fetch });
    await expectOk(client.accounts.list());
    expect(fake.calls[0]!.url).toBe("/custom/auth/accounts");
  }
  {
    const fake = createFakeFetch(handler);
    const client = testClient({ basePath: "/custom/auth///", fetch: fake.fetch });
    await expectOk(client.accounts.list());
    expect(fake.calls[0]!.url).toBe("/custom/auth/accounts");
  }
  {
    const fake = createFakeFetch(handler);
    const client = testClient({ basePath: "/", fetch: fake.fetch });
    await expectOk(client.accounts.list());
    expect(fake.calls[0]!.url).toBe("/accounts");
  }
  {
    const fake = createFakeFetch(handler);
    const client = testClient({ basePath: "https://app.example.com/api/auth", fetch: fake.fetch });
    await expectOk(client.signOut());
    expect(fake.calls[0]!.url).toBe("https://app.example.com/api/auth/sign-out");
  }
});

test("server error envelopes map to known codes, unknown codes and status", async () => {
  const cases: Array<{ response: Response; code: string; message: string; status: number }> = [
    {
      response: errorResponse("unauthorized", 401, "Sign in first"),
      code: "unauthorized",
      message: "Sign in first",
      status: 401,
    },
    {
      response: errorResponse("rate_limited", 429, "Slow down"),
      code: "rate_limited",
      message: "Slow down",
      status: 429,
    },
    {
      response: errorResponse("github_email_unverified", 409, "Verify an email on GitHub"),
      code: "github_email_unverified",
      message: "Verify an email on GitHub",
      status: 409,
    },
    {
      response: errorResponse("some_future_code", 418, "Teapot"),
      code: "unknown",
      message: "Teapot",
      status: 418,
    },
    {
      response: jsonResponse({ error: { code: "invalid_credentials", message: "Wrong" } }, 400),
      code: "invalid_credentials",
      message: "Wrong",
      status: 400,
    },
    {
      response: errorResponse("weak_password", 400, ""),
      code: "weak_password",
      message: "",
      status: 400,
    },
    {
      response: jsonResponse({ error: { code: "invalid_request" } }, 400),
      code: "invalid_request",
      message: "Request failed",
      status: 400,
    },
    {
      response: jsonResponse({ error: { code: 42, message: "bad shape" } }, 400),
      code: "invalid_response",
      message: "Unexpected response from server (HTTP 400)",
      status: 400,
    },
    {
      response: jsonResponse({ oops: true }, 500),
      code: "invalid_response",
      message: "Unexpected response from server (HTTP 500)",
      status: 500,
    },
    {
      response: textResponse("<html>502 Bad Gateway</html>", 502),
      code: "invalid_response",
      message: "Unexpected response from server (HTTP 502)",
      status: 502,
    },
    {
      response: new Response("", { status: 503 }),
      code: "invalid_response",
      message: "Unexpected response from server (HTTP 503)",
      status: 503,
    },
  ];

  for (const item of cases) {
    const fake = createFakeFetch(() => item.response);
    const client = testClient({ fetch: fake.fetch });
    const result = await client.accounts.list();
    expect(result.data).toBeNull();
    expect(result.error).not.toBeNull();
    expect(result.error!.code as string).toBe(item.code);
    expect(result.error!.message).toBe(item.message);
    expect(result.error!.status).toBe(item.status);
  }
});

test("malformed success replies become invalid_response errors", async () => {
  const malformed: Response[] = [
    textResponse("<html>login page</html>", 200),
    new Response("", { status: 200 }),
    new Response("null", { status: 200 }),
    new Response("[]", { status: 200 }),
    new Response("{not json", { status: 200 }),
    jsonResponse({}, 200),
    jsonResponse({ accounts: "nope" }, 200),
    jsonResponse({ accounts: [{ id: "acc_1", provider: "twitter", createdAt: 1, updatedAt: 1 }] }, 200),
    jsonResponse({ accounts: [{ id: 7, provider: "github", createdAt: 1, updatedAt: 1 }] }, 200),
    jsonResponse({ accounts: [{ id: "acc_1", provider: "github", createdAt: "1", updatedAt: 1 }] }, 200),
  ];

  for (const response of malformed) {
    const fake = createFakeFetch(() => response);
    const client = testClient({ fetch: fake.fetch });
    const result = await client.accounts.list();
    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("invalid_response");
    expect(result.error?.status).toBe(200);
    expect(typeof result.error?.message).toBe("string");
  }
});

test("auth replies missing user or session fields are rejected", async () => {
  const badBodies: unknown[] = [
    { user: sampleUser },
    { session: sampleSession },
    { user: { ...sampleUser, id: 5 }, session: sampleSession },
    { user: sampleUser, session: { ...sampleSession, signedInAt: "yesterday" } },
    { user: sampleUser, session: { ...sampleSession, userAgent: 12 } },
    { user: { ...sampleUser, image: 3 }, session: sampleSession },
    { user: [sampleUser], session: sampleSession },
  ];

  for (const body of badBodies) {
    const fake = createFakeFetch(() => jsonResponse(body, 200));
    const client = testClient({ fetch: fake.fetch });
    const result = await client.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("invalid_response");
    expect(result.error?.status).toBe(200);
    expect(client.session.get().status).toBe("loading");
  }
});

test("malformed list and action replies become invalid_response errors", async () => {
  const cases: Array<{
    call: (client: AuthClient) => Promise<{ data: unknown; error: AuthError | null }>;
    body: Response;
  }> = [
    { call: (c) => c.sessions.list(), body: jsonResponse({ sessions: [{ ...sampleSession }] }, 200) },
    {
      call: (c) => c.sessions.list(),
      body: jsonResponse({ sessions: [{ ...sampleSession, current: "yes" }] }, 200),
    },
    { call: (c) => c.sessions.revokeOthers(), body: jsonResponse({ revoked: "two" }, 200) },
    { call: (c) => c.signOut(), body: jsonResponse({ ok: false }, 200) },
    { call: (c) => c.signUp.email({ email: "a@b.co", password: "password123" }), body: jsonResponse({ status: "ok" }, 200) },
    { call: (c) => c.signIn.github(), body: jsonResponse({ url: "" }, 200) },
    { call: (c) => c.accounts.list(), body: jsonResponse([], 200) },
  ];

  for (const item of cases) {
    const fake = createFakeFetch(() => item.body);
    const client = testClient({ fetch: fake.fetch });
    const result = await item.call(client);
    expect(result.data).toBeNull();
    expect(result.error?.code).toBe("invalid_response");
    expect(result.error?.status).toBe(200);
  }
});

test("network failures return network_error and never throw", async () => {
  const rejecting = createFakeFetch(() => Promise.reject(new TypeError("Failed to fetch")));
  const client = testClient({ fetch: rejecting.fetch });
  const result = await client.signIn.email({ email: "ada@example.com", password: "password123" });
  expect(result).toEqual({
    data: null,
    error: { code: "network_error", message: "Network request failed", status: 0 },
  });

  const throwingFetch = (() => {
    throw new Error("sync boom");
  }) as unknown as typeof fetch;
  const client2 = testClient({ fetch: throwingFetch });
  const result2 = await client2.accounts.list();
  expect(result2.data).toBeNull();
  expect(result2.error?.code).toBe("network_error");
  expect(result2.error?.status).toBe(0);
});

test("methods accept a response whose JSON has extra fields", async () => {
  const handler: FetchHandler = (call) => {
    if (call.url.endsWith("/accounts")) {
      return jsonResponse({
        accounts: [
          { id: "acc_1", provider: "github", createdAt: 1, updatedAt: 2, subject: "12345" },
        ],
        extra: "ignored",
      });
    }
    return jsonResponse({ ...makeAuthSession(), extra: true, user: { ...sampleUser, role: "admin" } });
  };
  const fake = createFakeFetch(handler);
  const client = testClient({ fetch: fake.fetch });
  expect(await expectOk(client.accounts.list())).toEqual({
    accounts: [{ id: "acc_1", provider: "github", createdAt: 1, updatedAt: 2 }],
  });
  const signedIn = await expectOk(client.signIn.email({ email: "ada@example.com", password: "password123" }));
  expect(signedIn.user).toEqual(sampleUser);
  expect(Object.keys(signedIn.user)).toEqual(["id", "email", "name", "image", "createdAt", "updatedAt"]);
});

test("github errors do not navigate and failed calls do not update the session", async () => {
  const navigated: string[] = [];
  const cases: Array<{ code: string; status: number }> = [
    { code: "github_not_configured", status: 503 },
    { code: "origin_not_allowed", status: 403 },
    { code: "rate_limited", status: 429 },
    { code: "invalid_request", status: 400 },
  ];
  for (const item of cases) {
    const fake = createFakeFetch(() => errorResponse(item.code, item.status, "nope"));
    const client = testClient({ fetch: fake.fetch, navigate: (url) => navigated.push(url) });

    const github = await client.signIn.github({ redirectTo: "/" });
    expect(github.data).toBeNull();
    expect(github.error?.code as string).toBe(item.code);
    expect(github.error?.status).toBe(item.status);

    const link = await client.accounts.linkGithub({ redirectTo: "/" });
    expect(link.data).toBeNull();
    expect(link.error?.code as string).toBe(item.code);

    const signIn = await client.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(signIn.data).toBeNull();
    expect(client.session.get().status).toBe("loading");

    const confirm = await client.signUp.confirm({ token: "t", password: "password123" });
    expect(confirm.data).toBeNull();

    const change = await client.password.change({ currentPassword: "a", newPassword: "password123" });
    expect(change.data).toBeNull();

    const reset = await client.password.reset({ token: "t", password: "password123" });
    expect(reset.data).toBeNull();

    const out = await client.signOut();
    expect(out.data).toBeNull();
    expect(client.session.get().status).toBe("loading");
  }
  expect(navigated).toEqual([]);
});

test("json parse and status work for non-standard error bodies", async () => {
  const fake = createFakeFetch(() => new Response(JSON.stringify({ error: { code: "invalid_token", message: "expired" } }), { status: 400 }));
  const client = testClient({ fetch: fake.fetch });
  const result = await client.password.reset({ token: "x", password: "password123" });
  expect(result.error).toEqual({ code: "invalid_token", message: "expired", status: 400 });
});

import { expect, test } from "bun:test";
import { createAuthClient, readLinkToken, type AuthResult, type GithubStart } from "../src/index.js";
import {
  createFakeFetch,
  errorResponse,
  expectOk,
  flush,
  jsonResponse,
  makeAuthSession,
  uniqueChannel,
  type FetchHandler,
} from "./helpers.js";

interface FakeWindowHandle {
  replaceCalls: Array<{ state: unknown; title: string; url: string }>;
  assignCalls: string[];
  restore(): void;
  window: {
    location: {
      hash: string;
      pathname: string;
      search: string;
      assign(url: string): void;
    };
    history: {
      state: unknown;
      replaceState(state: unknown, title: string, url: string): void;
    };
  };
}

function installFakeWindow(options: {
  hash?: string;
  pathname?: string;
  search?: string;
  state?: unknown;
  replaceThrows?: boolean;
  omitReplaceState?: boolean;
} = {}): FakeWindowHandle {
  const replaceCalls: Array<{ state: unknown; title: string; url: string }> = [];
  const assignCalls: string[] = [];
  const location = {
    hash: options.hash ?? "",
    pathname: options.pathname ?? "/reset-password",
    search: options.search ?? "",
    assign(url: string) {
      assignCalls.push(url);
    },
  };
  const history: FakeWindowHandle["window"]["history"] = {
    state: options.state ?? null,
    replaceState(state: unknown, title: string, url: string) {
      if (options.replaceThrows) throw new Error("replaceState refused");
      replaceCalls.push({ state, title, url });
      history.state = state;
      const parsed = new URL(url, "http://fake.test");
      location.pathname = parsed.pathname;
      location.search = parsed.search;
      location.hash = parsed.hash;
    },
  };
  const fakeWindow = { location, history };
  if (options.omitReplaceState) {
    Object.defineProperty(fakeWindow.history, "replaceState", { value: undefined });
  }
  const target = globalThis as { window?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "window");
  const previous = target.window;
  target.window = fakeWindow;
  return {
    replaceCalls,
    assignCalls,
    restore() {
      if (hadOwn) target.window = previous;
      else delete target.window;
    },
    window: fakeWindow,
  };
}

test("readLinkToken reads the fragment token and removes it from the address bar", () => {
  const handle = installFakeWindow({
    hash: "#token=abc_DEF-123",
    pathname: "/reset-password",
    search: "?from=mail",
    state: { keep: true },
  });
  try {
    expect(readLinkToken()).toBe("abc_DEF-123");
    expect(handle.replaceCalls).toHaveLength(1);
    expect(handle.replaceCalls[0]).toEqual({
      state: { keep: true },
      title: "",
      url: "/reset-password?from=mail",
    });
    expect(handle.window.location.hash).toBe("");

    expect(readLinkToken()).toBeNull();
    expect(handle.replaceCalls).toHaveLength(1);
  } finally {
    handle.restore();
  }
});

test("readLinkToken keeps other fragment parameters and decodes the token", () => {
  const handle = installFakeWindow({
    hash: "#type=reset&token=tok%2Bwith%3Dchars&lang=it",
    pathname: "/account/reset",
    search: "",
  });
  try {
    expect(readLinkToken()).toBe("tok+with=chars");
    expect(handle.replaceCalls).toHaveLength(1);
    expect(handle.replaceCalls[0]!.url).toBe("/account/reset#type=reset&lang=it");
  } finally {
    handle.restore();
  }
});

test("readLinkToken returns null for missing, empty or query-only tokens", () => {
  const cases: Array<{ hash?: string; search?: string }> = [
    {},
    { hash: "" },
    { hash: "#" },
    { hash: "#foo=bar" },
    { hash: "#token=" },
    { hash: "#token" },
    { search: "?token=abc" },
    { search: "?token=abc", hash: "#other=1" },
  ];
  for (const item of cases) {
    const handle = installFakeWindow(item);
    try {
      expect(readLinkToken()).toBeNull();
      expect(handle.replaceCalls).toHaveLength(0);
    } finally {
      handle.restore();
    }
  }
});

test("readLinkToken returns the token when replaceState is missing or throws", () => {
  {
    const handle = installFakeWindow({ hash: "#token=still_here", omitReplaceState: true });
    try {
      expect(readLinkToken()).toBe("still_here");
      expect(handle.replaceCalls).toHaveLength(0);
    } finally {
      handle.restore();
    }
  }
  {
    const handle = installFakeWindow({ hash: "#token=still_here", replaceThrows: true });
    try {
      expect(readLinkToken()).toBe("still_here");
    } finally {
      handle.restore();
    }
  }
});

test("readLinkToken does not crash without window or location", () => {
  const target = globalThis as { window?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "window");
  const previous = target.window;
  try {
    delete target.window;
    expect(readLinkToken()).toBeNull();
    target.window = {};
    expect(readLinkToken()).toBeNull();
    target.window = { location: { hash: "#token=abc" }, history: {} };
    expect(readLinkToken()).toBe("abc");
  } finally {
    if (hadOwn) target.window = previous;
    else delete target.window;
  }
});

test("importing and using the client without window or document does not crash", async () => {
  expect(typeof window).toBe("undefined");
  expect(typeof document).toBe("undefined");
  const fake = createFakeFetch(() => errorResponse("unauthorized", 401, "no session"));
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  expect(client.session.get().status).toBe("loading");
  expect(readLinkToken()).toBeNull();
  const seen: string[] = [];
  const unsubscribe = client.session.subscribe((state) => seen.push(state.status));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(seen).toEqual(["loading", "signed-out"]);
  expect(client.session.get().error).toBeNull();
  unsubscribe();
});

test("github sign-in and link use the default browser navigation when no navigate is given", async () => {
  const handle = installFakeWindow({});
  try {
    const fake = createFakeFetch((call) => {
      if (call.url.endsWith("/sign-in/github")) {
        return jsonResponse({ url: "https://github.com/login/oauth/authorize?state=signin" });
      }
      if (call.url.endsWith("/accounts/link/github")) {
        return jsonResponse({ url: "https://github.com/login/oauth/authorize?state=link" });
      }
      return errorResponse("invalid_request", 400, call.url);
    });
    const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });

    const signIn = await expectOk<GithubStart>(client.signIn.github({ redirectTo: "/home" }));
    expect(signIn.url).toBe("https://github.com/login/oauth/authorize?state=signin");
    expect(handle.assignCalls).toEqual([signIn.url]);

    const link = await expectOk<GithubStart>(client.accounts.linkGithub({ redirectTo: "/settings" }));
    expect(link.url).toBe("https://github.com/login/oauth/authorize?state=link");
    expect(handle.assignCalls).toEqual([signIn.url, link.url]);
  } finally {
    handle.restore();
  }
});

test("github sign-in with a custom navigate never touches window.location", async () => {
  const navigated: string[] = [];
  const fake = createFakeFetch(() =>
    jsonResponse({ url: "https://github.com/login/oauth/authorize?state=custom" }),
  );
  const client = createAuthClient({
    fetch: fake.fetch,
    navigate: (url) => navigated.push(url),
    channelName: uniqueChannel(),
  });
  const result: AuthResult<GithubStart> = await client.signIn.github({ redirectTo: "/" });
  expect(result.error).toBeNull();
  expect(result.data?.url).toBe("https://github.com/login/oauth/authorize?state=custom");
  expect(navigated).toEqual(["https://github.com/login/oauth/authorize?state=custom"]);
});

test("client never touches cookies or web storage", async () => {
  const handle = installFakeWindow({});
  for (const prop of ["localStorage", "sessionStorage", "cookie"]) {
    Object.defineProperty(handle.window, prop, {
      get() {
        throw new Error(`unexpected access to window.${prop}`);
      },
    });
  }
  try {
    const fake = createFakeFetch((call) => {
      if (call.url.endsWith("/session")) return errorResponse("unauthorized", 401, "no session");
      if (call.url.endsWith("/sign-in/email")) return jsonResponse(makeAuthSession());
      if (call.url.endsWith("/sign-out")) return jsonResponse({ ok: true });
      return errorResponse("invalid_request", 400, call.url);
    });
    const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
    const unsubscribe = client.session.subscribe(() => {});
    await flush();
    const signIn = await client.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(signIn.error).toBeNull();
    const signOut = await client.signOut();
    expect(signOut.error).toBeNull();
    unsubscribe();
  } finally {
    handle.restore();
  }
});

test("navigate callback is not called when the server returns an error", async () => {
  const navigated: string[] = [];
  const handler: FetchHandler = () => errorResponse("github_not_configured", 503, "no github");
  const fake = createFakeFetch(handler);
  const client = createAuthClient({
    fetch: fake.fetch,
    navigate: (url) => navigated.push(url),
    channelName: uniqueChannel(),
  });
  const result = await client.signIn.github();
  expect(result.error?.code).toBe("github_not_configured");
  expect(result.data).toBeNull();
  expect(navigated).toEqual([]);
});

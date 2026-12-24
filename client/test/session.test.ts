import { expect, test } from "bun:test";
import {
  createAuthClient,
  type AuthErrorCode,
  type SessionState,
  type SessionStore,
} from "../src/index.js";
import {
  createFakeFetch,
  deferred,
  errorResponse,
  flush,
  jsonResponse,
  makeAuthSession,
  textResponse,
  uniqueChannel,
  type Deferred,
  type FakeFetch,
  type FetchCall,
} from "./helpers.js";

interface PendingCall {
  call: FetchCall;
  response: Deferred<Response>;
}

function controlledFetch(): { fake: FakeFetch; pending: PendingCall[] } {
  const pending: PendingCall[] = [];
  const fake = createFakeFetch((call) => {
    const response = deferred<Response>();
    pending.push({ call, response });
    return response.promise;
  });
  return { fake, pending };
}

function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (predicate()) {
        resolve();
        return;
      }
      if (Date.now() - started > timeoutMs) {
        reject(new Error("timed out waiting for condition"));
        return;
      }
      setTimeout(check, 2);
    };
    check();
  });
}

interface FakeDocument {
  setVisible(visible: boolean): void;
  listenerCount(): number;
  restore(): void;
}

function installFakeDocument(): FakeDocument {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.delete(listener);
    },
  };
  const target = globalThis as { document?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "document");
  const previous = target.document;
  target.document = doc;
  return {
    setVisible(visible: boolean) {
      doc.visibilityState = visible ? "visible" : "hidden";
      for (const listener of [...listeners]) listener();
    },
    listenerCount: () => listeners.size,
    restore() {
      if (hadOwn) target.document = previous;
      else delete target.document;
    },
  };
}

test("session starts loading, fetches on first subscribe and notifies subscribers", async () => {
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });

  expect(client.session.get()).toEqual({
    status: "loading",
    user: null,
    session: null,
    error: null,
  });
  expect(pending).toHaveLength(0);

  const seenA: SessionState[] = [];
  const seenB: SessionState[] = [];
  const unsubscribeA = client.session.subscribe((state) => seenA.push(state));
  expect(pending).toHaveLength(1);
  expect(pending[0]!.call.url).toBe("/api/auth/session");
  expect(pending[0]!.call.init.method).toBe("GET");
  expect(pending[0]!.call.init.credentials).toBe("same-origin");
  expect(seenA.map((state) => state.status)).toEqual(["loading"]);

  const unsubscribeB = client.session.subscribe((state) => seenB.push(state));
  expect(pending).toHaveLength(1);
  expect(seenB.map((state) => state.status)).toEqual(["loading"]);

  const payload = makeAuthSession();
  pending[0]!.response.resolve(jsonResponse(payload));
  await flush();

  expect(client.session.get()).toEqual({
    status: "signed-in",
    user: payload.user,
    session: payload.session,
    error: null,
  });
  expect(seenA.map((state) => state.status)).toEqual(["loading", "signed-in"]);
  expect(seenB.map((state) => state.status)).toEqual(["loading", "signed-in"]);

  unsubscribeB();
  unsubscribeB();

  const seenC: SessionState[] = [];
  const unsubscribeC = client.session.subscribe((state) => seenC.push(state));
  expect(seenC).toHaveLength(1);
  expect(seenC[0]!.status).toBe("signed-in");
  expect(pending).toHaveLength(1);

  // Unsubscribing stops notifications while remaining subscribers keep getting refreshes.
  unsubscribeA();
  const seenABeforeRefresh = seenA.length;
  const refreshPromise = client.session.refresh();
  expect(pending).toHaveLength(2);
  expect(pending[1]!.call.url).toBe("/api/auth/session");
  pending[1]!.response.resolve(errorResponse("unauthorized", 401, "no session"));
  await refreshPromise;
  expect(seenA).toHaveLength(seenABeforeRefresh);
  expect(seenC.map((state) => state.status)).toEqual(["signed-in", "signed-out"]);
  unsubscribeC();
});

test("parallel refreshes share one request", async () => {
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const unsubscribe = client.session.subscribe(() => {});
  expect(pending).toHaveLength(1);

  const first = client.session.refresh();
  const second = client.session.refresh();
  expect(first).toBe(second);
  expect(pending).toHaveLength(1);

  const payload = makeAuthSession();
  pending[0]!.response.resolve(jsonResponse(payload));
  const [stateA, stateB] = await Promise.all([first, second]);
  expect(stateA.status).toBe("signed-in");
  expect(stateB.session?.id).toBe(payload.session.id);
  expect(pending).toHaveLength(1);

  const third = client.session.refresh();
  expect(pending).toHaveLength(2);
  expect(pending[1]!.call.url).toBe("/api/auth/session");
  pending[1]!.response.resolve(errorResponse("unauthorized", 401, "no session"));
  const stateC = await third;
  expect(stateC).toEqual({ status: "signed-out", user: null, session: null, error: null });
  expect(client.session.get().status).toBe("signed-out");
  unsubscribe();
});

test("sign-in, confirm and password change update the store without an extra read", async () => {
  const handler = createFakeFetch((call) => {
    if (call.url.endsWith("/session")) return jsonResponse(makeAuthSession());
    if (call.url.endsWith("/sign-in/email")) {
      return jsonResponse(makeAuthSession({ name: "Grace" }, { id: "ses_signin" }));
    }
    if (call.url.endsWith("/sign-up/confirm")) {
      return jsonResponse(makeAuthSession({ name: "Confirm" }, { id: "ses_confirm" }));
    }
    if (call.url.endsWith("/password/change")) {
      return jsonResponse(makeAuthSession({ name: "Changed" }, { id: "ses_current" }));
    }
    return errorResponse("invalid_request", 400, call.url);
  });
  const client = createAuthClient({ fetch: handler.fetch, channelName: uniqueChannel() });

  const seen: SessionState[] = [];
  const unsubscribe = client.session.subscribe((state) => seen.push(state));
  await flush();
  expect(client.session.get().status).toBe("signed-in");

  const signIn = await client.signIn.email({ email: "ada@example.com", password: "password123" });
  expect(signIn.error).toBeNull();
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    user: { name: "Grace" },
    session: { id: "ses_signin" },
    error: null,
  });

  const confirm = await client.signUp.confirm({ token: "tok", password: "password123" });
  expect(confirm.error).toBeNull();
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    user: { name: "Confirm" },
    session: { id: "ses_confirm" },
    error: null,
  });

  const change = await client.password.change({
    currentPassword: "password123",
    newPassword: "new password 456",
  });
  expect(change.error).toBeNull();
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    user: { name: "Changed" },
    session: { id: "ses_current" },
    error: null,
  });
  expect(seen.at(-1)?.session?.id).toBe("ses_current");

  // The only GET /session was the initial subscribe load.
  const sessionReads = handler.calls.filter((call) => call.url.endsWith("/session"));
  expect(sessionReads).toHaveLength(1);
  expect(handler.calls.map((call) => `${call.init.method} ${call.url}`)).toEqual([
    "GET /api/auth/session",
    "POST /api/auth/sign-in/email",
    "POST /api/auth/sign-up/confirm",
    "POST /api/auth/password/change",
  ]);
  unsubscribe();
});

test("sign-in without subscribers updates the store immediately and does not read the session", async () => {
  const fake = createFakeFetch((call) => {
    if (call.url.endsWith("/sign-in/email")) {
      return jsonResponse(makeAuthSession({}, { id: "ses_direct" }));
    }
    throw new Error(`unexpected ${call.url}`);
  });
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const result = await client.signIn.email({ email: "ada@example.com", password: "password123" });
  expect(result.error).toBeNull();
  expect(fake.calls).toHaveLength(1);
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    session: { id: "ses_direct" },
    error: null,
  });
});

test("sign-out, reset and revoking the current session clear the store", async () => {
  {
    const fake = createFakeFetch((call) => {
      if (call.url.endsWith("/session")) {
        return jsonResponse(makeAuthSession({}, { id: "ses_current" }));
      }
      if (call.url.endsWith("/sign-in/email")) {
        return jsonResponse(makeAuthSession({}, { id: "ses_current" }));
      }
      if (call.url.endsWith("/sessions/revoke")) return jsonResponse({ ok: true });
      if (call.url.endsWith("/sign-out")) return jsonResponse({ ok: true });
      return errorResponse("invalid_request", 400, call.url);
    });
    const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
    const unsubscribe = client.session.subscribe(() => {});
    await flush();
    expect(client.session.get().status).toBe("signed-in");

    const signedOut = await client.signOut();
    expect(signedOut.error).toBeNull();
    expect(client.session.get().status).toBe("signed-out");
    expect(client.session.get().user).toBeNull();

    await client.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(client.session.get().status).toBe("signed-in");

    const revoked = await client.sessions.revoke({ sessionId: "ses_other" });
    expect(revoked.error).toBeNull();
    expect(client.session.get().status).toBe("signed-in");

    const revokedCurrent = await client.sessions.revoke({ sessionId: "ses_current" });
    expect(revokedCurrent.error).toBeNull();
    expect(client.session.get().status).toBe("signed-out");
    unsubscribe();
  }

  {
    const fake = createFakeFetch((call) => {
      if (call.url.endsWith("/session")) return jsonResponse(makeAuthSession());
      if (call.url.endsWith("/password/reset")) return jsonResponse({ ok: true });
      return errorResponse("invalid_request", 400, call.url);
    });
    const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
    const unsubscribe = client.session.subscribe(() => {});
    await flush();
    expect(client.session.get().status).toBe("signed-in");
    const reset = await client.password.reset({ token: "tok", password: "new password" });
    expect(reset.error).toBeNull();
    expect(client.session.get().status).toBe("signed-out");
    expect(client.session.get().error).toBeNull();
    unsubscribe();
  }
});

test("a failed sign-out leaves the store unchanged", async () => {
  const fake = createFakeFetch((call) => {
    if (call.url.endsWith("/session")) return jsonResponse(makeAuthSession());
    if (call.url.endsWith("/sign-out")) return errorResponse("origin_not_allowed", 403, "bad origin");
    return errorResponse("invalid_request", 400, call.url);
  });
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const unsubscribe = client.session.subscribe(() => {});
  await flush();
  const before = client.session.get();
  expect(before.status).toBe("signed-in");

  const result = await client.signOut();
  expect(result.error?.code).toBe("origin_not_allowed");
  expect(client.session.get()).toBe(before);
  unsubscribe();
});

test("a slow session read started before sign-out never overwrites signed-out", async () => {
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const seen: SessionState[] = [];
  const unsubscribe = client.session.subscribe((state) => seen.push(state));
  expect(pending).toHaveLength(1);
  expect(pending[0]!.call.url).toBe("/api/auth/session");

  const signOutPromise = client.signOut();
  expect(pending).toHaveLength(2);
  expect(pending[1]!.call.url).toBe("/api/auth/sign-out");
  pending[1]!.response.resolve(jsonResponse({ ok: true }));
  await signOutPromise;
  expect(client.session.get()).toMatchObject({ status: "signed-out", user: null, session: null, error: null });

  pending[0]!.response.resolve(jsonResponse(makeAuthSession()));
  await flush();
  expect(client.session.get()).toEqual({
    status: "signed-out",
    user: null,
    session: null,
    error: null,
  });
  expect(seen.at(-1)?.status).toBe("signed-out");
  unsubscribe();
});

test("refresh after sign-out starts a new read and the older slow reply is discarded", async () => {
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const unsubscribe = client.session.subscribe(() => {});
  expect(pending).toHaveLength(1);

  const signOutPromise = client.signOut();
  pending[1]!.response.resolve(jsonResponse({ ok: true }));
  await signOutPromise;

  const newer = client.session.refresh();
  expect(pending).toHaveLength(3);
  expect(pending[2]!.call.url).toBe("/api/auth/session");

  pending[2]!.response.resolve(jsonResponse(makeAuthSession({}, { id: "ses_newer" })));
  await newer;
  expect(client.session.get()).toMatchObject({ status: "signed-in", session: { id: "ses_newer" } });

  pending[0]!.response.resolve(errorResponse("unauthorized", 401, "old reply"));
  await flush();
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    session: { id: "ses_newer" },
    error: null,
  });
  unsubscribe();
});

test("a slow session read started before sign-in cannot sign the user back out", async () => {
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const unsubscribe = client.session.subscribe(() => {});
  expect(pending).toHaveLength(1);

  const signInPromise = client.signIn.email({ email: "ada@example.com", password: "password123" });
  expect(pending).toHaveLength(2);
  pending[1]!.response.resolve(jsonResponse(makeAuthSession({}, { id: "ses_signed_in" })));
  await signInPromise;
  expect(client.session.get()).toMatchObject({ status: "signed-in", session: { id: "ses_signed_in" } });

  pending[0]!.response.resolve(errorResponse("unauthorized", 401, "stale"));
  await flush();
  expect(client.session.get()).toMatchObject({
    status: "signed-in",
    session: { id: "ses_signed_in" },
    error: null,
  });
  unsubscribe();
});

test("a network failure keeps a signed-in user signed in and records the error", async () => {
  let step = 0;
  const first = makeAuthSession({ name: "First" }, { id: "ses_1" });
  const second = makeAuthSession({ name: "Second" }, { id: "ses_1" });
  const fake = createFakeFetch(() => {
    step += 1;
    if (step === 1) return jsonResponse(first);
    if (step === 2) return Promise.reject(new TypeError("Failed to fetch"));
    if (step === 3) return errorResponse("internal_error", 500, "boom");
    if (step === 4) return textResponse("<html>bad gateway</html>", 502);
    if (step === 5) return jsonResponse(second);
    throw new Error(`unexpected call ${step}`);
  });
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const seen: SessionState[] = [];
  const unsubscribe = client.session.subscribe((state) => seen.push(state));
  await flush();
  expect(client.session.get()).toMatchObject({ status: "signed-in", user: { name: "First" }, error: null });

  const network = await client.session.refresh();
  expect(network.status).toBe("signed-in");
  expect(network.user).toEqual(first.user);
  expect(network.session).toEqual(first.session);
  expect(network.error).toEqual({ code: "network_error", message: "Network request failed", status: 0 });
  expect(client.session.get().status).toBe("signed-in");
  expect(seen.at(-1)?.error?.code).toBe("network_error");

  const server = await client.session.refresh();
  expect(server.status).toBe("signed-in");
  expect(server.user).toEqual(first.user);
  expect(server.error).toMatchObject({ code: "internal_error", status: 500 });

  const malformed = await client.session.refresh();
  expect(malformed.status).toBe("signed-in");
  expect(malformed.user).toEqual(first.user);
  expect(malformed.error).toMatchObject({ code: "invalid_response", status: 502 });

  const recovered = await client.session.refresh();
  expect(recovered.status).toBe("signed-in");
  expect(recovered.user).toEqual(second.user);
  expect(recovered.error).toBeNull();
  unsubscribe();
});

test("a 401 read after being signed in is an authoritative signed-out state", async () => {
  let step = 0;
  const fake = createFakeFetch(() => {
    step += 1;
    if (step === 1) return jsonResponse(makeAuthSession());
    return errorResponse("unauthorized", 401, "expired");
  });
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const unsubscribe = client.session.subscribe(() => {});
  await flush();
  expect(client.session.get().status).toBe("signed-in");

  const result = await client.session.refresh();
  expect(result).toEqual({ status: "signed-out", user: null, session: null, error: null });
  unsubscribe();
});

test("initial failures settle to signed-out with the error, and 401 has no error", async () => {
  const cases: Array<{
    next: () => Response | Promise<Response>;
    status: string;
    errorCode: AuthErrorCode | null;
  }> = [
    { next: () => Promise.reject(new TypeError("offline")), status: "signed-out", errorCode: "network_error" },
    { next: () => errorResponse("unauthorized", 401, "no session"), status: "signed-out", errorCode: null },
    { next: () => errorResponse("internal_error", 500, "boom"), status: "signed-out", errorCode: "internal_error" },
    { next: () => textResponse("<html>oops</html>", 200), status: "signed-out", errorCode: "invalid_response" },
  ];
  for (const item of cases) {
    let first = true;
    const fake = createFakeFetch(() => {
      if (first) {
        first = false;
        return item.next();
      }
      return jsonResponse(makeAuthSession());
    });
    const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
    const unsubscribe = client.session.subscribe(() => {});
    await flush();
    const state = client.session.get();
    expect(state.status as string).toBe(item.status);
    expect(state.user).toBeNull();
    expect(state.session).toBeNull();
    expect(state.error === null ? null : state.error.code).toBe(item.errorCode);

    if (item.errorCode !== null) {
      const recovered = await client.session.refresh();
      expect(recovered.status).toBe("signed-in");
      expect(recovered.error).toBeNull();
    }
    unsubscribe();
  }
});

test("visibility refreshes at most once per 30 seconds and stops after unsubscribe", async () => {
  let clock = 1_000_000;
  const payload = makeAuthSession();
  const fake = createFakeFetch(() => jsonResponse(payload));
  const client = createAuthClient({
    fetch: fake.fetch,
    channelName: uniqueChannel(),
    now: () => clock,
  });
  const doc = installFakeDocument();
  try {
    const unsubscribeA = client.session.subscribe(() => {});
    const unsubscribeB = client.session.subscribe(() => {});
    expect(doc.listenerCount()).toBe(1);
    expect(fake.calls).toHaveLength(1);
    await flush();

    doc.setVisible(false);
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(1);

    clock += 10_000;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(1);

    clock += 19_999;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(1);

    clock += 1;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(2);
    await flush();

    clock += 5_000;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(2);

    clock += 25_000;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(3);
    await flush();

    unsubscribeA();
    expect(doc.listenerCount()).toBe(1);
    unsubscribeB();
    expect(doc.listenerCount()).toBe(0);

    clock += 60_000;
    doc.setVisible(true);
    expect(fake.calls).toHaveLength(3);
  } finally {
    doc.restore();
  }
});

test("visibility listens through window.document when global document is absent", async () => {
  let clock = 2_000_000;
  const listeners = new Set<() => void>();
  const fakeDoc = {
    visibilityState: "hidden" as DocumentVisibilityState,
    addEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.add(listener);
    },
    removeEventListener(type: string, listener: () => void) {
      if (type === "visibilitychange") listeners.delete(listener);
    },
  };
  const target = globalThis as { document?: unknown; window?: unknown };
  const hadWindow = Object.prototype.hasOwnProperty.call(target, "window");
  const previousWindow = target.window;
  expect(typeof document).toBe("undefined");
  target.window = { document: fakeDoc };
  try {
    const fake = createFakeFetch(() => jsonResponse(makeAuthSession()));
    const client = createAuthClient({
      fetch: fake.fetch,
      channelName: uniqueChannel(),
      now: () => clock,
    });
    const unsubscribe = client.session.subscribe(() => {});
    expect(fake.calls).toHaveLength(1);
    await flush();
    expect(listeners.size).toBe(1);

    clock += 30_000;
    fakeDoc.visibilityState = "visible";
    for (const listener of [...listeners]) listener();
    expect(fake.calls).toHaveLength(2);
    await flush();
    unsubscribe();
    expect(listeners.size).toBe(0);
  } finally {
    if (hadWindow) target.window = previousWindow;
    else delete target.window;
  }
});

test("a visibility refresh does not start a second read while one is in flight", async () => {
  let clock = 1_000_000;
  const { fake, pending } = controlledFetch();
  const client = createAuthClient({
    fetch: fake.fetch,
    channelName: uniqueChannel(),
    now: () => clock,
  });
  const doc = installFakeDocument();
  try {
    const unsubscribe = client.session.subscribe(() => {});
    expect(pending).toHaveLength(1);
    clock += 30_000;
    doc.setVisible(true);
    expect(pending).toHaveLength(1);
    pending[0]!.response.resolve(jsonResponse(makeAuthSession()));
    await flush();
    expect(client.session.get().status).toBe("signed-in");
    unsubscribe();
  } finally {
    doc.restore();
  }
});

test("other tabs receive only 'changed' and refresh their session", async () => {
  const channelName = uniqueChannel("sync");
  const spy = new BroadcastChannel(channelName);
  const received: unknown[] = [];
  const gotMessage = deferred<void>();
  spy.onmessage = (event: MessageEvent) => {
    received.push(event.data);
    gotMessage.resolve();
  };

  try {
    let bReads = 0;
    const bSecondCall = deferred<void>();
    const bSecondResponse = deferred<Response>();
    const fakeB = createFakeFetch(() => {
      bReads += 1;
      if (bReads === 1) return errorResponse("unauthorized", 401, "no session");
      bSecondCall.resolve();
      return bSecondResponse.promise;
    });
    const clientB = createAuthClient({ fetch: fakeB.fetch, channelName });
    const seenB: SessionState[] = [];
    const unsubscribeB = clientB.session.subscribe((state) => seenB.push(state));
    await flush();
    expect(clientB.session.get().status).toBe("signed-out");
    expect(fakeB.calls).toHaveLength(1);

    const fakeA = createFakeFetch((call) => {
      if (call.url.endsWith("/sign-in/email")) {
        return jsonResponse(makeAuthSession({}, { id: "ses_from_a" }));
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const clientA = createAuthClient({ fetch: fakeA.fetch, channelName });
    const result = await clientA.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(result.error).toBeNull();
    expect(clientA.session.get()).toMatchObject({ status: "signed-in", session: { id: "ses_from_a" } });
    expect(fakeA.calls).toHaveLength(1);

    await gotMessage.promise;
    await bSecondCall.promise;
    expect(received).toEqual(["changed"]);

    bSecondResponse.resolve(jsonResponse(makeAuthSession({}, { id: "ses_from_a" })));
    await flush();
    expect(clientB.session.get()).toMatchObject({ status: "signed-in", session: { id: "ses_from_a" } });
    expect(fakeB.calls).toHaveLength(2);
    expect(bSecondResponse === undefined).toBe(false);
    expect(received).toEqual(["changed"]);
    unsubscribeB();
  } finally {
    spy.close();
  }
});

test("sign-out is broadcast to other tabs as 'changed'", async () => {
  const channelName = uniqueChannel("sync-out");
  const fake = createFakeFetch(() => jsonResponse({ ok: true }));
  const client = createAuthClient({ fetch: fake.fetch, channelName });
  const spy = new BroadcastChannel(channelName);
  const gotMessage = deferred<unknown>();
  spy.onmessage = (event: MessageEvent) => gotMessage.resolve(event.data);
  try {
    const result = await client.signOut();
    expect(result.error).toBeNull();
    expect(await gotMessage.promise).toBe("changed");
  } finally {
    spy.close();
  }
});

test("store works when BroadcastChannel is unavailable", async () => {
  const target = globalThis as { BroadcastChannel?: unknown };
  const hadOwn = Object.prototype.hasOwnProperty.call(target, "BroadcastChannel");
  const previous = target.BroadcastChannel;
  target.BroadcastChannel = undefined;
  try {
    const fake = createFakeFetch((call) => {
      if (call.url.endsWith("/sign-in/email")) return jsonResponse(makeAuthSession());
      if (call.url.endsWith("/sign-out")) return jsonResponse({ ok: true });
      if (call.url.endsWith("/session")) return errorResponse("unauthorized", 401);
      return errorResponse("invalid_request", 400);
    });
    const client = createAuthClient({ fetch: fake.fetch });
    const unsubscribe = client.session.subscribe(() => {});
    await flush();
    const signIn = await client.signIn.email({ email: "ada@example.com", password: "password123" });
    expect(signIn.error).toBeNull();
    expect(client.session.get().status).toBe("signed-in");
    const out = await client.signOut();
    expect(out.error).toBeNull();
    expect(client.session.get().status).toBe("signed-out");
    unsubscribe();
  } finally {
    if (hadOwn) target.BroadcastChannel = previous;
    else delete target.BroadcastChannel;
  }
});

test("session state snapshots are stable until the next change", async () => {
  const fake = createFakeFetch((call) => {
    if (call.url.endsWith("/session")) return jsonResponse(makeAuthSession());
    return jsonResponse({ ok: true });
  });
  const client = createAuthClient({ fetch: fake.fetch, channelName: uniqueChannel() });
  const store: SessionStore = client.session;
  const unsubscribe = store.subscribe(() => {});
  await flush();
  const first = store.get();
  expect(store.get()).toBe(first);
  await store.refresh();
  expect(store.get()).not.toBe(first);
  unsubscribe();
});

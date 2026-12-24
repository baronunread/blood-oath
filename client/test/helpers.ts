import {
  createAuthClient,
  type AuthResult,
  type AuthSession,
  type AuthClient,
  type AuthClientOptions,
  type Session,
  type User,
} from "../src/index.js";

export const DAY = 86_400_000;
export const T0 = 1_700_000_000_000;

export const sampleUser: User = {
  id: "usr_1",
  email: "ada@example.com",
  name: "Ada",
  image: null,
  createdAt: T0,
  updatedAt: T0,
};

export const sampleSession: Session = {
  id: "ses_1",
  userId: sampleUser.id,
  createdAt: T0,
  signedInAt: T0,
  lastSeenAt: T0 + 100,
  idleExpiresAt: T0 + 7 * DAY,
  expiresAt: T0 + 30 * DAY,
  userAgent: "test-agent",
};

export function makeAuthSession(
  user: Partial<User> = {},
  session: Partial<Session> = {},
): AuthSession {
  return {
    user: { ...sampleUser, ...user },
    session: { ...sampleSession, ...session },
  };
}

export interface FetchCall {
  url: string;
  init: RequestInit;
}

export type FetchHandler = (call: FetchCall) => Response | Promise<Response>;

export interface FakeFetch {
  fetch: typeof fetch;
  calls: FetchCall[];
}

export function createFakeFetch(handler: FetchHandler): FakeFetch {
  const calls: FetchCall[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const call: FetchCall = { url, init: init ?? {} };
    calls.push(call);
    return handler(call);
  }) as typeof fetch;
  return { fetch: fn, calls };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export function errorResponse(code: string, status: number, message = "failed"): Response {
  return jsonResponse({ error: { code, message } }, status);
}

export function textResponse(body: string, status = 200, contentType = "text/html"): Response {
  return new Response(body, { status, headers: { "content-type": contentType } });
}

export interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

export function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function bodyOf(call: FetchCall): unknown {
  return JSON.parse(String(call.init.body));
}

export function headersOf(call: FetchCall): Headers {
  return new Headers(call.init.headers);
}

let channelCounter = 0;

export function uniqueChannel(prefix = "test"): string {
  channelCounter += 1;
  return `blood-oath-${prefix}-${process.pid}-${Date.now()}-${channelCounter}`;
}

export function testClient(options: AuthClientOptions = {}): AuthClient {
  return createAuthClient({ channelName: uniqueChannel(), ...options });
}

export async function expectOk<T>(promise: Promise<AuthResult<T>>): Promise<T> {
  const result = await promise;
  if (result.error !== null) {
    throw new Error(`Expected success, got ${JSON.stringify(result.error)}`);
  }
  return result.data;
}

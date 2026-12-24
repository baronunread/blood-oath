import type {
  Account,
  AccountProvider,
  AccountsList,
  AuthError,
  AuthResult,
  AuthSession,
  GithubStart,
  Ok,
  RevokedCount,
  Session,
  SessionInfo,
  SessionsList,
  User,
  VerificationSent,
} from "./types.js";
import { isKnownErrorCode } from "./types.js";

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function parseUser(value: unknown): User | null {
  if (!isObject(value)) return null;
  if (
    !isString(value.id) ||
    !isString(value.email) ||
    !isNullableString(value.name) ||
    !isNullableString(value.image) ||
    !isNumber(value.createdAt) ||
    !isNumber(value.updatedAt)
  ) {
    return null;
  }
  return {
    id: value.id,
    email: value.email,
    name: value.name,
    image: value.image,
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  };
}

function parseSession(value: unknown): Session | null {
  if (!isObject(value)) return null;
  if (
    !isString(value.id) ||
    !isString(value.userId) ||
    !isNumber(value.createdAt) ||
    !isNumber(value.signedInAt) ||
    !isNumber(value.lastSeenAt) ||
    !isNumber(value.idleExpiresAt) ||
    !isNumber(value.expiresAt) ||
    !isNullableString(value.userAgent)
  ) {
    return null;
  }
  return {
    id: value.id,
    userId: value.userId,
    createdAt: value.createdAt,
    signedInAt: value.signedInAt,
    lastSeenAt: value.lastSeenAt,
    idleExpiresAt: value.idleExpiresAt,
    expiresAt: value.expiresAt,
    userAgent: value.userAgent,
  };
}

function parseSessionInfo(value: unknown): SessionInfo | null {
  const session = parseSession(value);
  if (!session || !isObject(value) || typeof value.current !== "boolean") return null;
  return { ...session, current: value.current };
}

function parseAccountProvider(value: unknown): AccountProvider | null {
  return value === "password" || value === "github" ? value : null;
}

function parseAccount(value: unknown): Account | null {
  if (!isObject(value)) return null;
  const provider = parseAccountProvider(value.provider);
  if (
    !isString(value.id) ||
    provider === null ||
    !isNumber(value.createdAt) ||
    !isNumber(value.updatedAt)
  ) {
    return null;
  }
  return { id: value.id, provider, createdAt: value.createdAt, updatedAt: value.updatedAt };
}

export function parseAuthSession(value: unknown): AuthSession | null {
  if (!isObject(value)) return null;
  const user = parseUser(value.user);
  const session = parseSession(value.session);
  if (!user || !session) return null;
  return { user, session };
}

export function parseVerificationSent(value: unknown): VerificationSent | null {
  if (!isObject(value) || value.status !== "verification_sent") return null;
  return { status: "verification_sent" };
}

export function parseGithubStart(value: unknown): GithubStart | null {
  if (!isObject(value) || !isNonEmptyString(value.url)) return null;
  return { url: value.url };
}

export function parseOk(value: unknown): Ok | null {
  if (!isObject(value) || value.ok !== true) return null;
  return { ok: true };
}

export function parseRevokedCount(value: unknown): RevokedCount | null {
  if (!isObject(value) || !isNumber(value.revoked)) return null;
  return { revoked: value.revoked };
}

export function parseSessionsList(value: unknown): SessionsList | null {
  if (!isObject(value) || !Array.isArray(value.sessions)) return null;
  const sessions: SessionInfo[] = [];
  for (const item of value.sessions) {
    const info = parseSessionInfo(item);
    if (!info) return null;
    sessions.push(info);
  }
  return { sessions };
}

export function parseAccountsList(value: unknown): AccountsList | null {
  if (!isObject(value) || !Array.isArray(value.accounts)) return null;
  const accounts: Account[] = [];
  for (const item of value.accounts) {
    const account = parseAccount(item);
    if (!account) return null;
    accounts.push(account);
  }
  return { accounts };
}

export type FetchLike = typeof fetch;

export interface RequestOptions {
  fetch: FetchLike | undefined;
  basePath: string;
}

export interface RequestSpec<T> {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  parse: (value: unknown) => T | null;
}

function invalidResponse(status: number, detail?: string): AuthError {
  return {
    code: "invalid_response",
    message: detail ?? "Invalid response from server",
    status,
  };
}

export async function request<T>(
  options: RequestOptions,
  spec: RequestSpec<T>,
): Promise<AuthResult<T>> {
  const fetchImpl =
    options.fetch ??
    (typeof globalThis.fetch === "function" ? globalThis.fetch.bind(globalThis) : undefined);
  if (!fetchImpl) {
    return {
      data: null,
      error: { code: "network_error", message: "fetch is not available", status: 0 },
    };
  }

  const headers: Record<string, string> = { accept: "application/json" };
  const init: RequestInit = {
    method: spec.method,
    credentials: "same-origin",
    headers,
  };
  if (spec.method === "POST") {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(spec.body ?? {});
  }

  let response: Response;
  try {
    response = await fetchImpl(options.basePath + spec.path, init);
  } catch {
    return {
      data: null,
      error: { code: "network_error", message: "Network request failed", status: 0 },
    };
  }

  let text: string;
  try {
    text = await response.text();
  } catch {
    return {
      data: null,
      error: { code: "network_error", message: "Network request failed", status: 0 },
    };
  }

  let parsed: unknown;
  let jsonParsed = true;
  try {
    parsed = JSON.parse(text);
  } catch {
    jsonParsed = false;
  }

  if (!response.ok) {
    const status = typeof response.status === "number" ? response.status : 0;
    if (jsonParsed && isObject(parsed) && isObject(parsed.error)) {
      const error = parsed.error;
      if (typeof error.code === "string" && isKnownErrorCode(error.code)) {
        return {
          data: null,
          error: {
            code: error.code,
            message: typeof error.message === "string" ? error.message : "Request failed",
            status,
          },
        };
      }
      if (typeof error.code === "string") {
        return {
          data: null,
          error: {
            code: "unknown",
            message: typeof error.message === "string" ? error.message : "Request failed",
            status,
          },
        };
      }
    }
    return {
      data: null,
      error: invalidResponse(status, `Unexpected response from server (HTTP ${status})`),
    };
  }

  if (!jsonParsed || !isObject(parsed)) {
    return { data: null, error: invalidResponse(response.status) };
  }
  const data = spec.parse(parsed);
  if (data === null) {
    return { data: null, error: invalidResponse(response.status) };
  }
  return { data, error: null };
}

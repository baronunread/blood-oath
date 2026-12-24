import { readLinkToken } from "./link.js";
import {
  parseAccountsList,
  parseAuthSession,
  parseGithubStart,
  parseOk,
  parseRevokedCount,
  parseSessionsList,
  parseVerificationSent,
  request,
  type RequestOptions,
} from "./request.js";
import { createSessionController } from "./session.js";
import type { AuthClient, AuthClientOptions } from "./types.js";

export * from "./types.js";
export { readLinkToken };

const DEFAULT_BASE_PATH = "/api/auth";
const DEFAULT_CHANNEL_NAME = "blood-oath";

function normalizeBasePath(basePath: string | undefined): string {
  const raw = basePath ?? DEFAULT_BASE_PATH;
  return raw.replace(/\/+$/, "");
}

export function createAuthClient(options: AuthClientOptions = {}): AuthClient {
  const basePath = normalizeBasePath(options.basePath);
  const requestOptions: RequestOptions = { fetch: options.fetch, basePath };
  const now = options.now ?? (() => Date.now());

  function navigate(url: string): void {
    if (options.navigate) {
      options.navigate(url);
      return;
    }
    if (
      typeof window !== "undefined" &&
      window.location &&
      typeof window.location.assign === "function"
    ) {
      window.location.assign(url);
    }
  }

  const controller = createSessionController({
    refreshRequest: () =>
      request(requestOptions, { method: "GET", path: "/session", parse: parseAuthSession }),
    now,
    channelName: options.channelName ?? DEFAULT_CHANNEL_NAME,
  });

  return {
    signUp: {
      async email(input) {
        return request(requestOptions, {
          method: "POST",
          path: "/sign-up/email",
          body: input,
          parse: parseVerificationSent,
        });
      },
      async confirm(input) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/sign-up/confirm",
          body: input,
          parse: parseAuthSession,
        });
        if (result.error === null) {
          controller.setSignedIn(result.data.user, result.data.session);
        }
        return result;
      },
    },
    signIn: {
      async email(input) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/sign-in/email",
          body: input,
          parse: parseAuthSession,
        });
        if (result.error === null) {
          controller.setSignedIn(result.data.user, result.data.session);
        }
        return result;
      },
      async github(input = {}) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/sign-in/github",
          body: input,
          parse: parseGithubStart,
        });
        if (result.error === null) {
          navigate(result.data.url);
        }
        return result;
      },
    },
    async signOut() {
      const result = await request(requestOptions, {
        method: "POST",
        path: "/sign-out",
        body: {},
        parse: parseOk,
      });
      if (result.error === null) {
        controller.setSignedOut();
      }
      return result;
    },
    password: {
      async forgot(input) {
        return request(requestOptions, {
          method: "POST",
          path: "/password/forgot",
          body: input,
          parse: parseOk,
        });
      },
      async reset(input) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/password/reset",
          body: input,
          parse: parseOk,
        });
        if (result.error === null) {
          controller.setSignedOut();
        }
        return result;
      },
      async change(input) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/password/change",
          body: input,
          parse: parseAuthSession,
        });
        if (result.error === null) {
          controller.setSignedIn(result.data.user, result.data.session);
        }
        return result;
      },
    },
    sessions: {
      async list() {
        return request(requestOptions, {
          method: "GET",
          path: "/sessions",
          parse: parseSessionsList,
        });
      },
      async revoke(input) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/sessions/revoke",
          body: input,
          parse: parseOk,
        });
        if (result.error === null && controller.get().session?.id === input.sessionId) {
          controller.setSignedOut();
        }
        return result;
      },
      async revokeOthers() {
        return request(requestOptions, {
          method: "POST",
          path: "/sessions/revoke-others",
          body: {},
          parse: parseRevokedCount,
        });
      },
    },
    accounts: {
      async list() {
        return request(requestOptions, {
          method: "GET",
          path: "/accounts",
          parse: parseAccountsList,
        });
      },
      async linkGithub(input = {}) {
        const result = await request(requestOptions, {
          method: "POST",
          path: "/accounts/link/github",
          body: input,
          parse: parseGithubStart,
        });
        if (result.error === null) {
          navigate(result.data.url);
        }
        return result;
      },
      async unlink(input) {
        return request(requestOptions, {
          method: "POST",
          path: "/accounts/unlink",
          body: input,
          parse: parseOk,
        });
      },
    },
    session: controller,
  };
}

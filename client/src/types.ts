export const KNOWN_ERROR_CODES = [
  "invalid_request",
  "weak_password",
  "invalid_token",
  "invalid_state",
  "invalid_credentials",
  "unauthorized",
  "origin_not_allowed",
  "fresh_sign_in_required",
  "session_not_found",
  "account_not_found",
  "email_taken",
  "account_taken",
  "github_email_unverified",
  "last_sign_in_method",
  "rate_limited",
  "internal_error",
  "github_error",
  "github_not_configured",
  "network_error",
  "invalid_response",
] as const;

export type KnownErrorCode = (typeof KNOWN_ERROR_CODES)[number];
export type AuthErrorCode = KnownErrorCode | "unknown";

const KNOWN_CODE_SET: ReadonlySet<string> = new Set(KNOWN_ERROR_CODES);

export function isKnownErrorCode(value: string): value is KnownErrorCode {
  return KNOWN_CODE_SET.has(value);
}

export interface AuthError {
  code: AuthErrorCode;
  message: string;
  status: number;
}

export type AuthResult<T> =
  | { data: T; error: null }
  | { data: null; error: AuthError };

export interface User {
  id: string;
  email: string;
  name: string | null;
  image: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface Session {
  id: string;
  userId: string;
  createdAt: number;
  signedInAt: number;
  lastSeenAt: number;
  idleExpiresAt: number;
  expiresAt: number;
  userAgent: string | null;
}

export interface SessionInfo extends Session {
  current: boolean;
}

export type AccountProvider = "password" | "github";

export interface Account {
  id: string;
  provider: AccountProvider;
  createdAt: number;
  updatedAt: number;
}

export interface AuthSession {
  user: User;
  session: Session;
}

export interface Ok {
  ok: true;
}

export interface VerificationSent {
  status: "verification_sent";
}

export interface GithubStart {
  url: string;
}

export interface RevokedCount {
  revoked: number;
}

export interface SessionsList {
  sessions: SessionInfo[];
}

export interface AccountsList {
  accounts: Account[];
}

export type SessionStatus = "loading" | "signed-in" | "signed-out";

export interface SessionState {
  status: SessionStatus;
  user: User | null;
  session: Session | null;
  error: AuthError | null;
}

export type SessionListener = (state: SessionState) => void;

export interface SessionStore {
  get(): SessionState;
  subscribe(listener: SessionListener): () => void;
  refresh(): Promise<SessionState>;
}

export interface SignUpEmailInput {
  email: string;
  password: string;
  name?: string;
}

export interface SignUpConfirmInput {
  token: string;
  password: string;
}

export interface SignInEmailInput {
  email: string;
  password: string;
}

export interface GithubStartInput {
  redirectTo?: string;
}

export interface ForgotPasswordInput {
  email: string;
}

export interface ResetPasswordInput {
  token: string;
  password: string;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export interface RevokeSessionInput {
  sessionId: string;
}

export interface UnlinkAccountInput {
  provider: AccountProvider;
}

export interface AuthClientOptions {
  basePath?: string;
  fetch?: typeof fetch;
  navigate?: (url: string) => void;
  channelName?: string;
  now?: () => number;
}

export interface AuthClient {
  signUp: {
    email(input: SignUpEmailInput): Promise<AuthResult<VerificationSent>>;
    confirm(input: SignUpConfirmInput): Promise<AuthResult<AuthSession>>;
  };
  signIn: {
    email(input: SignInEmailInput): Promise<AuthResult<AuthSession>>;
    github(input?: GithubStartInput): Promise<AuthResult<GithubStart>>;
  };
  signOut(): Promise<AuthResult<Ok>>;
  password: {
    forgot(input: ForgotPasswordInput): Promise<AuthResult<Ok>>;
    reset(input: ResetPasswordInput): Promise<AuthResult<Ok>>;
    change(input: ChangePasswordInput): Promise<AuthResult<AuthSession>>;
  };
  sessions: {
    list(): Promise<AuthResult<SessionsList>>;
    revoke(input: RevokeSessionInput): Promise<AuthResult<Ok>>;
    revokeOthers(): Promise<AuthResult<RevokedCount>>;
  };
  accounts: {
    list(): Promise<AuthResult<AccountsList>>;
    linkGithub(input?: GithubStartInput): Promise<AuthResult<GithubStart>>;
    unlink(input: UnlinkAccountInput): Promise<AuthResult<Ok>>;
  };
  session: SessionStore;
}

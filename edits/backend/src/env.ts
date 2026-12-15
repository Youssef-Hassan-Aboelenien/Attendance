export type Clock = () => number; // returns Unix epoch milliseconds (UTC)
export const systemClock: Clock = () => Date.now();

export interface Bindings {
  DB: D1Database;
  ASSETS?: Fetcher;
  ENVIRONMENT: string;
  ALLOWED_ORIGINS: string;
  /** Secret: set with `wrangler secret put QR_SIGNING_SECRET`. Never sent to any client. */
  QR_SIGNING_SECRET: string;
  /** Secret "pepper" keying the password HMAC: `wrangler secret put CREDENTIAL_PEPPER`. Never sent to any client. */
  CREDENTIAL_PEPPER: string;
  /** Secret join code the institution gives its teachers so they can create their own accounts. Unset = teacher sign-up disabled. */
  TEACHER_SIGNUP_CODE?: string;
}

export type Role = "student" | "teacher" | "admin";

export interface AuthUser {
  id: string;
  institutional_id: string;
  name: string;
  email: string | null;
  role: Role;
}

export interface SessionInfo {
  id: string;
  client: "web" | "mobile";
  via: "cookie" | "bearer";
  expires_at: number;
}

export interface Variables {
  clock: Clock;
  user: AuthUser;
  session: SessionInfo;
}

export type AppEnv = { Bindings: Bindings; Variables: Variables };

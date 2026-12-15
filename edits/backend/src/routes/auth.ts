import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import type { AppEnv } from "../env";
import { AppError, unauthorized } from "../lib/errors";
import { sha256Hex } from "../lib/crypto";
import { PASSWORD_MAX, PASSWORD_MIN, hashPassword, verifyPassword } from "../lib/credentials";
import { newId, timingSafeEqual } from "../lib/crypto";
import { parseBody } from "../lib/validate";
import { requireAuth } from "../auth/middleware";
import { SESSION_COOKIE, SESSION_TTL_MS, createSession, revokeAllSessions, revokeSession } from "../auth/sessions";
import { rateLimit } from "../services/ratelimit";
import { logEvent } from "../services/audit";

export const auth = new Hono<AppEnv>();

// Verified for unknown accounts so they cost the same (one HMAC) as a wrong code: no "does this account exist?" timing signal.
const DUMMY_HASH = "pw1$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

export const usernameSchema = z.string().trim().regex(/^[A-Za-z][A-Za-z0-9._-]{2,39}$/, "Username: 3-40 characters, starts with a letter; letters, digits, . _ - only");
export const passwordSchema = z.string().min(PASSWORD_MIN).max(PASSWORD_MAX);

auth.post("/login", async (c) => {
  const body = await parseBody(c, z.object({ username: z.string().trim().min(1).max(100), password: z.string().min(1).max(PASSWORD_MAX), client: z.literal("web") }));
  const now = c.get("clock")();
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  await rateLimit(c.env.DB, now, "login-ip", (await sha256Hex(ip)).slice(0, 16), 30, 15 * 60_000);
  await rateLimit(c.env.DB, now, "login-id", (await sha256Hex(body.username.toLowerCase())).slice(0, 16), 8, 15 * 60_000);

  const user = await c.env.DB.prepare("SELECT id, credential_hash, status, role FROM users WHERE institutional_id = ? AND role != 'student'")
    .bind(body.username).first<{ id: string; credential_hash: string | null; status: string; role: string }>();
  const ok = await verifyPassword(c.env.CREDENTIAL_PEPPER, body.password, user?.credential_hash ?? DUMMY_HASH);
  if (!user || !ok) {
    await logEvent(c.env.DB, now, { type: "login_failed", severity: "warning", subjectUserId: user?.id ?? null });
    throw new AppError(401, "INVALID_CREDENTIALS", "Wrong username or password.");
  }
  if (user.status !== "active") throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.");

  const s = await createSession(c.env.DB, now, user.id, body.client);
  await logEvent(c.env.DB, now, { type: "login_success", actorId: user.id, subjectUserId: user.id, details: { client: body.client } });
  c.header("Cache-Control", "no-store");
  if (body.client === "web") {
    setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: c.env.ENVIRONMENT === "production", sameSite: "Strict", path: "/api", maxAge: Math.floor(SESSION_TTL_MS.web / 1000) });
    return c.json({ data: { expires_at: s.expires_at } });
  }
  return c.json({ data: { token: s.token, expires_at: s.expires_at } });
});

/**
 * Teachers create their own account: no admin involved. Because anyone on the internet can reach this endpoint, it is
 * gated by a join code that the institution gives to its teachers (Worker secret TEACHER_SIGNUP_CODE, set once at
 * deployment). Without that secret, sign-up is disabled. Without a gate any student could become a "teacher" and approve
 * phone changes for classmates, which would defeat the device binding.
 */
auth.post("/teacher-signup", async (c) => {
  const b = await parseBody(c, z.object({ username: usernameSchema, name: z.string().trim().min(1).max(200), password: passwordSchema, join_code: z.string().min(1).max(200) }));
  const now = c.get("clock")();
  const ip = (await sha256Hex(c.req.header("CF-Connecting-IP") ?? "unknown")).slice(0, 16);
  await rateLimit(c.env.DB, now, "signup-ip", ip, 10, 3600_000);
  const configured = c.env.TEACHER_SIGNUP_CODE;
  if (!configured || configured.length < 8) throw new AppError(403, "SIGNUP_DISABLED", "Teacher sign-up is not enabled on this server.");
  const same = timingSafeEqual(new TextEncoder().encode(await sha256Hex(b.join_code)), new TextEncoder().encode(await sha256Hex(configured)));
  if (!same) {
    await logEvent(c.env.DB, now, { type: "teacher_signup_bad_code", severity: "warning" });
    throw new AppError(403, "INVALID_JOIN_CODE", "Wrong teacher join code.");
  }
  if (b.password.toLowerCase() === b.username.toLowerCase()) throw new AppError(400, "WEAK_PASSWORD", "The password must differ from the username.");
  const id = newId();
  try {
    await c.env.DB.prepare("INSERT INTO users (id, institutional_id, name, email, credential_hash, role, status, created_at, updated_at) VALUES (?,?,?,NULL,?, 'teacher', 'active', ?, ?)")
      .bind(id, b.username, b.name, await hashPassword(c.env.CREDENTIAL_PEPPER, b.password), now, now).run();
  } catch {
    throw new AppError(409, "USERNAME_TAKEN", "This username is already taken.");
  }
  await logEvent(c.env.DB, now, { type: "teacher_signup", actorId: id, subjectUserId: id });
  const s = await createSession(c.env.DB, now, id, "web");
  c.header("Cache-Control", "no-store");
  setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: c.env.ENVIRONMENT === "production", sameSite: "Strict", path: "/api", maxAge: Math.floor(SESSION_TTL_MS.web / 1000) });
  return c.json({ data: { expires_at: s.expires_at } }, 201);
});

auth.post("/change-password", requireAuth("teacher", "admin"), async (c) => {
  const b = await parseBody(c, z.object({ current_password: z.string().min(1).max(PASSWORD_MAX), new_password: passwordSchema }));
  const now = c.get("clock")();
  const u = c.get("user");
  await rateLimit(c.env.DB, now, "chgpw-user", u.id, 10, 15 * 60_000);
  const row = await c.env.DB.prepare("SELECT credential_hash FROM users WHERE id = ?").bind(u.id).first<{ credential_hash: string }>();
  if (!row || !(await verifyPassword(c.env.CREDENTIAL_PEPPER, b.current_password, row.credential_hash))) throw new AppError(401, "INVALID_CREDENTIALS", "Wrong current password.");
  await c.env.DB.prepare("UPDATE users SET credential_hash = ?, updated_at = ? WHERE id = ?").bind(await hashPassword(c.env.CREDENTIAL_PEPPER, b.new_password), now, u.id).run();
  await revokeAllSessions(c.env.DB, now, u.id); // other devices must sign in again
  const s = await createSession(c.env.DB, now, u.id, "web");
  await logEvent(c.env.DB, now, { type: "password_changed", actorId: u.id, subjectUserId: u.id });
  setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: c.env.ENVIRONMENT === "production", sameSite: "Strict", path: "/api", maxAge: Math.floor(SESSION_TTL_MS.web / 1000) });
  return c.json({ data: { ok: true } });
});

auth.get("/me", requireAuth(), (c) => {
  c.header("Cache-Control", "no-store");
  return c.json({ data: { user: c.get("user"), session: { client: c.get("session").client, expires_at: c.get("session").expires_at } } });
});

auth.post("/logout", requireAuth(), async (c) => {
  await revokeSession(c.env.DB, c.get("clock")(), c.get("session").id);
  deleteCookie(c, SESSION_COOKIE, { path: "/api" });
  return c.json({ data: { ok: true } });
});

auth.post("/logout-all", requireAuth(), async (c) => {
  await revokeAllSessions(c.env.DB, c.get("clock")(), c.get("user").id);
  deleteCookie(c, SESSION_COOKIE, { path: "/api" });
  return c.json({ data: { ok: true } });
});

/** Renew: issues a fresh session and revokes the current one (rotation). */
auth.post("/refresh", requireAuth(), async (c) => {
  const now = c.get("clock")();
  const cur = c.get("session");
  const s = await createSession(c.env.DB, now, c.get("user").id, cur.client);
  await revokeSession(c.env.DB, now, cur.id);
  c.header("Cache-Control", "no-store");
  if (cur.via === "cookie") {
    setCookie(c, SESSION_COOKIE, s.token, { httpOnly: true, secure: c.env.ENVIRONMENT === "production", sameSite: "Strict", path: "/api", maxAge: Math.floor(SESSION_TTL_MS.web / 1000) });
    return c.json({ data: { expires_at: s.expires_at } });
  }
  return c.json({ data: { token: s.token, expires_at: s.expires_at } });
});

export { unauthorized };

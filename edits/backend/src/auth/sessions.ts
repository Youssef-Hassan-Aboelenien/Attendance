import { newId, randomToken, sha256Hex } from "../lib/crypto";

export const SESSION_TTL_MS = { web: 12 * 3600_000, mobile: 180 * 24 * 3600_000 } as const;
export const SESSION_COOKIE = "att_session";

export async function createSession(db: D1Database, now: number, userId: string, client: "web" | "mobile") {
  const token = `ats_${randomToken(32)}`;
  const id = await sha256Hex(token);
  const expires_at = now + SESSION_TTL_MS[client];
  await db
    .prepare("INSERT INTO sessions (id, user_id, client, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(id, userId, client, now, expires_at, now)
    .run();
  return { token, expires_at, session_id: id };
}

export async function revokeSession(db: D1Database, now: number, sessionId: string) {
  await db.prepare("UPDATE sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL").bind(now, sessionId).run();
}

export async function revokeAllSessions(db: D1Database, now: number, userId: string, exceptSessionId?: string) {
  await db
    .prepare("UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL AND id != ?")
    .bind(now, userId, exceptSessionId ?? "")
    .run();
}

export { newId };

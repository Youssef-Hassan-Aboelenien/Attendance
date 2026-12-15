import { tooMany } from "../lib/errors";

/**
 * Fixed-window counter stored in D1. `key` should already be a non-sensitive identifier
 * (user id, device id, or a hash of an IP address).
 */
export async function rateLimit(db: D1Database, now: number, name: string, key: string, limit: number, windowMs: number): Promise<void> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?, ?, 1)
       ON CONFLICT(key) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(`${name}:${key}:${windowStart}`, windowStart)
    .first<{ count: number }>();
  if (row && row.count > limit) throw tooMany(Math.max(1, Math.ceil((windowStart + windowMs - now) / 1000)));
}

/** Housekeeping: drop rows that can no longer affect any decision. */
export async function purgeExpired(db: D1Database, now: number): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM rate_limits WHERE window_start < ?").bind(now - 24 * 3600_000),
    db.prepare("DELETE FROM device_nonces WHERE expires_at < ?").bind(now),
    db.prepare("DELETE FROM sessions WHERE expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)").bind(now - 7 * 24 * 3600_000, now - 7 * 24 * 3600_000),
    db.prepare("DELETE FROM device_challenges WHERE expires_at < ?").bind(now),
  ]);
}

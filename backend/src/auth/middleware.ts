import type { MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import type { AppEnv, Role } from "../env";
import { AppError, forbidden, unauthorized } from "../lib/errors";
import { sha256Hex } from "../lib/crypto";
import { SESSION_COOKIE } from "./sessions";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function allowedOrigins(env: AppEnv["Bindings"]): string[] {
  return (env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/**
 * Authenticates the request from `Authorization: Bearer <token>` (mobile) or the HttpOnly session
 * cookie (website), re-checks account status on EVERY request, and enforces role membership.
 * Cookie-authenticated state-changing requests additionally need a same-origin/allow-listed Origin
 * and the `X-Requested-With` header (CSRF defence in depth on top of SameSite=Strict).
 */
export function requireAuth(...roles: Role[]): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const now = c.get("clock")();
    const header = c.req.header("Authorization");
    let token: string | undefined;
    let via: "cookie" | "bearer" = "bearer";
    if (header) {
      const m = /^Bearer\s+(\S+)$/i.exec(header);
      if (!m) throw unauthorized("Malformed Authorization header");
      token = m[1];
    } else {
      token = getCookie(c, SESSION_COOKIE);
      via = "cookie";
    }
    if (!token) throw unauthorized();

    if (via === "cookie" && !SAFE_METHODS.has(c.req.method)) {
      const origin = c.req.header("Origin");
      const sameOrigin = origin ? new URL(origin).host === new URL(c.req.url).host : false;
      if (!origin || (!sameOrigin && !allowedOrigins(c.env).includes(origin)) || c.req.header("X-Requested-With") !== "attendance-web") {
        throw forbidden("CSRF_REJECTED", "Cross-site request rejected");
      }
    }

    const id = await sha256Hex(token);
    const row = await c.env.DB.prepare(
      `SELECT s.id AS sid, s.client, s.expires_at, s.last_seen_at, u.id, u.institutional_id, u.name, u.email, u.role, u.status
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.id = ? AND s.revoked_at IS NULL AND s.expires_at > ?`,
    )
      .bind(id, now)
      .first<{ sid: string; client: "web" | "mobile"; expires_at: number; last_seen_at: number; id: string; institutional_id: string; name: string; email: string | null; role: Role; status: string }>();
    if (!row) throw new AppError(401, "SESSION_EXPIRED", "Your session has expired or was revoked. Please sign in again.");
    if (row.status !== "active") throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.");
    if (roles.length > 0 && !roles.includes(row.role)) throw forbidden("INSUFFICIENT_ROLE", "Your role cannot perform this action");

    if (now - row.last_seen_at > 60_000) {
      const touch = c.env.DB.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").bind(now, row.sid).run();
      try { c.executionCtx.waitUntil(touch); } catch { await touch; } // no ExecutionContext outside the Workers runtime (tests)
    }
    c.set("user", { id: row.id, institutional_id: row.institutional_id, name: row.name, email: row.email, role: row.role });
    c.set("session", { id: row.sid, client: row.client, via, expires_at: row.expires_at });
    await next();
  };
}

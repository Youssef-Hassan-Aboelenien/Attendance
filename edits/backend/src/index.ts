import { Hono } from "hono";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { systemClock, type AppEnv, type Clock } from "./env";
import { AppError } from "./lib/errors";
import { auth } from "./routes/auth";
import { admin } from "./routes/admin";
import { teacher } from "./routes/teacher";
import { student } from "./routes/student";
import { deviceAuth } from "./routes/deviceAuth";
import { purgeExpired } from "./services/ratelimit";

/** Factory so tests can inject a controllable clock; production uses the real UTC clock. */
export function createApp(clock: Clock = systemClock) {
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => { c.set("clock", clock); await next(); });
  app.use("/api/*", secureHeaders());
  app.use("/api/*", (c, next) => {
    const origins = (c.env.ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
    return cors({ origin: (o) => (origins.includes(o) ? o : null), credentials: true, allowHeaders: ["Content-Type", "Authorization", "X-Requested-With"], maxAge: 600 })(c, next);
  });
  app.use("/api/*", async (c, next) => { await next(); if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-store"); });

  app.get("/api/health", (c) => c.json({ data: { status: "ok", time: clock() } }));
  app.get("/api/departments", async (c) => c.json({ data: (await c.env.DB.prepare("SELECT code, name_en, name_ar FROM departments ORDER BY name_en").all()).results }));
  app.route("/api/auth/device", deviceAuth);
  app.route("/api/auth", auth);
  app.route("/api/admin", admin);
  app.route("/api/teacher", teacher);
  app.route("/api/student", student);

  app.notFound((c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
    return c.env.ASSETS ? c.env.ASSETS.fetch(c.req.raw) : c.text("Not found", 404);
  });
  app.onError((err, c) => {
    if (err instanceof AppError) {
      if (err.status === 429) c.header("Retry-After", String((err.details as { retry_after_seconds: number }).retry_after_seconds));
      return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status as 400);
    }
    console.error("unhandled", err instanceof Error ? err.message : "unknown"); // never log request bodies/tokens
    return c.json({ error: { code: "INTERNAL", message: "Internal server error" } }, 500);
  });
  return app;
}

const app = createApp();
export default {
  fetch: app.fetch,
  async scheduled(_e: ScheduledController, env: AppEnv["Bindings"], ctx: ExecutionContext) { ctx.waitUntil(purgeExpired(env.DB, Date.now())); },
};

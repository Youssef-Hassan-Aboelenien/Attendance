import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { conflict, notFound } from "../lib/errors";
import { newId } from "../lib/crypto";
import { hashPassword } from "../lib/credentials";
import { passwordSchema, usernameSchema } from "./auth";
import { pageQuery, likePattern, parseBody, parseParam, parseQuery } from "../lib/validate";
import { requireAuth } from "../auth/middleware";
import { universityId } from "./deviceAuth";
import { revokeAllSessions } from "../auth/sessions";
import { logEvent } from "../services/audit";

export const admin = new Hono<AppEnv>();
admin.use("*", requireAuth("admin"));

// Names/identifiers may be Arabic or any Unicode; they are stored verbatim as UTF-8 TEXT.
// Optional convenience: teachers normally create their own accounts (POST /auth/teacher-signup).
const createUser = z.object({
  institutional_id: z.string().trim().min(3).max(40),
  name: z.string().trim().min(1).max(200),
  email: z.email().max(200).optional(),
  role: z.enum(["student", "teacher", "admin"]),
  password: passwordSchema.optional(),
}).superRefine((v, ctx) => {
  if (v.role === "student") { if (!universityId.safeParse(v.institutional_id).success) ctx.addIssue({ code: "custom", path: ["institutional_id"], message: "Invalid university ID" }); }
  else {
    if (!usernameSchema.safeParse(v.institutional_id).success) ctx.addIssue({ code: "custom", path: ["institutional_id"], message: "Invalid username" });
    if (!v.password) ctx.addIssue({ code: "custom", path: ["password"], message: "A password is required for teachers and admins" });
  }
});

admin.post("/users", async (c) => {
  const b = await parseBody(c, createUser);
  const now = c.get("clock")();
  const id = newId();
  // Students have no credential: this creates an unclaimed roster entry they sign up against in the app.
  const hash = b.role === "student" ? null : await hashPassword(c.env.CREDENTIAL_PEPPER, b.password!);
  try {
    await c.env.DB.prepare("INSERT INTO users (id, institutional_id, name, email, credential_hash, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?, 'active', ?, ?)")
      .bind(id, b.institutional_id, b.name, b.email ?? null, hash, b.role, now, now).run();
  } catch {
    throw conflict("USER_EXISTS", "A user with this identifier or email already exists.");
  }
  await logEvent(c.env.DB, now, { type: "user_created", actorId: c.get("user").id, subjectUserId: id, details: { role: b.role } });
  c.header("Cache-Control", "no-store");
  return c.json({ data: { id } }, 201);
});

admin.post("/departments", async (c) => {
  const b = await parseBody(c, z.object({ code: z.string().regex(/^[a-z0-9_]{2,40}$/), name_en: z.string().trim().min(1).max(100), name_ar: z.string().trim().min(1).max(100) }));
  try { await c.env.DB.prepare("INSERT INTO departments (code, name_en, name_ar) VALUES (?,?,?)").bind(b.code, b.name_en, b.name_ar).run(); }
  catch { throw conflict("DEPARTMENT_EXISTS", "A department with this code already exists."); }
  return c.json({ data: { code: b.code } }, 201);
});

admin.get("/users", async (c) => {
  const q = parseQuery(c, pageQuery.extend({ role: z.enum(["student", "teacher", "admin"]).optional() }));
  const like = likePattern(q.search);
  const rows = await c.env.DB.prepare(
    `SELECT id, institutional_id, name, email, role, status FROM users
     WHERE (name LIKE ? ESCAPE '\\' OR institutional_id LIKE ? ESCAPE '\\') AND (? IS NULL OR role = ?)
     ORDER BY name LIMIT ? OFFSET ?`,
  ).bind(like, like, q.role ?? null, q.role ?? null, q.page_size, (q.page - 1) * q.page_size).all();
  return c.json({ data: rows.results, page: q.page, page_size: q.page_size });
});

admin.patch("/users/:id/status", async (c) => {
  const id = parseParam(c, "id");
  const { status } = await parseBody(c, z.object({ status: z.enum(["active", "disabled"]) }));
  const now = c.get("clock")();
  if (id === c.get("user").id) throw conflict("SELF_DISABLE", "You cannot change your own status.");
  const r = await c.env.DB.prepare("UPDATE users SET status = ?, updated_at = ? WHERE id = ?").bind(status, now, id).run();
  if (!r.meta.changes) throw notFound("User not found");
  if (status === "disabled") await revokeAllSessions(c.env.DB, now, id);
  await logEvent(c.env.DB, now, { type: "user_status_changed", severity: "warning", actorId: c.get("user").id, subjectUserId: id, details: { status } });
  return c.json({ data: { ok: true } });
});

/** Optional recovery for a teacher who forgot their password (there is no e-mail flow). Signs the user out everywhere. */
admin.post("/users/:id/reset-password", async (c) => {
  const id = parseParam(c, "id");
  const { password } = await parseBody(c, z.object({ password: passwordSchema }));
  const now = c.get("clock")();
  const r = await c.env.DB.prepare("UPDATE users SET credential_hash = ?, updated_at = ? WHERE id = ? AND role != 'student'")
    .bind(await hashPassword(c.env.CREDENTIAL_PEPPER, password), now, id).run();
  if (!r.meta.changes) throw notFound("User not found");
  await revokeAllSessions(c.env.DB, now, id);
  await logEvent(c.env.DB, now, { type: "password_reset", severity: "warning", actorId: c.get("user").id, subjectUserId: id });
  return c.json({ data: { ok: true } });
});

admin.post("/users/:id/revoke-sessions", async (c) => {
  await revokeAllSessions(c.env.DB, c.get("clock")(), parseParam(c, "id"));
  return c.json({ data: { ok: true } });
});

admin.post("/courses/:id/teachers", async (c) => {
  const courseId = parseParam(c, "id");
  const { teacher_id } = await parseBody(c, z.object({ teacher_id: z.uuid() }));
  const t = await c.env.DB.prepare("SELECT 1 AS ok FROM users WHERE id = ? AND role = 'teacher' AND status = 'active'").bind(teacher_id).first();
  if (!t) throw notFound("Teacher not found");
  const now = c.get("clock")();
  await c.env.DB.prepare("INSERT INTO course_teachers (course_id, teacher_id, assigned_by, assigned_at) VALUES (?,?,?,?) ON CONFLICT DO NOTHING")
    .bind(courseId, teacher_id, c.get("user").id, now).run();
  return c.json({ data: { ok: true } }, 201);
});

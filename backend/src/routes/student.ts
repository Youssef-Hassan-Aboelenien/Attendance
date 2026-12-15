import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { conflict } from "../lib/errors";
import { newId } from "../lib/crypto";
import { parseBody } from "../lib/validate";
import { requireAuth } from "../auth/middleware";
import { submitAttendance } from "../services/attendance";
import { eventStatement } from "../services/audit";

export const student = new Hono<AppEnv>();
student.use("*", requireAuth("student"));

// Identity is ALWAYS taken from the session (c.get("user")); no student id is ever read from a request.
student.get("/profile", async (c) => {
  const u = c.get("user");
  const row = await c.env.DB.prepare("SELECT d.code, d.name_en, d.name_ar FROM users x LEFT JOIN departments d ON d.code = x.department_code WHERE x.id = ?").bind(u.id).first<{ code: string | null; name_en: string | null; name_ar: string | null }>();
  return c.json({ data: { ...u, department: row?.code ? { code: row.code, name_en: row.name_en, name_ar: row.name_ar } : null } });
});

student.get("/courses", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT c.id, c.code, c.name, c.description FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = ? AND e.status='active' ORDER BY c.code`)
    .bind(c.get("user").id).all();
  return c.json({ data: rows.results });
});

student.get("/lectures", async (c) => {
  const now = c.get("clock")();
  const rows = await c.env.DB.prepare(
    `SELECT l.id, l.title, l.status, l.scheduled_start, l.scheduled_end, c.code AS course_code, c.name AS course_name,
       EXISTS (SELECT 1 FROM attendance a WHERE a.lecture_id = l.id AND a.student_id = ?) AS attended
     FROM lectures l JOIN courses c ON c.id = l.course_id
     JOIN enrollments e ON e.course_id = c.id AND e.student_id = ? AND e.status='active'
     WHERE l.status = 'open' OR (l.status='scheduled' AND l.scheduled_end > ?)
     ORDER BY l.scheduled_start LIMIT 50`).bind(c.get("user").id, c.get("user").id, now).all();
  return c.json({ data: rows.results });
});

student.get("/attendance", async (c) => {
  const rows = await c.env.DB.prepare(
    `SELECT a.id, a.status, a.method, a.marked_at, l.id AS lecture_id, l.title AS lecture_title, l.scheduled_start, c.code AS course_code, c.name AS course_name
     FROM attendance a JOIN lectures l ON l.id = a.lecture_id JOIN courses c ON c.id = l.course_id
     WHERE a.student_id = ? ORDER BY a.marked_at DESC LIMIT 200`).bind(c.get("user").id).all();
  return c.json({ data: rows.results });
});

student.post("/attendance", async (c) => {
  const b = await parseBody(c, z.object({
    token: z.string().min(10).max(600),
    nonce: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/),
    signature: z.string().min(80).max(200),
    key_id: z.string().length(64).regex(/^[0-9a-f]+$/),
  }));
  const r = await submitAttendance(c.env.DB, c.env.QR_SIGNING_SECRET, c.get("clock"), c.get("user"), { token: b.token, nonce: b.nonce, signature: b.signature, keyId: b.key_id });
  c.header("Cache-Control", "no-store");
  return c.json({ data: r }, 201);
});

// ---------- Device ----------
student.get("/device", async (c) => {
  const id = c.get("user").id;
  const device = await c.env.DB.prepare("SELECT id, key_id, platform, status, attestation_provider, attestation_verified, registered_at FROM devices WHERE student_id = ? AND status='active'").bind(id).first();
  const req = await c.env.DB.prepare("SELECT id, status, reason, review_note, created_at, reviewed_at FROM device_change_requests WHERE student_id = ? ORDER BY created_at DESC LIMIT 5").bind(id).all();
  return c.json({ data: { device: device ?? null, requests: req.results } });
});

student.post("/device/change-requests", async (c) => {
  const u = c.get("user");
  const now = c.get("clock")();
  const { reason } = await parseBody(c, z.object({ reason: z.string().trim().min(1).max(500) }));
  const old = await c.env.DB.prepare("SELECT id FROM devices WHERE student_id = ? AND status='active'").bind(u.id).first<{ id: string }>();
  const id = newId();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO device_change_requests (id, student_id, old_device_id, reason, status, created_at) VALUES (?,?,?,?, 'pending', ?)").bind(id, u.id, old?.id ?? null, reason, now),
      eventStatement(c.env.DB, now, { type: "device_change_requested", severity: "warning", actorId: u.id, subjectUserId: u.id, deviceId: old?.id ?? null }),
    ]);
  } catch {
    throw conflict("REQUEST_OPEN", "You already have an open replacement request.");
  }
  return c.json({ data: { id } }, 201);
});

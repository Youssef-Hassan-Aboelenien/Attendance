import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { AppError, conflict, notFound } from "../lib/errors";
import { newId } from "../lib/crypto";
import { toCsv } from "../lib/csv";
import { likePattern, pageQuery, parseBody, parseParam, parseQuery } from "../lib/validate";
import { universityId } from "./deviceAuth";
import { requireAuth } from "../auth/middleware";
import { assertCourseManager, attendanceWindowEnd, getManagedLecture } from "../services/access";
import { eventStatement, logEvent } from "../services/audit";
import { markManual } from "../services/attendance";
import { rateLimit } from "../services/ratelimit";
import { issueQrToken } from "../qr/token";

export const teacher = new Hono<AppEnv>();
teacher.use("*", requireAuth("teacher", "admin"));

/** SQL fragment restricting a `courses c` alias to what the caller may manage. */
const scope = (role: string) => (role === "admin" ? "1=1" : "EXISTS (SELECT 1 FROM course_teachers ct WHERE ct.course_id = c.id AND ct.teacher_id = ?)");
const scopeBind = (role: string, id: string) => (role === "admin" ? [] : [id]);

// ---------- Dashboard ----------
teacher.get("/dashboard", async (c) => {
  const u = c.get("user");
  const db = c.env.DB;
  const sb = scopeBind(u.role, u.id);
  const courses = await db.prepare(
    `SELECT c.id, c.code, c.name,
       (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id AND e.status='active') AS student_count
     FROM courses c WHERE ${scope(u.role)} ORDER BY c.code`).bind(...sb).all();
  const active = await db.prepare(
    `SELECT l.id, l.title, l.course_id, c.code AS course_code, l.opened_at, l.attendance_window_minutes,
       (SELECT COUNT(*) FROM attendance a WHERE a.lecture_id = l.id) AS present_count,
       (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id AND e.status='active') AS enrolled_count
     FROM lectures l JOIN courses c ON c.id = l.course_id WHERE l.status='open' AND ${scope(u.role)} ORDER BY l.opened_at DESC`).bind(...sb).all();
  const recent = await db.prepare(
    `SELECT l.id, l.title, l.status, l.scheduled_start, c.code AS course_code,
       (SELECT COUNT(*) FROM attendance a WHERE a.lecture_id = l.id) AS present_count,
       (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id AND e.status='active') AS enrolled_count
     FROM lectures l JOIN courses c ON c.id = l.course_id WHERE ${scope(u.role)} ORDER BY l.scheduled_start DESC LIMIT 10`).bind(...sb).all();
  const pending = await db.prepare(
    `SELECT COUNT(*) AS n FROM device_change_requests r WHERE r.status='pending' AND EXISTS (
       SELECT 1 FROM enrollments e JOIN courses c ON c.id = e.course_id WHERE e.student_id = r.student_id AND e.status='active' AND ${scope(u.role)})`).bind(...sb).first<{ n: number }>();
  return c.json({ data: { courses: courses.results, active_lectures: active.results, recent_lectures: recent.results, pending_device_requests: pending?.n ?? 0 } });
});

// ---------- Courses ----------
const courseBody = z.object({ code: z.string().trim().min(1).max(40), name: z.string().trim().min(1).max(200), description: z.string().max(2000).default("") });

teacher.get("/courses", async (c) => {
  const u = c.get("user");
  const q = parseQuery(c, pageQuery);
  const like = likePattern(q.search);
  const rows = await c.env.DB.prepare(
    `SELECT c.id, c.code, c.name, c.description,
       (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id AND e.status='active') AS student_count
     FROM courses c WHERE ${scope(u.role)} AND (c.code LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')
     ORDER BY c.code LIMIT ? OFFSET ?`).bind(...scopeBind(u.role, u.id), like, like, q.page_size, (q.page - 1) * q.page_size).all();
  return c.json({ data: rows.results, page: q.page, page_size: q.page_size });
});

teacher.post("/courses", async (c) => {
  const u = c.get("user");
  const b = await parseBody(c, courseBody);
  const now = c.get("clock")();
  const id = newId();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO courses (id, code, name, description, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").bind(id, b.code, b.name, b.description, u.id, now, now),
      ...(u.role === "teacher" ? [c.env.DB.prepare("INSERT INTO course_teachers (course_id, teacher_id, assigned_by, assigned_at) VALUES (?,?,?,?)").bind(id, u.id, u.id, now)] : []),
    ]);
  } catch {
    throw conflict("COURSE_EXISTS", "A course with this code already exists.");
  }
  return c.json({ data: { id } }, 201);
});

teacher.get("/courses/:id", async (c) => {
  const id = parseParam(c, "id");
  await assertCourseManager(c.env.DB, c.get("user"), id);
  const course = await c.env.DB.prepare("SELECT id, code, name, description FROM courses WHERE id = ?").bind(id).first();
  const teachers = await c.env.DB.prepare("SELECT u.id, u.name FROM course_teachers ct JOIN users u ON u.id = ct.teacher_id WHERE ct.course_id = ? ORDER BY u.name").bind(id).all();
  return c.json({ data: { ...course, teachers: teachers.results } });
});

teacher.put("/courses/:id", async (c) => {
  const id = parseParam(c, "id");
  await assertCourseManager(c.env.DB, c.get("user"), id);
  const b = await parseBody(c, courseBody);
  try {
    await c.env.DB.prepare("UPDATE courses SET code=?, name=?, description=?, updated_at=? WHERE id=?").bind(b.code, b.name, b.description, c.get("clock")(), id).run();
  } catch {
    throw conflict("COURSE_EXISTS", "A course with this code already exists.");
  }
  return c.json({ data: { ok: true } });
});

// ---------- Enrollments ----------
teacher.get("/courses/:id/students", async (c) => {
  const id = parseParam(c, "id");
  await assertCourseManager(c.env.DB, c.get("user"), id);
  const q = parseQuery(c, pageQuery.extend({ department: z.string().trim().max(40).optional() }));
  const like = likePattern(q.search);
  const dept = q.department || null;
  const rows = await c.env.DB.prepare(
    `SELECT u.id, u.institutional_id, u.name, e.enrolled_at, (u.claimed_at IS NOT NULL) AS claimed, d.code AS department_code, d.name_en AS department_en, d.name_ar AS department_ar
     FROM enrollments e JOIN users u ON u.id = e.student_id LEFT JOIN departments d ON d.code = u.department_code
     WHERE e.course_id = ? AND e.status='active' AND (u.name LIKE ? ESCAPE '\\' OR u.institutional_id LIKE ? ESCAPE '\\') AND (? IS NULL OR u.department_code = ?)
     ORDER BY u.name LIMIT ? OFFSET ?`).bind(id, like, like, dept, dept, q.page_size, (q.page - 1) * q.page_size).all();
  return c.json({ data: rows.results, page: q.page, page_size: q.page_size });
});

// Roster upload. Free-plan budget: 50 D1 queries per invocation, so this is set-based (constant 4 queries for up to 200
// ids). IDs that have no account yet become roster PLACEHOLDERS: the student later signs up in the app with that ID.
const MAX_ENROLL_BATCH = 200;
teacher.post("/courses/:id/enrollments", async (c) => {
  const id = parseParam(c, "id");
  const u = c.get("user");
  await assertCourseManager(c.env.DB, u, id);
  const body = await parseBody(c, z.object({ institutional_ids: z.array(universityId).min(1).max(MAX_ENROLL_BATCH) }));
  const seenIds = new Set<string>();
  const ids = body.institutional_ids.map((i) => i.trim()).filter((i) => !seenIds.has(i.toLowerCase()) && !!seenIds.add(i.toLowerCase())); // IDs are case-insensitive
  const json = JSON.stringify(ids);
  const now = c.get("clock")();
  const existing = await c.env.DB.prepare("SELECT institutional_id FROM users WHERE role='student' AND institutional_id IN (SELECT value FROM json_each(?))").bind(json).all<{ institutional_id: string }>();
  const known = new Set(existing.results.map((r) => r.institutional_id.toLowerCase()));
  await c.env.DB.batch([
    // 1) placeholders for IDs nobody has used yet (random UUIDv4 generated in SQL; name = the ID until the student signs up)
    c.env.DB.prepare(
      `INSERT OR IGNORE INTO users (id, institutional_id, name, email, credential_hash, role, status, created_at, updated_at)
       SELECT lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))),
              value, value, NULL, NULL, 'student', 'active', ?, ? FROM json_each(?)`).bind(now, now, json),
    // 2) enroll (re-activates removed enrollments, leaves active ones untouched)
    c.env.DB.prepare(
      `INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by)
       SELECT id, ?, 'active', ?, ?, ? FROM users WHERE role='student' AND status='active' AND institutional_id IN (SELECT value FROM json_each(?))
       ON CONFLICT (student_id, course_id) DO UPDATE SET status='active', updated_at=excluded.updated_at WHERE enrollments.status='removed'`).bind(id, now, now, u.id, json),
  ]);
  const disabled = await c.env.DB.prepare("SELECT institutional_id FROM users WHERE role='student' AND status!='active' AND institutional_id IN (SELECT value FROM json_each(?))").bind(json).all<{ institutional_id: string }>();
  const skip = new Set(disabled.results.map((r) => r.institutional_id.toLowerCase()));
  return c.json({ data: { enrolled: ids.filter((i) => !skip.has(i.toLowerCase())), created_placeholders: ids.filter((i) => !known.has(i.toLowerCase())), not_found: ids.filter((i) => skip.has(i.toLowerCase())) } }, 201);
});

/**
 * Undo a wrong/hijacked sign-up (or a student who lost every phone and verified in person): revokes devices and sessions and
 * turns the account back into an unclaimed roster placeholder so the real student can sign up again. Audited.
 */
teacher.post("/courses/:id/students/:studentId/reset-registration", async (c) => {
  const id = parseParam(c, "id");
  const sid = parseParam(c, "studentId");
  const u = c.get("user");
  await assertCourseManager(c.env.DB, u, id);
  const member = await c.env.DB.prepare("SELECT 1 AS ok FROM enrollments WHERE course_id=? AND student_id=? AND status='active'").bind(id, sid).first();
  if (!member) throw notFound("Student is not enrolled in this course");
  const now = c.get("clock")();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE devices SET status='revoked', revoked_at=?, revoked_reason='registration reset by teacher' WHERE student_id=? AND status='active'").bind(now, sid),
    c.env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, sid),
    c.env.DB.prepare("UPDATE device_change_requests SET status='cancelled', reviewer_id=?, reviewed_at=? WHERE student_id=? AND status IN ('pending','approved')").bind(u.id, now, sid),
    c.env.DB.prepare("UPDATE users SET claimed_at=NULL, department_code=NULL, name=institutional_id, updated_at=? WHERE id=? AND role='student'").bind(now, sid),
    eventStatement(c.env.DB, now, { type: "registration_reset", severity: "warning", actorId: u.id, subjectUserId: sid, courseId: id }),
  ]);
  return c.json({ data: { ok: true } });
});

/**
 * "My student told me in person that their phone broke." The teacher allows exactly one new phone, no request needed.
 * The old phone is revoked and signed out immediately; the student then signs in on the new phone with their university ID
 * (mode "replace"). Audited. Only teachers of a course the student is enrolled in can do this.
 */
teacher.post("/courses/:id/students/:studentId/allow-new-phone", async (c) => {
  const id = parseParam(c, "id");
  const sid = parseParam(c, "studentId");
  const u = c.get("user");
  await assertCourseManager(c.env.DB, u, id);
  const st = await c.env.DB.prepare("SELECT u.claimed_at FROM enrollments e JOIN users u ON u.id = e.student_id WHERE e.course_id=? AND e.student_id=? AND e.status='active' AND u.role='student'").bind(id, sid).first<{ claimed_at: number | null }>();
  if (!st) throw notFound("Student is not enrolled in this course");
  if (st.claimed_at === null) throw conflict("NOT_REGISTERED", "This student has not signed up yet; they can sign up directly on any phone.");
  const now = c.get("clock")();
  const old = await c.env.DB.prepare("SELECT id FROM devices WHERE student_id = ? ORDER BY registered_at DESC LIMIT 1").bind(sid).first<{ id: string }>();
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE devices SET status='revoked', revoked_at=?, revoked_reason='new phone allowed in person by teacher' WHERE student_id=? AND status='active'").bind(now, sid),
    c.env.DB.prepare("UPDATE device_change_requests SET status='cancelled', reviewer_id=?, reviewed_at=? WHERE student_id=? AND status IN ('pending','approved')").bind(u.id, now, sid),
    c.env.DB.prepare("INSERT INTO device_change_requests (id, student_id, old_device_id, reason, status, reviewer_id, reviewed_at, review_note, created_at) VALUES (?,?,?,?, 'approved', ?, ?, 'allowed in person', ?)")
      .bind(newId(), sid, old?.id ?? null, "Allowed in person by teacher", u.id, now, now),
    c.env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, sid),
    eventStatement(c.env.DB, now, { type: "new_phone_allowed", severity: "warning", actorId: u.id, subjectUserId: sid, courseId: id, deviceId: old?.id ?? null }),
  ]);
  return c.json({ data: { ok: true } });
});

teacher.delete("/courses/:id/enrollments/:studentId", async (c) => {
  const id = parseParam(c, "id");
  const sid = parseParam(c, "studentId");
  await assertCourseManager(c.env.DB, c.get("user"), id);
  const r = await c.env.DB.prepare("UPDATE enrollments SET status='removed', updated_at=? WHERE course_id=? AND student_id=? AND status='active'").bind(c.get("clock")(), id, sid).run();
  if (!r.meta.changes) throw notFound("Enrollment not found");
  return c.json({ data: { ok: true } });
});

// ---------- Lectures ----------
const lectureBody = z.object({
  title: z.string().trim().min(1).max(200),
  scheduled_start: z.number().int().positive(),
  scheduled_end: z.number().int().positive(),
  attendance_window_minutes: z.number().int().min(1).max(480).default(30),
}).refine((v) => v.scheduled_end > v.scheduled_start, { message: "scheduled_end must be after scheduled_start", path: ["scheduled_end"] });

teacher.get("/courses/:id/lectures", async (c) => {
  const id = parseParam(c, "id");
  await assertCourseManager(c.env.DB, c.get("user"), id);
  const rows = await c.env.DB.prepare(
    `SELECT l.*, (SELECT COUNT(*) FROM attendance a WHERE a.lecture_id = l.id) AS present_count FROM lectures l WHERE l.course_id = ? ORDER BY l.scheduled_start DESC LIMIT 100`).bind(id).all();
  return c.json({ data: rows.results });
});

teacher.post("/courses/:id/lectures", async (c) => {
  const id = parseParam(c, "id");
  const u = c.get("user");
  await assertCourseManager(c.env.DB, u, id);
  const b = await parseBody(c, lectureBody);
  const now = c.get("clock")();
  const lid = newId();
  await c.env.DB.prepare("INSERT INTO lectures (id, course_id, created_by, title, scheduled_start, scheduled_end, attendance_window_minutes, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?, 'scheduled', ?, ?)")
    .bind(lid, id, u.id, b.title, b.scheduled_start, b.scheduled_end, b.attendance_window_minutes, now, now).run();
  return c.json({ data: { id: lid } }, 201);
});

teacher.get("/lectures/:id", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), parseParam(c, "id"));
  const course = await c.env.DB.prepare("SELECT code, name FROM courses WHERE id = ?").bind(l.course_id).first<{ code: string; name: string }>();
  const counts = await c.env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM attendance WHERE lecture_id = ?) AS present_count,
            (SELECT COUNT(*) FROM enrollments WHERE course_id = ? AND status='active') AS enrolled_count`).bind(l.id, l.course_id).first();
  return c.json({ data: { ...l, course_code: course?.code, course_name: course?.name, attendance_window_ends_at: attendanceWindowEnd(l), server_now: c.get("clock")(), ...counts } });
});

teacher.post("/lectures/:id/start", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), parseParam(c, "id"));
  const now = c.get("clock")();
  if (l.status !== "scheduled") throw conflict("LECTURE_STATE", l.status === "open" ? "Lecture is already open." : "A closed lecture cannot be reopened.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE lectures SET status='open', opened_at=?, updated_at=? WHERE id=? AND status='scheduled'").bind(now, now, l.id),
    eventStatement(c.env.DB, now, { type: "lecture_started", actorId: c.get("user").id, lectureId: l.id, courseId: l.course_id }),
  ]);
  return c.json({ data: { status: "open", opened_at: now } });
});

teacher.post("/lectures/:id/close", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), parseParam(c, "id"));
  const now = c.get("clock")();
  if (l.status !== "open") throw conflict("LECTURE_STATE", "Only an open lecture can be closed.");
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE lectures SET status='closed', closed_at=?, updated_at=? WHERE id=? AND status='open'").bind(now, now, l.id),
    eventStatement(c.env.DB, now, { type: "lecture_closed", actorId: c.get("user").id, lectureId: l.id, courseId: l.course_id }),
  ]);
  return c.json({ data: { status: "closed", closed_at: now } });
});

/** Issues the QR token for the CURRENT 15 s window. The signing secret never leaves the Worker. */
teacher.get("/lectures/:id/qr", async (c) => {
  const u = c.get("user");
  const now = c.get("clock")();
  await rateLimit(c.env.DB, now, "qr", u.id, 120, 60_000);
  const l = await getManagedLecture(c.env.DB, u, parseParam(c, "id"));
  c.header("Cache-Control", "no-store");
  if (l.status !== "open") throw new AppError(409, "LECTURE_NOT_OPEN", "Lecture is not open.");
  const end = attendanceWindowEnd(l);
  if (end !== null && now >= end) throw new AppError(409, "ATTENDANCE_WINDOW_ENDED", "The attendance window has ended.");
  const { token, claims } = await issueQrToken(c.env.QR_SIGNING_SECRET, l.id, now);
  return c.json({ data: { token, issued_at: claims.iat, expires_at: claims.exp, server_now: now } });
});

teacher.get("/lectures/:id/attendance", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), c.req.param("id") ?? "");
  const rows = await c.env.DB.prepare(
    `SELECT u.id AS student_id, u.institutional_id, u.name, d.name_en AS department_en, d.name_ar AS department_ar, a.method, a.status, a.marked_at
     FROM attendance a JOIN users u ON u.id = a.student_id LEFT JOIN departments d ON d.code = u.department_code WHERE a.lecture_id = ? ORDER BY a.marked_at DESC`).bind(l.id).all();
  const counts = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM enrollments WHERE course_id = ? AND status='active'").bind(l.course_id).first<{ n: number }>();
  c.header("Cache-Control", "no-store");
  return c.json({ data: { lecture_status: l.status, enrolled_count: counts?.n ?? 0, present_count: rows.results.length, records: rows.results, server_now: c.get("clock")() } });
});

teacher.post("/lectures/:id/attendance/manual", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), parseParam(c, "id"));
  const { student_id } = await parseBody(c, z.object({ student_id: z.uuid() }));
  const r = await markManual(c.env.DB, c.get("clock"), c.get("user"), l, student_id);
  return c.json({ data: r }, 201);
});

teacher.get("/lectures/:id/attendance.csv", async (c) => {
  const l = await getManagedLecture(c.env.DB, c.get("user"), parseParam(c, "id"));
  const rows = await c.env.DB.prepare(
    `SELECT u.institutional_id, u.name, d.name_en AS department, CASE WHEN a.id IS NULL THEN 'absent' ELSE 'present' END AS status, a.method, a.marked_at
     FROM enrollments e JOIN users u ON u.id = e.student_id LEFT JOIN departments d ON d.code = u.department_code
     LEFT JOIN attendance a ON a.student_id = e.student_id AND a.lecture_id = ?
     WHERE e.course_id = ? AND e.status='active' ORDER BY u.name`).bind(l.id, l.course_id).all<{ institutional_id: string; name: string; department: string | null; status: string; method: string | null; marked_at: number | null }>();
  const csv = toCsv(["student_id", "name", "department", "status", "method", "marked_at_utc"], rows.results.map((r) => [r.institutional_id, r.name, r.department ?? "", r.status, r.method ?? "", r.marked_at ? new Date(r.marked_at).toISOString() : ""]));
  return new Response(csv, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="attendance-${l.id}.csv"`, "Cache-Control": "no-store" } });
});

// ---------- Device replacement review ----------
const visibleRequests = (role: string) =>
  role === "admin" ? "1=1" : `EXISTS (SELECT 1 FROM enrollments e JOIN course_teachers ct ON ct.course_id = e.course_id WHERE e.student_id = r.student_id AND e.status='active' AND ct.teacher_id = ?)`;

teacher.get("/device-requests", async (c) => {
  const u = c.get("user");
  const rows = await c.env.DB.prepare(
    `SELECT r.id, r.status, r.reason, r.created_at, r.reviewed_at, s.id AS student_id, s.name AS student_name, s.institutional_id
     FROM device_change_requests r JOIN users s ON s.id = r.student_id WHERE ${visibleRequests(u.role)} ORDER BY (r.status='pending') DESC, r.created_at DESC LIMIT 100`)
    .bind(...(u.role === "admin" ? [] : [u.id])).all();
  return c.json({ data: rows.results });
});

teacher.post("/device-requests/:id/review", async (c) => {
  const id = parseParam(c, "id");
  const u = c.get("user");
  const b = await parseBody(c, z.object({ decision: z.enum(["approve", "reject"]), note: z.string().max(500).optional() }));
  const now = c.get("clock")();
  const req = await c.env.DB.prepare(`SELECT r.* FROM device_change_requests r WHERE r.id = ? AND ${visibleRequests(u.role)}`)
    .bind(id, ...(u.role === "admin" ? [] : [u.id])).first<{ id: string; student_id: string; status: string }>();
  if (!req) throw notFound("Request not found");
  if (req.status !== "pending") throw conflict("REQUEST_RESOLVED", "This request was already reviewed.");
  if (b.decision === "reject") {
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE device_change_requests SET status='rejected', reviewer_id=?, reviewed_at=?, review_note=? WHERE id=? AND status='pending'").bind(u.id, now, b.note ?? null, id),
      eventStatement(c.env.DB, now, { type: "device_change_rejected", actorId: u.id, subjectUserId: req.student_id }),
    ]);
  } else {
    // Atomic: approve AND revoke the old device in one transaction, so a lost phone stops working immediately.
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE device_change_requests SET status='approved', reviewer_id=?, reviewed_at=?, review_note=? WHERE id=? AND status='pending'").bind(u.id, now, b.note ?? null, id),
      c.env.DB.prepare("UPDATE devices SET status='revoked', revoked_at=?, revoked_reason='replacement approved' WHERE student_id=? AND status='active'").bind(now, req.student_id),
      c.env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, req.student_id),
      eventStatement(c.env.DB, now, { type: "device_change_approved", severity: "warning", actorId: u.id, subjectUserId: req.student_id }),
    ]);
  }
  return c.json({ data: { ok: true } });
});

// ---------- Security events ----------
teacher.get("/security-events", async (c) => {
  const u = c.get("user");
  const rows = await c.env.DB.prepare(
    `SELECT ev.id, ev.event_type, ev.severity, ev.created_at, ev.details, su.name AS subject_name, ev.lecture_id, ev.course_id
     FROM security_events ev LEFT JOIN users su ON su.id = ev.subject_user_id
     WHERE ev.severity IN ('warning','critical') AND (? = 'admin' OR ev.course_id IN (SELECT course_id FROM course_teachers WHERE teacher_id = ?)
        OR ev.lecture_id IN (SELECT l.id FROM lectures l JOIN course_teachers ct ON ct.course_id = l.course_id WHERE ct.teacher_id = ?))
     ORDER BY ev.created_at DESC LIMIT 100`).bind(u.role, u.id, u.id).all();
  return c.json({ data: rows.results });
});

export { logEvent };

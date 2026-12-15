import { env } from "cloudflare:workers";
import { createApp } from "../src/index";
import { newId } from "../src/lib/crypto";
import { hashPassword } from "../src/lib/credentials";
import { bytesToBase64 } from "../src/lib/encoding";
import { attendanceProofMessage, computeKeyId, enrollmentProofMessage, resumeProofMessage } from "../src/lib/deviceProof";
import { issueQrToken } from "../src/qr/token";

export const T0 = Date.UTC(2026, 9, 23, 10, 0, 0); // fixed test epoch, aligned to a 15 s boundary
export const clockState = { now: T0 };
export const app = createApp(() => clockState.now);
export const SECRET = (env as unknown as { QR_SIGNING_SECRET: string }).QR_SIGNING_SECRET;
const DB = env.DB;

export async function call(method: string, path: string, opts: { token?: string; cookie?: string; body?: unknown; headers?: Record<string, string> } = {}) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) { headers.Cookie = opts.cookie; headers.Origin = "https://teacher.example.test"; headers["X-Requested-With"] = "attendance-web"; }
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.request(path, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined }, env);
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* csv etc. */ }
  return { status: res.status, json, text, headers: res.headers };
}

export const PEPPER = (env as unknown as { CREDENTIAL_PEPPER: string }).CREDENTIAL_PEPPER;

/** Teachers/admins get a password (returned as `code` for brevity). Students are unclaimed roster placeholders (no credential), like a roster upload creates. */
export async function makeUser(role: "student" | "teacher" | "admin", name: string, iid: string) {
  const id = newId();
  const code = `pw-${newId()}`;
  await DB.prepare("INSERT INTO users (id, institutional_id, name, email, credential_hash, role, status, created_at, updated_at) VALUES (?,?,?,?,?,?, 'active', ?, ?)")
    .bind(id, iid, role === "student" ? iid : name, null, role === "student" ? null : await hashPassword(PEPPER, code), role, T0, T0).run();
  return { id, iid, code };
}

export async function login(iid: string, code: string, client: "web" = "web") {
  const r = await call("POST", "/api/auth/login", { body: { username: iid, password: code, client } });
  return r;
}
/** A bearer session for a user without going through sign-up (for tests that are not about sign-up). */
export async function sessionFor(userId: string) {
  const { createSession } = await import("../src/auth/sessions");
  return (await createSession(DB, clockState.now, userId, "mobile")).token;
}
/** Teacher accounts also sign in with client 'web', which returns a cookie. Tests use a session row directly. */
export async function teacherToken(u: { id: string }) {
  const { createSession } = await import("../src/auth/sessions");
  return (await createSession(DB, clockState.now, u.id, "web")).token;
}

export async function makeCourseAndLecture(teacherId: string, studentIds: string[], open = true) {
  const course = newId(); const lecture = newId();
  await DB.prepare("INSERT INTO courses (id, code, name, description, created_by, created_at, updated_at) VALUES (?,?,?,?,?,?,?)").bind(course, `C-${course.slice(0, 6)}`, "مقدمة في البرمجة", "", teacherId, T0, T0).run();
  await DB.prepare("INSERT INTO course_teachers (course_id, teacher_id, assigned_by, assigned_at) VALUES (?,?,?,?)").bind(course, teacherId, teacherId, T0).run();
  for (const s of studentIds) await DB.prepare("INSERT INTO enrollments (student_id, course_id, status, enrolled_at, updated_at, enrolled_by) VALUES (?,?, 'active', ?, ?, ?)").bind(s, course, T0, T0, teacherId).run();
  await DB.prepare("INSERT INTO lectures (id, course_id, created_by, title, scheduled_start, scheduled_end, attendance_window_minutes, status, opened_at, created_at, updated_at) VALUES (?,?,?,?,?,?,30,?,?,?,?)")
    .bind(lecture, course, teacherId, "Lecture 1", T0, T0 + 3600_000, open ? "open" : "scheduled", open ? T0 : null, T0, T0).run();
  return { course, lecture };
}

export interface Phone { keyId: string; publicKey: string; privateKey: CryptoKey; installationId: string }
export async function newPhone(): Promise<Phone> {
  const kp = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const publicKey = bytesToBase64(new Uint8Array(await crypto.subtle.exportKey("spki", kp.publicKey) as ArrayBuffer));
  return { publicKey, keyId: await computeKeyId(publicKey), privateKey: kp.privateKey, installationId: crypto.randomUUID().replaceAll("-", "").slice(0, 32) };
}
export const sign = async (p: Phone, msg: string) => bytesToBase64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, p.privateKey, new TextEncoder().encode(msg))));

export async function signUp(u: { iid: string }, phone: Phone, name: string, department = "cs") {
  const ch = await call("POST", "/api/auth/device/challenge", { body: { university_id: u.iid } });
  if (ch.status !== 200) return ch;
  const challenge = ch.json.data.challenge as string;
  const signature = await sign(phone, enrollmentProofMessage({ universityId: u.iid, publicKey: phone.publicKey, challenge }));
  return call("POST", "/api/auth/device/complete", { body: { university_id: u.iid, challenge, signature, installation_id: phone.installationId, name, department, public_key: phone.publicKey, platform: "android" } });
}

/** Same registered phone gets a fresh session by proving it still holds its key. */
export async function resume(u: { iid: string }, phone: Phone) {
  const ch = await call("POST", "/api/auth/device/challenge", { body: { university_id: u.iid } });
  if (ch.status !== 200) return ch;
  const challenge = ch.json.data.challenge as string;
  const signature = await sign(phone, resumeProofMessage({ universityId: u.iid, challenge }));
  return call("POST", "/api/auth/device/complete", { body: { university_id: u.iid, challenge, signature, installation_id: phone.installationId } });
}

let nonceCounter = 0;
export function freshNonce() { return `nonce-${(++nonceCounter).toString().padStart(8, "0")}-abcdefghij`; }

export async function attend(studentToken: string, studentId: string, phone: Phone, token: string, nonce = freshNonce()) {
  const signature = await sign(phone, attendanceProofMessage({ keyId: phone.keyId, userId: studentId, token, nonce }));
  return call("POST", "/api/student/attendance", { token: studentToken, body: { token, nonce, signature, key_id: phone.keyId } });
}

export const qrFor = async (lectureId: string, at = clockState.now) => (await issueQrToken(SECRET, lectureId, at)).token;
export { DB };

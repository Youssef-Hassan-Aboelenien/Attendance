import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { AppError, conflict, notFound } from "../lib/errors";
import { newId, randomToken, sha256Hex } from "../lib/crypto";
import { computeKeyId, enrollmentProofMessage, isValidP256PublicKey, resumeProofMessage, verifyEcdsaSignature } from "../lib/deviceProof";
import { parseBody } from "../lib/validate";
import { createSession } from "../auth/sessions";
import { eventStatement, logEvent } from "../services/audit";
import { rateLimit } from "../services/ratelimit";

/**
 * Student identity = (university ID on a teacher's roster) + (a key that lives on the phone). There is no password.
 *   claim   : first sign-up of a rostered ID. Name is chosen by the student. First claim wins (atomic).
 *   resume  : the registered phone proves it still holds its key -> new session (the app does this silently).
 *   replace : a NEW phone, only after a teacher approved a replacement request for this ID.
 */
export const deviceAuth = new Hono<AppEnv>();

export const universityId = z.string().trim().min(1).max(40).regex(/^[A-Za-z0-9._-]+$/, "University ID may contain letters, digits, '.', '_' and '-'");
const nameSchema = z.string().trim().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/, "Invalid characters").transform((s) => s.replace(/\s+/g, " "));

type Mode = "claim" | "resume" | "replace";
interface StudentRow { id: string; name: string; roster_name: string | null; institutional_id: string; claimed_at: number | null; status: string }

async function loadStudent(db: D1Database, uid: string): Promise<StudentRow> {
  const s = await db.prepare("SELECT id, name, roster_name, institutional_id, claimed_at, status FROM users WHERE institutional_id = ? AND role = 'student'").bind(uid).first<StudentRow>();
  if (!s) throw new AppError(404, "NOT_ON_ROSTER", "This university ID is not on any course roster. Ask your professor to add you to the course.");
  if (s.status !== "active") throw new AppError(403, "ACCOUNT_DISABLED", "This account has been disabled.");
  return s;
}

async function determineMode(db: D1Database, s: StudentRow): Promise<Mode> {
  if (s.claimed_at === null) return "claim";
  const active = await db.prepare("SELECT 1 AS ok FROM devices WHERE student_id = ? AND status = 'active'").bind(s.id).first();
  if (active) return "resume";
  const open = await db.prepare("SELECT status FROM device_change_requests WHERE student_id = ? AND status IN ('pending','approved')").bind(s.id).first<{ status: string }>();
  if (open?.status === "approved") return "replace";
  if (open?.status === "pending") throw conflict("REPLACEMENT_PENDING", "Your phone replacement request is waiting for your professor's approval.");
  throw conflict("REPLACEMENT_NOT_APPROVED", "This ID has no active phone. Send a replacement request to your professor.");
}

async function limits(c: { env: AppEnv["Bindings"]; req: { header: (n: string) => string | undefined } }, now: number, uid: string, ipLimit = 600) {
  const ip = (await sha256Hex(c.req.header("CF-Connecting-IP") ?? "unknown")).slice(0, 16);
  await rateLimit(c.env.DB, now, "devauth-ip", ip, ipLimit, 15 * 60_000);
  await rateLimit(c.env.DB, now, "devauth-uid", uid.toLowerCase(), 20, 15 * 60_000);
}

deviceAuth.post("/challenge", async (c) => {
  const { university_id } = await parseBody(c, z.object({ university_id: universityId }));
  const now = c.get("clock")();
  await limits(c, now, university_id);
  const s = await loadStudent(c.env.DB, university_id);
  const mode = await determineMode(c.env.DB, s);
  const challenge = randomToken(24);
  await c.env.DB.prepare("INSERT INTO device_challenges (student_id, challenge, expires_at) VALUES (?,?,?) ON CONFLICT(student_id) DO UPDATE SET challenge=excluded.challenge, expires_at=excluded.expires_at")
    .bind(s.id, challenge, now + 5 * 60_000).run();
  c.header("Cache-Control", "no-store");
  return c.json({ data: {
    challenge,
    mode,
    expires_at: now + 5 * 60_000,
    name: s.claimed_at === null ? null : s.name,
    roster_name: mode === "claim" ? s.roster_name : null,
  } });
});

const completeBody = z.object({
  university_id: universityId,
  challenge: z.string().min(10).max(100),
  signature: z.string().min(80).max(200),
  installation_id: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
  name: nameSchema.optional(),
  name_source: z.enum(["roster", "entered"]).optional(),
  department: z.string().trim().min(2).max(40).optional(),
  public_key: z.string().min(80).max(200).optional(),
  platform: z.enum(["android", "ios"]).optional(),
});

function bindInstallation(db: D1Database, installationHash: string, studentId: string, now: number) {
  return db.prepare(
    `INSERT INTO device_installations (installation_hash, student_id, registered_at, updated_at)
     SELECT ?, ?, ?, ?
     WHERE NOT EXISTS (
       SELECT 1 FROM device_installations WHERE installation_hash = ? AND student_id = ?
     )`,
  ).bind(installationHash, studentId, now, now, installationHash, studentId);
}

function associateInstallation(db: D1Database, installationHash: string, studentId: string, deviceId: string, now: number) {
  return db.prepare(
    "UPDATE device_installations SET device_id=?, updated_at=? WHERE installation_hash=? AND student_id=?",
  ).bind(deviceId, now, installationHash, studentId);
}

async function assertInstallationOwner(db: D1Database, installationHash: string, studentId: string) {
  const binding = await db.prepare("SELECT student_id FROM device_installations WHERE installation_hash = ?")
    .bind(installationHash).first<{ student_id: string }>();
  if (binding && binding.student_id !== studentId) {
    throw conflict("PHONE_ALREADY_LINKED", "This phone is already linked to another student account.");
  }
}

deviceAuth.post("/account-switch/consume", async (c) => {
  const b = await parseBody(c, z.object({
    university_id: universityId,
    installation_id: z.string().regex(/^[A-Za-z0-9_-]{32,64}$/),
  }));
  const now = c.get("clock")();
  await limits(c, now, b.university_id);
  const student = await loadStudent(c.env.DB, b.university_id);
  const installationHash = await sha256Hex(b.installation_id);
  const result = await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE device_change_requests
       SET status='cancelled', review_note=COALESCE(review_note, 'Phone link released for account correction')
       WHERE id=(
         SELECT request_id FROM device_installation_release_grants
         WHERE installation_hash=? AND student_id=?
       ) AND status='approved'`,
    ).bind(installationHash, student.id),
    c.env.DB.prepare(
      "DELETE FROM device_installation_release_grants WHERE installation_hash=? AND student_id=?",
    ).bind(installationHash, student.id),
    c.env.DB.prepare(
      "DELETE FROM device_installation_manual_release_grants WHERE installation_hash=? AND student_id=?",
    ).bind(installationHash, student.id),
  ]);
  return c.json({
    data: {
      approved: (result[1]?.meta?.changes ?? 0) + (result[2]?.meta?.changes ?? 0) > 0,
    },
  });
});

deviceAuth.post("/complete", async (c) => {
  const b = await parseBody(c, completeBody);
  const now = c.get("clock")();
  await limits(c, now, b.university_id);
  const s = await loadStudent(c.env.DB, b.university_id);
  const installationHash = await sha256Hex(b.installation_id);
  await assertInstallationOwner(c.env.DB, installationHash, s.id);

  // Single-use challenge: consumed whatever the outcome.
  const ch = await c.env.DB.prepare("DELETE FROM device_challenges WHERE student_id = ? AND challenge = ? AND expires_at > ? RETURNING challenge").bind(s.id, b.challenge, now).first();
  if (!ch) throw new AppError(400, "CHALLENGE_INVALID", "Challenge missing or expired. Try again.");
  const mode = await determineMode(c.env.DB, s);
  const bad = () => new AppError(403, "DEVICE_PROOF_INVALID", "Device verification failed.");
  const finish = async (name: string) => {
    const sess = await createSession(c.env.DB, now, s.id, "mobile");
    c.header("Cache-Control", "no-store");
    return c.json({ data: { token: sess.token, expires_at: sess.expires_at, user: { id: s.id, institutional_id: s.institutional_id, name, role: "student" }, mode } }, 201);
  };

  if (mode === "resume") {
    // A phone that sends a NEW key for an ID that already has a registered phone is a second-phone attempt, not a resume.
    if (b.public_key) throw conflict("DEVICE_ALREADY_REGISTERED", "This university ID is already registered on another phone. Ask your professor to approve a new phone.");
    const dev = await c.env.DB.prepare("SELECT id, public_key FROM devices WHERE student_id = ? AND status = 'active'").bind(s.id).first<{ id: string; public_key: string }>();
    if (!dev || !(await verifyEcdsaSignature(dev.public_key, resumeProofMessage({ universityId: b.university_id, challenge: b.challenge }), b.signature))) {
      await logEvent(c.env.DB, now, { type: "resume_rejected", severity: "warning", subjectUserId: s.id, details: {} });
      throw bad();
    }
    try {
      await c.env.DB.batch([
        bindInstallation(c.env.DB, installationHash, s.id, now),
        associateInstallation(c.env.DB, installationHash, s.id, dev.id, now),
      ]);
    } catch (error) {
      await assertInstallationOwner(c.env.DB, installationHash, s.id);
      throw error;
    }
    return finish(s.name);
  }

  // claim / replace: a NEW key proves possession.
  if (!b.public_key || !b.platform) throw new AppError(400, "VALIDATION_ERROR", "public_key and platform are required");
  if (!(await isValidP256PublicKey(b.public_key))) throw new AppError(400, "INVALID_PUBLIC_KEY", "Public key must be a base64 SPKI ECDSA P-256 key.");
  if (!(await verifyEcdsaSignature(b.public_key, enrollmentProofMessage({ universityId: b.university_id, publicKey: b.public_key, challenge: b.challenge }), b.signature))) throw bad();
  const keyId = await computeKeyId(b.public_key);
  const deviceId = newId();
  const insertDevice = c.env.DB.prepare("INSERT INTO devices (id, student_id, key_id, public_key, platform, status, attestation_provider, attestation_verified, registered_at) VALUES (?,?,?,?,?, 'active', 'none', 0, ?)")
    .bind(deviceId, s.id, keyId, b.public_key, b.platform, now);

  if (mode === "claim") {
    if (b.name_source === "roster" && !s.roster_name) {
      throw new AppError(400, "ROSTER_NAME_UNAVAILABLE", "The imported roster name is no longer available.");
    }
    const selectedName = b.name_source === "roster" ? s.roster_name : b.name;
    if (!selectedName) throw new AppError(400, "NAME_REQUIRED", "Enter your full name.");
    if (!b.department) throw new AppError(400, "DEPARTMENT_REQUIRED", "Choose your department.");
    const dept = await c.env.DB.prepare("SELECT code FROM departments WHERE code = ?").bind(b.department).first();
    if (!dept) throw new AppError(400, "INVALID_DEPARTMENT", "Unknown department.");
    // First claim wins: one atomic conditional UPDATE. Concurrent sign-ups for the same ID cannot both succeed.
    const claimed = await c.env.DB.prepare("UPDATE users SET name = ?, department_code = ?, claimed_at = ?, updated_at = ? WHERE id = ? AND claimed_at IS NULL RETURNING id").bind(selectedName, b.department, now, now, s.id).first();
    if (!claimed) throw conflict("DEVICE_ALREADY_REGISTERED", "This university ID is already registered on another phone. Ask your professor to approve a new phone.");
    try {
      await c.env.DB.batch([
        insertDevice,
        bindInstallation(c.env.DB, installationHash, s.id, now),
        associateInstallation(c.env.DB, installationHash, s.id, deviceId, now),
        eventStatement(c.env.DB, now, { type: "student_signed_up", actorId: s.id, subjectUserId: s.id, deviceId, details: { platform: b.platform } }),
      ]);
    } catch {
      await c.env.DB.prepare("UPDATE users SET claimed_at = NULL, department_code = NULL, name = institutional_id WHERE id = ?").bind(s.id).run(); // undo the claim
      await assertInstallationOwner(c.env.DB, installationHash, s.id);
      throw conflict("DEVICE_ALREADY_REGISTERED", "This phone or key is already registered.");
    }
    return finish(selectedName);
  }

  // replace: approved request -> completed, new device active, every older session revoked, atomically.
  try {
    await c.env.DB.batch([
      insertDevice,
      bindInstallation(c.env.DB, installationHash, s.id, now),
      associateInstallation(c.env.DB, installationHash, s.id, deviceId, now),
      c.env.DB.prepare("UPDATE device_change_requests SET status='completed', completed_at=? WHERE student_id=? AND status='approved'").bind(now, s.id),
      c.env.DB.prepare("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL").bind(now, s.id),
      eventStatement(c.env.DB, now, { type: "device_replaced", severity: "warning", actorId: s.id, subjectUserId: s.id, deviceId, details: { platform: b.platform } }),
    ]);
  } catch {
    await assertInstallationOwner(c.env.DB, installationHash, s.id);
    throw conflict("DEVICE_ALREADY_REGISTERED", "This phone or key is already registered.");
  }
  return finish(s.name);
});

/**
 * Public on purpose: a student whose phone broke cannot sign in, so they ask for a replacement by ID.
 * It only creates a PENDING request; nothing changes until a teacher of the student's course approves it.
 */
deviceAuth.post("/replacement-request", async (c) => {
  const b = await parseBody(c, z.object({ university_id: universityId, reason: z.string().trim().min(1).max(500) }));
  const now = c.get("clock")();
  const ip = (await sha256Hex(c.req.header("CF-Connecting-IP") ?? "unknown")).slice(0, 16);
  await rateLimit(c.env.DB, now, "repl-ip", ip, 10, 3600_000);
  await rateLimit(c.env.DB, now, "repl-uid", b.university_id.toLowerCase(), 3, 3600_000);
  const s = await loadStudent(c.env.DB, b.university_id);
  if (s.claimed_at === null) throw conflict("NOT_REGISTERED", "This ID has not signed up yet. Sign up directly with your name.");
  const old = await c.env.DB.prepare("SELECT id FROM devices WHERE student_id = ? ORDER BY registered_at DESC LIMIT 1").bind(s.id).first<{ id: string }>();
  const id = newId();
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO device_change_requests (id, student_id, old_device_id, reason, status, created_at) VALUES (?,?,?,?, 'pending', ?)").bind(id, s.id, old?.id ?? null, b.reason, now),
      eventStatement(c.env.DB, now, { type: "device_change_requested", severity: "warning", subjectUserId: s.id, deviceId: old?.id ?? null, details: { unauthenticated: true } }),
    ]);
  } catch {
    throw conflict("REQUEST_OPEN", "You already have an open replacement request.");
  }
  return c.json({ data: { id } }, 201);
});

export { notFound };

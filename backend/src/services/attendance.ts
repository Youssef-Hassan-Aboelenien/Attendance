import type { AuthUser, Clock } from "../env";
import { AppError } from "../lib/errors";
import { newId } from "../lib/crypto";
import { attendanceProofMessage, verifyEcdsaSignature } from "../lib/deviceProof";
import { verifyQrToken } from "../qr/token";
import { attendanceWindowEnd, type LectureRow } from "./access";
import { logEvent } from "./audit";
import { rateLimit } from "./ratelimit";

export interface SubmitInput {
  token: string;
  nonce: string;
  signature: string;
  keyId: string;
}

export interface SubmitResult {
  attendance_id: string;
  lecture_id: string;
  marked_at: number;
  already_recorded: boolean;
}

const NONCE_TTL_MS = 5 * 60_000;

const reject = (status: number, code: string, message: string) => new AppError(status, code, message);

/**
 * Every decision is made here, on the server, using the server clock (`clock`).
 * Order: rate limit → token (signature, exact 15 s window) → lecture state → enrollment → device → proof → write.
 */
export async function submitAttendance(
  db: D1Database,
  secret: string,
  clock: Clock,
  student: AuthUser,
  input: SubmitInput,
): Promise<SubmitResult> {
  const now = clock();
  await rateLimit(db, now, "att-user", student.id, 20, 60_000);

  // 1. Token: signature first, then the strict expiry rule iat <= now < exp.
  const v = await verifyQrToken(secret, input.token, now);
  if (!v.ok) {
    const map: Record<string, [number, string]> = {
      QR_EXPIRED: [410, "This QR code has expired. Scan the code currently shown on the screen."],
      QR_NOT_YET_VALID: [400, "This QR code is not valid yet."],
      QR_BAD_SIGNATURE: [400, "This QR code is not valid."],
      QR_BAD_DURATION: [400, "This QR code is not valid."],
      QR_MALFORMED: [400, "This is not an attendance QR code."],
    };
    const [status, message] = map[v.code]!;
    await logEvent(db, now, { type: "attendance_rejected", severity: v.code === "QR_EXPIRED" ? "info" : "warning", actorId: student.id, subjectUserId: student.id, details: { reason: v.code } });
    throw reject(status, v.code, message);
  }
  const { claims } = v;

  // 2. Lecture state.
  const lecture = await db.prepare("SELECT * FROM lectures WHERE id = ?").bind(claims.lid).first<LectureRow>();
  if (!lecture) throw reject(404, "LECTURE_NOT_FOUND", "This lecture does not exist.");
  const fail = async (status: number, code: string, message: string, severity: "info" | "warning" = "info") => {
    await logEvent(db, now, { type: "attendance_rejected", severity, actorId: student.id, subjectUserId: student.id, lectureId: lecture.id, courseId: lecture.course_id, details: { reason: code } });
    return reject(status, code, message);
  };
  if (lecture.status !== "open") throw await fail(409, "LECTURE_CLOSED", "This lecture is not open for attendance.");
  const windowEnd = attendanceWindowEnd(lecture);
  if (windowEnd === null || now >= windowEnd) throw await fail(409, "ATTENDANCE_WINDOW_ENDED", "The attendance window for this lecture has ended.");

  // 3. Enrollment.
  const enrolled = await db
    .prepare("SELECT 1 AS ok FROM enrollments WHERE student_id = ? AND course_id = ? AND status = 'active'")
    .bind(student.id, lecture.course_id)
    .first();
  if (!enrolled) throw await fail(403, "NOT_ENROLLED", "You are not enrolled in this course.", "warning");

  // 4. Device: must be the student's single ACTIVE registered device.
  const device = await db
    .prepare("SELECT id, public_key, key_id FROM devices WHERE student_id = ? AND status = 'active'")
    .bind(student.id)
    .first<{ id: string; public_key: string; key_id: string }>();
  if (!device) throw await fail(403, "DEVICE_NOT_REGISTERED", "Register this phone before marking attendance.");
  if (device.key_id !== input.keyId) throw await fail(403, "DEVICE_NOT_AUTHORIZED", "This phone is not your registered device.", "warning");
  await rateLimit(db, now, "att-device", device.id, 20, 60_000);

  // 5. Proof of possession: ECDSA signature over (key, user, token, nonce).
  const msg = attendanceProofMessage({ keyId: device.key_id, userId: student.id, token: input.token, nonce: input.nonce });
  if (!(await verifyEcdsaSignature(device.public_key, msg, input.signature))) {
    throw await fail(403, "DEVICE_PROOF_INVALID", "Device verification failed.", "warning");
  }

  // 6. Atomic write. One D1 batch = one transaction. The nonce PK blocks replays of a proof; the
  //    UNIQUE(student_id, lecture_id) constraint plus ON CONFLICT DO NOTHING guarantees at most one row,
  //    even for simultaneous requests.
  const attendanceId = newId();
  let results: D1Result[];
  try {
    results = await db.batch([
      db.prepare("INSERT INTO device_nonces (device_id, nonce, expires_at) VALUES (?, ?, ?)").bind(device.id, input.nonce, now + NONCE_TTL_MS),
      db
        .prepare(
          `INSERT INTO attendance (id, student_id, lecture_id, device_id, method, status, token_issued_at, marked_at, created_at)
           VALUES (?, ?, ?, ?, 'qr', 'present', ?, ?, ?)
           ON CONFLICT (student_id, lecture_id) DO NOTHING`,
        )
        .bind(attendanceId, student.id, lecture.id, device.id, claims.iat, now, now),
    ]);
  } catch (e) {
    if (String(e).includes("UNIQUE") || String(e).includes("constraint")) {
      throw await fail(409, "PROOF_REPLAYED", "This request was already used.", "warning");
    }
    throw e;
  }

  const inserted = (results[1]?.meta?.changes ?? 0) > 0;
  if (inserted) {
    await logEvent(db, now, { type: "attendance_recorded", actorId: student.id, subjectUserId: student.id, lectureId: lecture.id, courseId: lecture.course_id, deviceId: device.id });
    return { attendance_id: attendanceId, lecture_id: lecture.id, marked_at: now, already_recorded: false };
  }
  const existing = await db.prepare("SELECT id, marked_at FROM attendance WHERE student_id = ? AND lecture_id = ?").bind(student.id, lecture.id).first<{ id: string; marked_at: number }>();
  // Idempotent: a repeat submission is reported as a duplicate, never as a second record.
  throw new AppError(409, "ALREADY_RECORDED", "Your attendance for this lecture was already recorded.", { attendance_id: existing?.id, marked_at: existing?.marked_at });
}

/** Teacher fallback (lost phone etc.): only for an OPEN lecture in a course the teacher manages, audited. */
export async function markManual(db: D1Database, clock: Clock, teacher: AuthUser, lecture: LectureRow, studentId: string) {
  const now = clock();
  if (lecture.status !== "open") throw reject(409, "LECTURE_NOT_OPEN", "Manual attendance can only be recorded while the lecture is open.");
  const enrolled = await db.prepare("SELECT 1 AS ok FROM enrollments WHERE student_id = ? AND course_id = ? AND status = 'active'").bind(studentId, lecture.course_id).first();
  if (!enrolled) throw reject(403, "NOT_ENROLLED", "That student is not enrolled in this course.");
  const id = newId();
  const res = await db.batch([
    db
      .prepare(
        `INSERT INTO attendance (id, student_id, lecture_id, method, status, marked_by, marked_at, created_at)
         VALUES (?, ?, ?, 'manual', 'present', ?, ?, ?) ON CONFLICT (student_id, lecture_id) DO NOTHING`,
      )
      .bind(id, studentId, lecture.id, teacher.id, now, now),
    // Audit row only if THIS call created the attendance row (same transaction).
    db
      .prepare(
        `INSERT INTO security_events (id, event_type, severity, actor_id, subject_user_id, course_id, lecture_id, details, created_at)
         SELECT ?, 'attendance_manual', 'warning', ?, ?, ?, ?, '{}', ? WHERE EXISTS (SELECT 1 FROM attendance WHERE id = ?)`,
      )
      .bind(newId(), teacher.id, studentId, lecture.course_id, lecture.id, now, id),
  ]);
  if ((res[0]?.meta?.changes ?? 0) === 0) throw reject(409, "ALREADY_RECORDED", "Attendance is already recorded for this student.");
  return { attendance_id: id, marked_at: now };
}

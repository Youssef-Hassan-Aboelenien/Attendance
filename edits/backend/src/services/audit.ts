import { newId } from "../lib/crypto";

export interface SecurityEventInput {
  type: string;
  severity?: "info" | "warning" | "critical";
  actorId?: string | null;
  subjectUserId?: string | null;
  courseId?: string | null;
  lectureId?: string | null;
  deviceId?: string | null;
  /** Small, non-sensitive context. NEVER put passwords, session tokens, QR tokens or secrets here. */
  details?: Record<string, string | number | boolean | null>;
}

export function eventStatement(db: D1Database, now: number, e: SecurityEventInput): D1PreparedStatement {
  const details = JSON.stringify(e.details ?? {}).slice(0, 1000);
  return db
    .prepare(
      `INSERT INTO security_events (id, event_type, severity, actor_id, subject_user_id, course_id, lecture_id, device_id, details, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(newId(), e.type, e.severity ?? "info", e.actorId ?? null, e.subjectUserId ?? null, e.courseId ?? null, e.lectureId ?? null, e.deviceId ?? null, details, now);
}

export async function logEvent(db: D1Database, now: number, e: SecurityEventInput): Promise<void> {
  await eventStatement(db, now, e).run();
}

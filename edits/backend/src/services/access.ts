import type { AuthUser } from "../env";
import { forbidden, notFound } from "../lib/errors";

export interface LectureRow {
  id: string;
  course_id: string;
  created_by: string;
  title: string;
  scheduled_start: number;
  scheduled_end: number;
  attendance_window_minutes: number;
  status: "scheduled" | "open" | "closed";
  opened_at: number | null;
  closed_at: number | null;
  created_at: number;
  updated_at: number;
}

/** Admins manage every course; teachers only courses they are assigned to. */
export async function assertCourseManager(db: D1Database, user: AuthUser, courseId: string): Promise<void> {
  const course = await db.prepare("SELECT id FROM courses WHERE id = ?").bind(courseId).first();
  if (!course) throw notFound("Course not found");
  if (user.role === "admin") return;
  const link = await db.prepare("SELECT 1 AS ok FROM course_teachers WHERE course_id = ? AND teacher_id = ?").bind(courseId, user.id).first();
  if (!link) throw forbidden("NOT_COURSE_TEACHER", "You are not assigned to this course");
}

export async function getManagedLecture(db: D1Database, user: AuthUser, lectureId: string): Promise<LectureRow> {
  const lecture = await db.prepare("SELECT * FROM lectures WHERE id = ?").bind(lectureId).first<LectureRow>();
  if (!lecture) throw notFound("Lecture not found");
  await assertCourseManager(db, user, lecture.course_id);
  return lecture;
}

export const attendanceWindowEnd = (l: Pick<LectureRow, "opened_at" | "attendance_window_minutes">): number | null =>
  l.opened_at === null ? null : l.opened_at + l.attendance_window_minutes * 60_000;

-- 0001_initial_schema.sql
-- All timestamps are INTEGER Unix epoch MILLISECONDS in UTC, produced by the Worker's clock.
-- No plaintext passwords, private keys or QR signing secrets are ever stored here.
-- D1 enforces FOREIGN KEY constraints by default; this is verified in test/schema.test.ts.

-- Academic departments a student can belong to. Admins can add more (POST /api/admin/departments).
CREATE TABLE departments (
  code    TEXT PRIMARY KEY CHECK (code GLOB '[a-z0-9_]*' AND length(code) BETWEEN 2 AND 40),
  name_en TEXT NOT NULL CHECK (length(name_en) BETWEEN 1 AND 100),
  name_ar TEXT NOT NULL CHECK (length(name_ar) BETWEEN 1 AND 100)
);
INSERT INTO departments (code, name_en, name_ar) VALUES
  ('cs',      'Computer Science',                 'علوم الحاسب'),
  ('math_cs', 'Mathematics and Computer Science', 'الرياضيات وعلوم الحاسب'),
  ('chem_cs', 'Chemistry and Computer Science',   'الكيمياء وعلوم الحاسب'),
  ('phys_cs', 'Physics and Computer Science',     'الفيزياء وعلوم الحاسب');

CREATE TABLE users (
  id               TEXT PRIMARY KEY,
  institutional_id TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  email            TEXT UNIQUE COLLATE NOCASE,
  credential_hash  TEXT,                     -- teachers/admins: 'hmac-sha256$salt$mac' of a generated 100-bit access code. Students: NULL (they sign in with a device key).
  claimed_at       INTEGER,                  -- students: when the person signed up in the app (NULL = roster placeholder, not signed up yet)
  department_code  TEXT REFERENCES departments(code),  -- students: chosen at sign-up
  role             TEXT NOT NULL CHECK (role IN ('student', 'teacher', 'admin')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at       INTEGER NOT NULL,
  updated_at       INTEGER NOT NULL,
  CHECK (role = 'student' OR credential_hash IS NOT NULL)
);
CREATE INDEX idx_users_role_name ON users(role, name);

-- Opaque server-side sessions. `id` is the SHA-256 hex of the bearer token (the token itself is never stored).
CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client       TEXT NOT NULL CHECK (client IN ('web', 'mobile')),
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at   INTEGER,
  CHECK (expires_at > created_at)
);
CREATE INDEX idx_sessions_user ON sessions(user_id);

CREATE TABLE courses (
  id          TEXT PRIMARY KEY,
  code        TEXT NOT NULL UNIQUE COLLATE NOCASE CHECK (length(code) BETWEEN 1 AND 40),
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  created_by  TEXT NOT NULL REFERENCES users(id),
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE course_teachers (
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  teacher_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by TEXT NOT NULL REFERENCES users(id),
  assigned_at INTEGER NOT NULL,
  PRIMARY KEY (course_id, teacher_id)
);
CREATE INDEX idx_course_teachers_teacher ON course_teachers(teacher_id);

CREATE TABLE enrollments (
  student_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  course_id   TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  enrolled_at INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  enrolled_by TEXT NOT NULL REFERENCES users(id),
  PRIMARY KEY (student_id, course_id)       -- prevents duplicate enrollment relationships
);
CREATE INDEX idx_enrollments_course ON enrollments(course_id, status);

CREATE TABLE lectures (
  id                        TEXT PRIMARY KEY,
  course_id                 TEXT NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  created_by                TEXT NOT NULL REFERENCES users(id),
  title                     TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  scheduled_start           INTEGER NOT NULL,
  scheduled_end             INTEGER NOT NULL,
  -- Attendance is accepted from opened_at until opened_at + window, or until the lecture is closed.
  attendance_window_minutes INTEGER NOT NULL DEFAULT 30 CHECK (attendance_window_minutes BETWEEN 1 AND 480),
  status                    TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'open', 'closed')),
  opened_at                 INTEGER,
  closed_at                 INTEGER,
  created_at                INTEGER NOT NULL,
  updated_at                INTEGER NOT NULL,
  CHECK (scheduled_end > scheduled_start),
  CHECK (status != 'open' OR opened_at IS NOT NULL),
  CHECK (status != 'closed' OR closed_at IS NOT NULL)
);
CREATE INDEX idx_lectures_course ON lectures(course_id, scheduled_start);
CREATE INDEX idx_lectures_status ON lectures(status);

CREATE TABLE devices (
  id                   TEXT PRIMARY KEY,
  student_id           TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key_id               TEXT NOT NULL UNIQUE,          -- SHA-256 hex of the public key, computed by the server
  public_key           TEXT NOT NULL,                 -- base64 SPKI DER, ECDSA P-256. Public only; never a private key.
  platform             TEXT NOT NULL CHECK (platform IN ('android', 'ios')),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  attestation_provider TEXT NOT NULL DEFAULT 'none' CHECK (attestation_provider IN ('none', 'play_integrity', 'app_attest')),
  attestation_verified INTEGER NOT NULL DEFAULT 0 CHECK (attestation_verified IN (0, 1)),
  registered_at        INTEGER NOT NULL,
  revoked_at           INTEGER,
  revoked_reason       TEXT,
  CHECK (status != 'revoked' OR revoked_at IS NOT NULL)
);
-- Policy: at most ONE active device per student, enforced by the database itself.
CREATE UNIQUE INDEX uq_one_active_device_per_student ON devices(student_id) WHERE status = 'active';
CREATE INDEX idx_devices_student ON devices(student_id);

-- Challenges used to prove possession of a private key at registration time.
CREATE TABLE device_challenges (
  student_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  challenge  TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE device_change_requests (
  id            TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  old_device_id TEXT REFERENCES devices(id),
  reason        TEXT NOT NULL CHECK (length(reason) BETWEEN 1 AND 500),
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'completed', 'cancelled')),
  reviewer_id   TEXT REFERENCES users(id),
  reviewed_at   INTEGER,
  review_note   TEXT,
  completed_at  INTEGER,
  created_at    INTEGER NOT NULL
);
-- A student can have only one unresolved request (pending or approved-but-unused) at a time.
CREATE UNIQUE INDEX uq_one_open_change_request ON device_change_requests(student_id) WHERE status IN ('pending', 'approved');
CREATE INDEX idx_dcr_status ON device_change_requests(status, created_at);

CREATE TABLE attendance (
  id               TEXT PRIMARY KEY,
  student_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id       TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  device_id        TEXT REFERENCES devices(id),        -- NULL for manual attendance
  method           TEXT NOT NULL CHECK (method IN ('qr', 'manual')),
  status           TEXT NOT NULL DEFAULT 'present' CHECK (status IN ('present')),
  marked_by        TEXT REFERENCES users(id),          -- teacher id for manual attendance
  token_issued_at  INTEGER,                            -- verification metadata (QR window start)
  marked_at        INTEGER NOT NULL,
  created_at       INTEGER NOT NULL,
  UNIQUE (student_id, lecture_id),                     -- no duplicate attendance, even under concurrency
  CHECK (method != 'qr' OR (device_id IS NOT NULL AND token_issued_at IS NOT NULL)),
  CHECK (method != 'manual' OR marked_by IS NOT NULL)
);
CREATE INDEX idx_attendance_lecture ON attendance(lecture_id, marked_at);

-- Device-proof nonces: a (device, nonce) pair can be used once. Rows are purged after they can no longer matter.
CREATE TABLE device_nonces (
  device_id  TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  nonce      TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (device_id, nonce)
);
CREATE INDEX idx_device_nonces_exp ON device_nonces(expires_at);

CREATE TABLE security_events (
  id              TEXT PRIMARY KEY,
  event_type      TEXT NOT NULL,
  severity        TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'warning', 'critical')),
  actor_id        TEXT REFERENCES users(id) ON DELETE SET NULL,
  subject_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  course_id       TEXT REFERENCES courses(id) ON DELETE SET NULL,
  lecture_id      TEXT REFERENCES lectures(id) ON DELETE SET NULL,
  device_id       TEXT REFERENCES devices(id) ON DELETE SET NULL,
  details         TEXT NOT NULL DEFAULT '{}',          -- small JSON object; never tokens, passwords or secrets
  created_at      INTEGER NOT NULL
);
CREATE INDEX idx_security_events_time ON security_events(created_at);
CREATE INDEX idx_security_events_course ON security_events(course_id, created_at);
CREATE INDEX idx_security_events_subject ON security_events(subject_user_id, created_at);

-- Fixed-window rate limiting counters (one row per key per window).
CREATE TABLE rate_limits (
  key          TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,
  count        INTEGER NOT NULL
);
CREATE INDEX idx_rate_limits_window ON rate_limits(window_start);

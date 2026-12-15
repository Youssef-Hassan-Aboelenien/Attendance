-- Keep an Android app installation bound to one student account, including after app data is cleared.
CREATE TABLE device_installations (
  installation_hash TEXT PRIMARY KEY CHECK (length(installation_hash) = 64),
  student_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  registered_at     INTEGER NOT NULL,
  updated_at        INTEGER NOT NULL
);
CREATE INDEX idx_device_installations_student ON device_installations(student_id);

CREATE TABLE device_installation_manual_release_grants (
  installation_hash TEXT PRIMARY KEY CHECK (length(installation_hash) = 64),
  student_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at        INTEGER NOT NULL
);

CREATE INDEX idx_manual_release_grants_student
ON device_installation_manual_release_grants(student_id, created_at);

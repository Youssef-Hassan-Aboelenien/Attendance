ALTER TABLE device_installations
ADD COLUMN device_id TEXT REFERENCES devices(id) ON DELETE SET NULL;

CREATE INDEX idx_device_installations_device ON device_installations(device_id);

UPDATE device_installations
SET device_id = (
  SELECT d.id
  FROM devices d
  WHERE d.student_id = device_installations.student_id
  ORDER BY (d.status = 'active') DESC, d.registered_at DESC
  LIMIT 1
)
WHERE (
  SELECT COUNT(*)
  FROM device_installations di
  WHERE di.student_id = device_installations.student_id
) = 1
AND EXISTS (
  SELECT 1
  FROM devices d
  WHERE d.student_id = device_installations.student_id
  GROUP BY d.student_id
  HAVING COUNT(*) = 1
);

CREATE TABLE device_installation_release_grants (
  installation_hash TEXT PRIMARY KEY CHECK (length(installation_hash) = 64),
  student_id        TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id        TEXT NOT NULL REFERENCES device_change_requests(id) ON DELETE CASCADE,
  created_at        INTEGER NOT NULL
);

CREATE INDEX idx_installation_release_grants_student
ON device_installation_release_grants(student_id, created_at);

ALTER TABLE users ADD COLUMN roster_name TEXT CHECK (roster_name IS NULL OR length(roster_name) BETWEEN 1 AND 200);

CREATE TABLE lecture_scores (
  student_id  TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lecture_id  TEXT NOT NULL REFERENCES lectures(id) ON DELETE CASCADE,
  points      INTEGER NOT NULL CHECK (points >= 0),
  max_points  INTEGER NOT NULL CHECK (max_points > 0 AND points <= max_points),
  recorded_by TEXT NOT NULL REFERENCES users(id),
  recorded_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, lecture_id)
);

CREATE INDEX idx_lecture_scores_lecture ON lecture_scores(lecture_id);

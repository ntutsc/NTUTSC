CREATE TABLE IF NOT EXISTS council_meetings (
 id TEXT PRIMARY KEY NOT NULL,
 meeting_key TEXT NOT NULL UNIQUE,
 owner TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 data TEXT NOT NULL,
 public_data TEXT,
 attendance_data TEXT,
 created_at TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS council_meeting_files (
 id TEXT PRIMARY KEY NOT NULL,
 meeting_id TEXT NOT NULL REFERENCES council_meetings(id),
 object_key TEXT NOT NULL UNIQUE,
 name TEXT NOT NULL,
 mime TEXT NOT NULL,
 size INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS council_meeting_files_parent ON council_meeting_files(meeting_id);

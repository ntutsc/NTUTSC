CREATE TABLE IF NOT EXISTS meeting_dispatch_schedules (
 id TEXT PRIMARY KEY NOT NULL,
 owner_id TEXT NOT NULL,
 owner_email TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 scheduled_at INTEGER NOT NULL,
 status TEXT NOT NULL,
 revision INTEGER NOT NULL DEFAULT 1,
 manifest_json TEXT NOT NULL,
 files_json TEXT NOT NULL,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL,
 started_at INTEGER,
 sent_at INTEGER,
 error_code TEXT,
 message_id TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS scheduled_mail_active_fingerprint ON meeting_dispatch_schedules(owner_id, fingerprint) WHERE status IN ('queued','processing');
CREATE INDEX IF NOT EXISTS scheduled_mail_due ON meeting_dispatch_schedules(owner_id,status,scheduled_at);
CREATE TABLE IF NOT EXISTS meeting_schedule_runner (
 owner_id TEXT PRIMARY KEY NOT NULL,
 last_tick INTEGER NOT NULL
);

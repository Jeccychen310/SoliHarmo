CREATE TABLE library_songs (
 id TEXT PRIMARY KEY NOT NULL,
 title TEXT NOT NULL,
 artist TEXT NOT NULL DEFAULT '',
 album TEXT NOT NULL DEFAULT '',
 edition TEXT NOT NULL DEFAULT '录音室版',
 duration REAL NOT NULL DEFAULT 0,
 lrc TEXT NOT NULL DEFAULT '',
 offset_ms INTEGER NOT NULL DEFAULT 0,
 audio_id TEXT,
 cover_id TEXT,
 lyrics_source TEXT NOT NULL DEFAULT '',
 cover_source TEXT NOT NULL DEFAULT '',
 source_note TEXT NOT NULL DEFAULT '',
 revision INTEGER NOT NULL DEFAULT 1,
 published_json TEXT,
 published_at TEXT,
 updated_at TEXT NOT NULL,
 created_at TEXT NOT NULL,
 created_by TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE library_assets (
 id TEXT PRIMARY KEY NOT NULL,
 song_id TEXT NOT NULL REFERENCES library_songs(id),
 kind TEXT NOT NULL,
 object_key TEXT NOT NULL UNIQUE,
 mime TEXT NOT NULL,
 bytes INTEGER NOT NULL,
 sha256 TEXT NOT NULL,
 filename TEXT NOT NULL,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX library_assets_hash ON library_assets(kind, sha256);
--> statement-breakpoint
CREATE INDEX library_songs_recent ON library_songs(updated_at);

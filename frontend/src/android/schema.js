/**
 * The database on the phone. It holds one account, so subscriptions are stored with their channel
 * and the watch status with its video (the server version has separate tables for them).
 *
 * Works with SQLite 3.18, the version of Android 8: no upserts, RETURNING or window functions.
 * Times are UTC in the format of the server, e.g. 2026-12-26T13:36:56.
 */
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS account (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    email TEXT NOT NULL,
    display_name TEXT,
    google_id TEXT NOT NULL,
    logged_in INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS channels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    yt_channel_id TEXT NOT NULL UNIQUE,
    title TEXT,
    description TEXT,
    thumbnail_url TEXT,
    uploads_playlist_id TEXT,
    last_synced TEXT,
    last_published_at TEXT,
    uploads_checked_at TEXT,
    priority TEXT NOT NULL DEFAULT 'normal',
    include_keywords INTEGER NOT NULL DEFAULT 0,
    mute_shorts INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS keywords (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    keyword TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'must_watch',
    created_at TEXT NOT NULL,
    UNIQUE (channel_id, keyword, priority)
  )`,
  `CREATE TABLE IF NOT EXISTS tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL UNIQUE,
    color TEXT NOT NULL DEFAULT 'gray',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS channel_tags (
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
    PRIMARY KEY (channel_id, tag_id)
  )`,
  `CREATE TABLE IF NOT EXISTS videos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    yt_video_id TEXT NOT NULL UNIQUE,
    channel_id INTEGER NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
    title TEXT,
    published_at TEXT,
    thumbnail_url TEXT,
    duration TEXT,
    dimension TEXT,
    status INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS idx_video_published ON videos (published_at)',
  'CREATE INDEX IF NOT EXISTS idx_video_channel ON videos (channel_id, published_at)',
]

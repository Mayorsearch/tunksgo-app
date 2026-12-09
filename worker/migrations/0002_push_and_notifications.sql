-- Migration 0002: Push Tokens, Notification Preferences & Idempotent Notification History

CREATE TABLE IF NOT EXISTS push_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expo_push_token TEXT UNIQUE NOT NULL,
  platform TEXT NOT NULL, -- 'ios' | 'android' | 'web'
  device_id TEXT,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_push_tokens_user_active ON push_tokens(user_id, is_active);

CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  ride_updates INTEGER NOT NULL DEFAULT 1,
  courier_updates INTEGER NOT NULL DEFAULT 1,
  chat_messages INTEGER NOT NULL DEFAULT 1,
  promotions INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL, -- e.g. 'ride_accepted', 'courier_in_transit', 'chat_message'
  event_key TEXT UNIQUE NOT NULL, -- Idempotency key to prevent duplicate notifications
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  data_json TEXT,
  delivery_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'sent' | 'failed' | 'skipped_pref'
  retry_count INTEGER NOT NULL DEFAULT 0,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);


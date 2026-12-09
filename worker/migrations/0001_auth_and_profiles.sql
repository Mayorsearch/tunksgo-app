-- Migration 0001: Users, Google OAuth Accounts, Sessions, Unified Profiles & Driver Verification Status
-- All timestamps are UTC ISO-8601 strings via datetime('now').

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  email_verified INTEGER NOT NULL DEFAULT 0,
  full_name TEXT NOT NULL,
  avatar_url TEXT,
  phone TEXT UNIQUE,
  country TEXT NOT NULL DEFAULT 'GM',
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'suspended' | 'deleted'
  active_mode TEXT NOT NULL DEFAULT 'passenger', -- 'passenger' | 'driver'
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

CREATE TABLE IF NOT EXISTS oauth_accounts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL, -- 'google'
  provider_account_id TEXT NOT NULL, -- Google 'sub'
  email TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, provider_account_id)
);

CREATE INDEX IF NOT EXISTS idx_oauth_user_id ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash TEXT UNIQUE NOT NULL,
  device_name TEXT,
  platform TEXT,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_refresh_hash ON sessions(refresh_token_hash);

CREATE TABLE IF NOT EXISTS user_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferred_language TEXT NOT NULL DEFAULT 'en',
  preferred_currency TEXT NOT NULL DEFAULT 'GMD',
  driver_verification_status TEXT NOT NULL DEFAULT 'not_submitted', -- 'not_submitted' | 'pending' | 'approved' | 'rejected'
  driver_is_online INTEGER NOT NULL DEFAULT 0,
  passenger_rating_avg REAL NOT NULL DEFAULT 5.0,
  driver_rating_avg REAL NOT NULL DEFAULT 5.0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);


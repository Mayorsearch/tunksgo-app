-- Migration 0003: Business Tables for Rides, Courier, Driver KYC (R2), Wallets, Gateways, Safety & Admin
-- Note: Never store uploaded identity documents in D1 (use R2 object keys in driver_documents.r2_key).

ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN passenger_wallet_balance REAL NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN rating_avg REAL NOT NULL DEFAULT 5.0;
ALTER TABLE users ADD COLUMN rating_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS saved_locations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  address TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_saved_locations_user ON saved_locations(user_id);

CREATE TABLE IF NOT EXISTS driver_profiles (
  id TEXT PRIMARY KEY,
  user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  verification_status TEXT NOT NULL DEFAULT 'not_submitted', -- 'not_submitted' | 'pending' | 'approved' | 'rejected'
  rejection_reason TEXT,
  is_online INTEGER NOT NULL DEFAULT 0,
  vehicle_make TEXT,
  vehicle_model TEXT,
  vehicle_year INTEGER,
  vehicle_color TEXT,
  plate_number TEXT,
  vehicle_category TEXT NOT NULL DEFAULT 'Economy',
  license_number TEXT,
  license_expiry TEXT,
  insurance_expiry TEXT,
  current_lat REAL,
  current_lng REAL,
  last_location_at TEXT,
  driver_wallet_balance REAL NOT NULL DEFAULT 0,
  cash_commission_owed REAL NOT NULL DEFAULT 0,
  total_earnings REAL NOT NULL DEFAULT 0,
  completed_trips INTEGER NOT NULL DEFAULT 0,
  rating_avg REAL NOT NULL DEFAULT 5.0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  bank_name TEXT,
  account_number TEXT,
  account_name TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_driver_online_cat ON driver_profiles(verification_status, is_online, vehicle_category);

CREATE TABLE IF NOT EXISTS driver_documents (
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES driver_profiles(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL, -- 'drivers_license' | 'vehicle_registration' | 'vehicle_insurance' | 'profile_photo' | 'other'
  r2_key TEXT UNIQUE NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
  notes TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(driver_id, doc_type)
);
CREATE INDEX IF NOT EXISTS idx_driver_docs_driver ON driver_documents(driver_id);

CREATE TABLE IF NOT EXISTS rides (
  id TEXT PRIMARY KEY,
  passenger_id TEXT NOT NULL REFERENCES users(id),
  driver_id TEXT REFERENCES users(id),
  category TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'requested', -- 'requested' | 'accepted' | 'arriving' | 'arrived' | 'in_progress' | 'completed' | 'cancelled'
  pickup_address TEXT NOT NULL,
  pickup_lat REAL NOT NULL,
  pickup_lng REAL NOT NULL,
  dropoff_address TEXT NOT NULL,
  dropoff_lat REAL NOT NULL,
  dropoff_lng REAL NOT NULL,
  distance_km REAL NOT NULL,
  duration_min INTEGER NOT NULL,
  base_fare REAL NOT NULL,
  distance_fare REAL NOT NULL,
  time_fare REAL NOT NULL,
  surge_multiplier REAL NOT NULL DEFAULT 1.0,
  total_fare REAL NOT NULL,
  platform_commission REAL NOT NULL DEFAULT 0,
  driver_payout REAL NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT 'wallet',
  payment_status TEXT NOT NULL DEFAULT 'pending',
  promo_code TEXT,
  discount_amount REAL NOT NULL DEFAULT 0,
  scheduled_for TEXT,
  share_token TEXT UNIQUE,
  cancelled_by TEXT,
  cancellation_reason TEXT,
  passenger_rating INTEGER,
  passenger_review TEXT,
  driver_rating INTEGER,
  driver_review TEXT,
  requested_at TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at TEXT,
  arrived_at TEXT,
  started_at TEXT,
  completed_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_rides_passenger_status ON rides(passenger_id, status);
CREATE INDEX IF NOT EXISTS idx_rides_driver_status ON rides(driver_id, status);
CREATE INDEX IF NOT EXISTS idx_rides_status_cat ON rides(status, category);
CREATE INDEX IF NOT EXISTS idx_rides_share_token ON rides(share_token);

CREATE TABLE IF NOT EXISTS ride_status_history (
  id TEXT PRIMARY KEY,
  ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ride_history_ride ON ride_status_history(ride_id, created_at);

CREATE TABLE IF NOT EXISTS ride_messages (
  id TEXT PRIMARY KEY,
  ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
  sender_id TEXT NOT NULL REFERENCES users(id),
  sender_role TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ride_messages_ride ON ride_messages(ride_id, created_at);

CREATE TABLE IF NOT EXISTS courier_deliveries (
  id TEXT PRIMARY KEY,
  sender_id TEXT NOT NULL REFERENCES users(id),
  courier_id TEXT REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'finding_courier',
  pickup_address TEXT NOT NULL,
  pickup_lat REAL NOT NULL,
  pickup_lng REAL NOT NULL,
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  recipient_address TEXT NOT NULL,
  recipient_lat REAL NOT NULL,
  recipient_lng REAL NOT NULL,
  delivery_instructions TEXT,
  package_type TEXT NOT NULL,
  package_description TEXT NOT NULL,
  package_weight_kg TEXT NOT NULL,
  package_size TEXT NOT NULL,
  handling_notes TEXT,
  delivery_type TEXT NOT NULL DEFAULT 'Standard',
  distance_km REAL NOT NULL,
  eta_min INTEGER NOT NULL,
  estimated_fare REAL NOT NULL,
  platform_commission REAL NOT NULL DEFAULT 0,
  courier_payout REAL NOT NULL DEFAULT 0,
  confirmation_pin TEXT NOT NULL,
  pin_attempts INTEGER NOT NULL DEFAULT 0,
  pin_verified INTEGER NOT NULL DEFAULT 0,
  scheduled_for TEXT,
  share_token TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  accepted_at TEXT,
  delivered_at TEXT,
  cancelled_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_courier_sender ON courier_deliveries(sender_id, status);
CREATE INDEX IF NOT EXISTS idx_courier_driver ON courier_deliveries(courier_id, status);
CREATE INDEX IF NOT EXISTS idx_courier_share ON courier_deliveries(share_token);

CREATE TABLE IF NOT EXISTS wallet_transactions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  wallet_type TEXT NOT NULL, -- 'passenger' | 'driver'
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  balance_after REAL NOT NULL,
  reference TEXT NOT NULL,
  idempotency_key TEXT UNIQUE,
  description TEXT NOT NULL,
  ride_id TEXT,
  status TEXT NOT NULL DEFAULT 'completed',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_wallet_txns_user ON wallet_transactions(user_id, wallet_type, created_at DESC);

CREATE TABLE IF NOT EXISTS withdrawal_requests (
  id TEXT PRIMARY KEY,
  driver_id TEXT NOT NULL REFERENCES driver_profiles(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  amount REAL NOT NULL,
  bank_name TEXT NOT NULL,
  account_number TEXT NOT NULL,
  account_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  admin_note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawal_requests(user_id, status);

CREATE TABLE IF NOT EXISTS payment_methods (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  brand TEXT NOT NULL,
  last4 TEXT NOT NULL,
  exp_month INTEGER NOT NULL,
  exp_year INTEGER NOT NULL,
  provider_token TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS payment_gateways (
  provider TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  is_enabled INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'sandbox',
  api_base_url TEXT,
  public_key TEXT,
  encrypted_secret_key TEXT,
  secret_key_mask TEXT,
  encrypted_webhook_secret TEXT,
  webhook_secret_mask TEXT,
  updated_by TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  external_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'received',
  payload_preview TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(provider, external_event_id)
);

CREATE TABLE IF NOT EXISTS promo_codes (
  id TEXT PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  discount_percent INTEGER NOT NULL,
  max_discount_gmd REAL NOT NULL DEFAULT 200,
  is_active INTEGER NOT NULL DEFAULT 1,
  uses_count INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  target TEXT NOT NULL DEFAULT 'all',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS sos_alerts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  user_mode TEXT NOT NULL DEFAULT 'passenger',
  ride_id TEXT,
  courier_id TEXT,
  lat REAL,
  lng REAL,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_sos_status ON sos_alerts(status, created_at DESC);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_mode TEXT NOT NULL,
  ride_id TEXT,
  category TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  admin_response TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_tickets_user ON support_tickets(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Seed default Gambian platform settings, starter promo, and payment gateways
INSERT OR IGNORE INTO platform_settings (key, value) VALUES
  ('country_code', 'GM'),
  ('country_name', 'The Gambia'),
  ('calling_code', '+220'),
  ('currency_code', 'GMD'),
  ('currency_symbol', 'D'),
  ('commission_rate', '0.20'),
  ('courier_commission_rate', '0.20'),
  ('surge_multiplier', '1.0'),
  ('max_cash_commission_limit', '1500'),
  ('base_fare_economy', '75'),
  ('per_km_economy', '25'),
  ('per_min_economy', '5'),
  ('base_fare_comfort', '110'),
  ('per_km_comfort', '35'),
  ('per_min_comfort', '7'),
  ('base_fare_premium', '160'),
  ('per_km_premium', '48'),
  ('per_min_premium', '10'),
  ('base_fare_xl', '190'),
  ('per_km_xl', '55'),
  ('per_min_xl', '12'),
  ('courier_base_standard', '80'),
  ('courier_per_km_standard', '20'),
  ('courier_base_express', '120'),
  ('courier_per_km_express', '28');

INSERT OR IGNORE INTO promo_codes (id, code, discount_percent, max_discount_gmd, is_active)
VALUES ('prm_banjul20', 'BANJUL20', 20, 150, 1);

INSERT OR IGNORE INTO payment_gateways (provider, display_name, api_base_url, is_enabled, mode) VALUES
  ('wave', 'Wave Mobile Money (The Gambia)', 'https://api.wave.com/v1', 0, 'sandbox'),
  ('aps_wallet', 'APS Wallet (The Gambia)', 'https://api.apswallet.gm/v1', 0, 'sandbox'),
  ('stripe', 'Stripe Cards', 'https://api.stripe.com/v1', 0, 'sandbox'),
  ('paystack', 'Paystack', 'https://api.paystack.co', 0, 'sandbox');


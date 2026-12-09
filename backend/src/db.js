import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { DEFAULT_COUNTRY } from './config/country.js';

const dbPath = process.env.DATABASE_PATH || path.resolve(process.cwd(), 'data', 'tunksgo.db');
fs.mkdirSync(path.dirname(dbPath), { recursive: true });

export const db = new DatabaseSync(dbPath);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initDb() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      full_name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user', -- 'user' | 'admin' | 'super_admin'
      active_mode TEXT NOT NULL DEFAULT 'passenger', -- 'passenger' | 'driver'
      avatar_url TEXT,
      passenger_wallet_balance REAL NOT NULL DEFAULT 0,
      rating_avg REAL NOT NULL DEFAULT 5.0,
      rating_count INTEGER NOT NULL DEFAULT 0,
      is_suspended INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS saved_locations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      address TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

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
      vehicle_category TEXT NOT NULL DEFAULT 'Economy', -- 'Economy' | 'Comfort' | 'Premium' | 'XL'
      license_number TEXT,
      current_lat REAL,
      current_lng REAL,
      last_location_at TEXT,
      driver_wallet_balance REAL NOT NULL DEFAULT 0,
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

    CREATE TABLE IF NOT EXISTS driver_documents (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL REFERENCES driver_profiles(id) ON DELETE CASCADE,
      doc_type TEXT NOT NULL, -- 'drivers_license' | 'vehicle_registration' | 'vehicle_insurance' | 'profile_photo' | 'other'
      file_url TEXT NOT NULL,
      file_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'rejected'
      notes TEXT,
      uploaded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS rides (
      id TEXT PRIMARY KEY,
      passenger_id TEXT NOT NULL REFERENCES users(id),
      driver_id TEXT REFERENCES users(id),
      category TEXT NOT NULL, -- 'Economy' | 'Comfort' | 'Premium' | 'XL'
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
      payment_method TEXT NOT NULL DEFAULT 'wallet', -- 'wallet' | 'card' | 'cash' | 'stripe' | 'paystack'
      payment_status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'paid' | 'failed' | 'refunded'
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

    CREATE TABLE IF NOT EXISTS ride_messages (
      id TEXT PRIMARY KEY,
      ride_id TEXT NOT NULL REFERENCES rides(id) ON DELETE CASCADE,
      sender_id TEXT NOT NULL REFERENCES users(id),
      sender_role TEXT NOT NULL, -- 'passenger' | 'driver'
      message TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS wallet_transactions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      wallet_type TEXT NOT NULL, -- 'passenger' | 'driver'
      type TEXT NOT NULL, -- 'topup' | 'ride_payment' | 'ride_earning' | 'commission' | 'withdrawal' | 'refund' | 'bonus'
      amount REAL NOT NULL,
      balance_after REAL NOT NULL,
      reference TEXT NOT NULL,
      description TEXT NOT NULL,
      ride_id TEXT,
      status TEXT NOT NULL DEFAULT 'completed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS withdrawal_requests (
      id TEXT PRIMARY KEY,
      driver_id TEXT NOT NULL REFERENCES driver_profiles(id),
      user_id TEXT NOT NULL REFERENCES users(id),
      amount REAL NOT NULL,
      bank_name TEXT NOT NULL,
      account_number TEXT NOT NULL,
      account_name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'approved' | 'paid' | 'rejected'
      admin_note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS payment_methods (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL,
      brand TEXT NOT NULL,
      last4 TEXT NOT NULL,
      exp_month INTEGER NOT NULL,
      exp_year INTEGER NOT NULL,
      provider_token TEXT,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_mode TEXT NOT NULL,
      ride_id TEXT,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'open', -- 'open' | 'in_review' | 'resolved' | 'closed'
      admin_response TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS platform_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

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
      pin_verified INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      accepted_at TEXT,
      delivered_at TEXT,
      cancelled_at TEXT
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
      target TEXT NOT NULL DEFAULT 'all', -- 'all' | 'passengers' | 'drivers'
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
      status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'resolved'
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS payment_gateways (
      provider TEXT PRIMARY KEY, -- 'wave' | 'aps_wallet' | 'stripe' | 'paystack'
      display_name TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'sandbox', -- 'sandbox' | 'live'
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
      status TEXT NOT NULL DEFAULT 'received', -- 'received' | 'processed' | 'ignored' | 'rejected'
      payload_preview TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(provider, external_event_id)
    );

    CREATE TABLE IF NOT EXISTS push_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expo_push_token TEXT UNIQUE NOT NULL,
      platform TEXT NOT NULL DEFAULT 'android',
      device_id TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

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
      event_type TEXT NOT NULL,
      event_key TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      data_json TEXT,
      delivery_status TEXT NOT NULL DEFAULT 'pending',
      retry_count INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Safe additive column migrations for existing databases
  const safeAlter = (sql) => {
    try {
      db.exec(sql);
    } catch {
      // Column already exists
    }
  };
  safeAlter(`ALTER TABLE driver_profiles ADD COLUMN cash_commission_owed REAL NOT NULL DEFAULT 0`);
  safeAlter(`ALTER TABLE driver_profiles ADD COLUMN license_expiry TEXT`);
  safeAlter(`ALTER TABLE driver_profiles ADD COLUMN insurance_expiry TEXT`);
  safeAlter(`ALTER TABLE rides ADD COLUMN scheduled_for TEXT`);
  safeAlter(`ALTER TABLE rides ADD COLUMN promo_code TEXT`);
  safeAlter(`ALTER TABLE rides ADD COLUMN discount_amount REAL NOT NULL DEFAULT 0`);
  safeAlter(`ALTER TABLE rides ADD COLUMN share_token TEXT`);
  safeAlter(`ALTER TABLE courier_deliveries ADD COLUMN scheduled_for TEXT`);
  safeAlter(`ALTER TABLE courier_deliveries ADD COLUMN share_token TEXT`);

  // Seed starter Gambian promo code
  db.prepare(`
    INSERT OR IGNORE INTO promo_codes (id, code, discount_percent, max_discount_gmd, is_active)
    VALUES ('prm_banjul20', 'BANJUL20', 20, 150, 1)
  `).run();

  // Seed Payment Gateways (Wave Mobile Money, APS Wallet, Stripe, Paystack)
  const gateways = [
    ['wave', 'Wave Mobile Money (The Gambia)', 'https://api.wave.com/v1'],
    ['aps_wallet', 'APS Wallet (The Gambia)', 'https://api.apswallet.gm/v1'],
    ['stripe', 'Stripe Cards', 'https://api.stripe.com/v1'],
    ['paystack', 'Paystack', 'https://api.paystack.co'],
  ];
  const insertGw = db.prepare(`
    INSERT OR IGNORE INTO payment_gateways (provider, display_name, api_base_url, is_enabled, mode)
    VALUES (?, ?, ?, 0, 'sandbox')
  `);
  for (const [provider, displayName, baseUrl] of gateways) {
    insertGw.run(provider, displayName, baseUrl);
  }

  const defaultSettings = {
    country_code: DEFAULT_COUNTRY.isoCode,
    country_name: DEFAULT_COUNTRY.name,
    calling_code: DEFAULT_COUNTRY.callingCode,
    currency_code: DEFAULT_COUNTRY.currencyCode,
    currency_symbol: DEFAULT_COUNTRY.currencySymbol,
    commission_rate: process.env.PLATFORM_COMMISSION_RATE || '0.20',
    surge_multiplier: '1.0',
    base_fare_economy: '75',
    per_km_economy: '25',
    per_min_economy: '5',
    base_fare_comfort: '110',
    per_km_comfort: '35',
    per_min_comfort: '7',
    base_fare_premium: '160',
    per_km_premium: '48',
    per_min_premium: '10',
    base_fare_xl: '190',
    per_km_xl: '55',
    per_min_xl: '12',
    courier_base_standard: '80',
    courier_per_km_standard: '20',
    courier_base_express: '120',
    courier_per_km_express: '28',
    courier_commission_rate: '0.20',
    max_cash_commission_limit: '1500'
  };

  const insertSetting = db.prepare(
    `INSERT OR IGNORE INTO platform_settings (key, value) VALUES (?, ?)`
  );
  for (const [key, value] of Object.entries(defaultSettings)) {
    insertSetting.run(key, value);
  }

  // Seed default admin account if none exists
  const existingAdmin = db.prepare(`SELECT id FROM users WHERE role IN ('admin', 'super_admin') LIMIT 1`).get();
  if (!existingAdmin) {
    const hash = bcrypt.hashSync(process.env.SEED_ADMIN_PASSWORD || 'Admin@123456', 10);
    db.prepare(`
      INSERT INTO users (id, full_name, email, phone, password_hash, role, active_mode)
      VALUES (?, ?, ?, ?, ?, 'super_admin', 'passenger')
    `).run(
      'usr_admin_001',
      'TunksGo Operations Admin',
      process.env.SEED_ADMIN_EMAIL || 'admin@tunksgo.com',
      '+2207000001',
      hash
    );
  }
}

export function getSettingsMap() {
  const rows = db.prepare(`SELECT key, value FROM platform_settings`).all();
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}


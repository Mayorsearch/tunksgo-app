export interface Env {
  DB: D1Database;
  KYC_BUCKET?: R2Bucket;
  APP_NAME: string;
  DEFAULT_COUNTRY: string;
  DEFAULT_CURRENCY: string;
  ACCESS_TOKEN_TTL_SECONDS: string;
  REFRESH_TOKEN_TTL_DAYS: string;
  DAILY_WORKER_REQ_ALLOWANCE: string;
  DAILY_D1_READ_ALLOWANCE: string;
  DAILY_D1_WRITE_ALLOWANCE: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET?: string;
  JWT_SECRET: string;
  REFRESH_PEPPER: string;
  CONFIG_ENCRYPTION_KEY?: string;
  EXPO_ACCESS_TOKEN?: string;
  CORS_ORIGINS?: string;
  ALLOWED_REDIRECT_URIS?: string;
  INTERNAL_DISPATCH_SECRET?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  ALLOW_SANDBOX_CREDITS?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  email_verified: number;
  full_name: string;
  avatar_url: string | null;
  phone: string | null;
  country: string;
  role: 'user' | 'admin' | 'super_admin';
  status: string;
  active_mode: 'passenger' | 'driver';
  passenger_wallet_balance: number;
  rating_avg: number;
  rating_count: number;
  last_login_at: string | null;
  created_at: string;
}


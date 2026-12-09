import { AuthUser, Env } from './types';
import { trackD1Read } from './costGuard';

const enc = new TextEncoder();
const dec = new TextDecoder();

export const CATEGORIES = ['Economy', 'Comfort', 'Premium', 'XL'] as const;

export const DEFAULT_CURRENCY_CODE = 'GMD';
export const DEFAULT_CURRENCY_SYMBOL = 'D';

export function json(
  data: unknown,
  status = 200,
  corsHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      ...corsHeaders,
    },
  });
}

export async function parseJsonBody<T = Record<string, unknown>>(req: Request): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(0.5, Number((R * c).toFixed(2)));
}

export function estimateDurationMin(distanceKm: number): number {
  return Math.max(3, Math.round((distanceKm / 28) * 60 + 3));
}

export async function getSettingsMap(env: Env): Promise<Record<string, string>> {
  const { results } = await env.DB.prepare(`SELECT key, value FROM platform_settings`).all<{
    key: string;
    value: string;
  }>();
  trackD1Read(results?.length || 1);
  const map: Record<string, string> = {};
  for (const row of results || []) {
    map[row.key] = row.value;
  }
  return map;
}

export async function calculateFareBreakdown(
  env: Env,
  category: string,
  distanceKm: number,
  durationMin: number,
  settingsOverride?: Record<string, string>
) {
  const settings = settingsOverride || (await getSettingsMap(env));
  const key = category.toLowerCase();
  const baseFare = Number(settings[`base_fare_${key}`] || 100);
  const perKm = Number(settings[`per_km_${key}`] || 30);
  const perMin = Number(settings[`per_min_${key}`] || 5);
  const surge = Number(settings.surge_multiplier || 1.0);
  const commissionRate = Number(settings.commission_rate || 0.2);

  const distanceFare = Math.round(distanceKm * perKm);
  const timeFare = Math.round(durationMin * perMin);
  const subtotal = baseFare + distanceFare + timeFare;
  const totalFare = Math.round(subtotal * surge);
  const platformCommission = Math.round(totalFare * commissionRate);
  const driverPayout = totalFare - platformCommission;

  return {
    category,
    currency_code: settings.currency_code || DEFAULT_CURRENCY_CODE,
    currency_symbol: settings.currency_symbol || DEFAULT_CURRENCY_SYMBOL,
    distance_km: distanceKm,
    duration_min: durationMin,
    base_fare: baseFare,
    distance_fare: distanceFare,
    time_fare: timeFare,
    surge_multiplier: surge,
    total_fare: totalFare,
    platform_commission: platformCommission,
    driver_payout: driverPayout,
  };
}

export function calculateCourierEstimate(
  distanceKm: number,
  durationMin: number,
  packageSize: string,
  settings: Record<string, string>
) {
  const sizeMultipliers: Record<string, number> = {
    small: 1.0,
    medium: 1.3,
    large: 1.7,
    fragile: 1.9,
  };
  const multiplier = sizeMultipliers[packageSize] || 1.0;
  const base = 75;
  const distFare = Math.round(distanceKm * 25 * multiplier);
  const timeFare = Math.round(durationMin * 3);
  const totalFare = Math.round((base + distFare + timeFare) * Number(settings.surge_multiplier || 1.0));
  const commissionRate = Number(settings.commission_rate || 0.2);
  const platformCommission = Math.round(totalFare * commissionRate);
  const driverPayout = totalFare - platformCommission;
  return {
    totalFare,
    platformCommission,
    driverPayout,
    currencyCode: settings.currency_code || DEFAULT_CURRENCY_CODE,
  };
}

export function sanitizeUser(row: AuthUser | null | undefined) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    email_verified: Boolean(row.email_verified),
    full_name: row.full_name,
    avatar_url: row.avatar_url,
    phone: row.phone,
    country: row.country,
    role: row.role || 'user',
    status: row.status,
    active_mode: row.active_mode,
    passenger_wallet_balance: Number(row.passenger_wallet_balance || 0),
    rating_avg: Number(row.rating_avg || 5.0),
    rating_count: Number(row.rating_count || 0),
    is_suspended: row.status === 'suspended',
    last_login_at: row.last_login_at,
    created_at: row.created_at,
  };
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function fromHex(hex: string): Uint8Array {
  const clean = hex.trim();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function getAesKey(env: Env): Promise<CryptoKey> {
  const raw = env.CONFIG_ENCRYPTION_KEY || env.JWT_SECRET || 'tunksgo-dev-secret-change-in-production';
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(raw));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(plaintext: string | null | undefined, env: Env): Promise<string | null> {
  if (!plaintext) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await getAesKey(env);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    enc.encode(plaintext)
  );
  const combined = new Uint8Array(cipherBuf);
  const ciphertext = combined.slice(0, combined.length - 16);
  const tag = combined.slice(combined.length - 16);
  return `${toHex(iv)}:${toHex(tag)}:${toHex(ciphertext)}`;
}

export async function decryptSecret(payload: string | null | undefined, env: Env): Promise<string | null> {
  if (!payload || typeof payload !== 'string') return null;
  const parts = payload.split(':');
  if (parts.length !== 3) return null;
  try {
    const [ivHex, tagHex, dataHex] = parts;
    const iv = fromHex(ivHex);
    const tag = fromHex(tagHex);
    const data = fromHex(dataHex);
    const combined = new Uint8Array(data.length + tag.length);
    combined.set(data, 0);
    combined.set(tag, data.length);
    const key = await getAesKey(env);
    const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, combined);
    return dec.decode(plainBuf);
  } catch {
    return null;
  }
}

export function maskSecret(secret: string | null | undefined): string | null {
  if (!secret || secret.length < 6) return secret ? '****' : null;
  return `${secret.slice(0, 4)}••••${secret.slice(-4)}`;
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  if (aBytes.length !== bBytes.length) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function verifyHmacSha256Hex(
  payloadText: string,
  signatureHeader: string,
  secret: string
): Promise<boolean> {
  if (!signatureHeader || !secret) return false;
  const normalized = signatureHeader.replace(/^sha256=/i, '').trim().toLowerCase();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(payloadText));
  const expected = toHex(new Uint8Array(sigBuf)).toLowerCase();
  return timingSafeEqualStr(normalized, expected);
}

export interface GatewayRow {
  provider: string;
  display_name: string;
  is_enabled: number;
  mode: string;
  api_base_url: string | null;
  public_key: string | null;
  encrypted_secret_key: string | null;
  secret_key_mask: string | null;
  encrypted_webhook_secret: string | null;
  webhook_secret_mask: string | null;
  updated_by: string | null;
  updated_at: string;
}

export async function resolveGateway(env: Env, provider: string) {
  const row = await env.DB.prepare(`SELECT * FROM payment_gateways WHERE provider = ? LIMIT 1`)
    .bind(provider)
    .first<GatewayRow>();
  trackD1Read(1);
  if (!row) return null;
  return {
    provider: row.provider,
    display_name: row.display_name,
    is_enabled: Boolean(row.is_enabled),
    mode: row.mode || 'sandbox',
    api_base_url: row.api_base_url,
    public_key: row.public_key,
    api_key: await decryptSecret(row.encrypted_secret_key, env),
    api_secret: await decryptSecret(row.encrypted_secret_key, env),
    webhook_secret: await decryptSecret(row.encrypted_webhook_secret, env),
    webhook_path: `/api/payments/webhooks/${row.provider}`,
    updated_at: row.updated_at,
  };
}

export function isAdminRole(role?: string | null): boolean {
  return role === 'admin' || role === 'super_admin' || role === 'ops';
}

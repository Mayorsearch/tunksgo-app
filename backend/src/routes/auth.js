import express from 'express';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, getSettingsMap } from '../db.js';
import { makeId, sanitizeUser } from '../utils.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { DEFAULT_COUNTRY } from '../config/country.js';

const router = express.Router();
const demoOtpStore = new Map(); // phone -> { code, expiresAt }

router.post('/demo-otp/request', (req, res) => {
  const schema = z.object({ phone: z.string().min(7).max(20) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid phone number required' });

  const phone = parsed.data.phone.trim();
  const code = String(Math.floor(100000 + Math.random() * 900000));
  demoOtpStore.set(phone, { code, expiresAt: Date.now() + 5 * 60_000 });

  res.json({
    sent: true,
    demo_mode: true,
    demo_code: code,
    message: 'Demo OTP generated locally (SMS provider API not connected yet).',
  });
});

router.post('/demo-otp/verify', (req, res) => {
  const schema = z.object({
    phone: z.string().min(7).max(20),
    code: z.string().length(6),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Phone and 6-digit OTP code required' });

  const phone = parsed.data.phone.trim();
  const record = demoOtpStore.get(phone);
  if (!record || Date.now() > record.expiresAt) {
    return res.status(400).json({ error: 'Demo OTP expired or not requested' });
  }
  if (record.code !== parsed.data.code) {
    return res.status(400).json({ error: 'Invalid 6-digit OTP code' });
  }
  demoOtpStore.delete(phone);
  res.json({ verified: true, demo_mode: true });
});

const registerSchema = z.object({
  full_name: z.string().min(2).max(100),
  email: z.string().email(),
  phone: z.string().min(7).max(20),
  password: z.string().min(6).max(128),
  initial_mode: z.enum(['passenger', 'driver']).optional().default('passenger'),
});

const loginSchema = z.object({
  identifier: z.string().min(3), // email or phone
  password: z.string().min(1),
});

function getUserBundle(userId) {
  const userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId);
  const user = sanitizeUser(userRow);
  const driverProfile = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(userId) || null;
  const activeRide = db
    .prepare(
      `SELECT * FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN ('requested','accepted','arriving','arrived','in_progress') ORDER BY requested_at DESC LIMIT 1`
    )
    .get(userId, userId) || null;
  const settings = getSettingsMap();
  return {
    user,
    driver_profile: driverProfile,
    active_ride: activeRide,
    currency: {
      code: settings.currency_code || DEFAULT_COUNTRY.currencyCode,
      symbol: settings.currency_symbol || DEFAULT_COUNTRY.currencySymbol,
    },
  };
}

router.post('/register', (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid registration details', details: parsed.error.flatten() });
  }
  const { full_name, email, phone, password, initial_mode } = parsed.data;
  const normalizedEmail = email.trim().toLowerCase();
  const normalizedPhone = phone.trim();

  const existing = db
    .prepare(`SELECT id FROM users WHERE email = ? OR phone = ?`)
    .get(normalizedEmail, normalizedPhone);
  if (existing) {
    return res.status(409).json({ error: 'An account with this email or phone already exists' });
  }

  const userId = makeId('usr');
  const hash = bcrypt.hashSync(password, 10);

  db.prepare(`
    INSERT INTO users (id, full_name, email, phone, password_hash, role, active_mode, passenger_wallet_balance)
    VALUES (?, ?, ?, ?, ?, 'user', ?, 0)
  `).run(userId, full_name.trim(), normalizedEmail, normalizedPhone, hash, initial_mode);

  if (initial_mode === 'driver') {
    db.prepare(`
      INSERT INTO driver_profiles (id, user_id, verification_status)
      VALUES (?, ?, 'not_submitted')
    `).run(makeId('drv'), userId);
  }

  const bundle = getUserBundle(userId);
  const token = signToken(bundle.user);
  return res.status(201).json({ token, ...bundle });
});

router.post('/login', (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid login credentials' });
  }
  const { identifier, password } = parsed.data;
  const ident = identifier.trim().toLowerCase();

  const userRow = db
    .prepare(`SELECT * FROM users WHERE lower(email) = ? OR phone = ?`)
    .get(ident, identifier.trim());

  if (!userRow || !bcrypt.compareSync(password, userRow.password_hash)) {
    return res.status(401).json({ error: 'Invalid email/phone or password' });
  }
  if (userRow.is_suspended) {
    return res.status(403).json({ error: 'Account is suspended. Please contact support.' });
  }

  const bundle = getUserBundle(userRow.id);
  const token = signToken(bundle.user);
  return res.json({ token, ...bundle });
});

// Google OAuth Sign-In / Sign-Up (ID token or Web PKCE) — mirrors Worker /api/auth/google
let cachedGoogleJwks = { keys: [], expiresAt: 0 };

async function getExpressGoogleJwks(force = false) {
  if (!force && cachedGoogleJwks.keys.length > 0 && Date.now() < cachedGoogleJwks.expiresAt) {
    return cachedGoogleJwks.keys;
  }
  const r = await fetch('https://www.googleapis.com/oauth2/v3/certs');
  if (!r.ok) throw new Error('Unable to fetch Google OAuth certificates');
  const data = await r.json();
  cachedGoogleJwks = { keys: data.keys || [], expiresAt: Date.now() + 3600_000 };
  return cachedGoogleJwks.keys;
}

async function verifyExpressGoogleIdToken(idToken, expectedAud) {
  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8'));
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Google ID token algorithm');

  let keys = await getExpressGoogleJwks(false);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) {
    keys = await getExpressGoogleJwks(true);
    jwk = keys.find((k) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('Google signing key not found');

  const pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  const ok = crypto.verify(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`),
    pubKey,
    Buffer.from(sigB64, 'base64url')
  );
  if (!ok) throw new Error('Invalid Google ID token signature');

  const claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  const now = Math.floor(Date.now() / 1000);
  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) {
    throw new Error('Invalid Google token issuer');
  }
  if (expectedAud && claims.aud !== expectedAud) {
    throw new Error('Google token audience mismatch');
  }
  if (typeof claims.exp !== 'number' || claims.exp <= now) {
    throw new Error('Google token has expired');
  }
  if (claims.email_verified !== true || !claims.email || !claims.sub) {
    throw new Error('Google email must be verified');
  }
  return {
    sub: String(claims.sub),
    email: String(claims.email).toLowerCase(),
    name: String(claims.name || claims.email.split('@')[0]),
    picture: claims.picture ? String(claims.picture) : null,
  };
}

router.post('/google', async (req, res) => {
  try {
    const webClientId = process.env.GOOGLE_CLIENT_ID || '';
    if (!webClientId) {
      return res.status(503).json({
        error: 'GOOGLE_CLIENT_ID is not configured on the backend',
        code: 'GOOGLE_UNAVAILABLE',
      });
    }
    const { id_token, code, code_verifier, redirect_uri, initial_mode } = req.body || {};
    let rawIdToken = id_token;
    if (!rawIdToken && code && code_verifier && redirect_uri) {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        code_verifier,
        redirect_uri,
        client_id: webClientId,
      });
      if (process.env.GOOGLE_CLIENT_SECRET) body.set('client_secret', process.env.GOOGLE_CLIENT_SECRET);
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.id_token) {
        return res.status(401).json({ error: 'Invalid Google authorization code', code: 'GOOGLE_TOKEN_INVALID' });
      }
      rawIdToken = tokenData.id_token;
    }
    if (!rawIdToken) {
      return res.status(400).json({ error: 'Google ID token or PKCE code is required' });
    }

    const identity = await verifyExpressGoogleIdToken(rawIdToken, webClientId);
    let userRow = db.prepare(`SELECT * FROM users WHERE lower(email) = ? LIMIT 1`).get(identity.email);
    if (!userRow) {
      const userId = makeId('usr');
      const mode = initial_mode === 'driver' ? 'driver' : 'passenger';
      const placeholderPhone = `g_${identity.sub.slice(0, 16)}`;
      db.prepare(`
        INSERT INTO users (id, full_name, email, phone, password_hash, role, active_mode, avatar_url, passenger_wallet_balance)
        VALUES (?, ?, ?, ?, 'google-oauth-no-password', 'user', ?, ?, 0)
      `).run(userId, identity.name, identity.email, placeholderPhone, mode, identity.picture);
      if (mode === 'driver') {
        db.prepare(`INSERT INTO driver_profiles (id, user_id, verification_status) VALUES (?, ?, 'not_submitted')`).run(
          makeId('drv'),
          userId
        );
      }
      userRow = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId);
    }
    if (userRow.is_suspended) {
      return res.status(403).json({ error: 'Account is suspended. Please contact support.' });
    }
    const bundle = getUserBundle(userRow.id);
    const token = signToken(bundle.user);
    return res.json({ access_token: token, token, ...bundle });
  } catch (err) {
    const msg = String(err?.message || '');
    if (msg === 'Google email must be verified') {
      return res.status(401).json({ error: msg, code: 'GOOGLE_EMAIL_UNVERIFIED' });
    }
    return res.status(401).json({ error: 'Invalid Google sign-in token', code: 'GOOGLE_TOKEN_INVALID' });
  }
});

router.get('/me', requireAuth, (req, res) => {
  return res.json(getUserBundle(req.user.id));
});

router.patch('/profile', requireAuth, (req, res) => {
  const schema = z.object({
    full_name: z.string().min(2).max(100).optional(),
    phone: z.string().min(7).max(20).optional(),
    avatar_url: z.string().max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid profile update', details: parsed.error.flatten() });
  }
  const { full_name, phone, avatar_url } = parsed.data;
  if (phone) {
    const clash = db
      .prepare(`SELECT id FROM users WHERE phone = ? AND id != ?`)
      .get(phone.trim(), req.user.id);
    if (clash) return res.status(409).json({ error: 'Phone number already in use' });
  }
  db.prepare(`
    UPDATE users
    SET full_name = COALESCE(?, full_name),
        phone = COALESCE(?, phone),
        avatar_url = COALESCE(?, avatar_url)
    WHERE id = ?
  `).run(full_name?.trim() || null, phone?.trim() || null, avatar_url || null, req.user.id);

  return res.json(getUserBundle(req.user.id));
});

router.post('/switch-mode', requireAuth, (req, res) => {
  const schema = z.object({ mode: z.enum(['passenger', 'driver']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Mode must be passenger or driver' });
  }
  const targetMode = parsed.data.mode;
  const userId = req.user.id;

  // 1. Prevent switching during an active trip or pending ride request
  const activeRide = db
    .prepare(
      `SELECT id, status FROM rides WHERE (passenger_id = ? OR driver_id = ?) AND status IN ('requested','accepted','arriving','arrived','in_progress') LIMIT 1`
    )
    .get(userId, userId);

  if (activeRide) {
    return res.status(409).json({
      error: 'Cannot switch modes while you have an active ride or pending request.',
      code: 'ACTIVE_RIDE_LOCK',
    });
  }

  // 2. If switching from driver to passenger, driver must be offline
  let driverProfile = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(userId);
  if (targetMode === 'passenger' && driverProfile && driverProfile.is_online) {
    return res.status(409).json({
      error: 'Please go offline in Driver mode before switching to Passenger mode.',
      code: 'DRIVER_ONLINE_LOCK',
    });
  }

  // 3. If switching to driver, ensure driver_profile exists
  if (targetMode === 'driver' && !driverProfile) {
    db.prepare(`
      INSERT INTO driver_profiles (id, user_id, verification_status)
      VALUES (?, ?, 'not_submitted')
    `).run(makeId('drv'), userId);
    driverProfile = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(userId);
  }

  db.prepare(`UPDATE users SET active_mode = ? WHERE id = ?`).run(targetMode, userId);
  const bundle = getUserBundle(userId);

  return res.json({
    ...bundle,
    requires_verification:
      targetMode === 'driver' && bundle.driver_profile?.verification_status !== 'approved',
  });
});

export default router;


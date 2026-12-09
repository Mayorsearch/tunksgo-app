import { AuthUser, Env } from './types';
import {
  exchangeGoogleAuthCode,
  generateOpaqueToken,
  hashPassword,
  hashRefreshToken,
  randomId,
  signAccessJwt,
  verifyAccessJwt,
  verifyGoogleIdToken,
  verifyPassword,
} from './crypto';
import { isAdminRole, sanitizeUser } from './utils';
import {
  checkAuthRateLimit,
  getUsageSummary,
  trackD1Read,
  trackD1Write,
  trackWorkerRequest,
} from './costGuard';
import { dispatchPushNotification, ExpoFetchFn, NotificationCategory } from './push';
import { handlePassengerRoutes } from './routes/passenger';
import { handleSafetyRoutes } from './routes/safety';
import { handleRideRoutes } from './routes/rides';
import { handleCourierRoutes } from './routes/courier';
import { handleDriverRoutes } from './routes/driver';
import { handlePaymentRoutes } from './routes/payments';
import { handleSupportRoutes } from './routes/support';
import { handleAdminRoutes } from './routes/admin';

function json(data: unknown, status = 200, corsHeaders: Record<string, string> = {}) {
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

function getCorsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') || '';
  const allowed = (env.CORS_ORIGINS || 'http://localhost:8081,http://localhost:5173')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!origin || allowed.includes(origin)) {
    return {
      'Access-Control-Allow-Origin': origin || '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    };
  }
  return {};
}

async function authenticateRequest(req: Request, env: Env): Promise<AuthUser | null> {
  const auth = req.headers.get('Authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const payload = await verifyAccessJwt(auth.slice(7), env.JWT_SECRET);
  if (!payload || typeof payload.sub !== 'string') return null;

  const user = await env.DB.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
    .bind(payload.sub)
    .first<AuthUser>();
  trackD1Read(1);
  if (!user || user.status !== 'active') return null;
  return user;
}

async function createSessionTokens(
  env: Env,
  user: AuthUser,
  meta: { device_name?: string; platform?: string }
) {
  const accessTtl = Number(env.ACCESS_TOKEN_TTL_SECONDS || 900);
  const refreshDays = Number(env.REFRESH_TOKEN_TTL_DAYS || 30);
  const accessToken = await signAccessJwt(
    { sub: user.id, email: user.email, mode: user.active_mode },
    env.JWT_SECRET,
    accessTtl
  );
  const refreshToken = generateOpaqueToken();
  const refreshHash = await hashRefreshToken(refreshToken, env.REFRESH_PEPPER);
  const sessionId = randomId('ses');
  const expiresAt = new Date(Date.now() + refreshDays * 86400_000).toISOString();

  await env.DB.prepare(`
    INSERT INTO sessions (id, user_id, refresh_token_hash, device_name, platform, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
    .bind(sessionId, user.id, refreshHash, meta.device_name || null, meta.platform || 'unknown', expiresAt)
    .run();
  trackD1Write(1);

  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_in: accessTtl,
    session_id: sessionId,
  };
}

export async function handleWorkerRequest(
  req: Request,
  env: Env,
  deps?: {
    jwksOverride?: JsonWebKey[];
    jwksFetch?: typeof fetch;
    expoFetch?: ExpoFetchFn;
  }
): Promise<Response> {
  trackWorkerRequest();
  const cors = getCorsHeaders(req, env);
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: cors });
  }

  const url = new URL(req.url);
  const path = url.pathname;
  const ip = req.headers.get('CF-Connecting-IP') || '127.0.0.1';

  if (path === '/api/health' && req.method === 'GET') {
    return json({ ok: true, service: 'tunksgo-worker', country: env.DEFAULT_COUNTRY }, 200, cors);
  }

  // Google OAuth Sign-In (PKCE Authorization Code or Verified ID Token)
  if (path === '/api/auth/google' && req.method === 'POST') {
    if (!checkAuthRateLimit(ip, 'google_auth', 20)) {
      return json({ error: 'Too many authentication attempts. Try again shortly.' }, 429, cors);
    }

    const body = (await req.json().catch(() => ({}))) as {
      id_token?: string;
      code?: string;
      code_verifier?: string;
      redirect_uri?: string;
      client_type?: 'native' | 'web';
      initial_mode?: 'passenger' | 'driver';
      device_name?: string;
      platform?: string;
    };

    try {
      let rawIdToken = body.id_token;
      if (!rawIdToken && body.code && body.code_verifier && body.redirect_uri) {
        // Web-only PKCE fallback (Android uses native Google Sign-In and posts id_token directly)
        const allowedUris = (
          env.ALLOWED_REDIRECT_URIS ||
          'http://localhost:8081/oauthredirect,http://localhost:19006/oauthredirect'
        )
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        if (!allowedUris.includes(body.redirect_uri)) {
          return json({ error: 'Disallowed OAuth redirect_uri' }, 400, cors);
        }

        rawIdToken = await exchangeGoogleAuthCode({
          code: body.code,
          codeVerifier: body.code_verifier,
          redirectUri: body.redirect_uri,
          clientId: env.GOOGLE_CLIENT_ID,
          clientSecret: env.GOOGLE_CLIENT_SECRET,
          clientType: body.client_type || (body.platform === 'web' ? 'web' : 'native'),
        });
      }
      if (!rawIdToken) {
        return json({ error: 'Google ID token or PKCE authorization code is required' }, 400, cors);
      }

      const identity = await verifyGoogleIdToken(
        rawIdToken,
        env.GOOGLE_CLIENT_ID,
        deps?.jwksOverride,
        deps?.jwksFetch
      );

      // 1. Check existing OAuth link first (prevents duplicate accounts)
      const oauthRow = await env.DB.prepare(
        `SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND provider_account_id = ? LIMIT 1`
      )
        .bind(identity.sub)
        .first<{ user_id: string }>();
      trackD1Read(1);

      let userId = oauthRow?.user_id;
      if (!userId) {
        const findByEmail = () =>
          env.DB.prepare(`SELECT id, email_verified FROM users WHERE LOWER(email) = ? LIMIT 1`)
            .bind(identity.email)
            .first<{ id: string; email_verified: number }>();
        let emailUser = await findByEmail();
        trackD1Read(1);

        if (!emailUser) {
          const newId = randomId('usr');
          const mode = body.initial_mode === 'driver' ? 'driver' : 'passenger';
          // INSERT OR IGNORE + re-select: concurrent first sign-ins for the same email resolve to ONE user
          await env.DB.prepare(`
            INSERT OR IGNORE INTO users (id, email, email_verified, full_name, avatar_url, country, status, active_mode, last_login_at)
            VALUES (?, ?, 1, ?, ?, ?, 'active', ?, datetime('now'))
          `)
            .bind(newId, identity.email, identity.name, identity.picture, env.DEFAULT_COUNTRY || 'GM', mode)
            .run();
          trackD1Write(1);
          emailUser = await findByEmail();
          trackD1Read(1);
          if (!emailUser) throw new Error('Unable to create Google account');
          if (emailUser.id === newId) {
            await env.DB.prepare(`INSERT OR IGNORE INTO user_profiles (user_id) VALUES (?)`).bind(newId).run();
            await env.DB.prepare(`INSERT OR IGNORE INTO notification_preferences (user_id) VALUES (?)`).bind(newId).run();
            trackD1Write(2);
          }
        } else if (!emailUser.email_verified) {
          // Account pre-hijacking defense: an unverified email/password account could have been
          // registered by someone else. Google has now proven mailbox ownership, so mark the
          // email verified, drop the unproven password and revoke any sessions it created.
          await env.DB.prepare(
            `UPDATE users SET email_verified = 1, password_hash = NULL, updated_at = datetime('now') WHERE id = ?`
          )
            .bind(emailUser.id)
            .run();
          await env.DB.prepare(
            `UPDATE sessions SET revoked_at = datetime('now') WHERE user_id = ? AND revoked_at IS NULL`
          )
            .bind(emailUser.id)
            .run();
          trackD1Write(2);
        }
        userId = emailUser.id;

        await env.DB.prepare(`
          INSERT OR IGNORE INTO oauth_accounts (id, user_id, provider, provider_account_id, email)
          VALUES (?, ?, 'google', ?, ?)
        `)
          .bind(randomId('oau'), userId, identity.sub, identity.email)
          .run();
        trackD1Write(1);
        // Re-read the link in case a concurrent request linked this Google sub first
        const linked = await env.DB.prepare(
          `SELECT user_id FROM oauth_accounts WHERE provider = 'google' AND provider_account_id = ? LIMIT 1`
        )
          .bind(identity.sub)
          .first<{ user_id: string }>();
        trackD1Read(1);
        if (linked?.user_id) userId = linked.user_id;
        await env.DB.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`)
          .bind(userId)
          .run();
        trackD1Write(1);
      } else {
        // Update last_login_at only (avoid unnecessary writes when profile unchanged)
        await env.DB.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`)
          .bind(userId)
          .run();
        trackD1Write(1);
      }

      const user = await env.DB.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
        .bind(userId)
        .first<AuthUser>();
      const profile = await env.DB.prepare(`SELECT * FROM user_profiles WHERE user_id = ? LIMIT 1`)
        .bind(userId)
        .first();
      const driverProfile = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
        .bind(userId)
        .first();
      trackD1Read(3);

      if (!user || user.status !== 'active') {
        return json({ error: 'Account is suspended or inactive' }, 403, cors);
      }

      const tokens = await createSessionTokens(env, user, {
        device_name: body.device_name,
        platform: body.platform,
      });

      // Opportunistically prune expired sessions for this user (avoids cron jobs)
      await env.DB.prepare(`DELETE FROM sessions WHERE user_id = ? AND expires_at < datetime('now')`)
        .bind(user.id)
        .run();

      return json(
        {
          token: tokens.access_token,
          ...tokens,
          user: sanitizeUser(user),
          profile,
          driver_profile: driverProfile,
        },
        200,
        cors
      );
    } catch (err: any) {
      const message = String(err?.message || '');
      if (message === 'Google email must be verified') {
        return json({ error: message, code: 'GOOGLE_EMAIL_UNVERIFIED' }, 401, cors);
      }
      if (message.startsWith('Unable to fetch Google OAuth certificates')) {
        return json({ error: 'Google verification temporarily unavailable', code: 'GOOGLE_UNAVAILABLE' }, 503, cors);
      }
      // Do not leak verification internals to clients
      return json({ error: 'Invalid Google sign-in token', code: 'GOOGLE_TOKEN_INVALID' }, 401, cors);
    }
  }

  // Refresh Token Rotation
  if (path === '/api/auth/refresh' && req.method === 'POST') {
    if (!checkAuthRateLimit(ip, 'refresh', 30)) {
      return json({ error: 'Rate limit exceeded' }, 429, cors);
    }
    const body = (await req.json().catch(() => ({}))) as { refresh_token?: string };
    if (!body.refresh_token) return json({ error: 'refresh_token required' }, 400, cors);

    const tokenHash = await hashRefreshToken(body.refresh_token, env.REFRESH_PEPPER);
    const session = await env.DB.prepare(
      `SELECT * FROM sessions WHERE refresh_token_hash = ? LIMIT 1`
    )
      .bind(tokenHash)
      .first<{ id: string; user_id: string; expires_at: string; revoked_at: string | null }>();
    trackD1Read(1);

    if (!session || session.revoked_at || new Date(session.expires_at) <= new Date()) {
      return json({ error: 'Invalid or expired refresh session' }, 401, cors);
    }

    const user = await env.DB.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(session.user_id)
      .first<AuthUser>();
    trackD1Read(1);
    if (!user || user.status !== 'active') {
      return json({ error: 'Account inactive' }, 403, cors);
    }

    // Atomic refresh token rotation: only ONE concurrent request can revoke & rotate
    const revokeRes = await env.DB.prepare(
      `UPDATE sessions SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`
    )
      .bind(session.id)
      .run();
    trackD1Write(1);

    if (!revokeRes?.meta?.changes || revokeRes.meta.changes !== 1) {
      return json({ error: 'Refresh token already rotated or revoked' }, 401, cors);
    }

    const tokens = await createSessionTokens(env, user, {});
    return json({ ...tokens, user }, 200, cors);
  }

  // Protected Logout & Scoped Push-Token Deactivation
  if (path === '/api/auth/logout' && req.method === 'POST') {
    const authUser = await authenticateRequest(req, env);
    const body = (await req.json().catch(() => ({}))) as {
      refresh_token?: string;
      expo_push_token?: string;
    };

    let targetUserId = authUser?.id || null;
    if (body.refresh_token) {
      const tokenHash = await hashRefreshToken(body.refresh_token, env.REFRESH_PEPPER);
      const ses = await env.DB.prepare(
        `SELECT id, user_id FROM sessions WHERE refresh_token_hash = ? AND revoked_at IS NULL LIMIT 1`
      )
        .bind(tokenHash)
        .first<{ id: string; user_id: string }>();
      trackD1Read(1);
      if (ses) {
        if (!targetUserId) targetUserId = ses.user_id;
        if (ses.user_id === targetUserId) {
          await env.DB.prepare(`UPDATE sessions SET revoked_at = datetime('now') WHERE id = ? AND revoked_at IS NULL`)
            .bind(ses.id)
            .run();
          trackD1Write(1);
        }
      }
    }

    if (!targetUserId) {
      return json({ error: 'Unauthorized logout request' }, 401, cors);
    }

    if (body.expo_push_token) {
      await env.DB.prepare(`UPDATE push_tokens SET is_active = 0 WHERE expo_push_token = ? AND user_id = ?`)
        .bind(body.expo_push_token, targetUserId)
        .run();
      trackD1Write(1);
    }
    return json({ logged_out: true }, 200, cors);
  }

  if (path === '/api/auth/register' && req.method === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    if (!checkAuthRateLimit(ip, 'register')) {
      return json({ error: 'Too many authentication attempts. Try again shortly.' }, 429, cors);
    }

    const body = (await req.json().catch(() => ({}))) as {
      full_name?: string;
      email?: string;
      phone?: string;
      password?: string;
      initial_mode?: 'passenger' | 'driver';
      device_name?: string;
      platform?: string;
    };

    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const initialMode = body.initial_mode === 'driver' ? 'driver' : 'passenger';

    if (fullName.length < 2 || !email.includes('@') || phone.length < 7 || password.length < 8) {
      return json(
        { error: 'Valid full_name, email, phone, and password (min 8 chars) required' },
        400,
        cors
      );
    }

    const existing = await env.DB.prepare(
      `SELECT id FROM users WHERE LOWER(email) = ? OR phone = ? LIMIT 1`
    )
      .bind(email, phone)
      .first();
    trackD1Read(1);
    if (existing) {
      return json({ error: 'An account with this email or phone already exists' }, 409, cors);
    }

    const userId = randomId('usr');
    const pwHash = await hashPassword(password);
    await env.DB.prepare(
      `INSERT INTO users (id, email, email_verified, full_name, phone, password_hash, role, status, active_mode, passenger_wallet_balance, last_login_at)
       VALUES (?, ?, 0, ?, ?, ?, 'user', 'active', ?, 0, datetime('now'))`
    )
      .bind(userId, email, fullName, phone, pwHash, initialMode)
      .run();
    await env.DB.prepare(
      `INSERT INTO user_profiles (user_id, driver_verification_status) VALUES (?, 'not_submitted')`
    )
      .bind(userId)
      .run();
    trackD1Write(2);

    let driverProfile = null;
    if (initialMode === 'driver') {
      const drvId = randomId('drv');
      await env.DB.prepare(
        `INSERT INTO driver_profiles (id, user_id, verification_status) VALUES (?, ?, 'not_submitted')`
      )
        .bind(drvId, userId)
        .run();
      trackD1Write(1);
      driverProfile = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ?`)
        .bind(drvId)
        .first();
      trackD1Read(1);
    }

    const userRow = (await env.DB.prepare(`SELECT * FROM users WHERE id = ?`)
      .bind(userId)
      .first<AuthUser>())!;
    trackD1Read(1);
    const tokens = await createSessionTokens(env, userRow, {
      device_name: body.device_name,
      platform: body.platform,
    });
    return json(
      {
        token: tokens.access_token,
        ...tokens,
        user: sanitizeUser(userRow),
        driver_profile: driverProfile,
      },
      201,
      cors
    );
  }

  if (path === '/api/auth/login' && req.method === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'local';
    if (!checkAuthRateLimit(ip, 'login')) {
      return json({ error: 'Too many authentication attempts. Try again shortly.' }, 429, cors);
    }

    const body = (await req.json().catch(() => ({}))) as {
      identifier?: string;
      email?: string;
      password?: string;
      device_name?: string;
      platform?: string;
    };
    const rawIdent = (body.identifier || body.email || '').trim();
    const password = typeof body.password === 'string' ? body.password : '';
    if (!rawIdent || !password) {
      return json({ error: 'Invalid login credentials' }, 400, cors);
    }

    const userRow = await env.DB.prepare(
      `SELECT * FROM users WHERE LOWER(email) = ? OR phone = ? LIMIT 1`
    )
      .bind(rawIdent.toLowerCase(), rawIdent)
      .first<AuthUser & { password_hash?: string | null }>();
    trackD1Read(1);

    if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
      return json({ error: 'Invalid email/phone or password' }, 401, cors);
    }
    if (userRow.status !== 'active') {
      return json({ error: 'Account is suspended. Please contact support.' }, 403, cors);
    }

    await env.DB.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`)
      .bind(userRow.id)
      .run();
    trackD1Write(1);

    const driverProfile = await env.DB.prepare(
      `SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(userRow.id)
      .first();
    trackD1Read(1);

    const tokens = await createSessionTokens(env, userRow, {
      device_name: body.device_name,
      platform: body.platform,
    });
    return json(
      {
        token: tokens.access_token,
        ...tokens,
        user: sanitizeUser(userRow),
        driver_profile: driverProfile,
      },
      200,
      cors
    );
  }

  // Optional auth first so guest-accessible & webhook routes can run, while each protected route enforces auth
  const user = await authenticateRequest(req, env);

  const migratedResponse =
    (await handlePassengerRoutes(req, env, path, user, cors)) ||
    (await handleSafetyRoutes(req, env, path, user, cors)) ||
    (await handlePaymentRoutes(req, env, path, user, cors)) ||
    (await handleRideRoutes(req, env, path, user, cors, deps?.expoFetch)) ||
    (await handleCourierRoutes(req, env, path, user, cors, deps?.expoFetch)) ||
    (await handleDriverRoutes(req, env, path, user, cors)) ||
    (await handleSupportRoutes(req, env, path, user, cors)) ||
    (await handleAdminRoutes(req, env, path, user, cors, deps?.expoFetch));
  if (migratedResponse) return migratedResponse;

  // Authenticated auth/notification routes below
  if (!user) {
    return json({ error: 'Unauthorized' }, 401, cors);
  }

  if (path === '/api/auth/me' && req.method === 'GET') {
    const profile = await env.DB.prepare(`SELECT * FROM user_profiles WHERE user_id = ? LIMIT 1`)
      .bind(user.id)
      .first();
    const driverProfile = await env.DB.prepare(
      `SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first();
    trackD1Read(2);
    return json({ user: sanitizeUser(user), profile, driver_profile: driverProfile }, 200, cors);
  }

  if (path === '/api/auth/profile' && req.method === 'PATCH') {
    const body = (await req.json().catch(() => ({}))) as {
      full_name?: string;
      phone?: string;
      avatar_url?: string;
    };
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : null;
    const phone = typeof body.phone === 'string' ? body.phone.trim() : null;
    const avatarUrl = typeof body.avatar_url === 'string' ? body.avatar_url.trim() : null;

    if (fullName !== null && fullName.length < 2) {
      return json({ error: 'full_name must be at least 2 characters' }, 400, cors);
    }
    if (phone !== null) {
      if (phone.length < 7) {
        return json({ error: 'Invalid phone number' }, 400, cors);
      }
      const clash = await env.DB.prepare(`SELECT id FROM users WHERE phone = ? AND id != ? LIMIT 1`)
        .bind(phone, user.id)
        .first();
      trackD1Read(1);
      if (clash) return json({ error: 'Phone number already in use' }, 409, cors);
    }

    await env.DB.prepare(
      `UPDATE users
       SET full_name = COALESCE(?, full_name),
           phone = COALESCE(?, phone),
           avatar_url = COALESCE(?, avatar_url),
           updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(fullName, phone, avatarUrl, user.id)
      .run();
    trackD1Write(1);

    const updatedUser = await env.DB.prepare(`SELECT * FROM users WHERE id = ? LIMIT 1`)
      .bind(user.id)
      .first<AuthUser>();
    const driverProfile = await env.DB.prepare(
      `SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first();
    trackD1Read(2);
    return json({ user: sanitizeUser(updatedUser), driver_profile: driverProfile }, 200, cors);
  }

  // Cost-conscious Worker-compatible real-time sync (no Durable Objects)
  if (path === '/api/realtime/poll' && req.method === 'GET') {
    const rideId = url.searchParams.get('ride_id');
    const courierId = url.searchParams.get('courier_id');
    const since = url.searchParams.get('since');

    let ride = null;
    let driverLocation = null;
    let newMessages: unknown[] = [];

    if (rideId) {
      const r = await env.DB.prepare(
        `SELECT r.id, r.passenger_id, r.driver_id, r.status, r.accepted_at, r.arrived_at, r.started_at, r.completed_at, r.cancelled_at,
                dp.current_lat as driver_lat, dp.current_lng as driver_lng,
                dp.current_heading as driver_heading, dp.current_accuracy as driver_accuracy,
                dp.last_location_at as driver_location_at
         FROM rides r
         LEFT JOIN driver_profiles dp ON dp.user_id = r.driver_id
         WHERE r.id = ? LIMIT 1`
      )
        .bind(rideId)
        .first<{
          id: string;
          passenger_id: string;
          driver_id: string | null;
          status: string;
          driver_lat: number | null;
          driver_lng: number | null;
          driver_heading: number | null;
          driver_accuracy: number | null;
          driver_location_at: string | null;
        }>();
      trackD1Read(1);
      if (!r) return json({ error: 'Ride not found' }, 404, cors);
      if (r.passenger_id !== user.id && r.driver_id !== user.id) {
        return json({ error: 'Forbidden' }, 403, cors);
      }
      ride = r;
      if (r.driver_lat != null && r.driver_lng != null) {
        driverLocation = {
          driver_id: r.driver_id,
          lat: r.driver_lat,
          lng: r.driver_lng,
          heading: r.driver_heading ?? undefined,
          accuracy: r.driver_accuracy ?? undefined,
          timestamp: r.driver_location_at,
        };
      }
      const msgSql = since
        ? `SELECT *, message as text FROM ride_messages WHERE ride_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT 30`
        : `SELECT *, message as text FROM ride_messages WHERE ride_id = ? ORDER BY created_at ASC LIMIT 30`;
      const msgRes = since
        ? await env.DB.prepare(msgSql).bind(r.id, since).all()
        : await env.DB.prepare(msgSql).bind(r.id).all();
      trackD1Read(msgRes.results?.length || 1);
      newMessages = msgRes.results || [];
    }

    let courier = null;
    if (courierId) {
      const c = await env.DB.prepare(
        `SELECT c.id, c.sender_id, c.courier_id, c.status, c.eta_min, c.accepted_at, c.delivered_at,
                dp.current_lat as courier_lat, dp.current_lng as courier_lng, dp.last_location_at as courier_location_at
         FROM courier_deliveries c
         LEFT JOIN driver_profiles dp ON dp.user_id = c.courier_id
         WHERE c.id = ? LIMIT 1`
      )
        .bind(courierId)
        .first<{ id: string; sender_id: string; courier_id: string | null }>();
      trackD1Read(1);
      if (!c) return json({ error: 'Courier delivery not found' }, 404, cors);
      if (c.sender_id !== user.id && c.courier_id !== user.id) {
        return json({ error: 'Forbidden' }, 403, cors);
      }
      courier = c;
    }

    return json(
      {
        server_time: new Date().toISOString(),
        ride,
        driver_location: driverLocation,
        messages: newMessages,
        courier,
      },
      200,
      cors
    );
  }

  if (path === '/api/auth/switch-mode' && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as { mode?: 'passenger' | 'driver' };
    if (body.mode !== 'passenger' && body.mode !== 'driver') {
      return json({ error: 'mode must be passenger or driver' }, 400, cors);
    }
    const profile = await env.DB.prepare(
      `SELECT driver_verification_status, driver_is_online FROM user_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first<{ driver_verification_status: string; driver_is_online: number }>();
    trackD1Read(1);

    if (body.mode === 'passenger' && profile?.driver_is_online === 1) {
      return json({ error: 'Go offline before switching to Passenger mode' }, 409, cors);
    }
    if (user.active_mode !== body.mode) {
      await env.DB.prepare(`UPDATE users SET active_mode = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(body.mode, user.id)
        .run();
      trackD1Write(1);
    }
    return json({
      active_mode: body.mode,
      requires_driver_verification:
        body.mode === 'driver' && profile?.driver_verification_status !== 'approved',
    }, 200, cors);
  }

  if (path === '/api/usage' && req.method === 'GET') {
    if (!isAdminRole(user.role)) {
      return json({ error: 'Admin access required' }, 403, cors);
    }
    return json(getUsageSummary(env), 200, cors);
  }

  // Push Token Registration (multi-device per user)
  if (path === '/api/notifications/tokens' && req.method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as {
      expo_push_token?: string;
      platform?: 'ios' | 'android' | 'web';
      device_id?: string;
    };
    if (!body.expo_push_token || !body.expo_push_token.startsWith('ExponentPushToken[')) {
      return json({ error: 'Valid ExponentPushToken[...] required' }, 400, cors);
    }

    await env.DB.prepare(`
      INSERT INTO push_tokens (id, user_id, expo_push_token, platform, device_id, is_active, last_seen_at)
      VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
      ON CONFLICT(expo_push_token) DO UPDATE SET
        user_id = excluded.user_id,
        platform = excluded.platform,
        is_active = 1,
        last_seen_at = datetime('now')
    `)
      .bind(randomId('ptk'), user.id, body.expo_push_token, body.platform || 'android', body.device_id || null)
      .run();
    trackD1Write(1);
    return json({ registered: true }, 201, cors);
  }

  if (path === '/api/notifications/tokens' && req.method === 'DELETE') {
    const body = (await req.json().catch(() => ({}))) as { expo_push_token?: string };
    if (!body.expo_push_token) return json({ error: 'expo_push_token required' }, 400, cors);
    await env.DB.prepare(`UPDATE push_tokens SET is_active = 0 WHERE expo_push_token = ? AND user_id = ?`)
      .bind(body.expo_push_token, user.id)
      .run();
    trackD1Write(1);
    return json({ deactivated: true }, 200, cors);
  }

  if (path === '/api/notifications/preferences' && req.method === 'GET') {
    const prefs = await env.DB.prepare(
      `SELECT * FROM notification_preferences WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first();
    trackD1Read(1);
    return json({ preferences: prefs }, 200, cors);
  }

  if (path === '/api/notifications/preferences' && req.method === 'PUT') {
    const body = (await req.json().catch(() => ({}))) as Record<string, boolean>;
    await env.DB.prepare(`
      INSERT INTO notification_preferences (user_id, ride_updates, courier_updates, chat_messages, promotions, updated_at)
      VALUES (?, ?, ?, ?, ?, datetime('now'))
      ON CONFLICT(user_id) DO UPDATE SET
        ride_updates = COALESCE(excluded.ride_updates, ride_updates),
        courier_updates = COALESCE(excluded.courier_updates, courier_updates),
        chat_messages = COALESCE(excluded.chat_messages, chat_messages),
        promotions = COALESCE(excluded.promotions, promotions),
        updated_at = datetime('now')
    `)
      .bind(
        user.id,
        body.ride_updates === false ? 0 : 1,
        body.courier_updates === false ? 0 : 1,
        body.chat_messages === false ? 0 : 1,
        body.promotions === true ? 1 : 0
      )
      .run();
    trackD1Write(1);
    return json({ updated: true }, 200, cors);
  }

  if (path === '/api/notifications' && req.method === 'GET') {
    const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit') || 20)));
    const offset = Math.max(0, Number(url.searchParams.get('offset') || 0));
    const rows = await env.DB.prepare(
      `SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`
    )
      .bind(user.id, limit, offset)
      .all();
    trackD1Read(rows.results.length || 1);
    return json({ notifications: rows.results, limit, offset }, 200, cors);
  }

  if (path === '/api/notifications/dispatch' && req.method === 'POST') {
    const internalSecret = req.headers.get('X-Internal-Dispatch-Secret');
    if (!env.INTERNAL_DISPATCH_SECRET || internalSecret !== env.INTERNAL_DISPATCH_SECRET) {
      return json(
        { error: 'Forbidden: notifications are dispatched server-side on business events only' },
        403,
        cors
      );
    }
    const body = (await req.json().catch(() => ({}))) as {
      target_user_id?: string;
      category?: NotificationCategory;
      event_type?: string;
      event_key?: string;
      title?: string;
      body?: string;
      data?: Record<string, unknown>;
    };
    if (!body.target_user_id || !body.category || !body.event_type || !body.event_key || !body.title || !body.body) {
      return json({ error: 'target_user_id, category, event_type, event_key, title, and body are required' }, 400, cors);
    }
    const result = await dispatchPushNotification(
      env,
      {
        userId: body.target_user_id,
        category: body.category,
        eventType: body.event_type,
        eventKey: body.event_key,
        title: body.title,
        body: body.body,
        data: body.data,
      },
      deps?.expoFetch
    );
    return json(result, 200, cors);
  }

  return json({ error: 'Not found' }, 404, cors);
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handleWorkerRequest(req, env);
  },
};


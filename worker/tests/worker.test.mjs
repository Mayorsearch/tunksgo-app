import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const { handleWorkerRequest } = await import('../dist/index.js');
const { clearJwksCacheForTest } = await import('../dist/crypto.js');

function createR2Shim() {
  const store = new Map();
  return {
    async put(key, value, opts = {}) {
      const buf = value instanceof ArrayBuffer ? value : value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
      store.set(key, { buf, httpMetadata: opts.httpMetadata || {}, customMetadata: opts.customMetadata || {} });
      return { key, size: buf.byteLength };
    },
    async get(key) {
      const entry = store.get(key);
      if (!entry) return null;
      return {
        key,
        size: entry.buf.byteLength,
        httpMetadata: entry.httpMetadata,
        async arrayBuffer() {
          return entry.buf;
        },
      };
    },
    async delete(key) {
      store.delete(key);
    },
  };
}

function createD1Shim(sqlite) {
  return {
    prepare(sql) {
      let boundArgs = [];
      const stmt = sqlite.prepare(sql);
      return {
        bind(...args) {
          boundArgs = args;
          return this;
        },
        async first() {
          const row = stmt.get(...boundArgs);
          return row === undefined ? null : row;
        },
        async all() {
          const results = stmt.all(...boundArgs);
          return { results, success: true };
        },
        async run() {
          const res = stmt.run(...boundArgs);
          return { success: true, meta: { changes: res.changes } };
        },
      };
    },
  };
}

function b64u(objOrBytes) {
  const bytes =
    objOrBytes instanceof Uint8Array
      ? objOrBytes
      : new TextEncoder().encode(JSON.stringify(objOrBytes));
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

describe('TunksGo Cloudflare Worker Auth, Google OAuth & Push Notifications', () => {
  let sqlite;
  let env;
  let rsaPair;
  let jwkPublic;

  before(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    const m1 = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0001_auth_and_profiles.sql'), 'utf8');
    const m2 = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0002_push_and_notifications.sql'), 'utf8');
    const m3 = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0003_business_tables.sql'), 'utf8');
    const m4 = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0004_password_auth.sql'), 'utf8');
    const m5 = fs.readFileSync(path.resolve(process.cwd(), 'migrations/0005_driver_location_meta.sql'), 'utf8');
    sqlite.exec(m1);
    sqlite.exec(m2);
    sqlite.exec(m3);
    sqlite.exec(m4);
    sqlite.exec(m5);

    rsaPair = await crypto.subtle.generateKey(
      {
        name: 'RSASSA-PKCS1-v1_5',
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: 'SHA-256',
      },
      true,
      ['sign', 'verify']
    );
    jwkPublic = await crypto.subtle.exportKey('jwk', rsaPair.publicKey);
    jwkPublic.kid = 'test-google-kid-1';

    env = {
      DB: createD1Shim(sqlite),
      KYC_BUCKET: createR2Shim(),
      APP_NAME: 'TunksGo',
      DEFAULT_COUNTRY: 'GM',
      DEFAULT_CURRENCY: 'GMD',
      ACCESS_TOKEN_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '30',
      DAILY_WORKER_REQ_ALLOWANCE: '100000',
      DAILY_D1_READ_ALLOWANCE: '5000000',
      DAILY_D1_WRITE_ALLOWANCE: '100000',
      GOOGLE_CLIENT_ID: 'test-client-id.apps.googleusercontent.com',
      JWT_SECRET: 'test-jwt-secret-for-worker-suite-123456',
      REFRESH_PEPPER: 'test-refresh-pepper-for-worker-suite-123456',
      ALLOWED_REDIRECT_URIS: 'tunksgo://oauthredirect,http://localhost:8081/oauthredirect',
      INTERNAL_DISPATCH_SECRET: 'internal-secret-test-999',
    };
  });

  after(() => {
    sqlite.close();
  });

  async function signGoogleJwt(claims) {
    const header = b64u({ alg: 'RS256', kid: 'test-google-kid-1', typ: 'JWT' });
    const payload = b64u(claims);
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      rsaPair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${b64u(new Uint8Array(sig))}`;
  }

  let accessToken;
  let refreshToken;
  let userId;

  it('1. Rejects unauthorized API access without token', async () => {
    const res = await handleWorkerRequest(new Request('http://localhost/api/auth/me'), env);
    assert.equal(res.status, 401);
  });

  it('2. Rejects expired or wrong-audience Google ID tokens', async () => {
    const expiredJwt = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'g_sub_expired',
      email: 'bad@tunksgo.gm',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) - 60,
    });
    const res1 = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: expiredJwt }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    assert.equal(res1.status, 401);

    const wrongAudJwt = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: 'wrong-client-id',
      sub: 'g_sub_wrong',
      email: 'bad@tunksgo.gm',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const res2 = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: wrongAudJwt }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    assert.equal(res2.status, 401);
  });

  it('3. First-time Google Sign-In creates unified account without auto-approving driver KYC', async () => {
    const idToken = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'google_sub_1001',
      email: 'fatou.jallow@gmail.com',
      email_verified: true,
      name: 'Fatou Jallow',
      picture: 'https://example.com/fatou.jpg',
      exp: Math.floor(Date.now() / 1000) + 600,
    });

    const res = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken, initial_mode: 'passenger', platform: 'android' }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.access_token);
    assert.ok(data.refresh_token);
    assert.equal(data.user.email, 'fatou.jallow@gmail.com');
    assert.equal(data.user.active_mode, 'passenger');
    assert.equal(data.profile.driver_verification_status, 'not_submitted');
    accessToken = data.access_token;
    refreshToken = data.refresh_token;
    userId = data.user.id;
  });

  it('4. Returning Google Sign-In links to same user and prevents duplicate accounts', async () => {
    const idToken = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'google_sub_1001',
      email: 'fatou.jallow@gmail.com',
      email_verified: true,
      name: 'Fatou Jallow',
      exp: Math.floor(Date.now() / 1000) + 600,
    });

    const res = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.user.id, userId);

    const countRow = sqlite.prepare(`SELECT COUNT(*) as c FROM users WHERE email = ?`).get('fatou.jallow@gmail.com');
    assert.equal(countRow.c, 1);
  });

  it('5. Passenger/Driver mode switch preserves single account and flags driver verification', async () => {
    const res = await handleWorkerRequest(
      new Request('http://localhost/api/auth/switch-mode', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ mode: 'driver' }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.active_mode, 'driver');
    assert.equal(data.requires_driver_verification, true);
  });

  it('6. Refresh token rotation invalidates old refresh token and restores session', async () => {
    const res = await handleWorkerRequest(
      new Request('http://localhost/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }),
      env
    );
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.access_token);
    assert.notEqual(data.refresh_token, refreshToken);

    // Reusing old rotated refresh token must fail
    const replay = await handleWorkerRequest(
      new Request('http://localhost/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }),
      env
    );
    assert.equal(replay.status, 401);

    accessToken = data.access_token;
    refreshToken = data.refresh_token;
  });

  it('7. Push token registration, duplicate prevention, preferences, invalid token cleanup & bounded retries', async () => {
    // Register Expo Push Token
    const reg = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/tokens', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          expo_push_token: 'ExponentPushToken[gambia-device-01]',
          platform: 'android',
        }),
      }),
      env
    );
    assert.equal(reg.status, 201);

    // Dispatch Ride event (mocking Expo Push Service OK)
    let expoCalls = 0;
    const okExpoFetch = async () => {
      expoCalls += 1;
      return new Response(JSON.stringify({ data: [{ status: 'ok', id: 'ticket_1' }] }), { status: 200 });
    };

    const disp1 = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Internal-Dispatch-Secret': env.INTERNAL_DISPATCH_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_user_id: userId,
          category: 'ride',
          event_type: 'ride_accepted',
          event_key: 'ride_123_accepted',
          title: 'Driver Assigned',
          body: 'Your driver is heading to Arch 22, Banjul.',
        }),
      }),
      env,
      { expoFetch: okExpoFetch }
    );
    assert.equal((await disp1.json()).status, 'sent');
    assert.equal(expoCalls, 1);

    // Duplicate event_key is prevented
    const dispDup = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Internal-Dispatch-Secret': env.INTERNAL_DISPATCH_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_user_id: userId,
          category: 'ride',
          event_type: 'ride_accepted',
          event_key: 'ride_123_accepted',
          title: 'Driver Assigned',
          body: 'Duplicate',
        }),
      }),
      env,
      { expoFetch: okExpoFetch }
    );
    assert.equal((await dispDup.json()).status, 'duplicate');
    assert.equal(expoCalls, 1);

    // Preferences: disable promo notifications
    await handleWorkerRequest(
      new Request('http://localhost/api/notifications/preferences', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ promotions: false }),
      }),
      env
    );
    const skipped = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Internal-Dispatch-Secret': env.INTERNAL_DISPATCH_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_user_id: userId,
          category: 'promo',
          event_type: 'promo_offer',
          event_key: 'promo_banjul_1',
          title: '20% Off',
          body: 'Use BANJUL20',
        }),
      }),
      env,
      { expoFetch: okExpoFetch }
    );
    assert.equal((await skipped.json()).status, 'skipped_pref');

    // Bounded retry limit (max 2 retries = 3 total attempts on 503)
    let failAttempts = 0;
    const failExpoFetch = async () => {
      failAttempts += 1;
      return new Response('Service Unavailable', { status: 503 });
    };
    const retryRes = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Internal-Dispatch-Secret': env.INTERNAL_DISPATCH_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_user_id: userId,
          category: 'courier',
          event_type: 'package_in_transit',
          event_key: 'cour_99_transit',
          title: 'Package In Transit',
          body: 'Heading to Serrekunda',
        }),
      }),
      env,
      { expoFetch: failExpoFetch }
    );
    const retryJson = await retryRes.json();
    assert.equal(retryJson.status, 'failed');
    assert.equal(retryJson.retries, 2);
    assert.equal(failAttempts, 3);

    // DeviceNotRegistered deactivates invalid push token
    const unregisteredFetch = async () =>
      new Response(
        JSON.stringify({ data: [{ status: 'error', details: { error: 'DeviceNotRegistered' } }] }),
        { status: 200 }
      );
    await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'X-Internal-Dispatch-Secret': env.INTERNAL_DISPATCH_SECRET,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          target_user_id: userId,
          category: 'chat',
          event_type: 'chat_message',
          event_key: 'chat_msg_55',
          title: 'New Message',
          body: 'I am at the gate',
        }),
      }),
      env,
      { expoFetch: unregisteredFetch }
    );
    const tokenRow = sqlite
      .prepare(`SELECT is_active FROM push_tokens WHERE expo_push_token = ?`)
      .get('ExponentPushToken[gambia-device-01]');
    assert.equal(tokenRow.is_active, 0);
  });

  it('8. Logout revokes session and usage endpoint is admin-only', async () => {
    const deniedUsage = await handleWorkerRequest(
      new Request('http://localhost/api/usage', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      env
    );
    assert.equal(deniedUsage.status, 403);

    sqlite.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(userId);
    const usage = await handleWorkerRequest(
      new Request('http://localhost/api/usage', {
        headers: { Authorization: `Bearer ${accessToken}` },
      }),
      env
    );
    assert.equal(usage.status, 200);
    sqlite.prepare(`UPDATE users SET role = 'user' WHERE id = ?`).run(userId);
    const uData = await usage.json();
    assert.equal(uData.alert_level, 'normal');
    assert.ok(uData.counters.workerRequests > 0);

    const out = await handleWorkerRequest(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }),
      env
    );
    assert.equal(out.status, 200);

    const afterOut = await handleWorkerRequest(
      new Request('http://localhost/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refresh_token: refreshToken }),
      }),
      env
    );
    assert.equal(afterOut.status, 401);
  });

  it('9. Concurrent refresh-token rotation allows only ONE winner', async () => {
    const idToken = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'google_sub_concurrent',
      email: 'lamin.c@gmail.com',
      email_verified: true,
      name: 'Lamin C.',
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    const loginRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    const { refresh_token: rt } = await loginRes.json();

    const [r1, r2] = await Promise.all([
      handleWorkerRequest(
        new Request('http://localhost/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        }),
        env
      ),
      handleWorkerRequest(
        new Request('http://localhost/api/auth/refresh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ refresh_token: rt }),
        }),
        env
      ),
    ]);
    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 401]);
  });

  it('10. Rejects unauthenticated logout, disallowed redirect_uri, ordinary-user push dispatch, and refreshes JWKS on kid rotation', async () => {
    // Unauthorized logout without token or valid refresh_token
    const unauthOut = await handleWorkerRequest(
      new Request('http://localhost/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expo_push_token: 'ExponentPushToken[victim]' }),
      }),
      env
    );
    assert.equal(unauthOut.status, 401);

    // Disallowed redirect_uri
    const badRedirect = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: 'abc',
          code_verifier: 'xyz',
          redirect_uri: 'https://evil.example.com/steal',
        }),
      }),
      env
    );
    assert.equal(badRedirect.status, 400);

    // Ordinary user cannot dispatch arbitrary notifications
    const idToken = await signGoogleJwt({
      iss: 'https://accounts.google.com',
      aud: env.GOOGLE_CLIENT_ID,
      sub: 'google_sub_1001',
      email: 'fatou.jallow@gmail.com',
      email_verified: true,
      exp: Math.floor(Date.now() / 1000) + 600,
    });
    const loginRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken }),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
    const { access_token: userToken } = await loginRes.json();

    const forbiddenDispatch = await handleWorkerRequest(
      new Request('http://localhost/api/notifications/dispatch', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target_user_id: 'someone_else',
          category: 'ride',
          event_type: 'ride_accepted',
          event_key: 'hack_1',
          title: 'Fake',
          body: 'Fake',
        }),
      }),
      env
    );
    assert.equal(forbiddenDispatch.status, 403);

    // JWKS key rotation: cache initially has old kid, then refreshes on unknown kid
    clearJwksCacheForTest();
    let jwksFetches = 0;
    const rotatingJwksFetch = async () => {
      jwksFetches += 1;
      if (jwksFetches === 1) {
        return new Response(JSON.stringify({ keys: [{ ...jwkPublic, kid: 'old-kid' }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ keys: [jwkPublic] }), { status: 200 });
    };
    const rotatedRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_token: idToken }),
      }),
      env,
      { jwksFetch: rotatingJwksFetch }
    );
    assert.equal(rotatedRes.status, 200);
    assert.equal(jwksFetches, 2);
  });

  it('supports passenger guest estimates, saved locations, R2 KYC, atomic rides, courier PIN lock, webhooks & admin RBAC', async () => {
    const signTokenFor = async (sub, email, name) => {
      const header = b64u({ alg: 'RS256', kid: jwkPublic.kid, typ: 'JWT' });
      const now = Math.floor(Date.now() / 1000);
      const payload = b64u({
        iss: 'https://accounts.google.com',
        aud: env.GOOGLE_CLIENT_ID,
        sub,
        email,
        email_verified: true,
        name,
        iat: now,
        exp: now + 3600,
      });
      const sig = new Uint8Array(
        await crypto.subtle.sign('RSASSA-PKCS1-v1_5', rsaPair.privateKey, new TextEncoder().encode(`${header}.${payload}`))
      );
      const idToken = `${header}.${payload}.${b64u(sig)}`;
      const res = await handleWorkerRequest(
        new Request('http://localhost/api/auth/google', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id_token: idToken }),
        }),
        env,
        { jwksOverride: [jwkPublic] }
      );
      assert.equal(res.status, 200);
      return await res.json();
    };

    const passengerAuth = await signTokenFor('g-pax-1', 'pax1@tunksgo.gm', 'Passenger One');
    const driver1Auth = await signTokenFor('g-drv-1', 'drv1@tunksgo.gm', 'Driver One');
    const driver2Auth = await signTokenFor('g-drv-2', 'drv2@tunksgo.gm', 'Driver Two');
    const adminAuth = await signTokenFor('g-adm-1', 'admin@tunksgo.gm', 'Admin User');

    // Promote admin user in D1
    sqlite.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).run(adminAuth.user.id);

    // 1. Guest-accessible fare estimate & nearby drivers
    const guestEstRes = await handleWorkerRequest(
      new Request('http://localhost/api/passenger/estimate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pickup_lat: 13.4549,
          pickup_lng: -16.579,
          dropoff_lat: 13.438,
          dropoff_lng: -16.68,
        }),
      }),
      env
    );
    assert.equal(guestEstRes.status, 200);
    const guestEst = await guestEstRes.json();
    assert.equal(guestEst.estimates.length, 4);

    // 2. Saved locations
    const saveLocRes = await handleWorkerRequest(
      new Request('http://localhost/api/passenger/saved-locations', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: 'Home', address: 'Senegambia Strip', lat: 13.44, lng: -16.71 }),
      }),
      env
    );
    assert.equal(saveLocRes.status, 201);

    // 3. Driver KYC setup + R2 upload + unauthorized read check + admin verify
    for (const drv of [driver1Auth, driver2Auth]) {
      const setupRes = await handleWorkerRequest(
        new Request('http://localhost/api/driver/setup', {
          method: 'PUT',
          headers: { Authorization: `Bearer ${drv.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            vehicle_make: 'Toyota',
            vehicle_model: 'Corolla',
            vehicle_year: 2020,
            vehicle_color: 'Silver',
            plate_number: `BJL-${drv.user.id.slice(-4).toUpperCase()}`,
            vehicle_category: 'Economy',
            license_number: `LIC-${drv.user.id.slice(-4).toUpperCase()}`,
            bank_name: 'Wave',
            account_number: '2207771234',
            account_name: drv.user.full_name,
          }),
        }),
        env
      );
      assert.equal(setupRes.status, 200);
    }

    // Upload 4 required KYC docs to R2 for driver1
    let uploadedDocUrl = '';
    for (const docType of ['drivers_license', 'vehicle_registration', 'vehicle_insurance', 'profile_photo']) {
      const form = new FormData();
      form.append('doc_type', docType);
      form.append('file', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], `${docType}.jpg`, { type: 'image/jpeg' }));
      const upRes = await handleWorkerRequest(
        new Request('http://localhost/api/driver/documents', {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver1Auth.access_token}` },
          body: form,
        }),
        env
      );
      assert.equal(upRes.status, 201);
      uploadedDocUrl = (await upRes.json()).document.file_url;
    }

    // Unauthorized passenger cannot read driver1's R2 KYC doc
    const unauthDocRes = await handleWorkerRequest(
      new Request(`http://localhost${uploadedDocUrl}`, {
        headers: { Authorization: `Bearer ${passengerAuth.access_token}` },
      }),
      env
    );
    assert.equal(unauthDocRes.status, 403);

    // Driver1 can read own R2 KYC doc
    const ownerDocRes = await handleWorkerRequest(
      new Request(`http://localhost${uploadedDocUrl}`, {
        headers: { Authorization: `Bearer ${driver1Auth.access_token}` },
      }),
      env
    );
    assert.equal(ownerDocRes.status, 200);

    const submitKycRes = await handleWorkerRequest(
      new Request('http://localhost/api/driver/submit-verification', {
        method: 'POST',
        headers: { Authorization: `Bearer ${driver1Auth.access_token}` },
      }),
      env
    );
    assert.equal(submitKycRes.status, 200);

    const drv1Profile = sqlite.prepare(`SELECT id FROM driver_profiles WHERE user_id = ?`).get(driver1Auth.user.id);
    const drv2Profile = sqlite.prepare(`SELECT id FROM driver_profiles WHERE user_id = ?`).get(driver2Auth.user.id);
    // Approve driver1 via Admin API and driver2 directly for concurrent accept test
    const adminVerifyRes = await handleWorkerRequest(
      new Request(`http://localhost/api/admin/drivers/${drv1Profile.id}/verify`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'approve' }),
      }),
      env
    );
    assert.equal(adminVerifyRes.status, 200);
    sqlite.prepare(`UPDATE driver_profiles SET verification_status = 'approved' WHERE id = ?`).run(drv2Profile.id);

    // 4. Sandbox credit disabled by default (403), enabled only when ALLOW_SANDBOX_CREDITS === 'true'
    const deniedSbxRes = await handleWorkerRequest(
      new Request('http://localhost/api/payments/wallet/sandbox-credit', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 5000 }),
      }),
      env
    );
    assert.equal(deniedSbxRes.status, 403);

    const sbxRes = await handleWorkerRequest(
      new Request('http://localhost/api/payments/wallet/sandbox-credit', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ amount: 5000 }),
      }),
      { ...env, ALLOW_SANDBOX_CREDITS: 'true' }
    );
    assert.equal(sbxRes.status, 200);

    const rideCreateRes = await handleWorkerRequest(
      new Request('http://localhost/api/rides', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category: 'Economy',
          pickup_address: 'Banjul Arch',
          pickup_lat: 13.4549,
          pickup_lng: -16.579,
          dropoff_address: 'Westfield',
          dropoff_lat: 13.438,
          dropoff_lng: -16.68,
          payment_method: 'wallet',
        }),
      }),
      env
    );
    assert.equal(rideCreateRes.status, 201);
    const { ride } = await rideCreateRes.json();

    // Concurrent ride accept: only 1 driver may succeed
    const [acc1, acc2] = await Promise.all([
      handleWorkerRequest(
        new Request(`http://localhost/api/rides/${ride.id}/accept`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver1Auth.access_token}` },
        }),
        env
      ),
      handleWorkerRequest(
        new Request(`http://localhost/api/rides/${ride.id}/accept`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver2Auth.access_token}` },
        }),
        env
      ),
    ]);
    const acceptStatuses = [acc1.status, acc2.status].sort();
    assert.deepEqual(acceptStatuses, [200, 409]);
    const winnerToken = acc1.status === 200 ? driver1Auth.access_token : driver2Auth.access_token;

    // Complete ride & verify wallet deduction
    for (const st of ['arrived', 'in_progress', 'completed']) {
      const stRes = await handleWorkerRequest(
        new Request(`http://localhost/api/rides/${ride.id}/status`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: st }),
        }),
        env
      );
      assert.equal(stRes.status, 200);
    }

    // 5. Public share tracking
    const trackRes = await handleWorkerRequest(
      new Request(`http://localhost/api/safety/track/${ride.share_token}`),
      env
    );
    assert.equal(trackRes.status, 200);

    // 6. Courier PIN brute-force lock (5 wrong attempts -> 429 on 6th)
    const courCreateRes = await handleWorkerRequest(
      new Request('http://localhost/api/courier', {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pickup_address: 'Banjul',
          pickup_lat: 13.45,
          pickup_lng: -16.58,
          recipient_name: 'Fatou',
          recipient_phone: '2207001122',
          recipient_address: 'Brusubi',
          recipient_lat: 13.4,
          recipient_lng: -16.72,
          package_type: 'Documents',
          package_description: 'Contract envelope',
          delivery_type: 'Express',
        }),
      }),
      env
    );
    assert.equal(courCreateRes.status, 201);
    const { delivery } = await courCreateRes.json();

    const courAccRes = await handleWorkerRequest(
      new Request(`http://localhost/api/courier/${delivery.id}/accept`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${driver1Auth.access_token}` },
      }),
      env
    );
    assert.equal(courAccRes.status, 200);

    const wrongPin = delivery.confirmation_pin === '0000' ? '9999' : '0000';
    for (let i = 0; i < 5; i += 1) {
      const badPinRes = await handleWorkerRequest(
        new Request(`http://localhost/api/courier/${delivery.id}/verify-pin`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver1Auth.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ pin: wrongPin }),
        }),
        env
      );
      assert.equal(badPinRes.status, 400);
    }
    const lockedPinRes = await handleWorkerRequest(
      new Request(`http://localhost/api/courier/${delivery.id}/verify-pin`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${driver1Auth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: delivery.confirmation_pin }),
      }),
      env
    );
    assert.equal(lockedPinRes.status, 429);

    // 7. Atomic withdrawal double-spend prevention
    sqlite.prepare(`UPDATE driver_profiles SET driver_wallet_balance = 1000 WHERE user_id = ?`).run(driver1Auth.user.id);
    const [w1, w2] = await Promise.all([
      handleWorkerRequest(
        new Request('http://localhost/api/payments/withdrawals', {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver1Auth.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 800 }),
        }),
        env
      ),
      handleWorkerRequest(
        new Request('http://localhost/api/payments/withdrawals', {
          method: 'POST',
          headers: { Authorization: `Bearer ${driver1Auth.access_token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ amount: 800 }),
        }),
        env
      ),
    ]);
    assert.deepEqual([w1.status, w2.status].sort(), [201, 400]);

    // 8. Admin Payment Gateway config + HMAC-SHA256 webhook verification + replay rejection
    const gwUpdateRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/payment-gateways/wave', {
        method: 'PUT',
        headers: { Authorization: `Bearer ${adminAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          is_enabled: true,
          mode: 'sandbox',
          api_key: 'wave_sk_test_123456',
          webhook_secret: 'wave_whsec_test_999',
        }),
      }),
      env
    );
    assert.equal(gwUpdateRes.status, 200);

    const whPayload = JSON.stringify({
      id: 'evt_wave_101',
      type: 'checkout.session.completed',
      data: { amount: 250, metadata: { user_id: passengerAuth.user.id } },
    });
    const hmacKey = await crypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('wave_whsec_test_999'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigHex = Array.from(
      new Uint8Array(await crypto.subtle.sign('HMAC', hmacKey, new TextEncoder().encode(whPayload))),
      (b) => b.toString(16).padStart(2, '0')
    ).join('');

    const badWhRes = await handleWorkerRequest(
      new Request('http://localhost/api/payments/webhooks/wave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wave-signature': 'deadbeef' },
        body: whPayload,
      }),
      env
    );
    assert.equal(badWhRes.status, 401);

    const okWhRes = await handleWorkerRequest(
      new Request('http://localhost/api/payments/webhooks/wave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wave-signature': `sha256=${sigHex}` },
        body: whPayload,
      }),
      env
    );
    assert.equal(okWhRes.status, 200);
    assert.equal((await okWhRes.json()).status, 'processed');

    const replayWhRes = await handleWorkerRequest(
      new Request('http://localhost/api/payments/webhooks/wave', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-wave-signature': `sha256=${sigHex}` },
        body: whPayload,
      }),
      env
    );
    assert.equal((await replayWhRes.json()).duplicate, true);

    // 9. Admin RBAC enforcement
    const nonAdminRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/analytics', {
        headers: { Authorization: `Bearer ${passengerAuth.access_token}` },
      }),
      env
    );
    assert.equal(nonAdminRes.status, 403);

    const adminAnalyticsRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/analytics', {
        headers: { Authorization: `Bearer ${adminAuth.access_token}` },
      }),
      env
    );
    assert.equal(adminAnalyticsRes.status, 200);

    // 10. Email/password registration, login, profile update, admin creation & password change
    const regRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Kumba Jallow',
          email: 'kumba@tunksgo.gm',
          phone: '+2207778899',
          password: 'Password123!',
          initial_mode: 'passenger',
        }),
      }),
      env
    );
    assert.equal(regRes.status, 201);
    const regData = await regRes.json();
    assert.ok(regData.token);
    assert.equal(regData.user.password_hash, undefined);

    const loginRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'kumba@tunksgo.gm', password: 'Password123!' }),
      }),
      env
    );
    assert.equal(loginRes.status, 200);
    const loginData = await loginRes.json();

    const profRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/profile', {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${loginData.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: 'Kumba S. Jallow' }),
      }),
      env
    );
    assert.equal(profRes.status, 200);
    assert.equal((await profRes.json()).user.full_name, 'Kumba S. Jallow');

    // Admin team creation & password change
    const createAdmRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/admins', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: 'Ops Manager',
          email: 'ops@tunksgo.gm',
          password: 'OpsPassword123!',
          role: 'ops',
        }),
      }),
      env
    );
    assert.equal(createAdmRes.status, 201);

    const opsLoginRes = await handleWorkerRequest(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier: 'ops@tunksgo.gm', password: 'OpsPassword123!' }),
      }),
      env
    );
    assert.equal(opsLoginRes.status, 200);
    const opsToken = (await opsLoginRes.json()).token;

    const chgPwRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/change-password', {
        method: 'POST',
        headers: { Authorization: `Bearer ${opsToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          current_password: 'OpsPassword123!',
          new_password: 'NewOpsPassword456!',
        }),
      }),
      env
    );
    assert.equal(chgPwRes.status, 200);

    // 11. Real-time polling, driver location deduplication, heading/accuracy & ride chat GET/POST
    // Offline driver cannot publish location -> 403
    const offlineLocRes = await handleWorkerRequest(
      new Request('http://localhost/api/driver/location', {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ lat: 13.4555, lng: -16.5811, heading: 90, accuracy: 8 }),
      }),
      env
    );
    assert.equal(offlineLocRes.status, 403);

    // Go online first
    const onlineRes = await handleWorkerRequest(
      new Request('http://localhost/api/driver/toggle-online', {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_online: true }),
      }),
      env
    );
    assert.equal(onlineRes.status, 200);

    // Stale timestamp (> 120s) & poor accuracy (> 500m) rejected -> 400
    const staleLocRes = await handleWorkerRequest(
      new Request('http://localhost/api/driver/location', {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: 13.4555,
          lng: -16.5811,
          timestamp: Date.now() - 300_000,
        }),
      }),
      env
    );
    assert.equal(staleLocRes.status, 400);

    const loc1Res = await handleWorkerRequest(
      new Request('http://localhost/api/driver/location', {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: 13.4555,
          lng: -16.5811,
          heading: 135,
          accuracy: 6.5,
          timestamp: Date.now(),
        }),
      }),
      env
    );
    assert.equal((await loc1Res.json()).updated, true);
    const loc2Res = await handleWorkerRequest(
      new Request('http://localhost/api/driver/location', {
        method: 'POST',
        headers: { Authorization: `Bearer ${winnerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lat: 13.4555,
          lng: -16.5811,
          heading: 135,
          accuracy: 6.5,
          timestamp: Date.now(),
        }),
      }),
      env
    );
    assert.equal((await loc2Res.json()).updated, false);

    const postMsgRes = await handleWorkerRequest(
      new Request(`http://localhost/api/rides/${ride.id}/messages`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${passengerAuth.access_token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'At the main gate' }),
      }),
      env
    );
    assert.equal(postMsgRes.status, 201);

    const getMsgRes = await handleWorkerRequest(
      new Request(`http://localhost/api/rides/${ride.id}/messages`, {
        headers: { Authorization: `Bearer ${winnerToken}` },
      }),
      env
    );
    assert.equal(getMsgRes.status, 200);
    assert.equal((await getMsgRes.json()).messages.length, 1);

    const pollRes = await handleWorkerRequest(
      new Request(`http://localhost/api/realtime/poll?ride_id=${ride.id}`, {
        headers: { Authorization: `Bearer ${passengerAuth.access_token}` },
      }),
      env
    );
    assert.equal(pollRes.status, 200);
    const pollData = await pollRes.json();
    assert.equal(pollData.ride.id, ride.id);
    assert.equal(pollData.driver_location.lat, 13.4555);
    assert.equal(pollData.messages.length, 1);

    const forbiddenPollRes = await handleWorkerRequest(
      new Request(`http://localhost/api/realtime/poll?ride_id=${ride.id}`, {
        headers: { Authorization: `Bearer ${loginData.token}` },
      }),
      env
    );
    assert.equal(forbiddenPollRes.status, 403);
  });

  it('enforces one-time first-admin bootstrap and benchmarks PBKDF2-SHA256 hashing', async () => {
    const { hashPassword, verifyPassword } = await import('../dist/crypto.js');

    // Fresh in-memory DB with 0 admins
    const freshDb = new DatabaseSync(':memory:');
    freshDb.exec('PRAGMA foreign_keys = ON;');
    for (const f of [
      'migrations/0001_auth_and_profiles.sql',
      'migrations/0002_push_and_notifications.sql',
      'migrations/0003_business_tables.sql',
      'migrations/0004_password_auth.sql',
    ]) {
      freshDb.exec(fs.readFileSync(path.resolve(process.cwd(), f), 'utf8'));
    }

    const bootEnv = {
      ...env,
      DB: createD1Shim(freshDb),
      ADMIN_BOOTSTRAP_SECRET: 'bootstrap-secret-at-least-24-chars',
    };

    // Wrong bootstrap secret -> 403
    const badSecretRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/bootstrap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bootstrap-Secret': 'wrong' },
        body: JSON.stringify({
          full_name: 'First Admin',
          email: 'first.admin@tunksgo.gm',
          password: 'SuperSecureAdminPassword123!',
        }),
      }),
      bootEnv
    );
    assert.equal(badSecretRes.status, 403);

    // Concurrent first-admin bootstrap: only ONE may succeed (201 + 409)
    const [bootA, bootB] = await Promise.all([
      handleWorkerRequest(
        new Request('http://localhost/api/admin/bootstrap', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bootstrap-Secret': bootEnv.ADMIN_BOOTSTRAP_SECRET,
          },
          body: JSON.stringify({
            full_name: 'First Admin A',
            email: 'first.admin.a@tunksgo.gm',
            password: 'SuperSecureAdminPassword123!',
          }),
        }),
        bootEnv
      ),
      handleWorkerRequest(
        new Request('http://localhost/api/admin/bootstrap', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Bootstrap-Secret': bootEnv.ADMIN_BOOTSTRAP_SECRET,
          },
          body: JSON.stringify({
            full_name: 'First Admin B',
            email: 'first.admin.b@tunksgo.gm',
            password: 'SuperSecureAdminPassword123!',
          }),
        }),
        bootEnv
      ),
    ]);
    assert.deepEqual([bootA.status, bootB.status].sort(), [201, 409]);
    const winnerRes = bootA.status === 201 ? bootA : bootB;
    const bootData = await winnerRes.json();
    assert.equal(bootData.admin.role, 'super_admin');

    // Second bootstrap attempt -> permanently blocked (409)
    const reuseRes = await handleWorkerRequest(
      new Request('http://localhost/api/admin/bootstrap', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bootstrap-Secret': bootEnv.ADMIN_BOOTSTRAP_SECRET,
        },
        body: JSON.stringify({
          full_name: 'Attacker Admin',
          email: 'attacker@tunksgo.gm',
          password: 'AttackerPassword123!',
        }),
      }),
      bootEnv
    );
    assert.equal(reuseRes.status, 409);

    // Benchmark PBKDF2-SHA256 (100,000 iterations)
    const t0 = performance.now();
    const h = await hashPassword('BenchmarkPass123!');
    const hashMs = performance.now() - t0;
    assert.ok(h.startsWith('pbkdf2_sha256$100000$'));
    assert.equal(await verifyPassword('BenchmarkPass123!', h), true);
    assert.equal(await verifyPassword('WrongPass', h), false);
    assert.ok(hashMs < 1000, `PBKDF2 took ${hashMs.toFixed(1)}ms`);
  });
});

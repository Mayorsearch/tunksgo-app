// Native Android Google Sign-In: Worker /api/auth/google (id_token path) behavior
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const { handleWorkerRequest } = await import('../dist/index.js');
const { hashPassword } = await import('../dist/crypto.js');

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
          return { results: stmt.all(...boundArgs), success: true };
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
    objOrBytes instanceof Uint8Array ? objOrBytes : new TextEncoder().encode(JSON.stringify(objOrBytes));
  return Buffer.from(bytes).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const WEB_CLIENT_ID = 'native-test-web-client.apps.googleusercontent.com';
const ANDROID_CLIENT_ID = 'native-test-android-client.apps.googleusercontent.com';

describe('Native Android Google Sign-In (ID token) via /api/auth/google', () => {
  let sqlite;
  let env;
  let rsaPair;
  let jwkPublic;
  let ipCounter = 0;

  before(async () => {
    sqlite = new DatabaseSync(':memory:');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    for (const m of [
      '0001_auth_and_profiles.sql',
      '0002_push_and_notifications.sql',
      '0003_business_tables.sql',
      '0004_password_auth.sql',
      '0005_driver_location_meta.sql',
    ]) {
      sqlite.exec(fs.readFileSync(path.resolve(process.cwd(), 'migrations', m), 'utf8'));
    }
    rsaPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    jwkPublic = await crypto.subtle.exportKey('jwk', rsaPair.publicKey);
    jwkPublic.kid = 'native-kid-1';

    env = {
      DB: createD1Shim(sqlite),
      APP_NAME: 'TunksGo',
      DEFAULT_COUNTRY: 'GM',
      DEFAULT_CURRENCY: 'GMD',
      ACCESS_TOKEN_TTL_SECONDS: '900',
      REFRESH_TOKEN_TTL_DAYS: '30',
      DAILY_WORKER_REQ_ALLOWANCE: '100000',
      DAILY_D1_READ_ALLOWANCE: '5000000',
      DAILY_D1_WRITE_ALLOWANCE: '100000',
      GOOGLE_CLIENT_ID: WEB_CLIENT_ID,
      JWT_SECRET: 'native-google-test-jwt-secret-1234567890',
      REFRESH_PEPPER: 'native-google-test-refresh-pepper-1234567890',
    };
  });

  after(() => sqlite.close());

  async function signIdToken(claims, { kid = 'native-kid-1', privateKey } = {}) {
    const header = b64u({ alg: 'RS256', kid, typ: 'JWT' });
    const payload = b64u(claims);
    const sig = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      privateKey || rsaPair.privateKey,
      new TextEncoder().encode(`${header}.${payload}`)
    );
    return `${header}.${payload}.${b64u(new Uint8Array(sig))}`;
  }

  // Native Android ID token shape: aud = Web client ID, azp = Android client ID
  function nativeClaims(overrides = {}) {
    return {
      iss: 'https://accounts.google.com',
      aud: WEB_CLIENT_ID,
      azp: ANDROID_CLIENT_ID,
      sub: 'native_sub_default',
      email: 'native.user@gmail.com',
      email_verified: true,
      name: 'Native User',
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 600,
      ...overrides,
    };
  }

  function postGoogle(body) {
    ipCounter += 1;
    return handleWorkerRequest(
      new Request('http://localhost/api/auth/google', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': `10.77.0.${ipCounter}` },
        body: JSON.stringify(body),
      }),
      env,
      { jwksOverride: [jwkPublic] }
    );
  }

  it('creates a new customer from a native Android ID token and returns a session', async () => {
    const idToken = await signIdToken(nativeClaims({ sub: 'native_new_1', email: 'New.Customer@Gmail.com' }));
    const res = await postGoogle({ id_token: idToken, initial_mode: 'passenger', platform: 'android' });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(data.access_token);
    assert.ok(data.refresh_token);
    assert.equal(data.token, data.access_token);
    assert.equal(data.user.email, 'new.customer@gmail.com');
    assert.equal(data.user.email_verified, true);
    assert.equal(data.user.active_mode, 'passenger');
    assert.equal(data.user.password_hash, undefined, 'password_hash must never be returned');
    assert.equal(data.profile.driver_verification_status, 'not_submitted');

    const links = sqlite
      .prepare(`SELECT COUNT(*) AS c FROM oauth_accounts WHERE provider='google' AND provider_account_id=?`)
      .get('native_new_1');
    assert.equal(links.c, 1);
  });

  it('logs an existing Google-linked customer into the SAME account (no duplicate)', async () => {
    const first = await (await postGoogle({ id_token: await signIdToken(nativeClaims({ sub: 'native_repeat', email: 'repeat@gmail.com' })) })).json();
    // Second sign-in: client-supplied name/email in body must be ignored
    const res = await postGoogle({
      id_token: await signIdToken(nativeClaims({ sub: 'native_repeat', email: 'repeat@gmail.com', name: 'Changed' })),
      email: 'attacker@evil.test',
      full_name: 'Attacker',
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.user.id, first.user.id);
    assert.equal(data.user.email, 'repeat@gmail.com');
    assert.equal(sqlite.prepare(`SELECT COUNT(*) AS c FROM users WHERE email=?`).get('repeat@gmail.com').c, 1);
    assert.equal(sqlite.prepare(`SELECT COUNT(*) AS c FROM users WHERE email=?`).get('attacker@evil.test').c, 0);
  });

  it('links an existing verified-email TunksGo account instead of creating a duplicate', async () => {
    sqlite
      .prepare(
        `INSERT INTO users (id, email, email_verified, full_name, phone, password_hash, status, active_mode)
         VALUES ('usr_existing_verified', 'existing.verified@gmail.com', 1, 'Existing Verified', '+2207000001', ?, 'active', 'driver')`
      )
      .run(await hashPassword('KeepThisPassword1'));
    sqlite.prepare(`INSERT INTO user_profiles (user_id) VALUES ('usr_existing_verified')`).run();

    const res = await postGoogle({
      id_token: await signIdToken(nativeClaims({ sub: 'native_existing_verified', email: 'existing.verified@gmail.com' })),
      initial_mode: 'passenger',
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.user.id, 'usr_existing_verified');
    assert.equal(data.user.active_mode, 'driver', 'existing mode must be preserved');
    const row = sqlite.prepare(`SELECT password_hash FROM users WHERE id='usr_existing_verified'`).get();
    assert.ok(row.password_hash, 'verified account keeps its password');
    assert.equal(sqlite.prepare(`SELECT COUNT(*) AS c FROM users WHERE email=?`).get('existing.verified@gmail.com').c, 1);
  });

  it('defends against account pre-hijacking when linking an unverified email/password account', async () => {
    sqlite
      .prepare(
        `INSERT INTO users (id, email, email_verified, full_name, phone, password_hash, status, active_mode)
         VALUES ('usr_prehijack', 'victim@gmail.com', 0, 'Squatter', '+2207000002', ?, 'active', 'passenger')`
      )
      .run(await hashPassword('AttackerKnowsThis1'));
    sqlite
      .prepare(
        `INSERT INTO sessions (id, user_id, refresh_token_hash, expires_at)
         VALUES ('ses_squatter', 'usr_prehijack', 'squatter-hash', datetime('now', '+1 day'))`
      )
      .run();

    const res = await postGoogle({
      id_token: await signIdToken(nativeClaims({ sub: 'native_victim', email: 'victim@gmail.com' })),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.user.id, 'usr_prehijack');
    const row = sqlite.prepare(`SELECT email_verified, password_hash FROM users WHERE id='usr_prehijack'`).get();
    assert.equal(row.email_verified, 1);
    assert.equal(row.password_hash, null, 'unproven password must be removed');
    const ses = sqlite.prepare(`SELECT revoked_at FROM sessions WHERE id='ses_squatter'`).get();
    assert.ok(ses.revoked_at, 'pre-existing sessions must be revoked');

    // Squatter password no longer works
    const login = await handleWorkerRequest(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.78.0.1' },
        body: JSON.stringify({ identifier: 'victim@gmail.com', password: 'AttackerKnowsThis1' }),
      }),
      env
    );
    assert.equal(login.status, 401);
  });

  it('rejects unverified Google emails', async () => {
    const res = await postGoogle({
      id_token: await signIdToken(nativeClaims({ sub: 'native_unverified', email: 'unverified@gmail.com', email_verified: false })),
    });
    assert.equal(res.status, 401);
    const data = await res.json();
    assert.equal(data.code, 'GOOGLE_EMAIL_UNVERIFIED');
    assert.equal(sqlite.prepare(`SELECT COUNT(*) AS c FROM users WHERE email=?`).get('unverified@gmail.com').c, 0);
  });

  it('rejects invalid tokens: Android-client audience, bad issuer, bad signature, expired, malformed, missing', async () => {
    const otherPair = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
      true,
      ['sign', 'verify']
    );
    const cases = [
      await signIdToken(nativeClaims({ sub: 'bad_aud', aud: ANDROID_CLIENT_ID })),
      await signIdToken(nativeClaims({ sub: 'bad_iss', iss: 'https://evil.example.com' })),
      await signIdToken(nativeClaims({ sub: 'bad_sig' }), { privateKey: otherPair.privateKey }),
      await signIdToken(nativeClaims({ sub: 'expired', exp: Math.floor(Date.now() / 1000) - 5 })),
      await signIdToken(nativeClaims({ sub: 'unknown_kid' }), { kid: 'unknown-kid' }),
      'not.a.jwt',
      'garbage',
    ];
    for (const token of cases) {
      const res = await postGoogle({ id_token: token });
      assert.equal(res.status, 401, `token should be rejected: ${token.slice(0, 20)}`);
      const data = await res.json();
      assert.equal(data.code, 'GOOGLE_TOKEN_INVALID');
    }
    const missing = await postGoogle({ initial_mode: 'passenger' });
    assert.equal(missing.status, 400);
    for (const sub of ['bad_aud', 'bad_iss', 'bad_sig', 'expired', 'unknown_kid']) {
      assert.equal(
        sqlite.prepare(`SELECT COUNT(*) AS c FROM oauth_accounts WHERE provider_account_id=?`).get(sub).c,
        0
      );
    }
  });

  it('concurrent first sign-ins for the same Google account create exactly ONE user and link', async () => {
    const claims = nativeClaims({ sub: 'native_race', email: 'race@gmail.com' });
    const results = await Promise.all(
      Array.from({ length: 5 }, async () => postGoogle({ id_token: await signIdToken(claims) }))
    );
    const bodies = await Promise.all(results.map((r) => r.json()));
    for (const r of results) assert.equal(r.status, 200);
    const ids = new Set(bodies.map((b) => b.user.id));
    assert.equal(ids.size, 1);
    assert.equal(sqlite.prepare(`SELECT COUNT(*) AS c FROM users WHERE email=?`).get('race@gmail.com').c, 1);
    assert.equal(
      sqlite.prepare(`SELECT COUNT(*) AS c FROM oauth_accounts WHERE provider_account_id=?`).get('native_race').c,
      1
    );
  });

  it('issued refresh token rotates normally after native Google sign-in', async () => {
    const data = await (await postGoogle({ id_token: await signIdToken(nativeClaims({ sub: 'native_refresh', email: 'refresh@gmail.com' })) })).json();
    const r1 = await handleWorkerRequest(
      new Request('http://localhost/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.79.0.1' },
        body: JSON.stringify({ refresh_token: data.refresh_token }),
      }),
      env
    );
    assert.equal(r1.status, 200);
    const r2 = await handleWorkerRequest(
      new Request('http://localhost/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '10.79.0.1' },
        body: JSON.stringify({ refresh_token: data.refresh_token }),
      }),
      env
    );
    assert.equal(r2.status, 401, 'reused refresh token must be rejected');
  });
});


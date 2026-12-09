export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  email_verified: boolean;
  name: string;
  picture: string | null;
}

const enc = new TextEncoder();
const dec = new TextDecoder();

function base64UrlEncode(data: Uint8Array): string {
  let str = '';
  for (let i = 0; i < data.length; i++) str += String.fromCharCode(data[i]);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(b64u: string): Uint8Array {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64u.length / 4) * 4, '=');
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function randomId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

export function generateOpaqueToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return base64UrlEncode(bytes);
}

export async function hashRefreshToken(token: string, pepper: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(pepper),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(token));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function signAccessJwt(
  payload: Record<string, unknown>,
  secret: string,
  ttlSeconds = 900
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const fullPayload = { ...payload, iat: now, exp: now + ttlSeconds };
  const headerB64 = base64UrlEncode(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payloadB64 = base64UrlEncode(enc.encode(JSON.stringify(fullPayload)));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(signingInput));
  return `${signingInput}.${base64UrlEncode(new Uint8Array(sig))}`;
}

export async function verifyAccessJwt(
  token: string,
  secret: string
): Promise<Record<string, unknown> | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(dec.decode(base64UrlDecode(headerB64)));
    if (header.alg !== 'HS256') return null;

    const key = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );
    const ok = await crypto.subtle.verify(
      'HMAC',
      key,
      base64UrlDecode(sigB64),
      enc.encode(`${headerB64}.${payloadB64}`)
    );
    if (!ok) return null;

    const payload = JSON.parse(dec.decode(base64UrlDecode(payloadB64)));
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

// Cached Google JWKS keys in Worker isolate memory
let cachedJwks: { keys: JsonWebKey[]; expiresAt: number } | null = null;

async function getGoogleJwks(
  forceRefresh = false,
  fetchFn: typeof fetch = fetch
): Promise<JsonWebKey[]> {
  if (!forceRefresh && cachedJwks && Date.now() < cachedJwks.expiresAt) {
    return cachedJwks.keys;
  }
  const res = await fetchFn('https://www.googleapis.com/oauth2/v3/certs');
  if (!res.ok) throw new Error('Unable to fetch Google OAuth certificates');
  const data = (await res.json()) as { keys: JsonWebKey[] };
  cachedJwks = { keys: data.keys || [], expiresAt: Date.now() + 3600_000 };
  return cachedJwks.keys;
}

export function clearJwksCacheForTest() {
  cachedJwks = null;
}

export async function verifyGoogleIdToken(
  idToken: string,
  expectedAudience: string,
  jwksOverride?: JsonWebKey[],
  jwksFetchFn?: typeof fetch
): Promise<VerifiedGoogleIdentity> {
  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed Google ID token');
  const [headerB64, payloadB64, sigB64] = parts;

  const header = JSON.parse(dec.decode(base64UrlDecode(headerB64)));
  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Google ID token algorithm');
  }

  let keys = jwksOverride || (await getGoogleJwks(false, jwksFetchFn));
  let jwk = keys.find((k: any) => k.kid === header.kid);
  if (!jwk && !jwksOverride) {
    // Unknown kid: force-refresh Google JWKS once to handle key rotation
    keys = await getGoogleJwks(true, jwksFetchFn);
    jwk = keys.find((k: any) => k.kid === header.kid);
  }
  if (!jwk) throw new Error('Google signing key not found');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify']
  );

  const validSig = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    base64UrlDecode(sigB64),
    enc.encode(`${headerB64}.${payloadB64}`)
  );
  if (!validSig) throw new Error('Invalid Google ID token signature');

  const claims = JSON.parse(dec.decode(base64UrlDecode(payloadB64)));
  const now = Math.floor(Date.now() / 1000);

  if (!['https://accounts.google.com', 'accounts.google.com'].includes(claims.iss)) {
    throw new Error('Invalid Google token issuer');
  }
  if (claims.aud !== expectedAudience) {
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
    email_verified: true,
    name: String(claims.name || claims.email.split('@')[0]),
    picture: claims.picture ? String(claims.picture) : null,
  };
}

export async function exchangeGoogleAuthCode(params: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string;
  clientType?: 'native' | 'web';
}): Promise<string> {
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    code_verifier: params.codeVerifier,
    redirect_uri: params.redirectUri,
    client_id: params.clientId,
  });
  // Native PKCE clients must not send a client_secret; web confidential clients include it
  if (params.clientType !== 'native' && params.clientSecret) {
    body.set('client_secret', params.clientSecret);
  }

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const data = (await res.json()) as { id_token?: string; error?: string; error_description?: string };
  if (!res.ok || !data.id_token) {
    throw new Error(data.error_description || data.error || 'Google OAuth code exchange failed');
  }
  return data.id_token;
}

// Cloudflare Workers Web Crypto caps PBKDF2 at 100,000 iterations (whereas OWASP 2023+
// recommends 600,000 on Node/native servers). Using the platform maximum (100,000) with
// a versioned hash format (`pbkdf2_sha256$<iterations>$<salt>$<hash>`) ensures forward
// compatibility without locking out existing users, paired with login rate limiting.
const PBKDF2_ITERATIONS = 100000;

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return `pbkdf2_sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(derived))}`;
}

export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean> {
  if (!stored || !stored.startsWith('pbkdf2_sha256$')) return false;
  const parts = stored.split('$');
  if (parts.length !== 4) return false;
  const iterations = Number(parts[1]);
  const saltHex = parts[2];
  const expectedHex = parts[3];
  if (!Number.isInteger(iterations) || iterations < 1000 || !saltHex || !expectedHex) return false;

  const salt = hexToBytes(saltHex);
  const keyMaterial = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derived = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  const actualHex = bytesToHex(new Uint8Array(derived));
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}


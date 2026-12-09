import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const WEB = '748141327400-webclientabc123.apps.googleusercontent.com';
const ANDROID = '748141327400-ce0no2k149euo731ctcmj3f2rgfrempp.apps.googleusercontent.com';

describe('Native Google Sign-In client handling', () => {
  it('treats a closed account chooser as cancellation (no error shown)', async () => {
    const { mapGoogleSignInResponse, mapGoogleSignInError } = await import('../dist-test/googleSignInCore.js');
    assert.deepEqual(mapGoogleSignInResponse({ type: 'cancelled', data: null }), { status: 'cancelled' });
    assert.deepEqual(mapGoogleSignInResponse(null), { status: 'cancelled' });
    assert.deepEqual(mapGoogleSignInError({ code: '12501', message: 'cancelled' }), { status: 'cancelled' });
  });

  it('returns the ID token only for a well-formed success response', async () => {
    const { mapGoogleSignInResponse } = await import('../dist-test/googleSignInCore.js');
    assert.deepEqual(mapGoogleSignInResponse({ type: 'success', data: { idToken: 'a.b.c', user: {} } }), {
      status: 'success',
      idToken: 'a.b.c',
    });
    const missing = mapGoogleSignInResponse({ type: 'success', data: { idToken: null } });
    assert.equal(missing.status, 'error');
    assert.equal(missing.retryable, false);
  });

  it('maps native errors to retryable / non-retryable messages', async () => {
    const { mapGoogleSignInError } = await import('../dist-test/googleSignInCore.js');
    assert.equal(mapGoogleSignInError({ code: '7' }).retryable, true); // network
    assert.equal(mapGoogleSignInError({ code: 'ASYNC_OP_IN_PROGRESS' }).retryable, true);
    assert.equal(mapGoogleSignInError({ code: 'PLAY_SERVICES_NOT_AVAILABLE' }).retryable, false);
    const dev = mapGoogleSignInError({ code: '10' });
    assert.equal(dev.status, 'error');
    assert.match(dev.message, /SHA-1/);
    assert.equal(mapGoogleSignInError(new Error('boom')).status, 'error');
  });

  it('requires a Web client ID and rejects using the Android client ID as audience', async () => {
    const { validateGoogleNativeConfig } = await import('../dist-test/googleSignInCore.js');
    assert.match(validateGoogleNativeConfig('', ANDROID), /missing/);
    assert.match(validateGoogleNativeConfig('not-a-client-id', ANDROID), /invalid/);
    assert.match(validateGoogleNativeConfig(ANDROID, ANDROID), /must not be the Android client ID/);
    assert.equal(validateGoogleNativeConfig(WEB, ANDROID), null);
  });

  it('maps Worker failures without exposing server internals', async () => {
    const { mapWorkerGoogleAuthError } = await import('../dist-test/googleSignInCore.js');
    assert.match(mapWorkerGoogleAuthError(401, { code: 'GOOGLE_EMAIL_UNVERIFIED' }), /not verified/);
    assert.match(mapWorkerGoogleAuthError(401, { code: 'GOOGLE_TOKEN_INVALID', error: 'audience mismatch' }), /could not be verified/);
    assert.match(mapWorkerGoogleAuthError(429, {}), /Too many/);
    assert.match(mapWorkerGoogleAuthError(403, {}), /suspended/);
    assert.match(mapWorkerGoogleAuthError(503, {}), /temporarily unavailable/);
    assert.match(mapWorkerGoogleAuthError(404, {}), /not available on this server/);
  });
});


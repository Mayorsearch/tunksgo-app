// Pure, platform-independent helpers for Google Sign-In (unit-tested in tests/googleSignIn.test.mjs).

export type GoogleSignInOutcome =
  | { status: 'success'; idToken: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string; retryable: boolean };

// Native module status codes (@react-native-google-signin/google-signin statusCodes on Android)
export const NATIVE_STATUS = {
  SIGN_IN_CANCELLED: '12501',
  IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS',
  PLAY_SERVICES_NOT_AVAILABLE: 'PLAY_SERVICES_NOT_AVAILABLE',
  SIGN_IN_REQUIRED: '4',
  DEVELOPER_ERROR: '10',
  NETWORK_ERROR: '7',
} as const;

const GOOGLE_CLIENT_ID_RE = /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/;

/**
 * Validates native Google Sign-In configuration. The Web client ID is the ID-token audience
 * (verified by the Worker); the Android client ID is never passed to the SDK — Google matches it
 * by package name + signing SHA-1 inside the same Google Cloud project.
 */
export function validateGoogleNativeConfig(webClientId: string, androidClientId?: string): string | null {
  const web = (webClientId || '').trim();
  if (!web) {
    return 'Google Sign-In is not configured (missing EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID).';
  }
  if (!GOOGLE_CLIENT_ID_RE.test(web)) {
    return 'Google Sign-In is misconfigured (invalid Web client ID format).';
  }
  if (androidClientId && web === androidClientId.trim()) {
    return 'Google Sign-In is misconfigured: the Web client ID must not be the Android client ID.';
  }
  return null;
}

/** Maps a native sign-in result (v13+ response object) to an outcome. */
export function mapGoogleSignInResponse(response: any): GoogleSignInOutcome {
  if (!response || response.type === 'cancelled') return { status: 'cancelled' };
  if (response.type === 'success') {
    const idToken = response.data?.idToken;
    if (typeof idToken === 'string' && idToken.split('.').length === 3) {
      return { status: 'success', idToken };
    }
    return {
      status: 'error',
      message: 'Google did not return an ID token. Check the Web client ID configuration.',
      retryable: false,
    };
  }
  return { status: 'error', message: 'Unexpected Google Sign-In response.', retryable: true };
}

/** Maps a thrown native sign-in error to an outcome. */
export function mapGoogleSignInError(err: any): GoogleSignInOutcome {
  const code = err && typeof err === 'object' ? String(err.code ?? '') : '';
  switch (code) {
    case NATIVE_STATUS.SIGN_IN_CANCELLED:
      return { status: 'cancelled' };
    case NATIVE_STATUS.IN_PROGRESS:
      return { status: 'error', message: 'Google sign-in is already in progress.', retryable: true };
    case NATIVE_STATUS.PLAY_SERVICES_NOT_AVAILABLE:
      return {
        status: 'error',
        message: 'Google Play Services is unavailable or out of date on this device.',
        retryable: false,
      };
    case NATIVE_STATUS.NETWORK_ERROR:
      return { status: 'error', message: 'Network error. Check your connection and try again.', retryable: true };
    case NATIVE_STATUS.DEVELOPER_ERROR:
      return {
        status: 'error',
        message:
          'Google Sign-In configuration error (package name / SHA-1 / client ID mismatch). Please contact support.',
        retryable: false,
      };
    default:
      return { status: 'error', message: 'Google sign-in failed. Please try again.', retryable: true };
  }
}

/** Maps a Worker /api/auth/google failure to a user-facing message (never trusts server internals). */
export function mapWorkerGoogleAuthError(status: number, body: any): string {
  const code = body?.code;
  if (code === 'GOOGLE_EMAIL_UNVERIFIED') return 'Your Google email address is not verified.';
  if (status === 429) return 'Too many sign-in attempts. Please wait a minute and try again.';
  if (status === 403) return 'This account is suspended or inactive. Please contact support.';
  if (status === 503 || code === 'GOOGLE_UNAVAILABLE') {
    return 'Google verification is temporarily unavailable. Please try again.';
  }
  if (status === 401 || code === 'GOOGLE_TOKEN_INVALID') {
    return 'Google sign-in could not be verified. Please try again.';
  }
  if (status === 404) return 'Google sign-in is not available on this server.';
  return 'Google sign-in failed. Please try again.';
}


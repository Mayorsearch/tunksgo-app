// Web build: native Google Sign-In is unavailable; the web PKCE flow in googleAuth.ts is used instead.
import type { GoogleSignInOutcome } from './googleSignInCore';

export function getGoogleNativeConfigError(): string | null {
  return 'Native Google Sign-In is not available on web.';
}

export async function signInWithGoogleNative(): Promise<GoogleSignInOutcome> {
  return { status: 'error', message: 'Native Google Sign-In is not available on web.', retryable: false };
}

export async function signOutGoogleNative(): Promise<void> {}

export const isGoogleNativeSupported = false;


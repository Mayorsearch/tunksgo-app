// Native (Android/iOS) Google Sign-In. Metro resolves googleNativeSignIn.web.ts on web instead.
import { GoogleSignin } from '@react-native-google-signin/google-signin';
import {
  GoogleSignInOutcome,
  mapGoogleSignInError,
  mapGoogleSignInResponse,
  validateGoogleNativeConfig,
} from './googleSignInCore';

// Web application OAuth client ID = ID-token audience verified by the Worker (GOOGLE_CLIENT_ID).
// Public identifier, not a secret. The Android OAuth client ID is NOT passed here.
const WEB_CLIENT_ID = (
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
  process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ||
  ''
).trim();
const ANDROID_CLIENT_ID = (process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID || '').trim();

let configured = false;

export function getGoogleNativeConfigError(): string | null {
  return validateGoogleNativeConfig(WEB_CLIENT_ID, ANDROID_CLIENT_ID);
}

function ensureConfigured() {
  if (configured) return;
  GoogleSignin.configure({
    webClientId: WEB_CLIENT_ID,
    scopes: ['email', 'profile'],
    offlineAccess: false,
  });
  configured = true;
}

/**
 * Opens Google's native account chooser and returns a Google ID token.
 * Signs out of the cached Google account first so the customer always chooses an account
 * instead of silently reusing the last one.
 */
export async function signInWithGoogleNative(): Promise<GoogleSignInOutcome> {
  const configError = getGoogleNativeConfigError();
  if (configError) return { status: 'error', message: configError, retryable: false };

  try {
    ensureConfigured();
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    await GoogleSignin.signOut().catch(() => null);
    const response = await GoogleSignin.signIn();
    return mapGoogleSignInResponse(response);
  } catch (err) {
    return mapGoogleSignInError(err);
  }
}

/** Clears the cached native Google account (called on TunksGo logout). */
export async function signOutGoogleNative(): Promise<void> {
  if (!configured) return;
  await GoogleSignin.signOut().catch(() => null);
}

export const isGoogleNativeSupported = true;


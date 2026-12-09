import * as WebBrowser from 'expo-web-browser';
import * as AuthSession from 'expo-auth-session';
import { Platform } from 'react-native';

// Web-only browser PKCE flow. Android/iOS use native Google Sign-In (googleNativeSignIn.ts).
WebBrowser.maybeCompleteAuthSession();

export const WORKER_AUTH_URL =
  process.env.EXPO_PUBLIC_WORKER_URL || process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000';

// Web application OAuth client ID (public identifier; the client secret lives only in the Worker).
export const GOOGLE_CLIENT_ID =
  process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID || '';

const discovery = {
  authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token',
};

export function useGooglePkceAuth() {
  const redirectUri = AuthSession.makeRedirectUri({
    scheme: 'tunksgo',
    path: 'oauthredirect',
  });

  const [request, response, promptAsync] = AuthSession.useAuthRequest(
    {
      clientId: GOOGLE_CLIENT_ID,
      scopes: ['openid', 'profile', 'email'],
      redirectUri,
      usePKCE: true,
      responseType: AuthSession.ResponseType.Code,
      // Always show Google's account chooser instead of silently reusing the last account
      extraParams: { prompt: 'select_account' },
    },
    discovery
  );

  return {
    configured: Platform.OS === 'web' && Boolean(GOOGLE_CLIENT_ID),
    redirectUri,
    request,
    response,
    promptAsync,
  };
}

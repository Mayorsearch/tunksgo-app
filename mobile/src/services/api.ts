import AsyncStorage from '@react-native-async-storage/async-storage';

export const DEFAULT_API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://localhost:4000';
export const DEFAULT_WS_URL = process.env.EXPO_PUBLIC_WS_URL || 'ws://localhost:4000';
const SERVER_OVERRIDE_KEY = 'tunksgo_server_url_override';

let runtimeApiUrl = DEFAULT_API_URL;

export let API_URL = DEFAULT_API_URL;
export let WS_URL = DEFAULT_WS_URL;

function deriveWsUrl(httpUrl: string): string {
  if (httpUrl.startsWith('https://')) return `wss://${httpUrl.slice('https://'.length)}`;
  if (httpUrl.startsWith('http://')) return `ws://${httpUrl.slice('http://'.length)}`;
  return DEFAULT_WS_URL;
}

export function getApiUrl(): string {
  return runtimeApiUrl;
}

export function getWsUrl(): string {
  return runtimeApiUrl === DEFAULT_API_URL ? DEFAULT_WS_URL : deriveWsUrl(runtimeApiUrl);
}

export async function loadSavedServerOverride(): Promise<string | null> {
  try {
    const saved = await AsyncStorage.getItem(SERVER_OVERRIDE_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      runtimeApiUrl = saved.trim().replace(/\/+$/, '');
      API_URL = runtimeApiUrl;
      WS_URL = deriveWsUrl(runtimeApiUrl);
      return runtimeApiUrl;
    }
  } catch {}
  return null;
}

export async function setServerUrlOverride(nextUrl: string | null): Promise<string> {
  const cleaned = (nextUrl || '').trim().replace(/\/+$/, '');
  if (!cleaned) {
    await AsyncStorage.removeItem(SERVER_OVERRIDE_KEY);
    runtimeApiUrl = DEFAULT_API_URL;
    API_URL = DEFAULT_API_URL;
    WS_URL = DEFAULT_WS_URL;
    return runtimeApiUrl;
  }
  await AsyncStorage.setItem(SERVER_OVERRIDE_KEY, cleaned);
  runtimeApiUrl = cleaned;
  API_URL = runtimeApiUrl;
  WS_URL = deriveWsUrl(runtimeApiUrl);
  return runtimeApiUrl;
}

export async function api<T = any>(
  path: string,
  options: { method?: string; token?: string | null; body?: any; isFormData?: boolean } = {}
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body && !options.isFormData) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${runtimeApiUrl}${path}`, {
    method: options.method || 'GET',
    headers,
    body: options.body
      ? options.isFormData
        ? options.body
        : JSON.stringify(options.body)
      : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = data.code;
    err.status = res.status;
    throw err;
  }
  return data as T;
}

export interface PlaceSuggestion {
  place_id: string;
  display_name: string;
  lat: number;
  lng: number;
}

export async function searchPlaces(query: string): Promise<PlaceSuggestion[]> {
  if (!query || query.trim().length < 3) return [];
  try {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(
      query.trim()
    )}`;
    const res = await fetch(url, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const items = await res.json();
    return items.map((it: any) => ({
      place_id: String(it.place_id),
      display_name: it.display_name,
      lat: Number(it.lat),
      lng: Number(it.lon),
    }));
  } catch {
    return [];
  }
}


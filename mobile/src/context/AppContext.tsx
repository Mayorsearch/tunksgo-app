import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { Alert, AppState, AppStateStatus, Platform } from 'react-native';
import { api, getApiUrl, getWsUrl, loadSavedServerOverride } from '../services/api';
import { RealtimePoller } from '../services/realtimePoll';
import { startDriverGpsTracking, stopDriverGpsTracking } from '../services/driverLocationTracker';
import { deleteSecureItem, getSecureItem, setSecureItem } from '../services/secureStorage';
import { WORKER_AUTH_URL } from '../services/googleAuth';
import { signOutGoogleNative } from '../services/googleNativeSignIn';
import { mapWorkerGoogleAuthError } from '../services/googleSignInCore';
import { registerForPushNotificationsAsync } from '../services/notifications';
import { DEFAULT_COUNTRY } from '../config/country';
import {
  GUEST_DRIVER_PROFILE,
  GUEST_DRIVER_STATS,
  GUEST_DRIVER_USER,
  GUEST_PASSENGER_USER,
  GUEST_SAMPLE_COURIER_HISTORY,
  GUEST_SAMPLE_COURIER_REQUESTS,
  GUEST_SAMPLE_DRIVER_REQUESTS,
  GUEST_SAMPLE_PASSENGER_HISTORY,
} from '../guest/guestData';
import { CourierJob } from '../types/courier';

const TOKEN_KEY = 'tunksgo_auth_token';
const REFRESH_TOKEN_KEY = 'tunksgo_refresh_token';
const MODE_KEY = 'tunksgo_active_mode';
const GUEST_MODE_KEY = 'tunksgo_guest_mode';

export type UserMode = 'passenger' | 'driver';

interface AppContextValue {
  booting: boolean;
  token: string | null;
  isGuest: boolean;
  user: any | null;
  driverProfile: any | null;
  activeMode: UserMode;
  activeRide: any | null;
  activeCourier: CourierJob | null;
  incomingRequests: any[];
  incomingCourierRequests: CourierJob[];
  driverLiveLocation: {
    lat: number;
    lng: number;
    heading?: number;
    accuracy?: number;
    timestamp?: string | number | null;
  } | null;
  currency: { code: string; symbol: string };
  currentLocation: { lat: number; lng: number } | null;
  locationStatus: 'unknown' | 'granted' | 'denied';
  switchingMode: boolean;
  guestHistory: any[];
  courierHistory: CourierJob[];
  guestDriverStats: typeof GUEST_DRIVER_STATS;
  courierEarningsTotal: number;
  courierCompletedCount: number;
  enterGuestMode: (mode: UserMode) => Promise<void>;
  exitGuestMode: () => Promise<void>;
  setGuestDriverOnline: (online: boolean) => void;
  recordGuestRideCompletion: (ride: any, role: UserMode) => void;
  recordGuestCourierCompletion: (job: CourierJob, role: UserMode) => void;
  setAuthSession: (data: { token: string; user: any; driver_profile: any; active_ride: any; currency?: any }) => Promise<void>;
  loginWithGooglePkce: (params: {
    code: string;
    code_verifier: string;
    redirect_uri: string;
    initial_mode?: UserMode;
  }) => Promise<void>;
  loginWithGoogleIdToken: (params: { id_token: string; initial_mode?: UserMode }) => Promise<void>;
  expoPushToken: string | null;
  refreshSession: () => Promise<void>;
  switchMode: (target: UserMode) => Promise<void>;
  setActiveRide: (ride: any | null) => void;
  setActiveCourier: React.Dispatch<React.SetStateAction<CourierJob | null>>;
  removeIncomingRequest: (rideId: string) => void;
  removeIncomingCourierRequest: (jobId: string) => void;
  refreshLocation: () => Promise<{ lat: number; lng: number } | null>;
  logout: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [booting, setBooting] = useState(true);
  const [token, setToken] = useState<string | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [user, setUser] = useState<any | null>(null);
  const [driverProfile, setDriverProfile] = useState<any | null>(null);
  const [activeMode, setActiveMode] = useState<UserMode>('passenger');
  const [activeRide, setActiveRide] = useState<any | null>(null);
  const [activeCourier, setActiveCourier] = useState<CourierJob | null>(null);
  const [incomingRequests, setIncomingRequests] = useState<any[]>([]);
  const [incomingCourierRequests, setIncomingCourierRequests] = useState<CourierJob[]>([]);
  const [driverLiveLocation, setDriverLiveLocation] = useState<{
    lat: number;
    lng: number;
    heading?: number;
    accuracy?: number;
    timestamp?: string | number | null;
  } | null>(null);
  const [currency, setCurrency] = useState({
    code: DEFAULT_COUNTRY.currencyCode,
    symbol: DEFAULT_COUNTRY.currencySymbol,
  });
  const [currentLocation, setCurrentLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [locationStatus, setLocationStatus] = useState<'unknown' | 'granted' | 'denied'>('unknown');
  const [switchingMode, setSwitchingMode] = useState(false);
  const [guestHistory, setGuestHistory] = useState<any[]>(GUEST_SAMPLE_PASSENGER_HISTORY);
  const [courierHistory, setCourierHistory] = useState<CourierJob[]>(GUEST_SAMPLE_COURIER_HISTORY);
  const [guestDriverStats, setGuestDriverStats] = useState(GUEST_DRIVER_STATS);
  const [courierEarningsTotal, setCourierEarningsTotal] = useState(224);
  const [courierCompletedCount, setCourierCompletedCount] = useState(1);
  const [expoPushToken, setExpoPushToken] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [appActive, setAppActive] = useState(AppState.currentState === 'active');

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      setAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  const refreshLocation = async (): Promise<{ lat: number; lng: number } | null> => {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status !== 'granted') {
        setLocationStatus('denied');
        return null;
      }
      setLocationStatus('granted');
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setCurrentLocation(coords);
      return coords;
    } catch {
      setLocationStatus('denied');
      return null;
    }
  };

  const applyBundle = async (bundle: any) => {
    setUser(bundle.user);
    setDriverProfile(bundle.driver_profile || null);
    setActiveRide(bundle.active_ride || null);
    if (bundle.currency) setCurrency(bundle.currency);
    const mode: UserMode = bundle.user?.active_mode === 'driver' ? 'driver' : 'passenger';
    setActiveMode(mode);
    await AsyncStorage.setItem(MODE_KEY, mode);
  };

  const applyGuestState = (mode: UserMode) => {
    setIsGuest(true);
    setToken(null);
    setActiveMode(mode);
    setUser(mode === 'driver' ? { ...GUEST_DRIVER_USER } : { ...GUEST_PASSENGER_USER });
    setDriverProfile((prev: any) =>
      prev ? { ...prev } : { ...GUEST_DRIVER_PROFILE }
    );
    setIncomingRequests(mode === 'driver' ? [...GUEST_SAMPLE_DRIVER_REQUESTS] : []);
    setIncomingCourierRequests(mode === 'driver' ? [...GUEST_SAMPLE_COURIER_REQUESTS] : []);
  };

  const enterGuestMode = async (mode: UserMode) => {
    await AsyncStorage.removeItem(TOKEN_KEY);
    await AsyncStorage.setItem(GUEST_MODE_KEY, mode);
    setActiveRide(null);
    setActiveCourier(null);
    setGuestHistory([...GUEST_SAMPLE_PASSENGER_HISTORY]);
    setCourierHistory([...GUEST_SAMPLE_COURIER_HISTORY]);
    setGuestDriverStats({ ...GUEST_DRIVER_STATS });
    setCourierEarningsTotal(224);
    setCourierCompletedCount(1);
    setDriverProfile({ ...GUEST_DRIVER_PROFILE });
    applyGuestState(mode);
  };

  const exitGuestMode = async () => {
    await AsyncStorage.removeItem(GUEST_MODE_KEY);
    setIsGuest(false);
    setUser(null);
    setDriverProfile(null);
    setActiveRide(null);
    setActiveCourier(null);
    setIncomingRequests([]);
    setIncomingCourierRequests([]);
    setActiveMode('passenger');
  };

  const setGuestDriverOnline = (online: boolean) => {
    if (!isGuest) return;
    if (
      !online &&
      ((activeRide && ['accepted', 'arriving', 'arrived', 'in_progress'].includes(activeRide.status)) ||
        (activeCourier && !['delivered', 'cancelled'].includes(activeCourier.status)))
    ) {
      Alert.alert('Active Job', 'Complete your current simulated ride or delivery before going offline.');
      return;
    }
    setDriverProfile((prev: any) => (prev ? { ...prev, is_online: online ? 1 : 0 } : prev));
    if (online) {
      setIncomingRequests([...GUEST_SAMPLE_DRIVER_REQUESTS]);
      setIncomingCourierRequests([...GUEST_SAMPLE_COURIER_REQUESTS]);
    }
  };

  const recordGuestCourierCompletion = (job: CourierJob, role: UserMode) => {
    if (!isGuest) return;
    setCourierHistory((prev) => [{ ...job, status: 'delivered', pin_verified: true }, ...prev]);
    if (role === 'driver') {
      const payout = Number(job.courier_payout || 0);
      setCourierEarningsTotal((e) => e + payout);
      setCourierCompletedCount((c) => c + 1);
      setDriverProfile((prev: any) =>
        prev ? { ...prev, driver_wallet_balance: prev.driver_wallet_balance + payout } : prev
      );
    }
  };

  const recordGuestRideCompletion = (ride: any, role: UserMode) => {
    if (!isGuest) return;
    setGuestHistory((prev) => [{ ...ride, status: 'completed' }, ...prev]);
    if (role === 'driver') {
      const payout = Number(ride.driver_payout || 0);
      setDriverProfile((prev: any) =>
        prev
          ? {
              ...prev,
              driver_wallet_balance: prev.driver_wallet_balance + payout,
              total_earnings: prev.total_earnings + payout,
              completed_trips: prev.completed_trips + 1,
            }
          : prev
      );
      setGuestDriverStats((prev) => ({
        ...prev,
        today_earnings: prev.today_earnings + payout,
        today_trips: prev.today_trips + 1,
        week_earnings: prev.week_earnings + payout,
        week_trips: prev.week_trips + 1,
        month_earnings: prev.month_earnings + payout,
        month_trips: prev.month_trips + 1,
      }));
    }
  };

  const setAuthSession = async (data: any) => {
    await AsyncStorage.removeItem(GUEST_MODE_KEY);
    setIsGuest(false);
    await setSecureItem(TOKEN_KEY, data.token);
    if (data.refresh_token) {
      await setSecureItem(REFRESH_TOKEN_KEY, data.refresh_token);
    }
    setToken(data.token);
    await applyBundle(data);
    registerForPushNotificationsAsync(data.token).then((pt) => {
      if (pt) setExpoPushToken(pt);
    });
  };

  // Shared by native ID-token and web PKCE flows: POST /api/auth/google, then reuse normal session handling
  const completeGoogleAuth = async (payload: Record<string, unknown>) => {
    const activeWorkerUrl =
      WORKER_AUTH_URL !== 'http://localhost:4000' ? WORKER_AUTH_URL : getApiUrl();
    let res: Response;
    try {
      res = await fetch(`${activeWorkerUrl}/api/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch {
      throw new Error('Network error. Check your connection and try again.');
    }
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(mapWorkerGoogleAuthError(res.status, data));
    }
    await setAuthSession({
      token: data.access_token,
      refresh_token: data.refresh_token,
      user: data.user,
      driver_profile:
        data.driver_profile ||
        (data.profile
          ? {
              verification_status: data.profile.driver_verification_status,
              is_online: data.profile.driver_is_online,
              rating_avg: data.profile.driver_rating_avg,
            }
          : null),
      active_ride: null,
    });
  };

  const loginWithGoogleIdToken = async (params: { id_token: string; initial_mode?: UserMode }) => {
    await completeGoogleAuth({
      id_token: params.id_token,
      initial_mode: params.initial_mode || 'passenger',
      platform: Platform.OS,
    });
  };

  const loginWithGooglePkce = async (params: {
    code: string;
    code_verifier: string;
    redirect_uri: string;
    initial_mode?: UserMode;
  }) => {
    await completeGoogleAuth({
      code: params.code,
      code_verifier: params.code_verifier,
      redirect_uri: params.redirect_uri,
      initial_mode: params.initial_mode || 'passenger',
      client_type: 'web',
      platform: 'web',
    });
  };

  const refreshSession = async () => {
    if (isGuest || !token) return;
    const bundle = await api('/api/auth/me', { token });
    await applyBundle(bundle);
  };

  const logout = async () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    const refreshToken = await getSecureItem(REFRESH_TOKEN_KEY);
    if (refreshToken || expoPushToken) {
      await fetch(`${WORKER_AUTH_URL}/api/auth/logout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          refresh_token: refreshToken || undefined,
          expo_push_token: expoPushToken || undefined,
        }),
      }).catch(() => {});
    }
    await Promise.all([
      deleteSecureItem(TOKEN_KEY),
      deleteSecureItem(REFRESH_TOKEN_KEY),
      AsyncStorage.multiRemove([TOKEN_KEY, MODE_KEY, GUEST_MODE_KEY]),
      signOutGoogleNative(),
    ]);
    setExpoPushToken(null);
    setIsGuest(false);
    setToken(null);
    setUser(null);
    setDriverProfile(null);
    setActiveRide(null);
    setIncomingRequests([]);
    setActiveMode('passenger');
  };

  const switchMode = async (target: UserMode) => {
    if (isGuest) {
      if (
        (activeRide && ['requested', 'accepted', 'arriving', 'arrived', 'in_progress'].includes(activeRide.status)) ||
        (activeCourier && !['delivered', 'cancelled'].includes(activeCourier.status))
      ) {
        Alert.alert('Cannot Switch Mode', 'Cannot switch modes while a simulated ride or delivery is active.');
        return;
      }
      if (target === 'passenger' && driverProfile?.is_online) {
        // Auto-take idle driver offline so switching to Passenger always works cleanly (including on Web)
        setDriverProfile((prev: any) => (prev ? { ...prev, is_online: 0 } : prev));
      }
      await AsyncStorage.setItem(GUEST_MODE_KEY, target);
      setActiveMode(target);
      setUser(target === 'driver' ? { ...GUEST_DRIVER_USER } : { ...GUEST_PASSENGER_USER });
      if (target === 'driver') {
        setIncomingRequests([...GUEST_SAMPLE_DRIVER_REQUESTS]);
        setIncomingCourierRequests([...GUEST_SAMPLE_COURIER_REQUESTS]);
      }
      return;
    }
    if (!token) return;
    setSwitchingMode(true);
    try {
      if (target === 'passenger' && driverProfile?.is_online) {
        await api('/api/driver/toggle-online', {
          method: 'POST',
          token,
          body: { is_online: false },
        }).catch(() => {});
        setDriverProfile((prev: any) => (prev ? { ...prev, is_online: 0 } : prev));
      }
      const res = await api('/api/auth/switch-mode', {
        method: 'POST',
        token,
        body: { mode: target },
      });
      await applyBundle(res);
    } catch (err: any) {
      Alert.alert('Cannot Switch Mode', err.message || 'Mode switch blocked');
    } finally {
      setSwitchingMode(false);
    }
  };

  const removeIncomingRequest = (rideId: string) => {
    setIncomingRequests((prev) => prev.filter((r) => r.id !== rideId));
  };

  const removeIncomingCourierRequest = (jobId: string) => {
    setIncomingCourierRequests((prev) => prev.filter((j) => j.id !== jobId));
  };

  // Boot from SecureStore token (or refresh token) or persisted guest mode
  useEffect(() => {
    (async () => {
      try {
        await loadSavedServerOverride();
        const [savedToken, savedRefresh, savedMode, savedGuestMode] = await Promise.all([
          getSecureItem(TOKEN_KEY),
          getSecureItem(REFRESH_TOKEN_KEY),
          AsyncStorage.getItem(MODE_KEY),
          AsyncStorage.getItem(GUEST_MODE_KEY),
        ]);
        if (savedGuestMode === 'driver' || savedGuestMode === 'passenger') {
          setDriverProfile({ ...GUEST_DRIVER_PROFILE });
          applyGuestState(savedGuestMode);
        } else {
          if (savedMode === 'driver' || savedMode === 'passenger') {
            setActiveMode(savedMode);
          }
          if (savedToken) {
            setToken(savedToken);
            try {
              const bundle = await api('/api/auth/me', { token: savedToken });
              await applyBundle(bundle);
            } catch {
              if (savedRefresh) {
                const refRes = await fetch(`${WORKER_AUTH_URL}/api/auth/refresh`, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ refresh_token: savedRefresh }),
                });
                const refData = await refRes.json().catch(() => ({}));
                if (refRes.ok && refData.access_token) {
                  await setSecureItem(TOKEN_KEY, refData.access_token);
                  if (refData.refresh_token) await setSecureItem(REFRESH_TOKEN_KEY, refData.refresh_token);
                  setToken(refData.access_token);
                  await applyBundle({ user: refData.user, driver_profile: null, active_ride: null });
                } else {
                  throw new Error('Refresh failed');
                }
              } else {
                throw new Error('Session expired');
              }
            }
          }
        }
      } catch {
        await Promise.all([deleteSecureItem(TOKEN_KEY), deleteSecureItem(REFRESH_TOKEN_KEY)]);
        setToken(null);
      } finally {
        setBooting(false);
      }
      refreshLocation();
    })();
  }, []);

  // WebSocket real-time sync (Express fallback; gracefully falls back to Worker /api/realtime/poll)
  useEffect(() => {
    if (!token || isGuest) {
      setWsConnected(false);
      return;
    }
    let ws: WebSocket | null = null;
    try {
      ws = new WebSocket(`${getWsUrl()}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => setWsConnected(false);
      ws.onerror = () => setWsConnected(false);

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          if (msg.event === 'ride:new_request' && msg.data) {
            setIncomingRequests((prev) => {
              if (prev.some((r) => r.id === msg.data.id)) return prev;
              return [msg.data, ...prev];
            });
          } else if (msg.event === 'ride:status_update' && msg.data) {
            setActiveRide(msg.data);
          } else if (msg.event === 'driver:location' && msg.data) {
            setDriverLiveLocation({
              lat: msg.data.lat,
              lng: msg.data.lng,
              heading: msg.data.heading,
              accuracy: msg.data.accuracy,
              timestamp: msg.data.timestamp,
            });
          } else if (msg.event === 'ride:message' && msg.data) {
            setActiveRide((prev: any) =>
              prev && prev.id === msg.data.ride_id
                ? { ...prev, messages: [...(prev.messages || []), msg.data] }
                : prev
            );
          }
        } catch {
          // ignore
        }
      };
    } catch {
      setWsConnected(false);
    }

    return () => {
      setWsConnected(false);
      if (ws) ws.close();
      wsRef.current = null;
    };
  }, [token, isGuest]);

  // Worker-compatible incremental real-time polling when WebSocket is not connected
  const activeRideId =
    activeRide && !['completed', 'cancelled'].includes(activeRide.status) ? activeRide.id : null;
  const activeCourierId =
    activeCourier && !['delivered', 'cancelled'].includes(activeCourier.status)
      ? activeCourier.id
      : null;

  useEffect(() => {
    if (!token || isGuest || !appActive || wsConnected || (!activeRideId && !activeCourierId)) {
      return;
    }
    let hydratingRideId: string | null = null;
    const poller = new RealtimePoller({
      baseIntervalMs: 5000,
      maxBackoffMs: 30000,
      fetcher: (pollPath) => api(pollPath, { token }),
      onUpdate: (data) => {
        if (data.ride) {
          let needsDriverHydration = false;
          setActiveRide((prev: any) => {
            if (!prev || prev.id !== data.ride!.id) return prev;
            if (data.ride!.driver_id && !prev.driver) {
              needsDriverHydration = true;
            }
            const existingIds = new Set((prev.messages || []).map((m: any) => m.id));
            const appended = (data.messages || []).filter((m) => !existingIds.has(m.id));
            return {
              ...prev,
              ...data.ride,
              messages: appended.length > 0 ? [...(prev.messages || []), ...appended] : prev.messages,
            };
          });
          if (needsDriverHydration && hydratingRideId !== data.ride.id) {
            hydratingRideId = data.ride.id;
            api(`/api/rides/${data.ride.id}`, { token })
              .then((res) => {
                if (res?.ride) setActiveRide(res.ride);
              })
              .catch(() => {})
              .finally(() => {
                hydratingRideId = null;
              });
          }
        }
        if (data.driver_location) {
          setDriverLiveLocation({
            lat: data.driver_location.lat,
            lng: data.driver_location.lng,
            heading: data.driver_location.heading,
            accuracy: data.driver_location.accuracy,
            timestamp: data.driver_location.timestamp,
          });
        }
        if (data.courier) {
          setActiveCourier((prev: any) =>
            prev && prev.id === data.courier!.id ? { ...prev, ...data.courier } : prev
          );
          if (data.courier.courier_lat != null && data.courier.courier_lng != null) {
            setDriverLiveLocation({
              lat: data.courier.courier_lat,
              lng: data.courier.courier_lng,
            });
          }
        }
      },
    });
    poller.start({ rideId: activeRideId, courierId: activeCourierId });
    return () => poller.stop();
  }, [token, isGuest, appActive, wsConnected, activeRideId, activeCourierId]);

  // Real driver GPS tracking via expo-location + TaskManager (stops when offline or trip ends)
  useEffect(() => {
    const canBroadcast =
      Boolean(token) &&
      !isGuest &&
      activeMode === 'driver' &&
      Boolean(driverProfile?.is_online) &&
      driverProfile?.verification_status === 'approved';

    if (!canBroadcast) {
      void stopDriverGpsTracking();
      return;
    }

    const hasActiveTrip = Boolean(activeRideId || activeCourierId);
    void startDriverGpsTracking({
      hasActiveTrip,
      onFix: (fix) => {
        setCurrentLocation({ lat: fix.lat, lng: fix.lng });
        if (wsRef.current?.readyState === 1) {
          wsRef.current.send(JSON.stringify({ event: 'driver:location', data: fix }));
        } else {
          api('/api/driver/location', { method: 'POST', token, body: fix }).catch(() => {});
        }
      },
    });

    return () => {
      void stopDriverGpsTracking();
    };
  }, [
    token,
    isGuest,
    activeMode,
    driverProfile?.is_online,
    driverProfile?.verification_status,
    activeRideId,
    activeCourierId,
  ]);

  const contextValue = useMemo(
    () => ({
      booting,
      token,
      isGuest,
      user,
      driverProfile,
      activeMode,
      activeRide,
      activeCourier,
      incomingRequests,
      incomingCourierRequests,
      driverLiveLocation,
      currency,
      currentLocation,
      locationStatus,
      switchingMode,
      guestHistory,
      courierHistory,
      guestDriverStats,
      courierEarningsTotal,
      courierCompletedCount,
      enterGuestMode,
      exitGuestMode,
      setGuestDriverOnline,
      recordGuestRideCompletion,
      recordGuestCourierCompletion,
      setAuthSession,
      loginWithGooglePkce,
      loginWithGoogleIdToken,
      expoPushToken,
      refreshSession,
      switchMode,
      setActiveRide,
      setActiveCourier,
      removeIncomingRequest,
      removeIncomingCourierRequest,
      refreshLocation,
      logout,
    }),
    [
      booting,
      token,
      isGuest,
      user,
      driverProfile,
      activeMode,
      activeRide,
      activeCourier,
      incomingRequests,
      incomingCourierRequests,
      driverLiveLocation,
      currency,
      currentLocation,
      locationStatus,
      switchingMode,
      guestHistory,
      courierHistory,
      guestDriverStats,
      courierEarningsTotal,
      courierCompletedCount,
      expoPushToken,
    ]
  );

  return <AppContext.Provider value={contextValue}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}


import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

export const DRIVER_LOCATION_TASK = 'TUNKSGO_DRIVER_LOCATION_TASK';

export interface DriverGpsFix {
  lat: number;
  lng: number;
  heading?: number | null;
  accuracy?: number | null;
  timestamp: number;
}

const EARTH_RADIUS_M = 6371000;

export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function isValidGpsFix(fix: DriverGpsFix, nowMs = Date.now()): boolean {
  if (!Number.isFinite(fix.lat) || !Number.isFinite(fix.lng)) return false;
  if (fix.lat < -90 || fix.lat > 90 || fix.lng < -180 || fix.lng > 180) return false;
  if (fix.accuracy != null && (!Number.isFinite(fix.accuracy) || fix.accuracy < 0 || fix.accuracy > 150)) {
    return false;
  }
  if (!Number.isFinite(fix.timestamp) || Math.abs(nowMs - fix.timestamp) > 60_000) {
    return false;
  }
  return true;
}

export function shouldPublishDriverLocation(
  prev: DriverGpsFix | null,
  next: DriverGpsFix,
  options: { minDistanceMeters?: number; minIntervalMs?: number; minHeadingDeltaDeg?: number } = {}
): boolean {
  const minDist = options.minDistanceMeters ?? 10;
  const minInterval = options.minIntervalMs ?? 4000;
  const minHeadingDelta = options.minHeadingDeltaDeg ?? 15;

  if (!isValidGpsFix(next)) return false;
  if (!prev) return true;
  if (next.timestamp - prev.timestamp < minInterval) return false;

  const movedMeters = distanceMeters(prev.lat, prev.lng, next.lat, next.lng);
  if (movedMeters >= minDist) return true;

  if (
    prev.heading != null &&
    next.heading != null &&
    Number.isFinite(prev.heading) &&
    Number.isFinite(next.heading)
  ) {
    const rawDiff = Math.abs(next.heading - prev.heading) % 360;
    const angleDiff = rawDiff > 180 ? 360 - rawDiff : rawDiff;
    if (angleDiff >= minHeadingDelta && movedMeters >= 3) return true;
  }

  return false;
}

type PublishFn = (fix: DriverGpsFix) => void | Promise<void>;

let activePublishHandler: PublishFn | null = null;
let lastPublishedFix: DriverGpsFix | null = null;

// Register background task once on native platforms
if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(DRIVER_LOCATION_TASK)) {
  TaskManager.defineTask(DRIVER_LOCATION_TASK, async ({ data, error }) => {
    if (error || !data) return;
    const { locations } = data as { locations?: Location.LocationObject[] };
    const latest = locations?.[locations.length - 1];
    if (!latest || !activePublishHandler) return;

    const fix: DriverGpsFix = {
      lat: latest.coords.latitude,
      lng: latest.coords.longitude,
      heading: latest.coords.heading ?? undefined,
      accuracy: latest.coords.accuracy ?? undefined,
      timestamp: latest.timestamp || Date.now(),
    };
    if (shouldPublishDriverLocation(lastPublishedFix, fix)) {
      lastPublishedFix = fix;
      await activePublishHandler(fix);
    }
  });
}

let foregroundSubscription: Location.LocationSubscription | null = null;

export async function startDriverGpsTracking(params: {
  hasActiveTrip: boolean;
  onFix: PublishFn;
  onPermissionDenied?: (reason: string) => void;
}) {
  activePublishHandler = params.onFix;

  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') {
    params.onPermissionDenied?.('Foreground location permission is required to go online as a driver.');
    return;
  }

  if (!foregroundSubscription) {
    foregroundSubscription = await Location.watchPositionAsync(
      {
        accuracy: Location.Accuracy.BestForNavigation,
        timeInterval: 4000,
        distanceInterval: 8,
      },
      (loc) => {
        const fix: DriverGpsFix = {
          lat: loc.coords.latitude,
          lng: loc.coords.longitude,
          heading: loc.coords.heading ?? undefined,
          accuracy: loc.coords.accuracy ?? undefined,
          timestamp: loc.timestamp || Date.now(),
        };
        if (shouldPublishDriverLocation(lastPublishedFix, fix)) {
          lastPublishedFix = fix;
          void activePublishHandler?.(fix);
        }
      }
    );
  }

  // Request background tracking only during an active trip on native iOS/Android
  if (Platform.OS !== 'web' && params.hasActiveTrip) {
    try {
      const bg = await Location.requestBackgroundPermissionsAsync();
      if (bg.status === 'granted') {
        const started = await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK);
        if (!started) {
          await Location.startLocationUpdatesAsync(DRIVER_LOCATION_TASK, {
            accuracy: Location.Accuracy.Balanced,
            timeInterval: 5000,
            distanceInterval: 10,
            showsBackgroundLocationIndicator: true,
            foregroundService: {
              notificationTitle: 'TunksGo Active Trip',
              notificationBody: 'Sharing your live trip location with your passenger.',
              notificationColor: '#6926D9',
            },
          });
        }
      }
    } catch {
      // Foreground watcher remains active if background permission is declined
    }
  }
}

export async function stopDriverGpsTracking() {
  activePublishHandler = null;
  lastPublishedFix = null;
  if (foregroundSubscription) {
    foregroundSubscription.remove();
    foregroundSubscription = null;
  }
  if (Platform.OS !== 'web') {
    try {
      const started = await Location.hasStartedLocationUpdatesAsync(DRIVER_LOCATION_TASK);
      if (started) {
        await Location.stopLocationUpdatesAsync(DRIVER_LOCATION_TASK);
      }
    } catch {
      // ignore cleanup errors
    }
  }
}


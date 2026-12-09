export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * Computes compass bearing in degrees [0, 360) from `from` to `to`.
 */
export function computeBearingDeg(from: LatLng, to: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;

  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLng = toRad(to.lng - from.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const brng = toDeg(Math.atan2(y, x));
  return (brng + 360) % 360;
}

/**
 * Linearly interpolates between two coordinates for progress in [0, 1].
 */
export function interpolateCoord(from: LatLng, to: LatLng, progress: number): LatLng {
  const t = Math.max(0, Math.min(1, progress));
  return {
    lat: from.lat + (to.lat - from.lat) * t,
    lng: from.lng + (to.lng - from.lng) * t,
  };
}

/**
 * Returns true when the last driver GPS update is older than `thresholdMs` (default 30s).
 */
export function isLocationStale(
  timestamp: string | number | null | undefined,
  nowMs = Date.now(),
  thresholdMs = 30_000
): boolean {
  if (timestamp === null || timestamp === undefined || timestamp === '') return false;
  const ms = typeof timestamp === 'number' ? timestamp : Date.parse(timestamp);
  if (!Number.isFinite(ms)) return true;
  return nowMs - ms > thresholdMs;
}


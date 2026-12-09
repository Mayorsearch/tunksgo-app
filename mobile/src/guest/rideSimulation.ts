export interface Coord {
  lat: number;
  lng: number;
}

export function haversineDistanceKm(a: Coord, b: Coord): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const x =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x))).toFixed(2));
}

export function calculateBearingDeg(from: Coord, to: Coord): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const toDeg = (v: number) => (v * 180) / Math.PI;
  const dLng = toRad(to.lng - from.lng);
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return Math.round((toDeg(Math.atan2(y, x)) + 360) % 360);
}

export function interpolateRoute(start: Coord, end: Coord, steps = 14): Coord[] {
  const pts: Coord[] = [];
  const midLat = (start.lat + end.lat) / 2 + 0.0022;
  const midLng = (start.lng + end.lng) / 2 - 0.0018;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    // Slight quadratic Bezier curve so simulated path follows realistic road-like arc
    const lat = (1 - t) * (1 - t) * start.lat + 2 * (1 - t) * t * midLat + t * t * end.lat;
    const lng = (1 - t) * (1 - t) * start.lng + 2 * (1 - t) * t * midLng + t * t * end.lng;
    pts.push({ lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) });
  }
  return pts;
}

export function estimateDemoEtaMinutes(distanceKm: number): number {
  if (distanceKm <= 0.15) return 0;
  // ~26 km/h urban demo speed
  return Math.max(1, Math.round((distanceKm / 26) * 60));
}


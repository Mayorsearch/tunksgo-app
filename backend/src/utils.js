import crypto from 'node:crypto';
import { getSettingsMap } from './db.js';
import { DEFAULT_COUNTRY } from './config/country.js';

export function makeId(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(8).toString('hex')}`;
}

export function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.max(0.5, Number((R * c).toFixed(2)));
}

export function estimateDurationMin(distanceKm) {
  // Average urban speed ~28 km/h + 3 min pickup buffer
  return Math.max(3, Math.round((distanceKm / 28) * 60 + 3));
}

export const CATEGORIES = ['Economy', 'Comfort', 'Premium', 'XL'];

export function calculateFareBreakdown(category, distanceKm, durationMin) {
  const settings = getSettingsMap();
  const key = category.toLowerCase();
  const baseFare = Number(settings[`base_fare_${key}`] || 1200);
  const perKm = Number(settings[`per_km_${key}`] || 350);
  const perMin = Number(settings[`per_min_${key}`] || 50);
  const surge = Number(settings.surge_multiplier || 1.0);
  const commissionRate = Number(settings.commission_rate || 0.2);

  const distanceFare = Math.round(distanceKm * perKm);
  const timeFare = Math.round(durationMin * perMin);
  const subtotal = baseFare + distanceFare + timeFare;
  const totalFare = Math.round(subtotal * surge);
  const platformCommission = Math.round(totalFare * commissionRate);
  const driverPayout = totalFare - platformCommission;

  return {
    category,
    currency_code: settings.currency_code || DEFAULT_COUNTRY.currencyCode,
    currency_symbol: settings.currency_symbol || DEFAULT_COUNTRY.currencySymbol,
    distance_km: distanceKm,
    duration_min: durationMin,
    base_fare: baseFare,
    distance_fare: distanceFare,
    time_fare: timeFare,
    surge_multiplier: surge,
    total_fare: totalFare,
    platform_commission: platformCommission,
    driver_payout: driverPayout,
  };
}

export function sanitizeUser(row) {
  if (!row) return null;
  const { password_hash, ...safe } = row;
  return {
    ...safe,
    is_suspended: Boolean(safe.is_suspended),
  };
}


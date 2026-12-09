import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import {
  CATEGORIES,
  calculateFareBreakdown,
  estimateDurationMin,
  getSettingsMap,
  haversineKm,
  json,
  parseJsonBody,
} from '../utils';

export async function handlePassengerRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>
): Promise<Response | null> {
  // GET /api/passenger/saved-locations
  if (path === '/api/passenger/saved-locations' && req.method === 'GET') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const { results } = await env.DB.prepare(
      `SELECT * FROM saved_locations WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`
    )
      .bind(user.id)
      .all();
    trackD1Read(results?.length || 1);
    return json({ locations: results || [] }, 200, cors);
  }

  // POST /api/passenger/saved-locations
  if (path === '/api/passenger/saved-locations' && req.method === 'POST') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const body = await parseJsonBody<{
      label?: string;
      address?: string;
      lat?: number;
      lng?: number;
    }>(req);

    const label = typeof body.label === 'string' ? body.label.trim() : '';
    const address = typeof body.address === 'string' ? body.address.trim() : '';
    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (!label || !address || !Number.isFinite(lat) || !Number.isFinite(lng)) {
      return json({ error: 'Invalid location payload' }, 400, cors);
    }

    const id = randomId('loc');
    await env.DB.prepare(
      `INSERT INTO saved_locations (id, user_id, label, address, lat, lng) VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(id, user.id, label, address, lat, lng)
      .run();
    trackD1Write(1);

    const location = await env.DB.prepare(`SELECT * FROM saved_locations WHERE id = ?`)
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ location }, 201, cors);
  }

  // DELETE /api/passenger/saved-locations/:id
  const delMatch = path.match(/^\/api\/passenger\/saved-locations\/([^/]+)$/);
  if (delMatch && req.method === 'DELETE') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const res = await env.DB.prepare(
      `DELETE FROM saved_locations WHERE id = ? AND user_id = ?`
    )
      .bind(delMatch[1], user.id)
      .run();
    trackD1Write(1);
    if (!res.meta.changes) {
      return json({ error: 'Location not found' }, 404, cors);
    }
    return json({ ok: true }, 200, cors);
  }

  // POST /api/passenger/estimate (Guest-accessible)
  if (path === '/api/passenger/estimate' && req.method === 'POST') {
    const body = await parseJsonBody<{
      pickup_lat?: number;
      pickup_lng?: number;
      dropoff_lat?: number;
      dropoff_lng?: number;
    }>(req);

    const pickupLat = Number(body.pickup_lat);
    const pickupLng = Number(body.pickup_lng);
    const dropoffLat = Number(body.dropoff_lat);
    const dropoffLng = Number(body.dropoff_lng);

    if (
      !Number.isFinite(pickupLat) ||
      !Number.isFinite(pickupLng) ||
      !Number.isFinite(dropoffLat) ||
      !Number.isFinite(dropoffLng)
    ) {
      return json({ error: 'Valid pickup and dropoff coordinates required' }, 400, cors);
    }

    const distanceKm = haversineKm(pickupLat, pickupLng, dropoffLat, dropoffLng);
    const durationMin = estimateDurationMin(distanceKm);
    const settings = await getSettingsMap(env);

    const estimates = await Promise.all(
      CATEGORIES.map((category) =>
        calculateFareBreakdown(env, category, distanceKm, durationMin, settings)
      )
    );

    return json({ distance_km: distanceKm, duration_min: durationMin, estimates }, 200, cors);
  }

  // GET /api/passenger/nearby-drivers (Guest-accessible)
  if (path === '/api/passenger/nearby-drivers' && req.method === 'GET') {
    const url = new URL(req.url);
    const lat = Number(url.searchParams.get('lat') || 13.4549);
    const lng = Number(url.searchParams.get('lng') || -16.579);

    const { results } = await env.DB.prepare(
      `SELECT dp.id, dp.user_id, dp.vehicle_category, dp.vehicle_make, dp.vehicle_model,
              dp.vehicle_color, dp.current_lat, dp.current_lng, dp.current_heading, u.full_name, u.rating_avg
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.is_online = 1
         AND dp.verification_status = 'approved'
         AND dp.current_lat IS NOT NULL
         AND dp.current_lng IS NOT NULL
       LIMIT 30`
    ).all<{
      id: string;
      user_id: string;
      vehicle_category: string;
      vehicle_make: string;
      vehicle_model: string;
      vehicle_color: string;
      current_lat: number | null;
      current_lng: number | null;
      current_heading: number | null;
      full_name: string;
      rating_avg: number;
    }>();
    trackD1Read(results?.length || 1);

    const drivers = (results || []).map((d) => ({
      ...d,
      distance_km:
        d.current_lat != null && d.current_lng != null
          ? haversineKm(lat, lng, d.current_lat, d.current_lng)
          : 2.0,
    }));

    return json({ drivers }, 200, cors);
  }

  // POST /api/passenger/promo/validate
  if (path === '/api/passenger/promo/validate' && req.method === 'POST') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const body = await parseJsonBody<{ code?: string; fare?: number }>(req);
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const fare = Number(body.fare || 0);
    if (!code) return json({ error: 'Promo code required' }, 400, cors);

    const promo = await env.DB.prepare(
      `SELECT * FROM promo_codes WHERE UPPER(code) = ? AND is_active = 1 LIMIT 1`
    )
      .bind(code)
      .first<{
        id: string;
        code: string;
        discount_type: string;
        discount_value: number;
        max_uses: number;
        uses_count: number;
      }>();
    trackD1Read(1);

    if (!promo || promo.uses_count >= promo.max_uses) {
      return json({ error: 'Promo code is invalid or expired' }, 404, cors);
    }

    const discountAmount =
      promo.discount_type === 'percent'
        ? Math.round((fare * promo.discount_value) / 100)
        : Math.min(fare, promo.discount_value);

    return json(
      {
        valid: true,
        promo: {
          code: promo.code,
          discount_type: promo.discount_type,
          discount_value: promo.discount_value,
          discount_amount: discountAmount,
        },
      },
      200,
      cors
    );
  }

  return null;
}


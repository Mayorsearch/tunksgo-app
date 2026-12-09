import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { json, parseJsonBody } from '../utils';

export async function handleSafetyRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>
): Promise<Response | null> {
  // POST /api/safety/sos
  if (path === '/api/safety/sos' && req.method === 'POST') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const body = await parseJsonBody<{
      user_mode?: string;
      ride_id?: string;
      courier_id?: string;
      lat?: number;
      lng?: number;
      note?: string;
    }>(req);

    const userMode = body.user_mode === 'driver' ? 'driver' : 'passenger';
    const lat = body.lat !== undefined ? Number(body.lat) : null;
    const lng = body.lng !== undefined ? Number(body.lng) : null;
    if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
      return json({ error: 'Invalid SOS payload' }, 400, cors);
    }
    if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
      return json({ error: 'Invalid SOS payload' }, 400, cors);
    }
    const note =
      typeof body.note === 'string' && body.note.trim()
        ? body.note.trim().slice(0, 300)
        : 'Emergency SOS triggered';

    const id = randomId('sos');
    await env.DB.prepare(
      `INSERT INTO sos_alerts (id, user_id, user_mode, ride_id, courier_id, lat, lng, note, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')`
    )
      .bind(
        id,
        user.id,
        userMode,
        body.ride_id || null,
        body.courier_id || null,
        lat,
        lng,
        note
      )
      .run();
    trackD1Write(1);

    const alert = await env.DB.prepare(`SELECT * FROM sos_alerts WHERE id = ?`).bind(id).first();
    trackD1Read(1);

    return json(
      {
        alert,
        emergency_contacts: {
          gambia_police: '117',
          gambia_ambulance: '116',
          gambia_fire: '118',
        },
      },
      201,
      cors
    );
  }

  // GET /api/safety/announcements
  if (path === '/api/safety/announcements' && req.method === 'GET') {
    if (!user) return json({ error: 'Authentication required' }, 401, cors);
    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') === 'driver' ? 'drivers' : 'passengers';
    const { results } = await env.DB.prepare(
      `SELECT * FROM announcements WHERE target IN ('all', ?) ORDER BY created_at DESC LIMIT 10`
    )
      .bind(mode)
      .all();
    trackD1Read(results?.length || 1);
    return json({ announcements: results || [] }, 200, cors);
  }

  // GET /api/safety/track/:shareToken (Public read-only)
  const trackMatch = path.match(/^\/api\/safety\/track\/([^/]+)$/);
  if (trackMatch && req.method === 'GET') {
    const token = trackMatch[1];
    const ride = await env.DB.prepare(
      `SELECT r.id, r.category, r.status, r.pickup_address, r.pickup_lat, r.pickup_lng,
              r.dropoff_address, r.dropoff_lat, r.dropoff_lng, r.distance_km, r.duration_min,
              u.full_name as driver_name, dp.vehicle_make, dp.vehicle_model, dp.vehicle_color,
              dp.plate_number, dp.current_lat as driver_lat, dp.current_lng as driver_lng
       FROM rides r
       LEFT JOIN users u ON u.id = r.driver_id
       LEFT JOIN driver_profiles dp ON dp.user_id = r.driver_id
       WHERE r.share_token = ? LIMIT 1`
    )
      .bind(token)
      .first();
    trackD1Read(1);
    if (ride) return json({ type: 'ride', tracking: ride }, 200, cors);

    const courier = await env.DB.prepare(
      `SELECT c.id, c.status, c.delivery_type, c.package_type, c.pickup_address, c.pickup_lat, c.pickup_lng,
              c.recipient_name, c.recipient_address, c.recipient_lat, c.recipient_lng, c.eta_min,
              u.full_name as courier_name, dp.plate_number, dp.current_lat as courier_lat, dp.current_lng as courier_lng
       FROM courier_deliveries c
       LEFT JOIN users u ON u.id = c.courier_id
       LEFT JOIN driver_profiles dp ON dp.user_id = c.courier_id
       WHERE c.share_token = ? LIMIT 1`
    )
      .bind(token)
      .first();
    trackD1Read(1);
    if (courier) return json({ type: 'courier', tracking: courier }, 200, cors);

    return json({ error: 'Tracking link not found or expired' }, 404, cors);
  }

  return null;
}


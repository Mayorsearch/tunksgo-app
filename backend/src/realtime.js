import { WebSocketServer } from 'ws';
import { verifyToken } from './middleware/auth.js';
import { db } from './db.js';

const userSockets = new Map(); // userId -> Set<WebSocket>

export function initRealtime(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const token = url.searchParams.get('token');
      if (!token) {
        ws.close(4001, 'Missing token');
        return;
      }
      const payload = verifyToken(token);
      const userId = payload.sub;
      ws.userId = userId;

      if (!userSockets.has(userId)) {
        userSockets.set(userId, new Set());
      }
      userSockets.get(userId).add(ws);

      ws.send(JSON.stringify({ event: 'connected', data: { userId } }));

      ws.on('message', (raw) => {
        try {
          const msg = JSON.parse(raw.toString());
          if (msg.event === 'driver:location' && msg.data) {
            const { lat, lng, heading, accuracy } = msg.data;
            if (typeof lat === 'number' && typeof lng === 'number') {
              const dp = db
                .prepare(`SELECT id, verification_status, is_online FROM driver_profiles WHERE user_id = ?`)
                .get(userId);
              if (dp && dp.verification_status === 'approved' && dp.is_online) {
                db.prepare(
                  `UPDATE driver_profiles SET current_lat = ?, current_lng = ?, last_location_at = datetime('now') WHERE id = ?`
                ).run(lat, lng, dp.id);

                // Sync to passenger of active ride
                const activeRide = db
                  .prepare(
                    `SELECT id, passenger_id FROM rides WHERE driver_id = ? AND status IN ('accepted','arriving','arrived','in_progress') LIMIT 1`
                  )
                  .get(userId);
                if (activeRide) {
                  sendToUser(activeRide.passenger_id, 'driver:location', {
                    rideId: activeRide.id,
                    driverId: userId,
                    lat,
                    lng,
                    heading: typeof heading === 'number' ? heading : undefined,
                    accuracy: typeof accuracy === 'number' ? accuracy : undefined,
                    timestamp: new Date().toISOString(),
                  });
                }
              }
            }
          }
        } catch {
          // Ignore malformed ws messages
        }
      });

      ws.on('close', () => {
        const set = userSockets.get(userId);
        if (set) {
          set.delete(ws);
          if (set.size === 0) userSockets.delete(userId);
        }
      });
    } catch {
      ws.close(4002, 'Invalid token');
    }
  });

  return wss;
}

export function sendToUser(userId, event, data) {
  const set = userSockets.get(userId);
  if (!set) return;
  const payload = JSON.stringify({ event, data });
  for (const ws of set) {
    if (ws.readyState === 1) {
      ws.send(payload);
    }
  }
}

export function broadcastToOnlineDrivers(event, data, category = null) {
  let sql = `SELECT user_id FROM driver_profiles WHERE verification_status = 'approved' AND is_online = 1`;
  const params = [];
  if (category) {
    sql += ` AND vehicle_category = ?`;
    params.push(category);
  }
  const drivers = db.prepare(sql).all(...params);
  for (const d of drivers) {
    sendToUser(d.user_id, event, data);
  }
}


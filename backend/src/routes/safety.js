import express from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { makeId } from '../utils.js';

const router = express.Router();

// SOS Emergency Alert
router.post('/sos', requireAuth, (req, res) => {
  const schema = z.object({
    user_mode: z.enum(['passenger', 'driver']).default('passenger'),
    ride_id: z.string().optional(),
    courier_id: z.string().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body || {});
  if (!parsed.success) return res.status(400).json({ error: 'Invalid SOS payload' });

  const d = parsed.data;
  const id = makeId('sos');
  db.prepare(`
    INSERT INTO sos_alerts (id, user_id, user_mode, ride_id, courier_id, lat, lng, note, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active')
  `).run(id, req.user.id, d.user_mode, d.ride_id || null, d.courier_id || null, d.lat ?? null, d.lng ?? null, d.note || 'Emergency SOS triggered');

  res.status(201).json({
    alert: db.prepare(`SELECT * FROM sos_alerts WHERE id = ?`).get(id),
    emergency_contacts: {
      gambia_police: '117',
      gambia_ambulance: '116',
      gambia_fire: '118',
    },
  });
});

// Active announcements for passengers/drivers
router.get('/announcements', requireAuth, (req, res) => {
  const mode = req.query.mode === 'driver' ? 'drivers' : 'passengers';
  const rows = db
    .prepare(`SELECT * FROM announcements WHERE target IN ('all', ?) ORDER BY created_at DESC LIMIT 10`)
    .all(mode);
  res.json({ announcements: rows });
});

// Read-only public live trip / courier tracking via share_token
router.get('/track/:shareToken', (req, res) => {
  const token = req.params.shareToken;
  const ride = db
    .prepare(`
      SELECT r.id, r.category, r.status, r.pickup_address, r.pickup_lat, r.pickup_lng,
             r.dropoff_address, r.dropoff_lat, r.dropoff_lng, r.distance_km, r.duration_min,
             u.full_name as driver_name, dp.vehicle_make, dp.vehicle_model, dp.vehicle_color,
             dp.plate_number, dp.current_lat as driver_lat, dp.current_lng as driver_lng
      FROM rides r
      LEFT JOIN users u ON u.id = r.driver_id
      LEFT JOIN driver_profiles dp ON dp.user_id = r.driver_id
      WHERE r.share_token = ?
    `)
    .get(token);

  if (ride) return res.json({ type: 'ride', tracking: ride });

  const courier = db
    .prepare(`
      SELECT c.id, c.status, c.delivery_type, c.package_type, c.pickup_address, c.pickup_lat, c.pickup_lng,
             c.recipient_name, c.recipient_address, c.recipient_lat, c.recipient_lng, c.eta_min,
             u.full_name as courier_name, dp.plate_number, dp.current_lat as courier_lat, dp.current_lng as courier_lng
      FROM courier_deliveries c
      LEFT JOIN users u ON u.id = c.courier_id
      LEFT JOIN driver_profiles dp ON dp.user_id = c.courier_id
      WHERE c.share_token = ?
    `)
    .get(token);

  if (courier) return res.json({ type: 'courier', tracking: courier });
  return res.status(404).json({ error: 'Tracking link not found or expired' });
});

export default router;


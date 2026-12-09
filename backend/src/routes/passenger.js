import express from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { CATEGORIES, calculateFareBreakdown, estimateDurationMin, haversineKm, makeId } from '../utils.js';

const router = express.Router();

router.get('/saved-locations', requireAuth, (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM saved_locations WHERE user_id = ? ORDER BY created_at DESC`)
    .all(req.user.id);
  res.json({ locations: rows });
});

router.post('/saved-locations', requireAuth, (req, res) => {
  const schema = z.object({
    label: z.string().min(1).max(40),
    address: z.string().min(2).max(250),
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid location payload', details: parsed.error.flatten() });
  }
  const { label, address, lat, lng } = parsed.data;
  const id = makeId('loc');
  db.prepare(`
    INSERT INTO saved_locations (id, user_id, label, address, lat, lng)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(id, req.user.id, label.trim(), address.trim(), lat, lng);

  const row = db.prepare(`SELECT * FROM saved_locations WHERE id = ?`).get(id);
  res.status(201).json({ location: row });
});

router.delete('/saved-locations/:id', requireAuth, (req, res) => {
  const result = db
    .prepare(`DELETE FROM saved_locations WHERE id = ? AND user_id = ?`)
    .run(req.params.id, req.user.id);
  if (result.changes === 0) {
    return res.status(404).json({ error: 'Saved location not found' });
  }
  res.json({ deleted: true });
});

router.post('/estimate', requireAuth, (req, res) => {
  const schema = z.object({
    pickup_lat: z.number().min(-90).max(90),
    pickup_lng: z.number().min(-180).max(180),
    dropoff_lat: z.number().min(-90).max(90),
    dropoff_lng: z.number().min(-180).max(180),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid pickup and dropoff coordinates are required' });
  }
  const { pickup_lat, pickup_lng, dropoff_lat, dropoff_lng } = parsed.data;
  const distanceKm = haversineKm(pickup_lat, pickup_lng, dropoff_lat, dropoff_lng);
  const durationMin = estimateDurationMin(distanceKm);

  const onlineDrivers = db
    .prepare(
      `SELECT vehicle_category, COUNT(*) as count FROM driver_profiles WHERE verification_status = 'approved' AND is_online = 1 GROUP BY vehicle_category`
    )
    .all();
  const countByCat = Object.fromEntries(onlineDrivers.map((r) => [r.vehicle_category, r.count]));

  const estimates = CATEGORIES.map((category) => ({
    ...calculateFareBreakdown(category, distanceKm, durationMin),
    available_drivers: countByCat[category] || 0,
    eta_min: countByCat[category] ? 3 : 7,
  }));

  res.json({
    distance_km: distanceKm,
    duration_min: durationMin,
    estimates,
  });
});

router.get('/nearby-drivers', requireAuth, (req, res) => {
  const drivers = db
    .prepare(`
      SELECT id, user_id, vehicle_category, vehicle_make, vehicle_model, current_lat, current_lng, rating_avg
      FROM driver_profiles
      WHERE verification_status = 'approved' AND is_online = 1 AND current_lat IS NOT NULL AND current_lng IS NOT NULL
    `)
    .all();
  res.json({ drivers });
});

router.post('/promo/validate', requireAuth, (req, res) => {
  const schema = z.object({
    code: z.string().min(2).max(30),
    fare: z.number().positive(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid promo code and fare required' });

  const promo = db
    .prepare(`SELECT * FROM promo_codes WHERE upper(code) = upper(?) AND is_active = 1`)
    .get(parsed.data.code.trim());
  if (!promo) return res.status(404).json({ error: 'Promo code is invalid or inactive' });
  if (promo.expires_at && new Date(promo.expires_at) < new Date()) {
    return res.status(400).json({ error: 'Promo code has expired' });
  }

  const rawDiscount = Math.round((parsed.data.fare * promo.discount_percent) / 100);
  const discountAmount = Math.min(rawDiscount, promo.max_discount_gmd);
  res.json({
    valid: true,
    code: promo.code,
    discount_percent: promo.discount_percent,
    discount_amount: discountAmount,
    final_fare: Math.max(0, parsed.data.fare - discountAmount),
  });
});

export default router;


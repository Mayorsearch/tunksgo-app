import express from 'express';
import { z } from 'zod';
import { db, getSettingsMap } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { haversineKm, makeId } from '../utils.js';
import { broadcastToOnlineDrivers, sendToUser } from '../realtime.js';
import { DEFAULT_COUNTRY } from '../config/country.js';
import { dispatchPushNotification } from '../push.js';

const router = express.Router();

const PKG_MULTIPLIERS = {
  Documents: 1.0,
  'Small parcel': 1.15,
  'Medium parcel': 1.4,
  'Large parcel': 1.75,
  Other: 1.3,
};

export function calculateCourierEstimate(distanceKm, packageType, deliveryType) {
  const settings = getSettingsMap();
  const isExpress = deliveryType === 'Express';
  const base = Number(isExpress ? settings.courier_base_express || 120 : settings.courier_base_standard || 80);
  const perKm = Number(isExpress ? settings.courier_per_km_express || 28 : settings.courier_per_km_standard || 20);
  const commissionRate = Number(settings.courier_commission_rate || settings.commission_rate || 0.2);
  const mult = PKG_MULTIPLIERS[packageType] || 1.2;

  const estimatedFare = Math.round((base + distanceKm * perKm) * mult);
  const platformCommission = Math.round(estimatedFare * commissionRate);
  const courierPayout = estimatedFare - platformCommission;
  const etaMin = isExpress
    ? Math.max(15, Math.round((distanceKm / 30) * 60 + 8))
    : Math.max(30, Math.round((distanceKm / 22) * 60 + 18));

  return {
    currency_code: settings.currency_code || DEFAULT_COUNTRY.currencyCode,
    currency_symbol: settings.currency_symbol || DEFAULT_COUNTRY.currencySymbol,
    distance_km: distanceKm,
    eta_min: etaMin,
    estimated_fare: estimatedFare,
    platform_commission: platformCommission,
    courier_payout: courierPayout,
  };
}

router.post('/estimate', requireAuth, (req, res) => {
  const schema = z.object({
    pickup_lat: z.number().min(-90).max(90),
    pickup_lng: z.number().min(-180).max(180),
    recipient_lat: z.number().min(-90).max(90),
    recipient_lng: z.number().min(-180).max(180),
    package_type: z.enum(['Documents', 'Small parcel', 'Medium parcel', 'Large parcel', 'Other']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid courier estimate payload' });

  const d = parsed.data;
  const distKm = haversineKm(d.pickup_lat, d.pickup_lng, d.recipient_lat, d.recipient_lng);
  res.json({
    distance_km: distKm,
    standard: calculateCourierEstimate(distKm, d.package_type, 'Standard'),
    express: calculateCourierEstimate(distKm, d.package_type, 'Express'),
  });
});

router.post('/', requireAuth, (req, res) => {
  const schema = z.object({
    pickup_address: z.string().min(2).max(250),
    pickup_lat: z.number().min(-90).max(90),
    pickup_lng: z.number().min(-180).max(180),
    recipient_name: z.string().min(2).max(100),
    recipient_phone: z.string().min(7).max(20),
    recipient_address: z.string().min(2).max(250),
    recipient_lat: z.number().min(-90).max(90),
    recipient_lng: z.number().min(-180).max(180),
    delivery_instructions: z.string().max(300).optional(),
    package_type: z.enum(['Documents', 'Small parcel', 'Medium parcel', 'Large parcel', 'Other']),
    package_description: z.string().min(2).max(250),
    package_weight_kg: z.string().max(20).default('1'),
    package_size: z.string().max(10).default('S'),
    handling_notes: z.string().max(250).optional(),
    delivery_type: z.enum(['Standard', 'Express']).default('Standard'),
    scheduled_for: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid courier request details', details: parsed.error.flatten() });
  }

  const d = parsed.data;
  const distKm = haversineKm(d.pickup_lat, d.pickup_lng, d.recipient_lat, d.recipient_lng);
  const est = calculateCourierEstimate(distKm, d.package_type, d.delivery_type);
  const id = makeId('cour');
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  const shareToken = makeId('ctrk');

  db.prepare(`
    INSERT INTO courier_deliveries (
      id, sender_id, status,
      pickup_address, pickup_lat, pickup_lng,
      recipient_name, recipient_phone, recipient_address, recipient_lat, recipient_lng,
      delivery_instructions, package_type, package_description, package_weight_kg, package_size,
      handling_notes, delivery_type, distance_km, eta_min,
      estimated_fare, platform_commission, courier_payout, confirmation_pin, scheduled_for, share_token
    ) VALUES (?, ?, 'finding_courier', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user.id,
    d.pickup_address.trim(),
    d.pickup_lat,
    d.pickup_lng,
    d.recipient_name.trim(),
    d.recipient_phone.trim(),
    d.recipient_address.trim(),
    d.recipient_lat,
    d.recipient_lng,
    d.delivery_instructions?.trim() || null,
    d.package_type,
    d.package_description.trim(),
    d.package_weight_kg,
    d.package_size,
    d.handling_notes?.trim() || null,
    d.delivery_type,
    distKm,
    est.eta_min,
    est.estimated_fare,
    est.platform_commission,
    est.courier_payout,
    pin,
    d.scheduled_for?.trim() || null,
    shareToken
  );

  const delivery = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(id);
  broadcastToOnlineDrivers('courier:new_request', delivery);
  res.status(201).json({ delivery });
});

router.get('/available', requireAuth, (req, res) => {
  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(req.user.id);
  if (!dp || dp.verification_status !== 'approved') {
    return res.status(403).json({ error: 'Approved driver verification required' });
  }
  if (!dp.is_online) return res.json({ deliveries: [] });
  const rows = db
    .prepare(`SELECT * FROM courier_deliveries WHERE status = 'finding_courier' AND sender_id != ? ORDER BY created_at DESC`)
    .all(req.user.id);
  res.json({ deliveries: rows });
});

router.get('/history', requireAuth, (req, res) => {
  const mode = req.query.mode === 'driver' ? 'driver' : 'passenger';
  const col = mode === 'driver' ? 'courier_id' : 'sender_id';
  const rows = db
    .prepare(`SELECT * FROM courier_deliveries WHERE ${col} = ? ORDER BY created_at DESC LIMIT 50`)
    .all(req.user.id);
  res.json({ deliveries: rows });
});

router.post('/:id/accept', requireAuth, (req, res) => {
  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(req.user.id);
  if (!dp || dp.verification_status !== 'approved' || !dp.is_online) {
    return res.status(403).json({ error: 'You must be an approved online driver to accept deliveries.' });
  }
  const result = db
    .prepare(`
      UPDATE courier_deliveries
      SET courier_id = ?, status = 'courier_assigned', accepted_at = datetime('now')
      WHERE id = ? AND status = 'finding_courier' AND courier_id IS NULL
    `)
    .run(req.user.id, req.params.id);
  if (result.changes === 0) return res.status(409).json({ error: 'Delivery is no longer available' });

  const delivery = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(req.params.id);
  sendToUser(delivery.sender_id, 'courier:status_update', delivery);
  dispatchPushNotification({
    userId: delivery.sender_id,
    category: 'courier',
    eventType: 'courier_assigned',
    eventKey: `cour_${delivery.id}_assigned`,
    title: 'Courier Assigned',
    body: `A courier is heading to pick up your ${delivery.package_type} from ${delivery.pickup_address}.`,
    data: { screen: 'Home', courierId: delivery.id },
  }).catch(() => {});
  res.json({ delivery });
});

router.post('/:id/status', requireAuth, (req, res) => {
  const schema = z.object({
    status: z.enum([
      'heading_to_pickup',
      'arrived_at_pickup',
      'package_collected',
      'in_transit',
      'approaching_recipient',
    ]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid courier status' });

  const job = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Delivery not found' });
  if (job.courier_id !== req.user.id) return res.status(403).json({ error: 'Only assigned courier can update status' });

  db.prepare(`UPDATE courier_deliveries SET status = ? WHERE id = ?`).run(parsed.data.status, job.id);
  const updated = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(job.id);
  sendToUser(updated.sender_id, 'courier:status_update', updated);
  if (['package_collected', 'in_transit', 'approaching_recipient'].includes(parsed.data.status)) {
    const labelMap = {
      package_collected: ['Package Picked Up', `Your ${updated.package_type} has been collected by the courier.`],
      in_transit: ['Package In Transit', `Your delivery is on the way to ${updated.recipient_address}.`],
      approaching_recipient: ['Courier Approaching', `Courier is approaching ${updated.recipient_name}.`],
    };
    const [title, body] = labelMap[parsed.data.status];
    dispatchPushNotification({
      userId: updated.sender_id,
      category: 'courier',
      eventType: parsed.data.status,
      eventKey: `cour_${updated.id}_${parsed.data.status}`,
      title,
      body,
      data: { screen: 'Home', courierId: updated.id },
    }).catch(() => {});
  }
  res.json({ delivery: updated });
});

router.post('/:id/verify-pin', requireAuth, (req, res) => {
  const schema = z.object({ pin: z.string().length(4) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: '4-digit confirmation PIN required' });

  const job = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Delivery not found' });
  if (job.courier_id !== req.user.id) return res.status(403).json({ error: 'Only assigned courier can complete delivery' });
  if (job.confirmation_pin !== parsed.data.pin) {
    return res.status(400).json({ error: 'Invalid delivery confirmation PIN' });
  }

  db.exec('BEGIN');
  try {
    const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(job.courier_id);
    const newBal = Number((dp.driver_wallet_balance + job.courier_payout).toFixed(2));
    db.prepare(`
      UPDATE driver_profiles
      SET driver_wallet_balance = ?, total_earnings = total_earnings + ?, updated_at = datetime('now')
      WHERE id = ?
    `).run(newBal, job.courier_payout, dp.id);

    db.prepare(`
      INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
      VALUES (?, ?, 'driver', 'ride_earning', ?, ?, ?, ?, 'completed')
    `).run(
      makeId('txn'),
      job.courier_id,
      job.courier_payout,
      newBal,
      `COUR-${job.id}`,
      `Courier delivery earning (${job.package_type}): ${job.pickup_address} → ${job.recipient_address}`
    );

    db.prepare(`
      UPDATE courier_deliveries
      SET status = 'delivered', pin_verified = 1, delivered_at = datetime('now')
      WHERE id = ?
    `).run(job.id);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  const updated = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(job.id);
  sendToUser(updated.sender_id, 'courier:status_update', updated);
  dispatchPushNotification({
    userId: updated.sender_id,
    category: 'courier',
    eventType: 'package_delivered',
    eventKey: `cour_${updated.id}_delivered`,
    title: 'Package Delivered',
    body: `Your ${updated.package_type} was delivered to ${updated.recipient_name} (PIN verified).`,
    data: { screen: 'Activity', courierId: updated.id },
  }).catch(() => {});
  res.json({ delivery: updated });
});

router.post('/:id/cancel', requireAuth, (req, res) => {
  const job = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(req.params.id);
  if (!job) return res.status(404).json({ error: 'Delivery not found' });
  if (job.sender_id !== req.user.id && job.courier_id !== req.user.id) {
    return res.status(403).json({ error: 'Not authorized' });
  }
  if (['delivered', 'cancelled', 'in_transit'].includes(job.status)) {
    return res.status(400).json({ error: `Cannot cancel delivery in status ${job.status}` });
  }
  db.prepare(`UPDATE courier_deliveries SET status = 'cancelled', cancelled_at = datetime('now') WHERE id = ?`).run(job.id);
  const updated = db.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`).get(job.id);
  sendToUser(updated.sender_id, 'courier:status_update', updated);
  if (updated.courier_id) sendToUser(updated.courier_id, 'courier:status_update', updated);
  const otherId = updated.sender_id === req.user.id ? updated.courier_id : updated.sender_id;
  if (otherId) {
    dispatchPushNotification({
      userId: otherId,
      category: 'courier',
      eventType: 'courier_cancelled',
      eventKey: `cour_${updated.id}_cancelled`,
      title: 'Delivery Cancelled',
      body: `Courier delivery (${updated.package_type}) was cancelled.`,
      data: { screen: 'Activity', courierId: updated.id },
    }).catch(() => {});
  }
  res.json({ delivery: updated });
});

export default router;


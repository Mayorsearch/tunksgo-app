import express from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { calculateFareBreakdown, estimateDurationMin, haversineKm, makeId } from '../utils.js';
import { broadcastToOnlineDrivers, sendToUser } from '../realtime.js';
import { dispatchPushNotification } from '../push.js';

const router = express.Router();

function getEnrichedRide(rideId) {
  const ride = db.prepare(`SELECT * FROM rides WHERE id = ?`).get(rideId);
  if (!ride) return null;
  const passenger = db
    .prepare(`SELECT id, full_name, phone, avatar_url, rating_avg, rating_count FROM users WHERE id = ?`)
    .get(ride.passenger_id);
  let driver = null;
  if (ride.driver_id) {
    driver = db
      .prepare(`
        SELECT u.id, u.full_name, u.phone, u.avatar_url,
               dp.vehicle_make, dp.vehicle_model, dp.vehicle_year, dp.vehicle_color,
               dp.plate_number, dp.vehicle_category, dp.rating_avg, dp.rating_count,
               dp.current_lat, dp.current_lng
        FROM users u
        JOIN driver_profiles dp ON dp.user_id = u.id
        WHERE u.id = ?
      `)
      .get(ride.driver_id);
  }
  const messages = db
    .prepare(`SELECT * FROM ride_messages WHERE ride_id = ? ORDER BY created_at ASC`)
    .all(rideId);
  return { ...ride, passenger, driver, messages };
}

router.post('/', requireAuth, (req, res) => {
  const schema = z.object({
    category: z.enum(['Economy', 'Comfort', 'Premium', 'XL']),
    pickup_address: z.string().min(2).max(250),
    pickup_lat: z.number().min(-90).max(90),
    pickup_lng: z.number().min(-180).max(180),
    dropoff_address: z.string().min(2).max(250),
    dropoff_lat: z.number().min(-90).max(90),
    dropoff_lng: z.number().min(-180).max(180),
    payment_method: z
      .enum(['wallet', 'cash', 'wave', 'qmoney', 'afrimoney', 'card', 'stripe', 'paystack'])
      .default('wallet'),
    promo_code: z.string().max(30).optional(),
    scheduled_for: z.string().max(40).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid ride request', details: parsed.error.flatten() });
  }

  const existingActive = db
    .prepare(
      `SELECT id FROM rides WHERE passenger_id = ? AND status IN ('requested','accepted','arriving','arrived','in_progress') LIMIT 1`
    )
    .get(req.user.id);
  if (existingActive) {
    return res.status(409).json({ error: 'You already have an active ride request.' });
  }

  const d = parsed.data;
  const distanceKm = haversineKm(d.pickup_lat, d.pickup_lng, d.dropoff_lat, d.dropoff_lng);
  const durationMin = estimateDurationMin(distanceKm);
  const fare = calculateFareBreakdown(d.category, distanceKm, durationMin);

  let appliedPromo = null;
  let discountAmount = 0;
  if (d.promo_code?.trim()) {
    const promo = db
      .prepare(`SELECT * FROM promo_codes WHERE upper(code) = upper(?) AND is_active = 1`)
      .get(d.promo_code.trim());
    if (promo && (!promo.expires_at || new Date(promo.expires_at) >= new Date())) {
      discountAmount = Math.min(Math.round((fare.total_fare * promo.discount_percent) / 100), promo.max_discount_gmd);
      appliedPromo = promo.code;
      db.prepare(`UPDATE promo_codes SET uses_count = uses_count + 1 WHERE id = ?`).run(promo.id);
    }
  }
  const finalTotalFare = Math.max(0, fare.total_fare - discountAmount);

  if (d.payment_method === 'wallet') {
    const user = db.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`).get(req.user.id);
    if (user.passenger_wallet_balance < finalTotalFare) {
      return res.status(400).json({
        error: `Insufficient wallet balance. Need ${fare.currency_symbol}${finalTotalFare}, available ${fare.currency_symbol}${user.passenger_wallet_balance}.`,
      });
    }
  }

  const rideId = makeId('ride');
  const shareToken = makeId('trk');
  db.prepare(`
    INSERT INTO rides (
      id, passenger_id, category, status,
      pickup_address, pickup_lat, pickup_lng,
      dropoff_address, dropoff_lat, dropoff_lng,
      distance_km, duration_min,
      base_fare, distance_fare, time_fare, surge_multiplier, total_fare,
      platform_commission, driver_payout, payment_method, payment_status,
      promo_code, discount_amount, scheduled_for, share_token
    ) VALUES (?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)
  `).run(
    rideId,
    req.user.id,
    d.category,
    d.pickup_address.trim(),
    d.pickup_lat,
    d.pickup_lng,
    d.dropoff_address.trim(),
    d.dropoff_lat,
    d.dropoff_lng,
    distanceKm,
    durationMin,
    fare.base_fare,
    fare.distance_fare,
    fare.time_fare,
    fare.surge_multiplier,
    finalTotalFare,
    fare.platform_commission,
    fare.driver_payout,
    d.payment_method,
    appliedPromo,
    discountAmount,
    d.scheduled_for?.trim() || null,
    shareToken
  );

  const enriched = getEnrichedRide(rideId);
  broadcastToOnlineDrivers('ride:new_request', enriched, d.category);
  res.status(201).json({ ride: enriched });
});

router.get('/available', requireAuth, (req, res) => {
  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(req.user.id);
  if (!dp || dp.verification_status !== 'approved') {
    return res.status(403).json({ error: 'Approved driver verification required' });
  }
  if (!dp.is_online) {
    return res.json({ rides: [] });
  }
  const rows = db
    .prepare(`
      SELECT r.*, u.full_name as passenger_name, u.rating_avg as passenger_rating
      FROM rides r
      JOIN users u ON u.id = r.passenger_id
      WHERE r.status = 'requested' AND r.category = ? AND r.passenger_id != ?
      ORDER BY r.requested_at DESC
    `)
    .all(dp.vehicle_category, req.user.id);
  res.json({ rides: rows });
});

router.get('/history', requireAuth, (req, res) => {
  const mode = req.query.mode === 'driver' ? 'driver' : 'passenger';
  const col = mode === 'driver' ? 'driver_id' : 'passenger_id';
  const rows = db
    .prepare(`SELECT * FROM rides WHERE ${col} = ? ORDER BY requested_at DESC LIMIT 50`)
    .all(req.user.id);
  res.json({ rides: rows });
});

router.get('/:id', requireAuth, (req, res) => {
  const ride = getEnrichedRide(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  const isAdmin = ['admin', 'super_admin'].includes(req.user.role);
  if (!isAdmin && ride.passenger_id !== req.user.id && ride.driver_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied' });
  }
  res.json({ ride });
});

router.post('/:id/accept', requireAuth, (req, res) => {
  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(req.user.id);
  if (!dp || dp.verification_status !== 'approved' || !dp.is_online) {
    return res.status(403).json({ error: 'You must be an approved online driver to accept rides.' });
  }
  const activeDriverRide = db
    .prepare(
      `SELECT id FROM rides WHERE driver_id = ? AND status IN ('accepted','arriving','arrived','in_progress') LIMIT 1`
    )
    .get(req.user.id);
  if (activeDriverRide) {
    return res.status(409).json({ error: 'Complete your current trip before accepting another.' });
  }

  const ride = db.prepare(`SELECT * FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.passenger_id === req.user.id) {
    return res.status(400).json({ error: 'You cannot accept your own ride request.' });
  }

  const result = db
    .prepare(`
      UPDATE rides
      SET driver_id = ?, status = 'accepted', accepted_at = datetime('now')
      WHERE id = ? AND status = 'requested' AND driver_id IS NULL
    `)
    .run(req.user.id, req.params.id);

  if (result.changes === 0) {
    return res.status(409).json({ error: 'Ride is no longer available' });
  }

  const enriched = getEnrichedRide(req.params.id);
  sendToUser(enriched.passenger_id, 'ride:status_update', enriched);
  dispatchPushNotification({
    userId: enriched.passenger_id,
    category: 'ride',
    eventType: 'ride_accepted',
    eventKey: `ride_${enriched.id}_accepted`,
    title: 'Driver Assigned',
    body: `${enriched.driver?.full_name || 'Your driver'} is on the way to ${enriched.pickup_address}.`,
    data: { screen: 'Home', rideId: enriched.id },
  }).catch(() => {});
  res.json({ ride: enriched });
});

router.post('/:id/decline', requireAuth, (req, res) => {
  res.json({ declined: true, ride_id: req.params.id });
});

router.post('/:id/status', requireAuth, (req, res) => {
  const schema = z.object({
    status: z.enum(['arriving', 'arrived', 'in_progress', 'completed']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid ride status transition' });
  }
  const target = parsed.data.status;
  const ride = db.prepare(`SELECT * FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.driver_id !== req.user.id) {
    return res.status(403).json({ error: 'Only the assigned driver can update trip status' });
  }

  const validTransitions = {
    accepted: ['arriving', 'arrived', 'in_progress'],
    arriving: ['arrived', 'in_progress'],
    arrived: ['in_progress'],
    in_progress: ['completed'],
  };
  if (!validTransitions[ride.status]?.includes(target)) {
    return res.status(400).json({ error: `Cannot transition from ${ride.status} to ${target}` });
  }

  if (target !== 'completed') {
    const timeCol = target === 'arrived' ? ", arrived_at = datetime('now')" : target === 'in_progress' ? ", started_at = datetime('now')" : '';
    db.prepare(`UPDATE rides SET status = ? ${timeCol} WHERE id = ?`).run(target, ride.id);
  } else {
    // Atomic completion + wallet & earnings settlement
    db.exec('BEGIN');
    try {
      let paymentStatus = ride.payment_status;

      if (ride.payment_method === 'wallet') {
        const passenger = db.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`).get(ride.passenger_id);
        if (passenger.passenger_wallet_balance < ride.total_fare) {
          paymentStatus = 'failed';
        } else {
          const newBal = Number((passenger.passenger_wallet_balance - ride.total_fare).toFixed(2));
          db.prepare(`UPDATE users SET passenger_wallet_balance = ? WHERE id = ?`).run(newBal, ride.passenger_id);
          db.prepare(`
            INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, ride_id, status)
            VALUES (?, ?, 'passenger', 'ride_payment', ?, ?, ?, ?, ?, 'completed')
          `).run(
            makeId('txn'),
            ride.passenger_id,
            -ride.total_fare,
            newBal,
            `RIDE-${ride.id}`,
            `Ride payment: ${ride.pickup_address} → ${ride.dropoff_address}`,
            ride.id
          );
          paymentStatus = 'paid';
        }
      } else if (ride.payment_method === 'cash') {
        paymentStatus = 'paid';
      } else {
        // Card / external provider: do not fake real card charges without provider verification
        paymentStatus = 'pending';
      }

      // Credit driver earnings OR record cash commission owed
      const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(ride.driver_id);
      const isCashCollected = ride.payment_method === 'cash';
      const newDriverBal = isCashCollected
        ? dp.driver_wallet_balance
        : Number((dp.driver_wallet_balance + ride.driver_payout).toFixed(2));
      const newCashOwed = isCashCollected
        ? Number(((dp.cash_commission_owed || 0) + ride.platform_commission).toFixed(2))
        : dp.cash_commission_owed || 0;
      const newTotalEarnings = Number((dp.total_earnings + ride.driver_payout).toFixed(2));
      db.prepare(`
        UPDATE driver_profiles
        SET driver_wallet_balance = ?, cash_commission_owed = ?, total_earnings = ?, completed_trips = completed_trips + 1, updated_at = datetime('now')
        WHERE id = ?
      `).run(newDriverBal, newCashOwed, newTotalEarnings, dp.id);

      db.prepare(`
        INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, ride_id, status)
        VALUES (?, ?, 'driver', ?, ?, ?, ?, ?, ?, 'completed')
      `).run(
        makeId('txn'),
        ride.driver_id,
        isCashCollected ? 'commission' : 'ride_earning',
        isCashCollected ? -ride.platform_commission : ride.driver_payout,
        newDriverBal,
        isCashCollected ? `CASH-COMM-${ride.id}` : `EARN-${ride.id}`,
        isCashCollected
          ? `Cash trip commission owed (${ride.category}): ${ride.pickup_address} → ${ride.dropoff_address}`
          : `Trip earning (${ride.category}): ${ride.pickup_address} → ${ride.dropoff_address}`,
        ride.id
      );

      db.prepare(`
        UPDATE rides
        SET status = 'completed', payment_status = ?, completed_at = datetime('now')
        WHERE id = ?
      `).run(paymentStatus, ride.id);

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  const enriched = getEnrichedRide(ride.id);
  sendToUser(enriched.passenger_id, 'ride:status_update', enriched);
  sendToUser(enriched.driver_id, 'ride:status_update', enriched);

  const statusTitles = {
    arriving: ['Driver Arriving', `${enriched.driver?.full_name || 'Your driver'} is heading to your pickup.`],
    arrived: ['Driver Arrived', `${enriched.driver?.full_name || 'Your driver'} has arrived at ${enriched.pickup_address}.`],
    in_progress: ['Trip Started', `You are on your way to ${enriched.dropoff_address}.`],
    completed: ['Trip Completed', `Thanks for riding with TunksGo! Total fare: ${enriched.total_fare}.`],
  };
  const [title, body] = statusTitles[target] || [];
  if (title) {
    dispatchPushNotification({
      userId: enriched.passenger_id,
      category: 'ride',
      eventType: `ride_${target}`,
      eventKey: `ride_${enriched.id}_${target}`,
      title,
      body,
      data: { screen: 'Home', rideId: enriched.id },
    }).catch(() => {});
  }
  res.json({ ride: enriched });
});

router.post('/:id/cancel', requireAuth, (req, res) => {
  const schema = z.object({ reason: z.string().max(250).optional() });
  const parsed = schema.safeParse(req.body || {});
  const ride = db.prepare(`SELECT * FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });

  const isPassenger = ride.passenger_id === req.user.id;
  const isDriver = ride.driver_id === req.user.id;
  if (!isPassenger && !isDriver) {
    return res.status(403).json({ error: 'Not authorized to cancel this ride' });
  }
  if (['completed', 'cancelled', 'in_progress'].includes(ride.status)) {
    return res.status(400).json({ error: `Cannot cancel ride in status ${ride.status}` });
  }

  db.prepare(`
    UPDATE rides
    SET status = 'cancelled', cancelled_by = ?, cancellation_reason = ?, cancelled_at = datetime('now')
    WHERE id = ?
  `).run(isPassenger ? 'passenger' : 'driver', parsed.data?.reason || 'Cancelled by user', ride.id);

  const enriched = getEnrichedRide(ride.id);
  sendToUser(enriched.passenger_id, 'ride:status_update', enriched);
  if (enriched.driver_id) sendToUser(enriched.driver_id, 'ride:status_update', enriched);

  const notifyUserId = isPassenger ? enriched.driver_id : enriched.passenger_id;
  if (notifyUserId) {
    dispatchPushNotification({
      userId: notifyUserId,
      category: 'ride',
      eventType: 'ride_cancelled',
      eventKey: `ride_${enriched.id}_cancelled`,
      title: 'Ride Cancelled',
      body: `Ride (${enriched.pickup_address} → ${enriched.dropoff_address}) was cancelled.`,
      data: { screen: 'Home', rideId: enriched.id },
    }).catch(() => {});
  }
  res.json({ ride: enriched });
});

router.post('/:id/rate', requireAuth, (req, res) => {
  const schema = z.object({
    rating: z.number().int().min(1).max(5),
    review: z.string().max(400).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Rating must be between 1 and 5' });

  const ride = db.prepare(`SELECT * FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.status !== 'completed') {
    return res.status(400).json({ error: 'You can only rate completed trips' });
  }

  if (ride.passenger_id === req.user.id && ride.driver_id) {
    db.prepare(`UPDATE rides SET passenger_rating = ?, passenger_review = ? WHERE id = ?`).run(
      parsed.data.rating,
      parsed.data.review || null,
      ride.id
    );
    const dp = db.prepare(`SELECT rating_avg, rating_count FROM driver_profiles WHERE user_id = ?`).get(ride.driver_id);
    const newCount = dp.rating_count + 1;
    const newAvg = Number((((dp.rating_avg * dp.rating_count) + parsed.data.rating) / newCount).toFixed(2));
    db.prepare(`UPDATE driver_profiles SET rating_avg = ?, rating_count = ? WHERE user_id = ?`).run(
      newAvg,
      newCount,
      ride.driver_id
    );
  } else if (ride.driver_id === req.user.id) {
    db.prepare(`UPDATE rides SET driver_rating = ?, driver_review = ? WHERE id = ?`).run(
      parsed.data.rating,
      parsed.data.review || null,
      ride.id
    );
    const p = db.prepare(`SELECT rating_avg, rating_count FROM users WHERE id = ?`).get(ride.passenger_id);
    const newCount = p.rating_count + 1;
    const newAvg = Number((((p.rating_avg * p.rating_count) + parsed.data.rating) / newCount).toFixed(2));
    db.prepare(`UPDATE users SET rating_avg = ?, rating_count = ? WHERE id = ?`).run(
      newAvg,
      newCount,
      ride.passenger_id
    );
  } else {
    return res.status(403).json({ error: 'Not authorized to rate this ride' });
  }

  res.json({ ride: getEnrichedRide(ride.id) });
});

router.get('/:id/messages', requireAuth, (req, res) => {
  const ride = db.prepare(`SELECT passenger_id, driver_id FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.passenger_id !== req.user.id && ride.driver_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied' });
  }
  const messages = db
    .prepare(`SELECT * FROM ride_messages WHERE ride_id = ? ORDER BY created_at ASC`)
    .all(req.params.id);
  res.json({ messages });
});

router.post('/:id/messages', requireAuth, (req, res) => {
  const schema = z.object({ message: z.string().min(1).max(500) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Message text required' });

  const ride = db.prepare(`SELECT passenger_id, driver_id FROM rides WHERE id = ?`).get(req.params.id);
  if (!ride) return res.status(404).json({ error: 'Ride not found' });
  if (ride.passenger_id !== req.user.id && ride.driver_id !== req.user.id) {
    return res.status(403).json({ error: 'Access denied' });
  }

  const senderRole = ride.passenger_id === req.user.id ? 'passenger' : 'driver';
  const msgId = makeId('msg');
  db.prepare(`
    INSERT INTO ride_messages (id, ride_id, sender_id, sender_role, message)
    VALUES (?, ?, ?, ?, ?)
  `).run(msgId, req.params.id, req.user.id, senderRole, parsed.data.message.trim());

  const msg = db.prepare(`SELECT * FROM ride_messages WHERE id = ?`).get(msgId);
  const recipientId = senderRole === 'passenger' ? ride.driver_id : ride.passenger_id;
  if (recipientId) {
    sendToUser(recipientId, 'ride:message', msg);
    dispatchPushNotification({
      userId: recipientId,
      category: 'chat',
      eventType: 'chat_message',
      eventKey: `msg_${msgId}`,
      title: `New message from ${senderRole === 'passenger' ? 'Passenger' : 'Driver'}`,
      body: msg.message.slice(0, 120),
      data: { screen: 'Chat', rideId: req.params.id },
    }).catch(() => {});
  }
  res.status(201).json({ message: msg });
});

export default router;


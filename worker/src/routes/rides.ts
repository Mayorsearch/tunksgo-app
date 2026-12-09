import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { dispatchPushNotification, ExpoFetchFn } from '../push';
import {
  calculateFareBreakdown,
  CATEGORIES,
  estimateDurationMin,
  getSettingsMap,
  haversineKm,
  json,
  parseJsonBody,
} from '../utils';

interface RideRow {
  id: string;
  passenger_id: string;
  driver_id: string | null;
  category: string;
  status: string;
  pickup_address: string;
  pickup_lat: number;
  pickup_lng: number;
  dropoff_address: string;
  dropoff_lat: number;
  dropoff_lng: number;
  distance_km: number;
  duration_min: number;
  base_fare: number;
  distance_fare: number;
  time_fare: number;
  surge_multiplier: number;
  discount_amount: number;
  promo_code: string | null;
  total_fare: number;
  platform_commission: number;
  driver_payout: number;
  payment_method: string;
  payment_status: string;
  passenger_rating: number | null;
  driver_rating: number | null;
  cancel_reason: string | null;
  cancelled_by: string | null;
  scheduled_for: string | null;
  share_token: string | null;
  created_at: string;
}

async function getEnrichedRide(env: Env, rideId: string) {
  const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
    .bind(rideId)
    .first<RideRow>();
  trackD1Read(1);
  if (!ride) return null;

  const passenger = await env.DB.prepare(
    `SELECT id, full_name, phone, avatar_url, rating_avg, rating_count FROM users WHERE id = ? LIMIT 1`
  )
    .bind(ride.passenger_id)
    .first();
  trackD1Read(1);

  let driver = null;
  if (ride.driver_id) {
    driver = await env.DB.prepare(
      `SELECT u.id, u.full_name, u.phone, u.avatar_url,
              dp.vehicle_make, dp.vehicle_model, dp.vehicle_year, dp.vehicle_color,
              dp.plate_number, dp.vehicle_category, dp.rating_avg, dp.rating_count,
              dp.current_lat, dp.current_lng
       FROM users u
       JOIN driver_profiles dp ON dp.user_id = u.id
       WHERE u.id = ? LIMIT 1`
    )
      .bind(ride.driver_id)
      .first<{ id: string; full_name: string }>();
    trackD1Read(1);
  }

  const { results: messages } = await env.DB.prepare(
    `SELECT *, message as text FROM ride_messages WHERE ride_id = ? ORDER BY created_at ASC LIMIT 100`
  )
    .bind(rideId)
    .all();
  trackD1Read(messages?.length || 1);

  return { ...ride, passenger, driver, messages: messages || [] };
}

async function recordRideStatusHistory(
  env: Env,
  rideId: string,
  fromStatus: string | null,
  toStatus: string,
  changedBy: string,
  _note?: string
) {
  await env.DB.prepare(
    `INSERT INTO ride_status_history (id, ride_id, from_status, to_status, changed_by)
     VALUES (?, ?, ?, ?, ?)`
  )
    .bind(randomId('rsh'), rideId, fromStatus, toStatus, changedBy)
    .run();
  trackD1Write(1);
}

export async function handleRideRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>,
  expoFetch?: ExpoFetchFn
): Promise<Response | null> {
  if (!path.startsWith('/api/rides')) return null;
  if (!user) return json({ error: 'Authentication required' }, 401, cors);

  // POST /api/rides (Request a ride)
  if (path === '/api/rides' && req.method === 'POST') {
    const body = await parseJsonBody<{
      category?: string;
      pickup_address?: string;
      pickup_lat?: number;
      pickup_lng?: number;
      dropoff_address?: string;
      dropoff_lat?: number;
      dropoff_lng?: number;
      payment_method?: string;
      promo_code?: string;
      scheduled_for?: string;
    }>(req);

    const category = body.category && CATEGORIES.includes(body.category as typeof CATEGORIES[number])
      ? body.category
      : null;
    const pickupAddress = typeof body.pickup_address === 'string' ? body.pickup_address.trim() : '';
    const dropoffAddress = typeof body.dropoff_address === 'string' ? body.dropoff_address.trim() : '';
    const pickupLat = Number(body.pickup_lat);
    const pickupLng = Number(body.pickup_lng);
    const dropoffLat = Number(body.dropoff_lat);
    const dropoffLng = Number(body.dropoff_lng);
    const paymentMethod = body.payment_method || 'wallet';

    if (
      !category ||
      pickupAddress.length < 2 ||
      dropoffAddress.length < 2 ||
      !Number.isFinite(pickupLat) ||
      !Number.isFinite(pickupLng) ||
      !Number.isFinite(dropoffLat) ||
      !Number.isFinite(dropoffLng)
    ) {
      return json({ error: 'Invalid ride request' }, 400, cors);
    }

    const allowedPayments = ['wallet', 'cash', 'wave', 'qmoney', 'afrimoney', 'card', 'stripe', 'paystack'];
    if (!allowedPayments.includes(paymentMethod)) {
      return json({ error: 'Unsupported payment method' }, 400, cors);
    }

    const existingActive = await env.DB.prepare(
      `SELECT id FROM rides WHERE passenger_id = ? AND status IN ('requested','accepted','arriving','arrived','in_progress') LIMIT 1`
    )
      .bind(user.id)
      .first();
    trackD1Read(1);
    if (existingActive) {
      return json({ error: 'You already have an active ride request.' }, 409, cors);
    }

    const distanceKm = haversineKm(pickupLat, pickupLng, dropoffLat, dropoffLng);
    const durationMin = estimateDurationMin(distanceKm);
    const settings = await getSettingsMap(env);
    const fare = await calculateFareBreakdown(env, category, distanceKm, durationMin, settings);

    let appliedPromo: string | null = null;
    let discountAmount = 0;
    if (body.promo_code?.trim()) {
      const promo = await env.DB.prepare(
        `SELECT id, code, discount_type, discount_value, max_uses, uses_count
         FROM promo_codes WHERE UPPER(code) = UPPER(?) AND is_active = 1 LIMIT 1`
      )
        .bind(body.promo_code.trim())
        .first<{
          id: string;
          code: string;
          discount_type: string;
          discount_value: number;
          max_uses: number;
          uses_count: number;
        }>();
      trackD1Read(1);

      if (promo && promo.uses_count < promo.max_uses) {
        const promoUpd = await env.DB.prepare(
          `UPDATE promo_codes SET uses_count = uses_count + 1 WHERE id = ? AND uses_count < max_uses`
        )
          .bind(promo.id)
          .run();
        trackD1Write(1);
        if (promoUpd.meta.changes === 1) {
          discountAmount =
            promo.discount_type === 'percent'
              ? Math.round((fare.total_fare * promo.discount_value) / 100)
              : Math.min(fare.total_fare, promo.discount_value);
          appliedPromo = promo.code;
        }
      }
    }

    const finalTotalFare = Math.max(0, fare.total_fare - discountAmount);
    if (paymentMethod === 'wallet' && Number(user.passenger_wallet_balance || 0) < finalTotalFare) {
      return json(
        {
          error: `Insufficient wallet balance. Need ${fare.currency_symbol}${finalTotalFare}, available ${fare.currency_symbol}${Number(user.passenger_wallet_balance || 0)}.`,
        },
        400,
        cors
      );
    }

    const rideId = randomId('ride');
    const shareToken = randomId('trk');
    await env.DB.prepare(
      `INSERT INTO rides (
        id, passenger_id, category, status,
        pickup_address, pickup_lat, pickup_lng,
        dropoff_address, dropoff_lat, dropoff_lng,
        distance_km, duration_min,
        base_fare, distance_fare, time_fare, surge_multiplier,
        discount_amount, promo_code,
        total_fare, platform_commission, driver_payout,
        payment_method, payment_status, scheduled_for, share_token
      ) VALUES (?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
    )
      .bind(
        rideId,
        user.id,
        category,
        pickupAddress,
        pickupLat,
        pickupLng,
        dropoffAddress,
        dropoffLat,
        dropoffLng,
        distanceKm,
        durationMin,
        fare.base_fare,
        fare.distance_fare,
        fare.time_fare,
        fare.surge_multiplier,
        discountAmount,
        appliedPromo,
        finalTotalFare,
        fare.platform_commission,
        fare.driver_payout,
        paymentMethod,
        body.scheduled_for || null,
        shareToken
      )
      .run();
    trackD1Write(1);

    await recordRideStatusHistory(env, rideId, null, 'requested', user.id, 'Ride requested');
    const enriched = await getEnrichedRide(env, rideId);
    return json({ ride: enriched }, 201, cors);
  }

  // GET /api/rides/available (Driver feed)
  if (path === '/api/rides/available' && req.method === 'GET') {
    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
      .bind(user.id)
      .first<{ verification_status: string; is_online: number; vehicle_category: string }>();
    trackD1Read(1);

    if (!dp || dp.verification_status !== 'approved') {
      return json({ error: 'Only approved drivers can view ride requests', rides: [] }, 403, cors);
    }

    const { results } = await env.DB.prepare(
      `SELECT r.*, u.full_name as passenger_name, u.rating_avg as passenger_rating_avg
       FROM rides r
       JOIN users u ON u.id = r.passenger_id
       WHERE r.status = 'requested' AND r.passenger_id != ?
       ORDER BY r.created_at DESC LIMIT 20`
    )
      .bind(user.id)
      .all();
    trackD1Read(results?.length || 1);
    return json({ rides: results || [] }, 200, cors);
  }

  // GET /api/rides/history
  if (path === '/api/rides/history' && req.method === 'GET') {
    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') || user.active_mode;
    const sql =
      mode === 'driver'
        ? `SELECT r.*, u.full_name as counterparty_name FROM rides r JOIN users u ON u.id = r.passenger_id WHERE r.driver_id = ? ORDER BY r.created_at DESC LIMIT 40`
        : `SELECT r.*, u.full_name as counterparty_name FROM rides r LEFT JOIN users u ON u.id = r.driver_id WHERE r.passenger_id = ? ORDER BY r.created_at DESC LIMIT 40`;

    const { results } = await env.DB.prepare(sql).bind(user.id).all();
    trackD1Read(results?.length || 1);
    return json({ rides: results || [] }, 200, cors);
  }

  // GET /api/rides/:id
  const singleMatch = path.match(/^\/api\/rides\/([^/]+)$/);
  if (singleMatch && req.method === 'GET') {
    const enriched = await getEnrichedRide(env, singleMatch[1]);
    if (!enriched) return json({ error: 'Ride not found' }, 404, cors);
    if (
      enriched.passenger_id !== user.id &&
      enriched.driver_id !== user.id &&
      user.role !== 'admin' &&
      user.role !== 'super_admin'
    ) {
      return json({ error: 'Forbidden' }, 403, cors);
    }
    return json({ ride: enriched }, 200, cors);
  }

  // POST /api/rides/:id/accept (Atomic conditional update)
  const acceptMatch = path.match(/^\/api\/rides\/([^/]+)\/accept$/);
  if (acceptMatch && req.method === 'POST') {
    const rideId = acceptMatch[1];
    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
      .bind(user.id)
      .first<{ verification_status: string; is_online: number }>();
    trackD1Read(1);
    if (!dp || dp.verification_status !== 'approved') {
      return json({ error: 'Driver profile must be verified before accepting rides.' }, 403, cors);
    }

    const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
      .bind(rideId)
      .first<RideRow>();
    trackD1Read(1);
    if (!ride) return json({ error: 'Ride not found' }, 404, cors);
    if (ride.passenger_id === user.id) {
      return json({ error: 'You cannot accept your own ride request.' }, 400, cors);
    }

    const updateRes = await env.DB.prepare(
      `UPDATE rides
       SET driver_id = ?, status = 'accepted', accepted_at = datetime('now')
       WHERE id = ? AND status = 'requested' AND driver_id IS NULL`
    )
      .bind(user.id, rideId)
      .run();
    trackD1Write(1);

    if (!updateRes.meta.changes) {
      return json({ error: 'Ride is no longer available' }, 409, cors);
    }

    await recordRideStatusHistory(env, rideId, 'requested', 'accepted', user.id, 'Driver accepted');
    const enriched = await getEnrichedRide(env, rideId);
    if (enriched) {
      await dispatchPushNotification(
        env,
        {
          userId: enriched.passenger_id,
          category: 'ride',
          eventType: 'ride_accepted',
          eventKey: `ride_${enriched.id}_accepted`,
          title: 'Driver Assigned',
          body: `${enriched.driver?.full_name || 'Your driver'} is on the way to ${enriched.pickup_address}.`,
          data: { screen: 'Home', rideId: enriched.id },
        },
        expoFetch
      ).catch(() => {});
    }
    return json({ ride: enriched }, 200, cors);
  }

  // POST /api/rides/:id/decline
  const declineMatch = path.match(/^\/api\/rides\/([^/]+)\/decline$/);
  if (declineMatch && req.method === 'POST') {
    return json({ declined: true, ride_id: declineMatch[1] }, 200, cors);
  }

  // POST /api/rides/:id/status
  const statusMatch = path.match(/^\/api\/rides\/([^/]+)\/status$/);
  if (statusMatch && req.method === 'POST') {
    const rideId = statusMatch[1];
    const body = await parseJsonBody<{ status?: string }>(req);
    const target = body.status || '';
    if (!['arriving', 'arrived', 'in_progress', 'completed'].includes(target)) {
      return json({ error: 'Invalid ride status transition' }, 400, cors);
    }

    const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
      .bind(rideId)
      .first<RideRow>();
    trackD1Read(1);
    if (!ride) return json({ error: 'Ride not found' }, 404, cors);
    if (ride.driver_id !== user.id) {
      return json({ error: 'Only the assigned driver can update trip status' }, 403, cors);
    }

    const validTransitions: Record<string, string[]> = {
      accepted: ['arriving', 'arrived', 'in_progress'],
      arriving: ['arrived', 'in_progress'],
      arrived: ['in_progress'],
      in_progress: ['completed'],
    };
    if (!validTransitions[ride.status]?.includes(target)) {
      return json({ error: `Cannot transition from ${ride.status} to ${target}` }, 400, cors);
    }

    if (target !== 'completed') {
      const timeCol =
        target === 'arrived'
          ? ", arrived_at = datetime('now')"
          : target === 'in_progress'
            ? ", started_at = datetime('now')"
            : '';
      const upd = await env.DB.prepare(
        `UPDATE rides SET status = ? ${timeCol} WHERE id = ? AND status = ?`
      )
        .bind(target, ride.id, ride.status)
        .run();
      trackD1Write(1);
      if (!upd.meta.changes) {
        return json({ error: 'Ride status changed concurrently' }, 409, cors);
      }
      await recordRideStatusHistory(env, ride.id, ride.status, target, user.id);
    } else {
      // Atomic completion guard
      const lockRes = await env.DB.prepare(
        `UPDATE rides SET status = 'completed', completed_at = datetime('now')
         WHERE id = ? AND status = 'in_progress'`
      )
        .bind(ride.id)
        .run();
      trackD1Write(1);
      if (!lockRes.meta.changes) {
        return json({ error: 'Ride already completed or status changed' }, 409, cors);
      }

      let paymentStatus = ride.payment_status;
      if (ride.payment_method === 'wallet') {
        // Atomic wallet deduction with balance guard
        const debitRes = await env.DB.prepare(
          `UPDATE users
           SET passenger_wallet_balance = ROUND(passenger_wallet_balance - ?, 2)
           WHERE id = ? AND passenger_wallet_balance >= ?`
        )
          .bind(ride.total_fare, ride.passenger_id, ride.total_fare)
          .run();
        trackD1Write(1);

        if (debitRes.meta.changes === 1) {
          const updatedPassenger = await env.DB.prepare(
            `SELECT passenger_wallet_balance FROM users WHERE id = ?`
          )
            .bind(ride.passenger_id)
            .first<{ passenger_wallet_balance: number }>();
          trackD1Read(1);
          await env.DB.prepare(
            `INSERT INTO wallet_transactions
             (id, user_id, wallet_type, type, amount, balance_after, reference, description, ride_id, status, idempotency_key)
             VALUES (?, ?, 'passenger', 'ride_payment', ?, ?, ?, ?, ?, 'completed', ?)`
          )
            .bind(
              randomId('txn'),
              ride.passenger_id,
              -ride.total_fare,
              updatedPassenger?.passenger_wallet_balance ?? 0,
              `RIDE-${ride.id}`,
              `Ride payment: ${ride.pickup_address} -> ${ride.dropoff_address}`,
              ride.id,
              `ride_pay_${ride.id}`
            )
            .run();
          trackD1Write(1);
          paymentStatus = 'paid';
        } else {
          paymentStatus = 'failed';
        }
      } else if (ride.payment_method === 'cash') {
        paymentStatus = 'paid';
      } else {
        paymentStatus = 'pending';
      }

      await env.DB.prepare(`UPDATE rides SET payment_status = ? WHERE id = ?`)
        .bind(paymentStatus, ride.id)
        .run();
      trackD1Write(1);

      const isCashCollected = ride.payment_method === 'cash';
      if (isCashCollected) {
        await env.DB.prepare(
          `UPDATE driver_profiles
           SET completed_trips = completed_trips + 1,
               cash_commission_owed = ROUND(cash_commission_owed + ?, 2),
               updated_at = datetime('now')
           WHERE user_id = ?`
        )
          .bind(ride.platform_commission, ride.driver_id)
          .run();
        trackD1Write(1);
      } else if (paymentStatus === 'paid') {
        await env.DB.prepare(
          `UPDATE driver_profiles
           SET completed_trips = completed_trips + 1,
               driver_wallet_balance = ROUND(driver_wallet_balance + ?, 2),
               total_earnings = ROUND(total_earnings + ?, 2),
               updated_at = datetime('now')
           WHERE user_id = ?`
        )
          .bind(ride.driver_payout, ride.driver_payout, ride.driver_id)
          .run();
        trackD1Write(1);

        const dp = await env.DB.prepare(
          `SELECT driver_wallet_balance FROM driver_profiles WHERE user_id = ?`
        )
          .bind(ride.driver_id)
          .first<{ driver_wallet_balance: number }>();
        trackD1Read(1);
        await env.DB.prepare(
          `INSERT INTO wallet_transactions
           (id, user_id, wallet_type, type, amount, balance_after, reference, description, ride_id, status, idempotency_key)
           VALUES (?, ?, 'driver', 'ride_earning', ?, ?, ?, ?, ?, 'completed', ?)`
        )
          .bind(
            randomId('txn'),
            ride.driver_id,
            ride.driver_payout,
            dp?.driver_wallet_balance ?? ride.driver_payout,
            `EARN-${ride.id}`,
            `Driver earnings for trip ${ride.id}`,
            ride.id,
            `ride_earn_${ride.id}`
          )
          .run();
        trackD1Write(1);
      } else {
        await env.DB.prepare(
          `UPDATE driver_profiles SET completed_trips = completed_trips + 1, updated_at = datetime('now') WHERE user_id = ?`
        )
          .bind(ride.driver_id)
          .run();
        trackD1Write(1);
      }

      await recordRideStatusHistory(env, ride.id, ride.status, 'completed', user.id);
    }

    const enriched = await getEnrichedRide(env, ride.id);
    if (enriched && (target === 'arrived' || target === 'in_progress' || target === 'completed')) {
      const notifMeta: Record<string, { eventType: string; title: string; body: string }> = {
        arrived: {
          eventType: 'ride_arrived',
          title: 'Driver Arrived',
          body: `Your driver has arrived at ${enriched.pickup_address}.`,
        },
        in_progress: {
          eventType: 'ride_started',
          title: 'Trip Started',
          body: `Heading to ${enriched.dropoff_address}.`,
        },
        completed: {
          eventType: 'ride_completed',
          title: 'Trip Completed',
          body: `You arrived at ${enriched.dropoff_address}. Total fare: D${enriched.total_fare}.`,
        },
      };
      const meta = notifMeta[target];
      await dispatchPushNotification(
        env,
        {
          userId: enriched.passenger_id,
          category: 'ride',
          eventType: meta.eventType,
          eventKey: `ride_${enriched.id}_${target}`,
          title: meta.title,
          body: meta.body,
          data: { screen: 'Home', rideId: enriched.id },
        },
        expoFetch
      ).catch(() => {});
    }

    return json({ ride: enriched }, 200, cors);
  }

  // POST /api/rides/:id/cancel
  const cancelMatch = path.match(/^\/api\/rides\/([^/]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const rideId = cancelMatch[1];
    const body = await parseJsonBody<{ reason?: string }>(req);
    const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
      .bind(rideId)
      .first<RideRow>();
    trackD1Read(1);
    if (!ride) return json({ error: 'Ride not found' }, 404, cors);
    if (ride.passenger_id !== user.id && ride.driver_id !== user.id) {
      return json({ error: 'Forbidden' }, 403, cors);
    }
    if (ride.status === 'completed' || ride.status === 'cancelled') {
      return json({ error: 'Ride cannot be cancelled now' }, 400, cors);
    }

    const cancelledBy = ride.passenger_id === user.id ? 'passenger' : 'driver';
    const upd = await env.DB.prepare(
      `UPDATE rides SET status = 'cancelled', cancel_reason = ?, cancelled_by = ?, cancelled_at = datetime('now')
       WHERE id = ? AND status NOT IN ('completed', 'cancelled')`
    )
      .bind(body.reason || 'Cancelled by user', cancelledBy, ride.id)
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) {
      return json({ error: 'Ride cannot be cancelled now' }, 409, cors);
    }

    await recordRideStatusHistory(env, ride.id, ride.status, 'cancelled', user.id, body.reason);
    const enriched = await getEnrichedRide(env, ride.id);

    const otherUserId = cancelledBy === 'passenger' ? ride.driver_id : ride.passenger_id;
    if (otherUserId) {
      await dispatchPushNotification(
        env,
        {
          userId: otherUserId,
          category: 'ride',
          eventType: 'ride_cancelled',
          eventKey: `ride_${ride.id}_cancelled`,
          title: 'Ride Cancelled',
          body: `The ride was cancelled by the ${cancelledBy}.`,
          data: { screen: 'Home', rideId: ride.id },
        },
        expoFetch
      ).catch(() => {});
    }
    return json({ ride: enriched }, 200, cors);
  }

  // POST /api/rides/:id/rate
  const rateMatch = path.match(/^\/api\/rides\/([^/]+)\/rate$/);
  if (rateMatch && req.method === 'POST') {
    const rideId = rateMatch[1];
    const body = await parseJsonBody<{ rating?: number; comment?: string }>(req);
    const rating = Number(body.rating);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return json({ error: 'Rating must be between 1 and 5' }, 400, cors);
    }

    const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
      .bind(rideId)
      .first<RideRow>();
    trackD1Read(1);
    if (!ride || ride.status !== 'completed') {
      return json({ error: 'Only completed rides can be rated' }, 400, cors);
    }

    if (ride.passenger_id === user.id && ride.driver_id) {
      await env.DB.prepare(`UPDATE rides SET driver_rating = ? WHERE id = ?`).bind(rating, ride.id).run();
      trackD1Write(1);
      const dp = await env.DB.prepare(
        `SELECT rating_avg, rating_count FROM driver_profiles WHERE user_id = ?`
      )
        .bind(ride.driver_id)
        .first<{ rating_avg: number; rating_count: number }>();
      trackD1Read(1);
      if (dp) {
        const count = dp.rating_count + 1;
        const avg = Number(((dp.rating_avg * dp.rating_count + rating) / count).toFixed(2));
        await env.DB.prepare(
          `UPDATE driver_profiles SET rating_avg = ?, rating_count = ? WHERE user_id = ?`
        )
          .bind(avg, count, ride.driver_id)
          .run();
        trackD1Write(1);
      }
    } else if (ride.driver_id === user.id) {
      await env.DB.prepare(`UPDATE rides SET passenger_rating = ? WHERE id = ?`).bind(rating, ride.id).run();
      trackD1Write(1);
      const pu = await env.DB.prepare(`SELECT rating_avg, rating_count FROM users WHERE id = ?`)
        .bind(ride.passenger_id)
        .first<{ rating_avg: number; rating_count: number }>();
      trackD1Read(1);
      if (pu) {
        const count = pu.rating_count + 1;
        const avg = Number(((pu.rating_avg * pu.rating_count + rating) / count).toFixed(2));
        await env.DB.prepare(`UPDATE users SET rating_avg = ?, rating_count = ? WHERE id = ?`)
          .bind(avg, count, ride.passenger_id)
          .run();
        trackD1Write(1);
      }
    } else {
      return json({ error: 'Forbidden' }, 403, cors);
    }

    return json({ ride: await getEnrichedRide(env, ride.id) }, 200, cors);
  }

  // GET /api/rides/:id/messages
  const msgMatch = path.match(/^\/api\/rides\/([^/]+)\/messages$/);
  if (msgMatch && req.method === 'GET') {
    const rideId = msgMatch[1];
    const ride = await env.DB.prepare(
      `SELECT id, passenger_id, driver_id FROM rides WHERE id = ? LIMIT 1`
    )
      .bind(rideId)
      .first<{ id: string; passenger_id: string; driver_id: string | null }>();
    trackD1Read(1);
    if (!ride) return json({ error: 'Ride not found' }, 404, cors);
    if (ride.passenger_id !== user.id && ride.driver_id !== user.id && user.role !== 'admin' && user.role !== 'super_admin') {
      return json({ error: 'Forbidden' }, 403, cors);
    }

    const url = new URL(req.url);
    const since = url.searchParams.get('since');
    const sql = since
      ? `SELECT *, message as text FROM ride_messages WHERE ride_id = ? AND created_at > ? ORDER BY created_at ASC LIMIT 50`
      : `SELECT *, message as text FROM ride_messages WHERE ride_id = ? ORDER BY created_at ASC LIMIT 100`;
    const { results } = since
      ? await env.DB.prepare(sql).bind(ride.id, since).all()
      : await env.DB.prepare(sql).bind(ride.id).all();
    trackD1Read(results?.length || 1);
    return json({ messages: results || [] }, 200, cors);
  }

  // POST /api/rides/:id/messages
  if (msgMatch && req.method === 'POST') {
    const rideId = msgMatch[1];
    const body = await parseJsonBody<{ text?: string }>(req);
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    if (!text || text.length > 500) {
      return json({ error: 'Message text required (max 500 chars)' }, 400, cors);
    }

    const ride = await env.DB.prepare(`SELECT * FROM rides WHERE id = ? LIMIT 1`)
      .bind(rideId)
      .first<RideRow>();
    trackD1Read(1);
    if (!ride) return json({ error: 'Ride not found' }, 404, cors);
    if (ride.passenger_id !== user.id && ride.driver_id !== user.id) {
      return json({ error: 'Forbidden' }, 403, cors);
    }

    const msgId = randomId('msg');
    const senderRole = ride.passenger_id === user.id ? 'passenger' : 'driver';
    await env.DB.prepare(
      `INSERT INTO ride_messages (id, ride_id, sender_id, sender_role, message) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(msgId, ride.id, user.id, senderRole, text)
      .run();
    trackD1Write(1);

    const message = await env.DB.prepare(`SELECT *, message as text FROM ride_messages WHERE id = ?`)
      .bind(msgId)
      .first();
    trackD1Read(1);

    const recipientId = ride.passenger_id === user.id ? ride.driver_id : ride.passenger_id;
    if (recipientId) {
      await dispatchPushNotification(
        env,
        {
          userId: recipientId,
          category: 'chat',
          eventType: 'chat_message',
          eventKey: `chat_${msgId}`,
          title: `Message from ${user.full_name}`,
          body: text.slice(0, 120),
          data: { screen: 'Chat', rideId: ride.id },
        },
        expoFetch
      ).catch(() => {});
    }

    return json({ message }, 201, cors);
  }

  return null;
}

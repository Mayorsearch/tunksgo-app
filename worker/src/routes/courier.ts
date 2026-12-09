import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { dispatchPushNotification, ExpoFetchFn } from '../push';
import {
  DEFAULT_CURRENCY_CODE,
  DEFAULT_CURRENCY_SYMBOL,
  getSettingsMap,
  haversineKm,
  json,
  parseJsonBody,
} from '../utils';

const PKG_MULTIPLIERS: Record<string, number> = {
  Documents: 1.0,
  'Small parcel': 1.15,
  'Medium parcel': 1.4,
  'Large parcel': 1.75,
  Other: 1.3,
};

const VALID_PKG_TYPES = Object.keys(PKG_MULTIPLIERS);

function calcCourierEstimate(
  distanceKm: number,
  packageType: string,
  deliveryType: string,
  settings: Record<string, string>
) {
  const isExpress = deliveryType === 'Express';
  const base = Number(
    isExpress ? settings.courier_base_express || 120 : settings.courier_base_standard || 80
  );
  const perKm = Number(
    isExpress ? settings.courier_per_km_express || 28 : settings.courier_per_km_standard || 20
  );
  const commissionRate = Number(
    settings.courier_commission_rate || settings.commission_rate || 0.2
  );
  const mult = PKG_MULTIPLIERS[packageType] || 1.2;

  const estimatedFare = Math.round((base + distanceKm * perKm) * mult);
  const platformCommission = Math.round(estimatedFare * commissionRate);
  const courierPayout = estimatedFare - platformCommission;
  const etaMin = isExpress
    ? Math.max(15, Math.round((distanceKm / 30) * 60 + 8))
    : Math.max(30, Math.round((distanceKm / 22) * 60 + 18));

  return {
    currency_code: settings.currency_code || DEFAULT_CURRENCY_CODE,
    currency_symbol: settings.currency_symbol || DEFAULT_CURRENCY_SYMBOL,
    distance_km: distanceKm,
    eta_min: etaMin,
    estimated_fare: estimatedFare,
    platform_commission: platformCommission,
    courier_payout: courierPayout,
  };
}

function generatePin4(): string {
  const arr = crypto.getRandomValues(new Uint32Array(1));
  return String(1000 + (arr[0] % 9000));
}

interface CourierRow {
  id: string;
  sender_id: string;
  courier_id: string | null;
  status: string;
  delivery_type: string;
  package_type: string;
  package_description: string;
  pickup_address: string;
  recipient_name: string;
  recipient_address: string;
  estimated_fare: number;
  platform_commission: number;
  courier_payout: number;
  confirmation_pin: string;
  pin_attempts: number;
  pin_verified: number;
}

export async function handleCourierRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>,
  expoFetch?: ExpoFetchFn
): Promise<Response | null> {
  if (!path.startsWith('/api/courier')) return null;
  if (!user) return json({ error: 'Authentication required' }, 401, cors);

  // POST /api/courier/estimate
  if (path === '/api/courier/estimate' && req.method === 'POST') {
    const body = await parseJsonBody<{
      pickup_lat?: number;
      pickup_lng?: number;
      recipient_lat?: number;
      recipient_lng?: number;
      package_type?: string;
    }>(req);

    const pickupLat = Number(body.pickup_lat);
    const pickupLng = Number(body.pickup_lng);
    const recipientLat = Number(body.recipient_lat);
    const recipientLng = Number(body.recipient_lng);
    const packageType = body.package_type || '';

    if (
      !Number.isFinite(pickupLat) ||
      !Number.isFinite(pickupLng) ||
      !Number.isFinite(recipientLat) ||
      !Number.isFinite(recipientLng) ||
      !VALID_PKG_TYPES.includes(packageType)
    ) {
      return json({ error: 'Invalid courier estimate payload' }, 400, cors);
    }

    const distKm = haversineKm(pickupLat, pickupLng, recipientLat, recipientLng);
    const settings = await getSettingsMap(env);
    return json(
      {
        distance_km: distKm,
        standard: calcCourierEstimate(distKm, packageType, 'Standard', settings),
        express: calcCourierEstimate(distKm, packageType, 'Express', settings),
      },
      200,
      cors
    );
  }

  // POST /api/courier (Create courier delivery)
  if (path === '/api/courier' && req.method === 'POST') {
    const body = await parseJsonBody<{
      pickup_address?: string;
      pickup_lat?: number;
      pickup_lng?: number;
      recipient_name?: string;
      recipient_phone?: string;
      recipient_address?: string;
      recipient_lat?: number;
      recipient_lng?: number;
      delivery_instructions?: string;
      package_type?: string;
      package_description?: string;
      package_weight_kg?: string;
      package_size?: string;
      delivery_type?: string;
      payment_method?: string;
    }>(req);

    const pickupAddress = typeof body.pickup_address === 'string' ? body.pickup_address.trim() : '';
    const recipientName = typeof body.recipient_name === 'string' ? body.recipient_name.trim() : '';
    const recipientPhone = typeof body.recipient_phone === 'string' ? body.recipient_phone.trim() : '';
    const recipientAddress =
      typeof body.recipient_address === 'string' ? body.recipient_address.trim() : '';
    const packageDesc =
      typeof body.package_description === 'string' ? body.package_description.trim() : '';
    const packageType = body.package_type || '';
    const deliveryType = body.delivery_type === 'Express' ? 'Express' : 'Standard';
    const paymentMethod = body.payment_method || 'wallet';

    const pickupLat = Number(body.pickup_lat);
    const pickupLng = Number(body.pickup_lng);
    const recipientLat = Number(body.recipient_lat);
    const recipientLng = Number(body.recipient_lng);

    if (
      pickupAddress.length < 2 ||
      recipientName.length < 2 ||
      recipientPhone.length < 7 ||
      recipientAddress.length < 2 ||
      packageDesc.length < 2 ||
      !VALID_PKG_TYPES.includes(packageType) ||
      !Number.isFinite(pickupLat) ||
      !Number.isFinite(pickupLng) ||
      !Number.isFinite(recipientLat) ||
      !Number.isFinite(recipientLng)
    ) {
      return json({ error: 'Invalid courier request' }, 400, cors);
    }

    const distKm = haversineKm(pickupLat, pickupLng, recipientLat, recipientLng);
    const settings = await getSettingsMap(env);
    const est = calcCourierEstimate(distKm, packageType, deliveryType, settings);

    if (paymentMethod === 'wallet' && Number(user.passenger_wallet_balance || 0) < est.estimated_fare) {
      return json(
        {
          error: `Insufficient wallet balance for courier delivery (need ${est.currency_symbol}${est.estimated_fare}).`,
        },
        400,
        cors
      );
    }

    const id = randomId('cour');
    const pin = generatePin4();
    const shareToken = randomId('ctrk');

    await env.DB.prepare(
      `INSERT INTO courier_deliveries (
        id, sender_id, status, delivery_type, package_type, package_description,
        package_weight_kg, package_size,
        pickup_address, pickup_lat, pickup_lng,
        recipient_name, recipient_phone, recipient_address, recipient_lat, recipient_lng,
        delivery_instructions, distance_km, eta_min,
        estimated_fare, platform_commission, courier_payout,
        confirmation_pin, share_token
      ) VALUES (?, ?, 'finding_courier', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        user.id,
        deliveryType,
        packageType,
        packageDesc,
        body.package_weight_kg || '1',
        body.package_size || 'S',
        pickupAddress,
        pickupLat,
        pickupLng,
        recipientName,
        recipientPhone,
        recipientAddress,
        recipientLat,
        recipientLng,
        body.delivery_instructions || '',
        distKm,
        est.eta_min,
        est.estimated_fare,
        est.platform_commission,
        est.courier_payout,
        pin,
        shareToken
      )
      .run();
    trackD1Write(1);

    const delivery = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`)
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ delivery }, 201, cors);
  }

  // GET /api/courier/available
  if (path === '/api/courier/available' && req.method === 'GET') {
    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
      .bind(user.id)
      .first<{ verification_status: string }>();
    trackD1Read(1);
    if (!dp || dp.verification_status !== 'approved') {
      return json({ error: 'Only approved drivers can view courier jobs', deliveries: [] }, 403, cors);
    }

    const { results } = await env.DB.prepare(
      `SELECT c.*, u.full_name as sender_name
       FROM courier_deliveries c
       JOIN users u ON u.id = c.sender_id
       WHERE c.status = 'finding_courier' AND c.sender_id != ?
       ORDER BY c.created_at DESC LIMIT 20`
    )
      .bind(user.id)
      .all();
    trackD1Read(results?.length || 1);
    return json({ deliveries: results || [] }, 200, cors);
  }

  // GET /api/courier/history
  if (path === '/api/courier/history' && req.method === 'GET') {
    const url = new URL(req.url);
    const mode = url.searchParams.get('mode') || user.active_mode;
    const sql =
      mode === 'driver'
        ? `SELECT * FROM courier_deliveries WHERE courier_id = ? ORDER BY created_at DESC LIMIT 30`
        : `SELECT * FROM courier_deliveries WHERE sender_id = ? ORDER BY created_at DESC LIMIT 30`;
    const { results } = await env.DB.prepare(sql).bind(user.id).all();
    trackD1Read(results?.length || 1);
    return json({ deliveries: results || [] }, 200, cors);
  }

  // POST /api/courier/:id/accept
  const acceptMatch = path.match(/^\/api\/courier\/([^/]+)\/accept$/);
  if (acceptMatch && req.method === 'POST') {
    const courierJobId = acceptMatch[1];
    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
      .bind(user.id)
      .first<{ verification_status: string }>();
    trackD1Read(1);
    if (!dp || dp.verification_status !== 'approved') {
      return json({ error: 'Only verified drivers can accept courier deliveries' }, 403, cors);
    }

    const job = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ? LIMIT 1`)
      .bind(courierJobId)
      .first<CourierRow>();
    trackD1Read(1);
    if (!job) return json({ error: 'Delivery not found' }, 404, cors);
    if (job.sender_id === user.id) {
      return json({ error: 'Cannot accept your own courier order' }, 400, cors);
    }

    const upd = await env.DB.prepare(
      `UPDATE courier_deliveries
       SET courier_id = ?, status = 'courier_assigned', accepted_at = datetime('now')
       WHERE id = ? AND status = 'finding_courier' AND courier_id IS NULL`
    )
      .bind(user.id, job.id)
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) {
      return json({ error: 'Delivery already assigned' }, 409, cors);
    }

    const updated = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`)
      .bind(job.id)
      .first<CourierRow>();
    trackD1Read(1);

    if (updated) {
      await dispatchPushNotification(
        env,
        {
          userId: updated.sender_id,
          category: 'courier',
          eventType: 'courier_assigned',
          eventKey: `cour_${updated.id}_assigned`,
          title: 'Courier Assigned',
          body: `A courier has accepted your ${updated.package_type} delivery to ${updated.recipient_name}.`,
          data: { screen: 'Home', courierId: updated.id },
        },
        expoFetch
      ).catch(() => {});
    }
    return json({ delivery: updated }, 200, cors);
  }

  // POST /api/courier/:id/status
  const statusMatch = path.match(/^\/api\/courier\/([^/]+)\/status$/);
  if (statusMatch && req.method === 'POST') {
    const jobId = statusMatch[1];
    const body = await parseJsonBody<{ status?: string }>(req);
    const allowed = [
      'heading_to_pickup',
      'arrived_at_pickup',
      'package_collected',
      'in_transit',
      'approaching_recipient',
    ];
    if (!body.status || !allowed.includes(body.status)) {
      return json({ error: 'Invalid courier status' }, 400, cors);
    }

    const job = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ? LIMIT 1`)
      .bind(jobId)
      .first<CourierRow>();
    trackD1Read(1);
    if (!job) return json({ error: 'Delivery not found' }, 404, cors);
    if (job.courier_id !== user.id) {
      return json({ error: 'Only assigned courier can update status' }, 403, cors);
    }

    await env.DB.prepare(`UPDATE courier_deliveries SET status = ? WHERE id = ?`)
      .bind(body.status, job.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`)
      .bind(job.id)
      .first<CourierRow>();
    trackD1Read(1);

    if (
      updated &&
      ['package_collected', 'in_transit', 'approaching_recipient'].includes(body.status)
    ) {
      const labelMap: Record<string, [string, string]> = {
        package_collected: [
          'Package Picked Up',
          `Your ${updated.package_type} has been collected by the courier.`,
        ],
        in_transit: [
          'Package In Transit',
          `Your delivery is on the way to ${updated.recipient_address}.`,
        ],
        approaching_recipient: [
          'Courier Approaching',
          `Courier is approaching ${updated.recipient_name}.`,
        ],
      };
      const [title, msgBody] = labelMap[body.status];
      await dispatchPushNotification(
        env,
        {
          userId: updated.sender_id,
          category: 'courier',
          eventType: body.status,
          eventKey: `cour_${updated.id}_${body.status}`,
          title,
          body: msgBody,
          data: { screen: 'Home', courierId: updated.id },
        },
        expoFetch
      ).catch(() => {});
    }

    return json({ delivery: updated }, 200, cors);
  }

  // POST /api/courier/:id/verify-pin (Brute-force protected: max 5 attempts)
  const pinMatch = path.match(/^\/api\/courier\/([^/]+)\/verify-pin$/);
  if (pinMatch && req.method === 'POST') {
    const jobId = pinMatch[1];
    const body = await parseJsonBody<{ pin?: string }>(req);
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    if (pin.length !== 4) {
      return json({ error: '4-digit confirmation PIN required' }, 400, cors);
    }

    const job = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ? LIMIT 1`)
      .bind(jobId)
      .first<CourierRow>();
    trackD1Read(1);
    if (!job) return json({ error: 'Delivery not found' }, 404, cors);
    if (job.courier_id !== user.id) {
      return json({ error: 'Only assigned courier can complete delivery' }, 403, cors);
    }
    if (job.status === 'delivered' || job.pin_verified === 1) {
      return json({ error: 'Delivery already verified and completed' }, 409, cors);
    }
    if ((job.pin_attempts || 0) >= 5) {
      return json(
        { error: 'Maximum PIN verification attempts exceeded. Contact support.' },
        429,
        cors
      );
    }

    if (job.confirmation_pin !== pin) {
      await env.DB.prepare(
        `UPDATE courier_deliveries SET pin_attempts = pin_attempts + 1 WHERE id = ? AND pin_attempts < 5`
      )
        .bind(job.id)
        .run();
      trackD1Write(1);
      return json({ error: 'Invalid delivery confirmation PIN' }, 400, cors);
    }

    const completeRes = await env.DB.prepare(
      `UPDATE courier_deliveries
       SET status = 'delivered', pin_verified = 1, delivered_at = datetime('now')
       WHERE id = ? AND status != 'delivered' AND pin_verified = 0`
    )
      .bind(job.id)
      .run();
    trackD1Write(1);
    if (!completeRes.meta.changes) {
      return json({ error: 'Delivery already completed' }, 409, cors);
    }

    await env.DB.prepare(
      `UPDATE driver_profiles
       SET driver_wallet_balance = ROUND(driver_wallet_balance + ?, 2),
           total_earnings = ROUND(total_earnings + ?, 2),
           updated_at = datetime('now')
       WHERE user_id = ?`
    )
      .bind(job.courier_payout, job.courier_payout, job.courier_id)
      .run();
    trackD1Write(1);

    const dp = await env.DB.prepare(
      `SELECT driver_wallet_balance FROM driver_profiles WHERE user_id = ?`
    )
      .bind(job.courier_id)
      .first<{ driver_wallet_balance: number }>();
    trackD1Read(1);

    await env.DB.prepare(
      `INSERT INTO wallet_transactions
       (id, user_id, wallet_type, type, amount, balance_after, reference, description, status, idempotency_key)
       VALUES (?, ?, 'driver', 'ride_earning', ?, ?, ?, ?, 'completed', ?)`
    )
      .bind(
        randomId('txn'),
        job.courier_id,
        job.courier_payout,
        dp?.driver_wallet_balance ?? job.courier_payout,
        `COUR-${job.id}`,
        `Courier delivery earning (${job.package_type}): ${job.pickup_address} -> ${job.recipient_address}`,
        `cour_earn_${job.id}`
      )
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`)
      .bind(job.id)
      .first<CourierRow>();
    trackD1Read(1);

    if (updated) {
      await dispatchPushNotification(
        env,
        {
          userId: updated.sender_id,
          category: 'courier',
          eventType: 'courier_delivered',
          eventKey: `cour_${updated.id}_delivered`,
          title: 'Package Delivered',
          body: `Your ${updated.package_type} was delivered to ${updated.recipient_name}.`,
          data: { screen: 'Home', courierId: updated.id },
        },
        expoFetch
      ).catch(() => {});
    }

    return json({ delivery: updated }, 200, cors);
  }

  // POST /api/courier/:id/cancel
  const cancelMatch = path.match(/^\/api\/courier\/([^/]+)\/cancel$/);
  if (cancelMatch && req.method === 'POST') {
    const jobId = cancelMatch[1];
    const job = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ? LIMIT 1`)
      .bind(jobId)
      .first<CourierRow>();
    trackD1Read(1);
    if (!job) return json({ error: 'Delivery not found' }, 404, cors);
    if (job.sender_id !== user.id && job.courier_id !== user.id) {
      return json({ error: 'Forbidden' }, 403, cors);
    }
    if (job.status === 'delivered') {
      return json({ error: 'Delivered order cannot be cancelled' }, 400, cors);
    }

    await env.DB.prepare(`UPDATE courier_deliveries SET status = 'cancelled' WHERE id = ?`)
      .bind(job.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM courier_deliveries WHERE id = ?`)
      .bind(job.id)
      .first<CourierRow>();
    trackD1Read(1);

    const notifyTarget = job.sender_id === user.id ? job.courier_id : job.sender_id;
    if (notifyTarget) {
      await dispatchPushNotification(
        env,
        {
          userId: notifyTarget,
          category: 'courier',
          eventType: 'courier_cancelled',
          eventKey: `cour_${job.id}_cancelled`,
          title: 'Delivery Cancelled',
          body: `The courier delivery (${job.package_type}) was cancelled.`,
          data: { screen: 'Home', courierId: job.id },
        },
        expoFetch
      ).catch(() => {});
    }

    return json({ delivery: updated }, 200, cors);
  }

  return null;
}

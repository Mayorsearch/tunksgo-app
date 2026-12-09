import { AuthUser, Env } from '../types';
import { hashPassword, randomId, verifyPassword } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { dispatchPushNotification, ExpoFetchFn } from '../push';
import {
  decryptSecret,
  encryptSecret,
  GatewayRow,
  getSettingsMap,
  isAdminRole,
  json,
  maskSecret,
  parseJsonBody,
  sanitizeUser,
  timingSafeEqualStr,
} from '../utils';

const ALLOWED_SETTING_KEYS = new Set([
  'country_code',
  'country_name',
  'calling_code',
  'currency_code',
  'currency_symbol',
  'commission_rate',
  'courier_commission_rate',
  'surge_multiplier',
  'max_cash_commission_limit',
  'base_fare_economy',
  'per_km_economy',
  'per_min_economy',
  'base_fare_comfort',
  'per_km_comfort',
  'per_min_comfort',
  'base_fare_premium',
  'per_km_premium',
  'per_min_premium',
  'base_fare_xl',
  'per_km_xl',
  'per_min_xl',
  'courier_base_standard',
  'courier_per_km_standard',
  'courier_base_express',
  'courier_per_km_express',
]);

async function serializeGateway(env: Env, row: GatewayRow) {
  const secretKey = await decryptSecret(row.encrypted_secret_key, env);
  const webhookSecret = await decryptSecret(row.encrypted_webhook_secret, env);
  return {
    provider: row.provider,
    display_name: row.display_name,
    is_enabled: Boolean(row.is_enabled),
    mode: row.mode || 'sandbox',
    api_base_url: row.api_base_url || '',
    public_key: row.public_key || '',
    webhook_path: `/api/payments/webhooks/${row.provider}`,
    has_secret_key: Boolean(secretKey),
    secret_key_masked: row.secret_key_mask || maskSecret(secretKey),
    has_webhook_secret: Boolean(webhookSecret),
    webhook_secret_masked: row.webhook_secret_mask || maskSecret(webhookSecret),
    updated_at: row.updated_at,
  };
}

export async function handleAdminRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>,
  expoFetch?: ExpoFetchFn
): Promise<Response | null> {
  if (!path.startsWith('/api/admin')) return null;

  // One-time first-administrator bootstrap (requires ADMIN_BOOTSTRAP_SECRET, disabled permanently once any admin exists)
  if (path === '/api/admin/bootstrap' && req.method === 'POST') {
    if (!env.ADMIN_BOOTSTRAP_SECRET || env.ADMIN_BOOTSTRAP_SECRET.length < 24) {
      return json({ error: 'Admin bootstrap is not configured' }, 503, cors);
    }
    const providedSecret = req.headers.get('X-Bootstrap-Secret') || '';
    if (!providedSecret || !timingSafeEqualStr(providedSecret, env.ADMIN_BOOTSTRAP_SECRET)) {
      return json({ error: 'Invalid bootstrap secret' }, 403, cors);
    }

    const existingAdmin = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM users WHERE role IN ('admin', 'super_admin', 'ops')`
    ).first<{ c: number }>();
    trackD1Read(1);
    if ((existingAdmin?.c ?? 0) > 0) {
      return json(
        { error: 'Bootstrap already completed. Use an existing administrator account.' },
        409,
        cors
      );
    }

    const body = await parseJsonBody<{
      full_name?: string;
      email?: string;
      phone?: string;
      password?: string;
    }>(req);
    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : null;
    const password = typeof body.password === 'string' ? body.password : '';

    if (fullName.length < 2 || !email.includes('@') || password.length < 12) {
      return json(
        { error: 'Valid full_name, email, and strong password (min 12 chars) required' },
        400,
        cors
      );
    }

    const emailExists = await env.DB.prepare(`SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1`)
      .bind(email)
      .first();
    trackD1Read(1);
    if (emailExists) {
      return json({ error: 'An account with this email already exists' }, 409, cors);
    }

    const id = randomId('adm');
    const pwHash = await hashPassword(password);
    // Atomic one-time insert: only succeeds if zero admin/super_admin/ops users exist
    const insertRes = await env.DB.prepare(
      `INSERT INTO users (id, email, email_verified, full_name, phone, password_hash, role, status, active_mode)
       SELECT ?, ?, 1, ?, ?, ?, 'super_admin', 'active', 'passenger'
       WHERE NOT EXISTS (SELECT 1 FROM users WHERE role IN ('admin', 'super_admin', 'ops'))`
    )
      .bind(id, email, fullName, phone, pwHash)
      .run();
    trackD1Write(1);
    if (!insertRes.meta.changes) {
      return json(
        { error: 'Bootstrap already completed. Use an existing administrator account.' },
        409,
        cors
      );
    }

    const admin = await env.DB.prepare(
      `SELECT id, full_name, email, phone, role, status, created_at FROM users WHERE id = ?`
    )
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ admin }, 201, cors);
  }

  if (!user) return json({ error: 'Authentication required' }, 401, cors);
  if (!isAdminRole(user.role)) {
    return json({ error: 'Admin access required' }, 403, cors);
  }

  // GET /api/admin/analytics
  if (path === '/api/admin/analytics' && req.method === 'GET') {
    const totalUsers = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM users WHERE role = 'user'`
    ).first<{ c: number }>();
    const totalDrivers = await env.DB.prepare(`SELECT COUNT(*) as c FROM driver_profiles`).first<{
      c: number;
    }>();
    const pendingVerifications = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM driver_profiles WHERE verification_status = 'pending'`
    ).first<{ c: number }>();
    const onlineDrivers = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM driver_profiles WHERE is_online = 1 AND verification_status = 'approved'`
    ).first<{ c: number }>();
    const activeRides = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM rides WHERE status IN ('requested','accepted','arriving','arrived','in_progress')`
    ).first<{ c: number }>();
    const completedRides = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM rides WHERE status = 'completed'`
    ).first<{ c: number }>();
    const cancelledRides = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM rides WHERE status = 'cancelled'`
    ).first<{ c: number }>();
    const financials = await env.DB.prepare(
      `SELECT COALESCE(SUM(total_fare), 0) as gross_revenue,
              COALESCE(SUM(platform_commission), 0) as total_commission,
              COALESCE(SUM(driver_payout), 0) as total_driver_payouts
       FROM rides WHERE status = 'completed'`
    ).first<{ gross_revenue: number; total_commission: number; total_driver_payouts: number }>();
    const openTickets = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open','in_review')`
    ).first<{ c: number }>();
    const pendingWithdrawals = await env.DB.prepare(
      `SELECT COUNT(*) as c, COALESCE(SUM(amount), 0) as total FROM withdrawal_requests WHERE status = 'pending'`
    ).first<{ c: number; total: number }>();
    const courierStats = await env.DB.prepare(
      `SELECT
         SUM(CASE WHEN status NOT IN ('delivered','cancelled') THEN 1 ELSE 0 END) as active_couriers,
         SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered_couriers,
         COALESCE(SUM(CASE WHEN status = 'delivered' THEN estimated_fare ELSE 0 END), 0) as courier_revenue,
         COALESCE(SUM(CASE WHEN status = 'delivered' THEN platform_commission ELSE 0 END), 0) as courier_commission
       FROM courier_deliveries`
    ).first<{
      active_couriers: number;
      delivered_couriers: number;
      courier_revenue: number;
      courier_commission: number;
    }>();
    const activeSos = await env.DB.prepare(
      `SELECT COUNT(*) as c FROM sos_alerts WHERE status = 'active'`
    ).first<{ c: number }>();
    trackD1Read(12);

    const rideRev = financials?.gross_revenue ?? 0;
    const courRev = courierStats?.courier_revenue ?? 0;
    const rideComm = financials?.total_commission ?? 0;
    const courComm = courierStats?.courier_commission ?? 0;

    return json(
      {
        total_users: totalUsers?.c ?? 0,
        total_drivers: totalDrivers?.c ?? 0,
        pending_verifications: pendingVerifications?.c ?? 0,
        online_drivers: onlineDrivers?.c ?? 0,
        active_rides: activeRides?.c ?? 0,
        completed_rides: completedRides?.c ?? 0,
        cancelled_rides: cancelledRides?.c ?? 0,
        gross_revenue: rideRev + courRev,
        ride_revenue: rideRev,
        courier_revenue: courRev,
        total_commission: rideComm + courComm,
        total_driver_payouts: financials?.total_driver_payouts ?? 0,
        active_couriers: courierStats?.active_couriers ?? 0,
        delivered_couriers: courierStats?.delivered_couriers ?? 0,
        open_tickets: openTickets?.c ?? 0,
        active_sos: activeSos?.c ?? 0,
        pending_withdrawals: pendingWithdrawals?.c ?? 0,
        pending_withdrawal_amount: pendingWithdrawals?.total ?? 0,
      },
      200,
      cors
    );
  }

  // GET /api/admin/fleet
  if (path === '/api/admin/fleet' && req.method === 'GET') {
    const { results: drivers } = await env.DB.prepare(
      `SELECT dp.id, dp.user_id, dp.vehicle_make, dp.vehicle_model, dp.plate_number,
              dp.vehicle_category, dp.is_online, dp.current_lat, dp.current_lng, u.full_name
       FROM driver_profiles dp
       JOIN users u ON u.id = dp.user_id
       WHERE dp.verification_status = 'approved'
       ORDER BY dp.is_online DESC LIMIT 100`
    ).all();
    trackD1Read(drivers?.length || 1);
    return json({ drivers: drivers || [] }, 200, cors);
  }

  // GET /api/admin/users
  if (path === '/api/admin/users' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM users WHERE role = 'user' ORDER BY created_at DESC LIMIT 100`
    ).all<AuthUser>();
    trackD1Read(results?.length || 1);
    return json({ users: (results || []).map(sanitizeUser) }, 200, cors);
  }

  // PATCH /api/admin/users/:id/suspend
  const suspendMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/suspend$/);
  if (suspendMatch && req.method === 'PATCH') {
    const body = await parseJsonBody<{ is_suspended?: boolean }>(req);
    if (typeof body.is_suspended !== 'boolean') {
      return json({ error: 'is_suspended boolean required' }, 400, cors);
    }
    const nextStatus = body.is_suspended ? 'suspended' : 'active';
    const upd = await env.DB.prepare(`UPDATE users SET status = ? WHERE id = ? AND role = 'user'`)
      .bind(nextStatus, suspendMatch[1])
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) return json({ error: 'User not found' }, 404, cors);

    const updated = await env.DB.prepare(`SELECT * FROM users WHERE id = ?`)
      .bind(suspendMatch[1])
      .first<AuthUser>();
    trackD1Read(1);
    return json({ user: sanitizeUser(updated) }, 200, cors);
  }

  // GET /api/admin/drivers
  if (path === '/api/admin/drivers' && req.method === 'GET') {
    const url = new URL(req.url);
    const statusFilter = url.searchParams.get('status');
    let sql = `
      SELECT dp.*, u.full_name, u.email, u.phone, u.status as user_status
      FROM driver_profiles dp
      JOIN users u ON u.id = dp.user_id
    `;
    const params: unknown[] = [];
    if (statusFilter) {
      sql += ` WHERE dp.verification_status = ?`;
      params.push(statusFilter);
    }
    sql += ` ORDER BY dp.updated_at DESC LIMIT 100`;

    const { results: rows } = await env.DB.prepare(sql).bind(...params).all<{ id: string }>();
    trackD1Read(rows?.length || 1);

    const enriched = await Promise.all(
      (rows || []).map(async (d) => {
        const { results: docs } = await env.DB.prepare(
          `SELECT * FROM driver_documents WHERE driver_id = ? ORDER BY uploaded_at DESC`
        )
          .bind(d.id)
          .all();
        trackD1Read(docs?.length || 1);
        return { ...d, documents: docs || [] };
      })
    );

    return json({ drivers: enriched }, 200, cors);
  }

  // POST /api/admin/drivers/:id/verify
  const verifyMatch = path.match(/^\/api\/admin\/drivers\/([^/]+)\/verify$/);
  if (verifyMatch && req.method === 'POST') {
    const driverId = verifyMatch[1];
    const body = await parseJsonBody<{ action?: string; reason?: string }>(req);
    if (body.action !== 'approve' && body.action !== 'reject') {
      return json({ error: 'Invalid verification action' }, 400, cors);
    }

    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ? LIMIT 1`)
      .bind(driverId)
      .first<{ id: string; user_id: string }>();
    trackD1Read(1);
    if (!dp) return json({ error: 'Driver profile not found' }, 404, cors);

    const newStatus = body.action === 'approve' ? 'approved' : 'rejected';
    await env.DB.prepare(
      `UPDATE driver_profiles
       SET verification_status = ?, rejection_reason = ?, updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(newStatus, body.action === 'reject' ? body.reason || 'Documents rejected' : null, dp.id)
      .run();
    trackD1Write(1);

    if (body.action === 'approve') {
      await env.DB.prepare(`UPDATE driver_documents SET status = 'approved' WHERE driver_id = ?`)
        .bind(dp.id)
        .run();
      trackD1Write(1);
    }

    const updated = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ?`)
      .bind(dp.id)
      .first();
    trackD1Read(1);

    await dispatchPushNotification(
      env,
      {
        userId: dp.user_id,
        category: 'system',
        eventType: body.action === 'approve' ? 'kyc_approved' : 'kyc_rejected',
        eventKey: `kyc_${dp.id}_${newStatus}`,
        title: body.action === 'approve' ? 'Driver Account Approved' : 'Verification Update',
        body:
          body.action === 'approve'
            ? 'Your documents were approved. You can now switch to Driver mode and go online.'
            : body.reason || 'Please review and re-upload your driver verification documents.',
        data: { screen: 'DriverVerification' },
      },
      expoFetch
    ).catch(() => {});

    return json({ driver_profile: updated }, 200, cors);
  }

  // POST /api/admin/drivers/:id/documents/:docId/review
  const docReviewMatch = path.match(/^\/api\/admin\/drivers\/([^/]+)\/documents\/([^/]+)\/review$/);
  if (docReviewMatch && req.method === 'POST') {
    const [, driverId, docId] = docReviewMatch;
    const body = await parseJsonBody<{ status?: string; review_note?: string }>(req);
    if (body.status !== 'approved' && body.status !== 'rejected') {
      return json({ error: 'Status must be approved or rejected' }, 400, cors);
    }

    const upd = await env.DB.prepare(
      `UPDATE driver_documents SET status = ?, notes = ? WHERE id = ? AND driver_id = ?`
    )
      .bind(body.status, body.review_note || null, docId, driverId)
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) return json({ error: 'Document not found' }, 404, cors);

    const doc = await env.DB.prepare(`SELECT * FROM driver_documents WHERE id = ?`)
      .bind(docId)
      .first();
    trackD1Read(1);
    return json({ document: doc }, 200, cors);
  }

  // GET /api/admin/drivers/:id/documents/:docId/file
  const adminDocFileMatch = path.match(/^\/api\/admin\/drivers\/([^/]+)\/documents\/([^/]+)\/file$/);
  if (adminDocFileMatch && req.method === 'GET') {
    if (!env.KYC_BUCKET) {
      return json({ error: 'KYC R2 storage bucket is not configured' }, 503, cors);
    }
    const [, driverId, docId] = adminDocFileMatch;
    const doc = await env.DB.prepare(
      `SELECT id, r2_key, mime_type, file_name FROM driver_documents WHERE id = ? AND driver_id = ? LIMIT 1`
    )
      .bind(docId, driverId)
      .first<{ id: string; r2_key: string | null; mime_type: string | null; file_name: string | null }>();
    trackD1Read(1);
    if (!doc || !doc.r2_key) return json({ error: 'Document not found' }, 404, cors);

    const obj = await env.KYC_BUCKET.get(doc.r2_key);
    if (!obj) return json({ error: 'Document object not found in R2' }, 404, cors);

    const buf = await obj.arrayBuffer();
    return new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': doc.mime_type || obj.httpMetadata?.contentType || 'application/octet-stream',
        'Content-Disposition': `inline; filename="${(doc.file_name || 'document').replace(/[\r\n"]/g, '_')}"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        ...cors,
      },
    });
  }

  // POST /api/admin/drivers/:id/settle-cash-commission
  const settleMatch = path.match(/^\/api\/admin\/drivers\/([^/]+)\/settle-cash-commission$/);
  if (settleMatch && req.method === 'POST') {
    const dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ? LIMIT 1`)
      .bind(settleMatch[1])
      .first<{ id: string; user_id: string; cash_commission_owed: number }>();
    trackD1Read(1);
    if (!dp) return json({ error: 'Driver not found' }, 404, cors);

    await env.DB.prepare(
      `UPDATE driver_profiles SET cash_commission_owed = 0, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(dp.id)
      .run();
    trackD1Write(1);
    return json({ settled_amount: dp.cash_commission_owed, driver_id: dp.id }, 200, cors);
  }

  // GET /api/admin/rides
  if (path === '/api/admin/rides' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT r.*, p.full_name as passenger_name, d.full_name as driver_name
       FROM rides r
       JOIN users p ON p.id = r.passenger_id
       LEFT JOIN users d ON d.id = r.driver_id
       ORDER BY r.created_at DESC LIMIT 80`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ rides: results || [] }, 200, cors);
  }

  // GET /api/admin/couriers
  if (path === '/api/admin/couriers' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT c.*, s.full_name as sender_name, d.full_name as courier_name
       FROM courier_deliveries c
       JOIN users s ON s.id = c.sender_id
       LEFT JOIN users d ON d.id = c.courier_id
       ORDER BY c.created_at DESC LIMIT 80`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ couriers: results || [] }, 200, cors);
  }

  // GET /api/admin/transactions
  if (path === '/api/admin/transactions' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT wt.*, u.full_name as user_name, u.email as user_email
       FROM wallet_transactions wt
       JOIN users u ON u.id = wt.user_id
       ORDER BY wt.created_at DESC LIMIT 100`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ transactions: results || [] }, 200, cors);
  }

  // GET /api/admin/withdrawals
  if (path === '/api/admin/withdrawals' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT w.*, u.full_name as driver_name, u.email as driver_email
       FROM withdrawal_requests w
       JOIN users u ON u.id = w.user_id
       ORDER BY w.created_at DESC LIMIT 60`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ withdrawals: results || [] }, 200, cors);
  }

  // POST /api/admin/withdrawals/:id/process
  const wdlMatch = path.match(/^\/api\/admin\/withdrawals\/([^/]+)\/process$/);
  if (wdlMatch && req.method === 'POST') {
    const wdlId = wdlMatch[1];
    const body = await parseJsonBody<{ action?: string; admin_note?: string }>(req);
    if (body.action !== 'approve' && body.action !== 'reject') {
      return json({ error: 'Invalid withdrawal action' }, 400, cors);
    }

    const reqRow = await env.DB.prepare(`SELECT * FROM withdrawal_requests WHERE id = ? LIMIT 1`)
      .bind(wdlId)
      .first<{ id: string; user_id: string; amount: number; status: string }>();
    trackD1Read(1);
    if (!reqRow) return json({ error: 'Withdrawal not found' }, 404, cors);

    const newStatus = body.action === 'approve' ? 'paid' : 'rejected';
    const upd = await env.DB.prepare(
      `UPDATE withdrawal_requests
       SET status = ?, admin_note = ?, processed_at = datetime('now')
       WHERE id = ? AND status = 'pending'`
    )
      .bind(newStatus, body.admin_note || null, wdlId)
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) {
      return json({ error: 'Withdrawal already processed' }, 409, cors);
    }

    if (body.action === 'reject') {
      await env.DB.prepare(
        `UPDATE driver_profiles SET driver_wallet_balance = ROUND(driver_wallet_balance + ?, 2) WHERE user_id = ?`
      )
        .bind(reqRow.amount, reqRow.user_id)
        .run();
      trackD1Write(1);

      const dp = await env.DB.prepare(
        `SELECT driver_wallet_balance FROM driver_profiles WHERE user_id = ?`
      )
        .bind(reqRow.user_id)
        .first<{ driver_wallet_balance: number }>();
      trackD1Read(1);

      await env.DB.prepare(
        `INSERT INTO wallet_transactions
         (id, user_id, wallet_type, type, amount, balance_after, reference, description, status, idempotency_key)
         VALUES (?, ?, 'driver', 'refund', ?, ?, ?, 'Withdrawal request rejected & refunded', 'completed', ?)`
      )
        .bind(
          randomId('txn'),
          reqRow.user_id,
          reqRow.amount,
          dp?.driver_wallet_balance ?? reqRow.amount,
          reqRow.id,
          `wdl_refund_${reqRow.id}`
        )
        .run();
      trackD1Write(1);
    }

    await env.DB.prepare(`UPDATE wallet_transactions SET status = ? WHERE reference = ?`)
      .bind(body.action === 'approve' ? 'completed' : 'failed', reqRow.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`)
      .bind(wdlId)
      .first();
    trackD1Read(1);
    return json({ withdrawal: updated }, 200, cors);
  }

  // GET /api/admin/tickets
  if (path === '/api/admin/tickets' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT t.*, u.full_name as user_name, u.email as user_email
       FROM support_tickets t
       JOIN users u ON u.id = t.user_id
       ORDER BY t.created_at DESC LIMIT 80`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ tickets: results || [] }, 200, cors);
  }

  // PATCH /api/admin/tickets/:id
  const tktMatch = path.match(/^\/api\/admin\/tickets\/([^/]+)$/);
  if (tktMatch && req.method === 'PATCH') {
    const body = await parseJsonBody<{ status?: string; admin_response?: string }>(req);
    if (!['open', 'in_review', 'resolved', 'closed'].includes(body.status || '')) {
      return json({ error: 'Invalid ticket status' }, 400, cors);
    }
    const upd = await env.DB.prepare(
      `UPDATE support_tickets
       SET status = ?, admin_response = COALESCE(?, admin_response), updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(body.status, body.admin_response || null, tktMatch[1])
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) return json({ error: 'Support ticket not found' }, 404, cors);

    const ticket = await env.DB.prepare(`SELECT * FROM support_tickets WHERE id = ?`)
      .bind(tktMatch[1])
      .first();
    trackD1Read(1);
    return json({ ticket }, 200, cors);
  }

  // GET /api/admin/sos
  if (path === '/api/admin/sos' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT s.*, u.full_name as user_name, u.phone as user_phone
       FROM sos_alerts s
       JOIN users u ON u.id = s.user_id
       ORDER BY s.created_at DESC LIMIT 50`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ alerts: results || [] }, 200, cors);
  }

  // PATCH /api/admin/sos/:id
  const sosMatch = path.match(/^\/api\/admin\/sos\/([^/]+)$/);
  if (sosMatch && req.method === 'PATCH') {
    const body = await parseJsonBody<{ status?: string }>(req);
    if (!['active', 'acknowledged', 'resolved'].includes(body.status || '')) {
      return json({ error: 'Invalid SOS status' }, 400, cors);
    }
    await env.DB.prepare(
      `UPDATE sos_alerts
       SET status = ?, resolved_at = CASE WHEN ? = 'resolved' THEN datetime('now') ELSE resolved_at END
       WHERE id = ?`
    )
      .bind(body.status, body.status, sosMatch[1])
      .run();
    trackD1Write(1);

    const alert = await env.DB.prepare(`SELECT * FROM sos_alerts WHERE id = ?`)
      .bind(sosMatch[1])
      .first();
    trackD1Read(1);
    return json({ alert }, 200, cors);
  }

  // GET /api/admin/promos
  if (path === '/api/admin/promos' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM promo_codes ORDER BY created_at DESC LIMIT 50`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ promos: results || [] }, 200, cors);
  }

  // POST /api/admin/promos
  if (path === '/api/admin/promos' && req.method === 'POST') {
    const body = await parseJsonBody<{
      code?: string;
      discount_type?: string;
      discount_value?: number;
      max_uses?: number;
    }>(req);

    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const discountType = body.discount_type === 'fixed' ? 'fixed' : 'percent';
    const discountValue = Number(body.discount_value);
    const maxUses = Number(body.max_uses || 100);

    if (code.length < 3 || !Number.isFinite(discountValue) || discountValue <= 0) {
      return json({ error: 'Invalid promo code payload' }, 400, cors);
    }

    const id = randomId('prm');
    await env.DB.prepare(
      `INSERT INTO promo_codes (id, code, discount_type, discount_value, max_uses)
       VALUES (?, ?, ?, ?, ?)`
    )
      .bind(id, code, discountType, discountValue, maxUses)
      .run();
    trackD1Write(1);

    const promo = await env.DB.prepare(`SELECT * FROM promo_codes WHERE id = ?`).bind(id).first();
    trackD1Read(1);
    return json({ promo }, 201, cors);
  }

  // DELETE /api/admin/promos/:id
  const delPromoMatch = path.match(/^\/api\/admin\/promos\/([^/]+)$/);
  if (delPromoMatch && req.method === 'DELETE') {
    await env.DB.prepare(`DELETE FROM promo_codes WHERE id = ?`).bind(delPromoMatch[1]).run();
    trackD1Write(1);
    return json({ ok: true }, 200, cors);
  }

  // GET /api/admin/announcements
  if (path === '/api/admin/announcements' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM announcements ORDER BY created_at DESC LIMIT 20`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ announcements: results || [] }, 200, cors);
  }

  // POST /api/admin/announcements
  if (path === '/api/admin/announcements' && req.method === 'POST') {
    const body = await parseJsonBody<{ title?: string; message?: string; target?: string }>(req);
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const target = ['all', 'passengers', 'drivers'].includes(body.target || '')
      ? body.target!
      : 'all';

    if (title.length < 2 || message.length < 3) {
      return json({ error: 'Invalid announcement payload' }, 400, cors);
    }

    const id = randomId('ann');
    await env.DB.prepare(
      `INSERT INTO announcements (id, title, message, target, created_by) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(id, title, message, target, user.id)
      .run();
    trackD1Write(1);

    const announcement = await env.DB.prepare(`SELECT * FROM announcements WHERE id = ?`)
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ announcement }, 201, cors);
  }

  // GET /api/admin/settings
  if (path === '/api/admin/settings' && req.method === 'GET') {
    return json({ settings: await getSettingsMap(env) }, 200, cors);
  }

  // PUT /api/admin/settings
  if (path === '/api/admin/settings' && req.method === 'PUT') {
    const body = await parseJsonBody<Record<string, string | number>>(req);
    for (const [k, v] of Object.entries(body)) {
      if (!ALLOWED_SETTING_KEYS.has(k)) continue;
      const strVal = String(v).trim();
      if (k.includes('commission_rate')) {
        const num = Number(strVal);
        if (Number.isNaN(num) || num < 0 || num > 0.9) {
          return json({ error: `${k} must be between 0 and 0.90` }, 400, cors);
        }
      } else if (k === 'surge_multiplier') {
        const num = Number(strVal);
        if (Number.isNaN(num) || num < 1 || num > 5) {
          return json({ error: 'surge_multiplier must be between 1.0 and 5.0' }, 400, cors);
        }
      } else if (
        k.startsWith('base_fare_') ||
        k.startsWith('per_') ||
        k.startsWith('courier_') ||
        k === 'max_cash_commission_limit'
      ) {
        const num = Number(strVal);
        if (Number.isNaN(num) || num < 0) {
          return json({ error: `${k} must be a non-negative number` }, 400, cors);
        }
      }

      await env.DB.prepare(
        `INSERT INTO platform_settings (key, value, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
        .bind(k, strVal)
        .run();
      trackD1Write(1);
    }
    return json({ settings: await getSettingsMap(env) }, 200, cors);
  }

  // GET /api/admin/payment-gateways
  if (path === '/api/admin/payment-gateways' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM payment_gateways ORDER BY display_name ASC`
    ).all<GatewayRow>();
    trackD1Read(results?.length || 1);
    const gateways = await Promise.all((results || []).map((row) => serializeGateway(env, row)));
    return json({ gateways }, 200, cors);
  }

  // GET /api/admin/payment-gateways/webhooks/logs
  if (path === '/api/admin/payment-gateways/webhooks/logs' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT * FROM webhook_events ORDER BY created_at DESC LIMIT 50`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ logs: results || [] }, 200, cors);
  }

  // PUT /api/admin/payment-gateways/:provider
  const gwMatch = path.match(/^\/api\/admin\/payment-gateways\/([^/]+)$/);
  if (gwMatch && req.method === 'PUT') {
    const provider = gwMatch[1];
    if (!['wave', 'aps_wallet', 'stripe', 'paystack'].includes(provider)) {
      return json({ error: 'Unsupported payment gateway provider' }, 404, cors);
    }

    const existing = await env.DB.prepare(`SELECT * FROM payment_gateways WHERE provider = ? LIMIT 1`)
      .bind(provider)
      .first<GatewayRow>();
    trackD1Read(1);
    if (!existing) return json({ error: 'Payment gateway not found' }, 404, cors);

    const body = await parseJsonBody<{
      is_enabled?: boolean;
      mode?: string;
      api_base_url?: string;
      public_key?: string;
      secret_key?: string;
      api_key?: string;
      webhook_secret?: string;
    }>(req);

    const nextEnabled =
      body.is_enabled !== undefined ? (body.is_enabled ? 1 : 0) : existing.is_enabled;
    const nextMode =
      body.mode === 'live' || body.mode === 'sandbox' ? body.mode : existing.mode;
    const nextBaseUrl =
      body.api_base_url !== undefined ? body.api_base_url.trim() : existing.api_base_url;
    const nextPublicKey =
      body.public_key !== undefined ? body.public_key.trim() : existing.public_key;

    const rawSecretKey = body.secret_key ?? body.api_key;
    const nextEncryptedSecret =
      rawSecretKey !== undefined
        ? rawSecretKey.trim()
          ? await encryptSecret(rawSecretKey.trim(), env)
          : null
        : existing.encrypted_secret_key;
    const nextSecretMask =
      rawSecretKey !== undefined
        ? rawSecretKey.trim()
          ? maskSecret(rawSecretKey.trim())
          : null
        : existing.secret_key_mask;

    const nextEncryptedWebhook =
      body.webhook_secret !== undefined
        ? body.webhook_secret.trim()
          ? await encryptSecret(body.webhook_secret.trim(), env)
          : null
        : existing.encrypted_webhook_secret;
    const nextWebhookMask =
      body.webhook_secret !== undefined
        ? body.webhook_secret.trim()
          ? maskSecret(body.webhook_secret.trim())
          : null
        : existing.webhook_secret_mask;

    await env.DB.prepare(
      `UPDATE payment_gateways
       SET is_enabled = ?, mode = ?, api_base_url = ?, public_key = ?,
           encrypted_secret_key = ?, secret_key_mask = ?,
           encrypted_webhook_secret = ?, webhook_secret_mask = ?,
           updated_by = ?, updated_at = datetime('now')
       WHERE provider = ?`
    )
      .bind(
        nextEnabled,
        nextMode,
        nextBaseUrl,
        nextPublicKey,
        nextEncryptedSecret,
        nextSecretMask,
        nextEncryptedWebhook,
        nextWebhookMask,
        user.id,
        provider
      )
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM payment_gateways WHERE provider = ?`)
      .bind(provider)
      .first<GatewayRow>();
    trackD1Read(1);
    return json({ gateway: await serializeGateway(env, updated!) }, 200, cors);
  }

  // GET /api/admin/export/:type (CSV export)
  const exportMatch = path.match(/^\/api\/admin\/export\/([^/]+)$/);
  if (exportMatch && req.method === 'GET') {
    const type = exportMatch[1];
    let rows: Record<string, unknown>[] = [];
    if (type === 'rides') {
      rows =
        (
          await env.DB.prepare(
            `SELECT id, category, status, pickup_address, dropoff_address, total_fare, platform_commission, driver_payout, payment_method, created_at
             FROM rides ORDER BY created_at DESC LIMIT 200`
          ).all<Record<string, unknown>>()
        ).results || [];
    } else if (type === 'transactions') {
      rows =
        (
          await env.DB.prepare(
            `SELECT id, user_id, wallet_type, type, amount, balance_after, reference, status, created_at
             FROM wallet_transactions ORDER BY created_at DESC LIMIT 200`
          ).all<Record<string, unknown>>()
        ).results || [];
    } else {
      return json({ error: 'Unsupported export type' }, 400, cors);
    }
    trackD1Read(rows.length || 1);

    const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
    const escapeCsv = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
    ].join('\n');

    return new Response(csv, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="tunksgo-${type}.csv"`,
        ...cors,
      },
    });
  }

  // PATCH /api/admin/promos/:id
  const patchPromoMatch = path.match(/^\/api\/admin\/promos\/([^/]+)$/);
  if (patchPromoMatch && req.method === 'PATCH') {
    const body = await parseJsonBody<{ is_active?: boolean }>(req);
    if (typeof body.is_active !== 'boolean') {
      return json({ error: 'is_active boolean required' }, 400, cors);
    }
    const upd = await env.DB.prepare(`UPDATE promo_codes SET is_active = ? WHERE id = ?`)
      .bind(body.is_active ? 1 : 0, patchPromoMatch[1])
      .run();
    trackD1Write(1);
    if (!upd.meta.changes) return json({ error: 'Promo not found' }, 404, cors);
    const promo = await env.DB.prepare(`SELECT * FROM promo_codes WHERE id = ?`)
      .bind(patchPromoMatch[1])
      .first();
    trackD1Read(1);
    return json({ promo }, 200, cors);
  }

  // DELETE /api/admin/announcements/:id
  const delAnnMatch = path.match(/^\/api\/admin\/announcements\/([^/]+)$/);
  if (delAnnMatch && req.method === 'DELETE') {
    await env.DB.prepare(`DELETE FROM announcements WHERE id = ?`).bind(delAnnMatch[1]).run();
    trackD1Write(1);
    return json({ ok: true }, 200, cors);
  }

  // GET /api/admin/admins
  if (path === '/api/admin/admins' && req.method === 'GET') {
    const { results } = await env.DB.prepare(
      `SELECT id, full_name, email, role, status, created_at
       FROM users WHERE role IN ('admin', 'super_admin', 'ops') ORDER BY created_at DESC`
    ).all();
    trackD1Read(results?.length || 1);
    return json({ admins: results || [] }, 200, cors);
  }

  // POST /api/admin/admins
  if (path === '/api/admin/admins' && req.method === 'POST') {
    const body = await parseJsonBody<{
      full_name?: string;
      email?: string;
      phone?: string;
      password?: string;
      role?: string;
    }>(req);

    const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const phone = typeof body.phone === 'string' ? body.phone.trim() : null;
    const password = typeof body.password === 'string' ? body.password : '';
    const role = body.role === 'super_admin' || body.role === 'ops' ? body.role : 'admin';

    if (fullName.length < 2 || !email.includes('@') || password.length < 8) {
      return json(
        { error: 'Valid full_name, email, and password (min 8 chars) required' },
        400,
        cors
      );
    }

    const exists = await env.DB.prepare(`SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1`)
      .bind(email)
      .first();
    trackD1Read(1);
    if (exists) {
      return json({ error: 'An account with this email already exists' }, 409, cors);
    }

    const id = randomId('adm');
    const pwHash = await hashPassword(password);
    await env.DB.prepare(
      `INSERT INTO users (id, email, email_verified, full_name, phone, password_hash, role, status, active_mode)
       VALUES (?, ?, 1, ?, ?, ?, ?, 'active', 'passenger')`
    )
      .bind(id, email, fullName, phone, pwHash, role)
      .run();
    trackD1Write(1);

    const admin = await env.DB.prepare(
      `SELECT id, full_name, email, phone, role, status, created_at FROM users WHERE id = ?`
    )
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ admin }, 201, cors);
  }

  // POST /api/admin/change-password
  if (path === '/api/admin/change-password' && req.method === 'POST') {
    const body = await parseJsonBody<{
      current_password?: string;
      new_password?: string;
    }>(req);

    const currentPassword = typeof body.current_password === 'string' ? body.current_password : '';
    const newPassword = typeof body.new_password === 'string' ? body.new_password : '';
    if (!currentPassword || newPassword.length < 8) {
      return json({ error: 'Current password and new password (min 8 chars) required' }, 400, cors);
    }

    const row = await env.DB.prepare(`SELECT password_hash FROM users WHERE id = ? LIMIT 1`)
      .bind(user.id)
      .first<{ password_hash: string | null }>();
    trackD1Read(1);
    if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
      return json({ error: 'Current password is incorrect' }, 401, cors);
    }

    const nextHash = await hashPassword(newPassword);
    await env.DB.prepare(
      `UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(nextHash, user.id)
      .run();
    trackD1Write(1);
    return json({ ok: true }, 200, cors);
  }

  return null;
}

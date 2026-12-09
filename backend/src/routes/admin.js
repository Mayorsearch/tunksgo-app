import express from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { db, getSettingsMap } from '../db.js';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { makeId, sanitizeUser } from '../utils.js';
import { encryptSecret, maskSecret } from '../crypto.js';

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/analytics', (_req, res) => {
  const totalUsers = db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'user'`).get().c;
  const totalDrivers = db.prepare(`SELECT COUNT(*) as c FROM driver_profiles`).get().c;
  const pendingVerifications = db
    .prepare(`SELECT COUNT(*) as c FROM driver_profiles WHERE verification_status = 'pending'`)
    .get().c;
  const onlineDrivers = db
    .prepare(`SELECT COUNT(*) as c FROM driver_profiles WHERE is_online = 1 AND verification_status = 'approved'`)
    .get().c;

  const activeRides = db
    .prepare(`SELECT COUNT(*) as c FROM rides WHERE status IN ('requested','accepted','arriving','arrived','in_progress')`)
    .get().c;
  const completedRides = db.prepare(`SELECT COUNT(*) as c FROM rides WHERE status = 'completed'`).get().c;
  const cancelledRides = db.prepare(`SELECT COUNT(*) as c FROM rides WHERE status = 'cancelled'`).get().c;

  const financials = db
    .prepare(`
      SELECT COALESCE(SUM(total_fare), 0) as gross_revenue,
             COALESCE(SUM(platform_commission), 0) as total_commission,
             COALESCE(SUM(driver_payout), 0) as total_driver_payouts
      FROM rides WHERE status = 'completed'
    `)
    .get();

  const openTickets = db
    .prepare(`SELECT COUNT(*) as c FROM support_tickets WHERE status IN ('open','in_review')`)
    .get().c;

  const pendingWithdrawals = db
    .prepare(`SELECT COUNT(*) as c, COALESCE(SUM(amount), 0) as total FROM withdrawal_requests WHERE status = 'pending'`)
    .get();

  const courierStats = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status NOT IN ('delivered','cancelled') THEN 1 ELSE 0 END) as active_couriers,
        SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered_couriers,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN estimated_fare ELSE 0 END), 0) as courier_revenue,
        COALESCE(SUM(CASE WHEN status = 'delivered' THEN platform_commission ELSE 0 END), 0) as courier_commission
      FROM courier_deliveries
    `)
    .get();

  const activeSos = db
    .prepare(`SELECT COUNT(*) as c FROM sos_alerts WHERE status = 'active'`)
    .get().c;

  res.json({
    total_users: totalUsers,
    total_drivers: totalDrivers,
    pending_verifications: pendingVerifications,
    online_drivers: onlineDrivers,
    active_rides: activeRides,
    completed_rides: completedRides,
    cancelled_rides: cancelledRides,
    gross_revenue: financials.gross_revenue + (courierStats?.courier_revenue || 0),
    ride_revenue: financials.gross_revenue,
    courier_revenue: courierStats?.courier_revenue || 0,
    total_commission: financials.total_commission + (courierStats?.courier_commission || 0),
    total_driver_payouts: financials.total_driver_payouts,
    active_couriers: courierStats?.active_couriers || 0,
    delivered_couriers: courierStats?.delivered_couriers || 0,
    open_tickets: openTickets,
    active_sos: activeSos,
    pending_withdrawals: pendingWithdrawals.c,
    pending_withdrawal_amount: pendingWithdrawals.total,
  });
});

router.get('/users', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM users WHERE role = 'user' ORDER BY created_at DESC`).all();
  res.json({ users: rows.map(sanitizeUser) });
});

router.patch('/users/:id/suspend', (req, res) => {
  const schema = z.object({ is_suspended: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'is_suspended boolean required' });

  const r = db
    .prepare(`UPDATE users SET is_suspended = ? WHERE id = ? AND role = 'user'`)
    .run(parsed.data.is_suspended ? 1 : 0, req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: 'Passenger account not found' });
  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(req.params.id);
  res.json({ user: sanitizeUser(u) });
});

router.get('/drivers', (_req, res) => {
  const drivers = db
    .prepare(`
      SELECT dp.*, u.full_name, u.email, u.phone, u.is_suspended
      FROM driver_profiles dp
      JOIN users u ON u.id = dp.user_id
      ORDER BY CASE dp.verification_status WHEN 'pending' THEN 0 ELSE 1 END, dp.created_at DESC
    `)
    .all();

  const docsByDriver = {};
  const allDocs = db.prepare(`SELECT * FROM driver_documents`).all();
  for (const doc of allDocs) {
    if (!docsByDriver[doc.driver_id]) docsByDriver[doc.driver_id] = [];
    docsByDriver[doc.driver_id].push(doc);
  }

  res.json({
    drivers: drivers.map((d) => ({ ...d, documents: docsByDriver[d.id] || [] })),
  });
});

router.post('/drivers/:id/verify', (req, res) => {
  const schema = z.object({
    decision: z.enum(['approved', 'rejected']),
    reason: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'decision must be approved or rejected' });

  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(req.params.id);
  if (!dp) return res.status(404).json({ error: 'Driver profile not found' });

  db.prepare(`
    UPDATE driver_profiles
    SET verification_status = ?, rejection_reason = ?, updated_at = datetime('now')
    WHERE id = ?
  `).run(
    parsed.data.decision,
    parsed.data.decision === 'rejected' ? parsed.data.reason || 'Documents did not meet requirements' : null,
    dp.id
  );

  db.prepare(`UPDATE driver_documents SET status = ? WHERE driver_id = ?`).run(parsed.data.decision, dp.id);

  res.json({ driver: db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(dp.id) });
});

router.post('/drivers/:id/documents/:docId/review', (req, res) => {
  const schema = z.object({
    status: z.enum(['approved', 'rejected']),
    notes: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'status must be approved or rejected' });

  const r = db
    .prepare(`UPDATE driver_documents SET status = ?, notes = ? WHERE id = ? AND driver_id = ?`)
    .run(parsed.data.status, parsed.data.notes || null, req.params.docId, req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: 'Document not found' });

  res.json({ document: db.prepare(`SELECT * FROM driver_documents WHERE id = ?`).get(req.params.docId) });
});

router.get('/couriers', (req, res) => {
  const filter = req.query.status;
  let where = '';
  const params = [];
  if (filter === 'active') {
    where = `WHERE c.status NOT IN ('delivered','cancelled')`;
  } else if (filter && ['delivered', 'cancelled', 'finding_courier'].includes(filter)) {
    where = `WHERE c.status = ?`;
    params.push(filter);
  }
  const deliveries = db
    .prepare(`
      SELECT c.*, s.full_name as sender_name, s.phone as sender_phone, d.full_name as courier_name
      FROM courier_deliveries c
      JOIN users s ON s.id = c.sender_id
      LEFT JOIN users d ON d.id = c.courier_id
      ${where}
      ORDER BY c.created_at DESC
      LIMIT 100
    `)
    .all(...params);
  res.json({ deliveries });
});

router.get('/admins', (_req, res) => {
  const admins = db
    .prepare(`SELECT * FROM users WHERE role IN ('admin','super_admin') ORDER BY created_at DESC`)
    .all();
  res.json({ admins: admins.map(sanitizeUser) });
});

router.post('/admins', (req, res) => {
  if (req.user.role !== 'super_admin') {
    return res.status(403).json({ error: 'Only super_admin can create new admin accounts' });
  }
  const schema = z.object({
    full_name: z.string().min(2).max(100),
    email: z.string().email(),
    phone: z.string().min(7).max(20),
    password: z.string().min(8).max(128),
    role: z.enum(['admin', 'super_admin']).default('admin'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid name, email, phone, and 8+ char password required' });
  }
  const d = parsed.data;
  const email = d.email.trim().toLowerCase();
  const exists = db.prepare(`SELECT id FROM users WHERE email = ? OR phone = ?`).get(email, d.phone.trim());
  if (exists) return res.status(409).json({ error: 'Email or phone already registered' });

  const id = makeId('adm');
  const hash = bcrypt.hashSync(d.password, 10);
  db.prepare(`
    INSERT INTO users (id, full_name, email, phone, password_hash, role, active_mode)
    VALUES (?, ?, ?, ?, ?, ?, 'passenger')
  `).run(id, d.full_name.trim(), email, d.phone.trim(), hash, d.role);

  res.status(201).json({ admin: sanitizeUser(db.prepare(`SELECT * FROM users WHERE id = ?`).get(id)) });
});

router.post('/change-password', (req, res) => {
  const schema = z.object({
    current_password: z.string().min(1),
    new_password: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'New password must be at least 8 characters' });

  const row = db.prepare(`SELECT password_hash FROM users WHERE id = ?`).get(req.user.id);
  if (!bcrypt.compareSync(parsed.data.current_password, row.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare(`UPDATE users SET password_hash = ? WHERE id = ?`).run(
    bcrypt.hashSync(parsed.data.new_password, 10),
    req.user.id
  );
  res.json({ updated: true });
});

// Live Fleet Map data (online drivers + active rides + active couriers + active SOS)
router.get('/fleet', (_req, res) => {
  const onlineDrivers = db
    .prepare(`
      SELECT dp.id, dp.user_id, u.full_name, u.phone, dp.vehicle_make, dp.vehicle_model,
             dp.plate_number, dp.vehicle_category, dp.current_lat, dp.current_lng, dp.last_location_at
      FROM driver_profiles dp
      JOIN users u ON u.id = dp.user_id
      WHERE dp.is_online = 1 AND dp.verification_status = 'approved'
    `)
    .all();
  const activeRides = db
    .prepare(`SELECT id, status, category, pickup_address, pickup_lat, pickup_lng, dropoff_address, dropoff_lat, dropoff_lng FROM rides WHERE status IN ('requested','accepted','arriving','arrived','in_progress')`)
    .all();
  const activeCouriers = db
    .prepare(`SELECT id, status, delivery_type, pickup_address, pickup_lat, pickup_lng, recipient_address, recipient_lat, recipient_lng FROM courier_deliveries WHERE status NOT IN ('delivered','cancelled')`)
    .all();
  const activeSos = db
    .prepare(`
      SELECT s.*, u.full_name, u.phone
      FROM sos_alerts s
      JOIN users u ON u.id = s.user_id
      WHERE s.status = 'active'
      ORDER BY s.created_at DESC
    `)
    .all();
  res.json({
    online_drivers: onlineDrivers,
    active_rides: activeRides,
    active_couriers: activeCouriers,
    active_sos: activeSos,
  });
});

// Settle driver cash commission owed
router.post('/drivers/:id/settle-cash-commission', (req, res) => {
  const dp = db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(req.params.id);
  if (!dp) return res.status(404).json({ error: 'Driver profile not found' });
  db.prepare(`UPDATE driver_profiles SET cash_commission_owed = 0, updated_at = datetime('now') WHERE id = ?`).run(dp.id);
  res.json({ driver: db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(dp.id) });
});

// SOS Alerts management
router.get('/sos', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT s.*, u.full_name, u.phone, u.email
      FROM sos_alerts s
      JOIN users u ON u.id = s.user_id
      ORDER BY CASE s.status WHEN 'active' THEN 0 ELSE 1 END, s.created_at DESC
      LIMIT 100
    `)
    .all();
  res.json({ alerts: rows });
});

router.patch('/sos/:id', (req, res) => {
  const schema = z.object({ status: z.enum(['active', 'resolved']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });
  db.prepare(`
    UPDATE sos_alerts
    SET status = ?, resolved_at = CASE WHEN ? = 'resolved' THEN datetime('now') ELSE NULL END
    WHERE id = ?
  `).run(parsed.data.status, parsed.data.status, req.params.id);
  res.json({ alert: db.prepare(`SELECT * FROM sos_alerts WHERE id = ?`).get(req.params.id) });
});

// Promo Codes CRUD
router.get('/promos', (_req, res) => {
  res.json({ promos: db.prepare(`SELECT * FROM promo_codes ORDER BY created_at DESC`).all() });
});

router.post('/promos', (req, res) => {
  const schema = z.object({
    code: z.string().min(3).max(24),
    discount_percent: z.number().int().min(1).max(90),
    max_discount_gmd: z.number().positive().max(10000),
    expires_at: z.string().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid code, discount %, and max GMD discount required' });

  const id = makeId('prm');
  const code = parsed.data.code.trim().toUpperCase();
  try {
    db.prepare(`
      INSERT INTO promo_codes (id, code, discount_percent, max_discount_gmd, expires_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(id, code, parsed.data.discount_percent, parsed.data.max_discount_gmd, parsed.data.expires_at || null);
  } catch {
    return res.status(409).json({ error: 'Promo code already exists' });
  }
  res.status(201).json({ promo: db.prepare(`SELECT * FROM promo_codes WHERE id = ?`).get(id) });
});

router.patch('/promos/:id', (req, res) => {
  const schema = z.object({ is_active: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'is_active boolean required' });
  db.prepare(`UPDATE promo_codes SET is_active = ? WHERE id = ?`).run(parsed.data.is_active ? 1 : 0, req.params.id);
  res.json({ promo: db.prepare(`SELECT * FROM promo_codes WHERE id = ?`).get(req.params.id) });
});

router.delete('/promos/:id', (req, res) => {
  db.prepare(`DELETE FROM promo_codes WHERE id = ?`).run(req.params.id);
  res.json({ deleted: true });
});

// Broadcast Announcements
router.get('/announcements', (_req, res) => {
  res.json({ announcements: db.prepare(`SELECT * FROM announcements ORDER BY created_at DESC LIMIT 30`).all() });
});

router.post('/announcements', (req, res) => {
  const schema = z.object({
    title: z.string().min(3).max(120),
    body: z.string().min(5).max(500),
    target: z.enum(['all', 'passengers', 'drivers']).default('all'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Title and message body required' });
  const id = makeId('ann');
  db.prepare(`INSERT INTO announcements (id, title, body, target) VALUES (?, ?, ?, ?)`).run(
    id,
    parsed.data.title.trim(),
    parsed.data.body.trim(),
    parsed.data.target
  );
  res.status(201).json({ announcement: db.prepare(`SELECT * FROM announcements WHERE id = ?`).get(id) });
});

router.delete('/announcements/:id', (req, res) => {
  db.prepare(`DELETE FROM announcements WHERE id = ?`).run(req.params.id);
  res.json({ deleted: true });
});

// CSV Financial & Operations Export
router.get('/export/:type', (req, res) => {
  const type = req.params.type;
  let rows = [];
  if (type === 'rides') {
    rows = db.prepare(`SELECT id, status, category, pickup_address, dropoff_address, distance_km, total_fare, platform_commission, driver_payout, payment_method, payment_status, promo_code, requested_at, completed_at FROM rides ORDER BY requested_at DESC`).all();
  } else if (type === 'couriers') {
    rows = db.prepare(`SELECT id, status, delivery_type, package_type, pickup_address, recipient_name, recipient_address, distance_km, estimated_fare, platform_commission, courier_payout, pin_verified, created_at, delivered_at FROM courier_deliveries ORDER BY created_at DESC`).all();
  } else if (type === 'transactions') {
    rows = db.prepare(`SELECT id, user_id, wallet_type, type, amount, balance_after, reference, description, status, created_at FROM wallet_transactions ORDER BY created_at DESC`).all();
  } else if (type === 'withdrawals') {
    rows = db.prepare(`SELECT id, user_id, amount, bank_name, account_number, account_name, status, admin_note, created_at, processed_at FROM withdrawal_requests ORDER BY created_at DESC`).all();
  } else {
    return res.status(400).json({ error: 'Export type must be rides, couriers, transactions, or withdrawals' });
  }

  const escapeCsv = (val) => {
    const s = val == null ? '' : String(val);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const headers = rows.length ? Object.keys(rows[0]) : ['empty'];
  const csv = [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCsv(r[h])).join(',')),
  ].join('\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="tunksgo-${type}.csv"`);
  res.send(csv);
});

router.get('/rides', (req, res) => {
  const filter = req.query.status;
  let where = '';
  const params = [];
  if (filter === 'active') {
    where = `WHERE r.status IN ('requested','accepted','arriving','arrived','in_progress')`;
  } else if (filter && ['requested', 'completed', 'cancelled'].includes(filter)) {
    where = `WHERE r.status = ?`;
    params.push(filter);
  }

  const rides = db
    .prepare(`
      SELECT r.*,
             p.full_name as passenger_name, p.phone as passenger_phone,
             d.full_name as driver_name, d.phone as driver_phone
      FROM rides r
      JOIN users p ON p.id = r.passenger_id
      LEFT JOIN users d ON d.id = r.driver_id
      ${where}
      ORDER BY r.requested_at DESC
      LIMIT 100
    `)
    .all(...params);

  res.json({ rides });
});

router.get('/transactions', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT wt.*, u.full_name, u.email
      FROM wallet_transactions wt
      JOIN users u ON u.id = wt.user_id
      ORDER BY wt.created_at DESC
      LIMIT 100
    `)
    .all();
  res.json({ transactions: rows });
});

router.get('/withdrawals', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT wr.*, u.full_name, u.email
      FROM withdrawal_requests wr
      JOIN users u ON u.id = wr.user_id
      ORDER BY wr.created_at DESC
      LIMIT 100
    `)
    .all();
  res.json({ withdrawals: rows });
});

router.post('/withdrawals/:id/process', (req, res) => {
  const schema = z.object({
    status: z.enum(['approved', 'paid', 'rejected']),
    admin_note: z.string().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });

  const w = db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(req.params.id);
  if (!w) return res.status(404).json({ error: 'Withdrawal request not found' });
  if (w.status === 'paid' || w.status === 'rejected') {
    return res.status(400).json({ error: `Withdrawal already ${w.status}` });
  }

  db.exec('BEGIN');
  try {
    if (parsed.data.status === 'rejected') {
      // Refund driver wallet balance
      const dp = db.prepare(`SELECT driver_wallet_balance FROM driver_profiles WHERE id = ?`).get(w.driver_id);
      const refundedBal = Number((dp.driver_wallet_balance + w.amount).toFixed(2));
      db.prepare(`UPDATE driver_profiles SET driver_wallet_balance = ? WHERE id = ?`).run(refundedBal, w.driver_id);
      db.prepare(`
        INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
        VALUES (?, ?, 'driver', 'refund', ?, ?, ?, 'Withdrawal rejected - funds returned', 'completed')
      `).run(makeId('txn'), w.user_id, w.amount, refundedBal, w.id);
    }

    db.prepare(`
      UPDATE withdrawal_requests
      SET status = ?, admin_note = ?, processed_at = datetime('now')
      WHERE id = ?
    `).run(parsed.data.status, parsed.data.admin_note || null, w.id);

    db.prepare(`UPDATE wallet_transactions SET status = ? WHERE reference = ?`).run(
      parsed.data.status === 'rejected' ? 'failed' : 'completed',
      w.id
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  res.json({ withdrawal: db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(w.id) });
});

router.get('/tickets', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT st.*, u.full_name, u.email
      FROM support_tickets st
      JOIN users u ON u.id = st.user_id
      ORDER BY st.created_at DESC
    `)
    .all();
  res.json({ tickets: rows });
});

router.patch('/tickets/:id', (req, res) => {
  const schema = z.object({
    status: z.enum(['open', 'in_review', 'resolved', 'closed']),
    admin_response: z.string().max(1000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid ticket update' });

  const r = db
    .prepare(`
      UPDATE support_tickets
      SET status = ?, admin_response = COALESCE(?, admin_response), updated_at = datetime('now')
      WHERE id = ?
    `)
    .run(parsed.data.status, parsed.data.admin_response || null, req.params.id);
  if (r.changes === 0) return res.status(404).json({ error: 'Support ticket not found' });

  res.json({ ticket: db.prepare(`SELECT * FROM support_tickets WHERE id = ?`).get(req.params.id) });
});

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

router.get('/settings', (_req, res) => {
  res.json({ settings: getSettingsMap() });
});

router.put('/settings', (req, res) => {
  const schema = z.record(z.string(), z.union([z.string().max(40), z.number()]));
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid settings object' });

  const upsert = db.prepare(`
    INSERT INTO platform_settings (key, value, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
  `);
  for (const [k, v] of Object.entries(parsed.data)) {
    if (!ALLOWED_SETTING_KEYS.has(k)) continue;
    const strVal = String(v).trim();
    if (k.includes('commission_rate')) {
      const num = Number(strVal);
      if (Number.isNaN(num) || num < 0 || num > 0.9) {
        return res.status(400).json({ error: `${k} must be between 0 and 0.90` });
      }
    } else if (k === 'surge_multiplier') {
      const num = Number(strVal);
      if (Number.isNaN(num) || num < 1 || num > 5) {
        return res.status(400).json({ error: 'surge_multiplier must be between 1.0 and 5.0' });
      }
    } else if (k.startsWith('base_fare_') || k.startsWith('per_') || k.startsWith('courier_') || k === 'max_cash_commission_limit') {
      const num = Number(strVal);
      if (Number.isNaN(num) || num < 0) {
        return res.status(400).json({ error: `${k} must be a non-negative number` });
      }
    }
    upsert.run(k, strVal);
  }
  res.json({ settings: getSettingsMap() });
});

// Payment Gateways Configuration (Wave Mobile Money, APS Wallet, Stripe, Paystack)
function serializeGateway(row) {
  return {
    provider: row.provider,
    display_name: row.display_name,
    is_enabled: Boolean(row.is_enabled),
    mode: row.mode,
    api_base_url: row.api_base_url || '',
    public_key: row.public_key || '',
    has_secret_key: Boolean(row.encrypted_secret_key),
    secret_key_mask: row.secret_key_mask || null,
    has_webhook_secret: Boolean(row.encrypted_webhook_secret),
    webhook_secret_mask: row.webhook_secret_mask || null,
    webhook_path: `/api/payments/webhooks/${row.provider}`,
    updated_at: row.updated_at,
  };
}

router.get('/payment-gateways', (_req, res) => {
  const rows = db.prepare(`SELECT * FROM payment_gateways ORDER BY provider ASC`).all();
  res.json({ gateways: rows.map(serializeGateway) });
});

router.put('/payment-gateways/:provider', (req, res) => {
  const provider = req.params.provider;
  if (!['wave', 'aps_wallet', 'stripe', 'paystack'].includes(provider)) {
    return res.status(404).json({ error: 'Unknown payment gateway provider' });
  }
  const schema = z.object({
    is_enabled: z.boolean().optional(),
    mode: z.enum(['sandbox', 'live']).optional(),
    api_base_url: z.string().url().max(250).or(z.literal('')).optional(),
    public_key: z.string().max(250).optional(),
    secret_key: z.string().max(400).optional(),
    webhook_secret: z.string().max(400).optional(),
    clear_secret_key: z.boolean().optional(),
    clear_webhook_secret: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid payment gateway configuration', details: parsed.error.flatten() });
  }

  const existing = db.prepare(`SELECT * FROM payment_gateways WHERE provider = ?`).get(provider);
  if (!existing) return res.status(404).json({ error: 'Gateway record not found' });

  const d = parsed.data;
  let encSecret = existing.encrypted_secret_key;
  let maskSec = existing.secret_key_mask;
  if (d.clear_secret_key) {
    encSecret = null;
    maskSec = null;
  } else if (d.secret_key && d.secret_key.trim().length > 0) {
    encSecret = encryptSecret(d.secret_key.trim());
    maskSec = maskSecret(d.secret_key.trim());
  }

  let encWebhook = existing.encrypted_webhook_secret;
  let maskWhk = existing.webhook_secret_mask;
  if (d.clear_webhook_secret) {
    encWebhook = null;
    maskWhk = null;
  } else if (d.webhook_secret && d.webhook_secret.trim().length > 0) {
    encWebhook = encryptSecret(d.webhook_secret.trim());
    maskWhk = maskSecret(d.webhook_secret.trim());
  }

  db.prepare(`
    UPDATE payment_gateways
    SET is_enabled = ?,
        mode = ?,
        api_base_url = ?,
        public_key = ?,
        encrypted_secret_key = ?,
        secret_key_mask = ?,
        encrypted_webhook_secret = ?,
        webhook_secret_mask = ?,
        updated_by = ?,
        updated_at = datetime('now')
    WHERE provider = ?
  `).run(
    d.is_enabled !== undefined ? (d.is_enabled ? 1 : 0) : existing.is_enabled,
    d.mode || existing.mode,
    d.api_base_url !== undefined ? d.api_base_url : existing.api_base_url,
    d.public_key !== undefined ? d.public_key.trim() : existing.public_key,
    encSecret,
    maskSec,
    encWebhook,
    maskWhk,
    req.user.id,
    provider
  );

  const updated = db.prepare(`SELECT * FROM payment_gateways WHERE provider = ?`).get(provider);
  res.json({ gateway: serializeGateway(updated) });
});

router.get('/payment-gateways/webhooks/logs', (_req, res) => {
  const logs = db
    .prepare(`SELECT * FROM webhook_events ORDER BY created_at DESC LIMIT 50`)
    .all();
  res.json({ logs });
});

export default router;


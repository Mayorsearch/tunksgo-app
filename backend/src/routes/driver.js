import express from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { z } from 'zod';
import { db, getSettingsMap } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { makeId } from '../utils.js';
import { sendToUser } from '../realtime.js';

const router = express.Router();

const uploadDir = path.resolve(process.cwd(), 'uploads');
fs.mkdirSync(uploadDir, { recursive: true });

const ALLOWED_UPLOAD_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const ALLOWED_UPLOAD_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, uploadDir),
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname || '').toLowerCase();
    const safeExt = ALLOWED_UPLOAD_EXTS.has(rawExt) ? rawExt : '.jpg';
    cb(null, `${makeId('doc')}${safeExt}`);
  },
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_UPLOAD_MIMES.has(file.mimetype) && !ALLOWED_UPLOAD_EXTS.has(ext)) {
      const err = new Error('Only JPG, PNG, WEBP images and PDF documents are allowed');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

function ensureDriverProfile(userId) {
  let dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(userId);
  if (!dp) {
    db.prepare(`INSERT INTO driver_profiles (id, user_id) VALUES (?, ?)`).run(makeId('drv'), userId);
    dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(userId);
  }
  return dp;
}

router.get('/profile', requireAuth, (req, res) => {
  const dp = ensureDriverProfile(req.user.id);
  const documents = db
    .prepare(`SELECT * FROM driver_documents WHERE driver_id = ? ORDER BY uploaded_at DESC`)
    .all(dp.id);

  const todayStats = db
    .prepare(`
      SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
      FROM rides
      WHERE driver_id = ? AND status = 'completed' AND date(completed_at) = date('now')
    `)
    .get(req.user.id);

  const weekStats = db
    .prepare(`
      SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
      FROM rides
      WHERE driver_id = ? AND status = 'completed' AND completed_at >= datetime('now', '-7 days')
    `)
    .get(req.user.id);

  const monthStats = db
    .prepare(`
      SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
      FROM rides
      WHERE driver_id = ? AND status = 'completed' AND completed_at >= datetime('now', '-30 days')
    `)
    .get(req.user.id);

  res.json({
    driver_profile: dp,
    documents,
    stats: {
      today_earnings: todayStats.earnings,
      today_trips: todayStats.trips,
      week_earnings: weekStats.earnings,
      week_trips: weekStats.trips,
      month_earnings: monthStats.earnings,
      month_trips: monthStats.trips,
    },
  });
});

router.put('/setup', requireAuth, (req, res) => {
  const schema = z.object({
    vehicle_make: z.string().min(1).max(60),
    vehicle_model: z.string().min(1).max(60),
    vehicle_year: z.number().int().min(1995).max(2030),
    vehicle_color: z.string().min(1).max(30),
    plate_number: z.string().min(3).max(20),
    vehicle_category: z.enum(['Economy', 'Comfort', 'Premium', 'XL']),
    license_number: z.string().min(4).max(40),
    license_expiry: z.string().max(20).optional(),
    insurance_expiry: z.string().max(20).optional(),
    bank_name: z.string().min(2).max(80).optional(),
    account_number: z.string().min(6).max(20).optional(),
    account_name: z.string().min(2).max(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid driver vehicle/profile details', details: parsed.error.flatten() });
  }
  const dp = ensureDriverProfile(req.user.id);
  const d = parsed.data;

  db.prepare(`
    UPDATE driver_profiles
    SET vehicle_make = ?, vehicle_model = ?, vehicle_year = ?, vehicle_color = ?,
        plate_number = ?, vehicle_category = ?, license_number = ?,
        license_expiry = COALESCE(?, license_expiry),
        insurance_expiry = COALESCE(?, insurance_expiry),
        bank_name = COALESCE(?, bank_name),
        account_number = COALESCE(?, account_number),
        account_name = COALESCE(?, account_name),
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    d.vehicle_make.trim(),
    d.vehicle_model.trim(),
    d.vehicle_year,
    d.vehicle_color.trim(),
    d.plate_number.trim().toUpperCase(),
    d.vehicle_category,
    d.license_number.trim().toUpperCase(),
    d.license_expiry?.trim() || null,
    d.insurance_expiry?.trim() || null,
    d.bank_name?.trim() || null,
    d.account_number?.trim() || null,
    d.account_name?.trim() || null,
    dp.id
  );

  const updated = db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(dp.id);
  res.json({ driver_profile: updated });
});

router.post('/documents', requireAuth, upload.single('file'), (req, res) => {
  const docType = req.body.doc_type;
  const allowedTypes = [
    'national_id',
    'drivers_license',
    'vehicle_registration',
    'vehicle_insurance',
    'roadworthiness',
    'profile_photo',
    'other',
  ];
  if (!allowedTypes.includes(docType)) {
    return res.status(400).json({ error: 'Invalid doc_type' });
  }
  if (!req.file) {
    return res.status(400).json({ error: 'Document file is required' });
  }
  const dp = ensureDriverProfile(req.user.id);
  const docId = makeId('doc');
  const fileUrl = `/uploads/${req.file.filename}`;

  // Replace previous doc of same type if exists
  db.prepare(`DELETE FROM driver_documents WHERE driver_id = ? AND doc_type = ?`).run(dp.id, docType);
  db.prepare(`
    INSERT INTO driver_documents (id, driver_id, doc_type, file_url, file_name, status)
    VALUES (?, ?, ?, ?, ?, 'pending')
  `).run(docId, dp.id, docType, fileUrl, req.file.originalname);

  const doc = db.prepare(`SELECT * FROM driver_documents WHERE id = ?`).get(docId);
  res.status(201).json({ document: doc });
});

router.post('/submit-verification', requireAuth, (req, res) => {
  const dp = ensureDriverProfile(req.user.id);
  if (!dp.vehicle_make || !dp.plate_number || !dp.license_number) {
    return res.status(400).json({ error: 'Complete your vehicle and license details before submitting' });
  }
  const docs = db.prepare(`SELECT doc_type FROM driver_documents WHERE driver_id = ?`).all(dp.id);
  const uploadedTypes = new Set(docs.map((d) => d.doc_type));
  const required = ['drivers_license', 'vehicle_registration', 'vehicle_insurance', 'profile_photo'];
  const missing = required.filter((t) => !uploadedTypes.has(t));
  if (missing.length > 0) {
    return res.status(400).json({
      error: `Missing required documents: ${missing.join(', ')}`,
      missing,
    });
  }

  db.prepare(`
    UPDATE driver_profiles
    SET verification_status = 'pending', rejection_reason = NULL, updated_at = datetime('now')
    WHERE id = ?
  `).run(dp.id);

  const updated = db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(dp.id);
  res.json({ driver_profile: updated });
});

router.post('/toggle-online', requireAuth, (req, res) => {
  const schema = z.object({
    is_online: z.boolean(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid toggle payload' });
  }

  const dp = ensureDriverProfile(req.user.id);
  if (parsed.data.is_online && dp.verification_status !== 'approved') {
    return res.status(403).json({
      error: 'Your driver account must be verified and approved before going online.',
      verification_status: dp.verification_status,
    });
  }
  if (parsed.data.is_online) {
    const settings = getSettingsMap();
    const maxCashOwed = Number(settings.max_cash_commission_limit || 1500);
    if ((dp.cash_commission_owed || 0) >= maxCashOwed) {
      return res.status(403).json({
        error: `Cash commission limit reached (${settings.currency_symbol || 'D'}${dp.cash_commission_owed}). Please settle commission with TunksGo Operations to go online.`,
        code: 'CASH_COMMISSION_LIMIT',
      });
    }
  }

  if (!parsed.data.is_online) {
    const activeRide = db
      .prepare(
        `SELECT id FROM rides WHERE driver_id = ? AND status IN ('accepted','arriving','arrived','in_progress') LIMIT 1`
      )
      .get(req.user.id);
    if (activeRide) {
      return res.status(409).json({ error: 'Cannot go offline while you have an active trip.' });
    }
  }

  db.prepare(`
    UPDATE driver_profiles
    SET is_online = ?,
        current_lat = COALESCE(?, current_lat),
        current_lng = COALESCE(?, current_lng),
        last_location_at = CASE WHEN ? IS NOT NULL THEN datetime('now') ELSE last_location_at END,
        updated_at = datetime('now')
    WHERE id = ?
  `).run(
    parsed.data.is_online ? 1 : 0,
    parsed.data.lat ?? null,
    parsed.data.lng ?? null,
    parsed.data.lat ?? null,
    dp.id
  );

  const updated = db.prepare(`SELECT * FROM driver_profiles WHERE id = ?`).get(dp.id);
  res.json({ driver_profile: updated });
});

router.post('/location', requireAuth, (req, res) => {
  const schema = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    heading: z.number().min(0).max(360).optional(),
    accuracy: z.number().min(0).max(500).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid coordinates' });
  }
  const dp = ensureDriverProfile(req.user.id);
  if (dp.verification_status !== 'approved' || !dp.is_online) {
    return res.status(403).json({ error: 'Only online verified drivers can broadcast location' });
  }

  db.prepare(`
    UPDATE driver_profiles
    SET current_lat = ?, current_lng = ?, last_location_at = datetime('now')
    WHERE id = ?
  `).run(parsed.data.lat, parsed.data.lng, dp.id);

  const activeRide = db
    .prepare(
      `SELECT id, passenger_id FROM rides WHERE driver_id = ? AND status IN ('accepted','arriving','arrived','in_progress') LIMIT 1`
    )
    .get(req.user.id);

  if (activeRide) {
    sendToUser(activeRide.passenger_id, 'driver:location', {
      rideId: activeRide.id,
      driverId: req.user.id,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      heading: parsed.data.heading,
      accuracy: parsed.data.accuracy,
      timestamp: new Date().toISOString(),
    });
  }

  res.json({ ok: true });
});

router.get('/earnings', requireAuth, (req, res) => {
  const dp = ensureDriverProfile(req.user.id);
  const dailySeries = db
    .prepare(`
      SELECT date(completed_at) as day, COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
      FROM rides
      WHERE driver_id = ? AND status = 'completed' AND completed_at >= datetime('now', '-7 days')
      GROUP BY date(completed_at)
      ORDER BY day ASC
    `)
    .all(req.user.id);

  const recentTrips = db
    .prepare(`
      SELECT id, pickup_address, dropoff_address, category, total_fare, platform_commission, driver_payout, distance_km, duration_min, completed_at, passenger_rating
      FROM rides
      WHERE driver_id = ? AND status = 'completed'
      ORDER BY completed_at DESC
      LIMIT 30
    `)
    .all(req.user.id);

  res.json({
    driver_wallet_balance: dp.driver_wallet_balance,
    total_earnings: dp.total_earnings,
    completed_trips: dp.completed_trips,
    rating_avg: dp.rating_avg,
    daily_series: dailySeries,
    recent_trips: recentTrips,
  });
});

export default router;


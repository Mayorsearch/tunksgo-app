import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import { CATEGORIES, isAdminRole, json, parseJsonBody } from '../utils';

const ALLOWED_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_DOC_TYPES = [
  'national_id',
  'drivers_license',
  'vehicle_registration',
  'vehicle_insurance',
  'roadworthiness',
  'profile_photo',
  'other',
];

function getSafeExt(filename: string, mimeType: string): string {
  const idx = filename.lastIndexOf('.');
  const raw = idx >= 0 ? filename.slice(idx).toLowerCase() : '';
  if (ALLOWED_EXTS.has(raw)) return raw;
  if (mimeType === 'application/pdf') return '.pdf';
  if (mimeType === 'image/png') return '.png';
  if (mimeType === 'image/webp') return '.webp';
  return '.jpg';
}

interface DriverProfileRow {
  id: string;
  user_id: string;
  vehicle_make: string | null;
  vehicle_model: string | null;
  vehicle_year: number | null;
  vehicle_color: string | null;
  plate_number: string | null;
  vehicle_category: string;
  license_number: string | null;
  verification_status: string;
  is_online: number;
  driver_wallet_balance: number;
  cash_commission_owed: number;
  total_earnings: number;
  completed_trips: number;
}

async function ensureDriverProfile(env: Env, userId: string): Promise<DriverProfileRow> {
  let dp = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE user_id = ? LIMIT 1`)
    .bind(userId)
    .first<DriverProfileRow>();
  trackD1Read(1);
  if (!dp) {
    const id = randomId('drv');
    await env.DB.prepare(`INSERT INTO driver_profiles (id, user_id) VALUES (?, ?)`)
      .bind(id, userId)
      .run();
    trackD1Write(1);
    dp = (await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ? LIMIT 1`)
      .bind(id)
      .first<DriverProfileRow>())!;
    trackD1Read(1);
  }
  return dp;
}

export async function handleDriverRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>
): Promise<Response | null> {
  if (!path.startsWith('/api/driver')) return null;
  if (!user) return json({ error: 'Authentication required' }, 401, cors);

  // GET /api/driver/profile
  if (path === '/api/driver/profile' && req.method === 'GET') {
    const dp = await ensureDriverProfile(env, user.id);
    const { results: documents } = await env.DB.prepare(
      `SELECT id, driver_id, user_id, doc_type, r2_key, file_name, mime_type, byte_size, status, notes, uploaded_at
       FROM driver_documents WHERE driver_id = ? ORDER BY uploaded_at DESC`
    )
      .bind(dp.id)
      .all<{ id: string }>();
    trackD1Read(documents?.length || 1);

    const todayStats = await env.DB.prepare(
      `SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
       FROM rides WHERE driver_id = ? AND status = 'completed' AND date(completed_at) = date('now')`
    )
      .bind(user.id)
      .first<{ earnings: number; trips: number }>();
    const weekStats = await env.DB.prepare(
      `SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
       FROM rides WHERE driver_id = ? AND status = 'completed' AND completed_at >= datetime('now', '-7 days')`
    )
      .bind(user.id)
      .first<{ earnings: number; trips: number }>();
    const monthStats = await env.DB.prepare(
      `SELECT COALESCE(SUM(driver_payout), 0) as earnings, COUNT(*) as trips
       FROM rides WHERE driver_id = ? AND status = 'completed' AND completed_at >= datetime('now', '-30 days')`
    )
      .bind(user.id)
      .first<{ earnings: number; trips: number }>();
    trackD1Read(3);

    return json(
      {
        driver_profile: dp,
        documents: (documents || []).map((d) => ({
          ...d,
          file_url: `/api/driver/documents/${d.id}/file`,
        })),
        stats: {
          today_earnings: todayStats?.earnings ?? 0,
          today_trips: todayStats?.trips ?? 0,
          week_earnings: weekStats?.earnings ?? 0,
          week_trips: weekStats?.trips ?? 0,
          month_earnings: monthStats?.earnings ?? 0,
          month_trips: monthStats?.trips ?? 0,
        },
      },
      200,
      cors
    );
  }

  // PUT /api/driver/setup
  if (path === '/api/driver/setup' && req.method === 'PUT') {
    const body = await parseJsonBody<{
      vehicle_make?: string;
      vehicle_model?: string;
      vehicle_year?: number;
      vehicle_color?: string;
      plate_number?: string;
      vehicle_category?: string;
      license_number?: string;
      license_expiry?: string;
      insurance_expiry?: string;
      bank_name?: string;
      account_number?: string;
      account_name?: string;
    }>(req);

    const vehicleMake = typeof body.vehicle_make === 'string' ? body.vehicle_make.trim() : '';
    const vehicleModel = typeof body.vehicle_model === 'string' ? body.vehicle_model.trim() : '';
    const vehicleYear = Number(body.vehicle_year);
    const vehicleColor = typeof body.vehicle_color === 'string' ? body.vehicle_color.trim() : '';
    const plateNumber = typeof body.plate_number === 'string' ? body.plate_number.trim() : '';
    const licenseNumber = typeof body.license_number === 'string' ? body.license_number.trim() : '';
    const vehicleCategory = body.vehicle_category || '';

    if (
      !vehicleMake ||
      !vehicleModel ||
      !Number.isInteger(vehicleYear) ||
      vehicleYear < 1995 ||
      vehicleYear > 2030 ||
      !vehicleColor ||
      plateNumber.length < 3 ||
      licenseNumber.length < 4 ||
      !CATEGORIES.includes(vehicleCategory as typeof CATEGORIES[number])
    ) {
      return json({ error: 'Invalid driver vehicle/profile details' }, 400, cors);
    }

    const dp = await ensureDriverProfile(env, user.id);
    await env.DB.prepare(
      `UPDATE driver_profiles
       SET vehicle_make = ?, vehicle_model = ?, vehicle_year = ?, vehicle_color = ?,
           plate_number = ?, vehicle_category = ?, license_number = ?,
           license_expiry = COALESCE(?, license_expiry),
           insurance_expiry = COALESCE(?, insurance_expiry),
           bank_name = COALESCE(?, bank_name),
           account_number = COALESCE(?, account_number),
           account_name = COALESCE(?, account_name),
           updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(
        vehicleMake,
        vehicleModel,
        vehicleYear,
        vehicleColor,
        plateNumber.toUpperCase(),
        vehicleCategory,
        licenseNumber.toUpperCase(),
        body.license_expiry?.trim() || null,
        body.insurance_expiry?.trim() || null,
        body.bank_name?.trim() || null,
        body.account_number?.trim() || null,
        body.account_name?.trim() || null,
        dp.id
      )
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ?`)
      .bind(dp.id)
      .first();
    trackD1Read(1);
    return json({ driver_profile: updated }, 200, cors);
  }

  // POST /api/driver/documents (R2 KYC upload)
  if (path === '/api/driver/documents' && req.method === 'POST') {
    if (!env.KYC_BUCKET) {
      return json({ error: 'KYC R2 storage bucket is not configured' }, 503, cors);
    }

    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return json({ error: 'Multipart form-data required' }, 400, cors);
    }

    const docType = String(formData.get('doc_type') || '');
    if (!ALLOWED_DOC_TYPES.includes(docType)) {
      return json({ error: 'Invalid doc_type' }, 400, cors);
    }

    const fileEntry = formData.get('file');
    if (!fileEntry || typeof fileEntry === 'string') {
      return json({ error: 'Document file is required' }, 400, cors);
    }

    const file = fileEntry as File;
    const ext = getSafeExt(file.name || '', file.type || '');
    if (!ALLOWED_MIMES.has(file.type) || !ALLOWED_EXTS.has(ext)) {
      return json({ error: 'Only JPG, PNG, WEBP images and PDF documents are allowed' }, 400, cors);
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return json({ error: 'Document file must be between 1 byte and 10MB' }, 400, cors);
    }

    const dp = await ensureDriverProfile(env, user.id);
    const docId = randomId('doc');
    const r2Key = `kyc/${dp.id}/${docType}_${docId}${ext}`;
    const bytes = await file.arrayBuffer();

    await env.KYC_BUCKET.put(r2Key, bytes, {
      httpMetadata: { contentType: file.type || 'application/octet-stream' },
      customMetadata: { driverId: dp.id, docType, uploadedBy: user.id },
    });

    const existing = await env.DB.prepare(
      `SELECT id, r2_key FROM driver_documents WHERE driver_id = ? AND doc_type = ?`
    )
      .bind(dp.id, docType)
      .first<{ id: string; r2_key: string | null }>();
    trackD1Read(1);

    if (existing?.r2_key) {
      await env.KYC_BUCKET.delete(existing.r2_key).catch(() => {});
    }

    await env.DB.prepare(`DELETE FROM driver_documents WHERE driver_id = ? AND doc_type = ?`)
      .bind(dp.id, docType)
      .run();
    trackD1Write(1);

    await env.DB.prepare(
      `INSERT INTO driver_documents (id, driver_id, user_id, doc_type, r2_key, file_name, mime_type, byte_size, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`
    )
      .bind(
        docId,
        dp.id,
        user.id,
        docType,
        r2Key,
        file.name || `${docType}${ext}`,
        file.type || 'application/octet-stream',
        file.size
      )
      .run();
    trackD1Write(1);

    const document = await env.DB.prepare(`SELECT * FROM driver_documents WHERE id = ?`)
      .bind(docId)
      .first<Record<string, unknown>>();
    trackD1Read(1);
    const fileUrl = `/api/driver/documents/${docId}/file`;
    return json(
      { document: document ? { ...document, file_url: fileUrl } : null },
      201,
      cors
    );
  }

  // GET /api/driver/documents/:docId/file (Private authenticated download)
  const docFileMatch = path.match(/^\/api\/driver\/documents\/([^/]+)\/file$/);
  if (docFileMatch && req.method === 'GET') {
    if (!env.KYC_BUCKET) {
      return json({ error: 'KYC R2 storage bucket is not configured' }, 503, cors);
    }
    const doc = await env.DB.prepare(
      `SELECT d.id, d.r2_key, d.mime_type, d.file_name, dp.user_id
       FROM driver_documents d
       JOIN driver_profiles dp ON dp.id = d.driver_id
       WHERE d.id = ? LIMIT 1`
    )
      .bind(docFileMatch[1])
      .first<{
        id: string;
        r2_key: string | null;
        mime_type: string | null;
        file_name: string | null;
        user_id: string;
      }>();
    trackD1Read(1);

    if (!doc) return json({ error: 'Document not found' }, 404, cors);
    if (doc.user_id !== user.id && !isAdminRole(user.role)) {
      return json({ error: 'Forbidden' }, 403, cors);
    }
    if (!doc.r2_key) return json({ error: 'Document file missing' }, 404, cors);

    const obj = await env.KYC_BUCKET.get(doc.r2_key);
    if (!obj) return json({ error: 'Document object not found in R2' }, 404, cors);

    const body = await obj.arrayBuffer();
    return new Response(body, {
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

  // POST /api/driver/submit-verification
  if (path === '/api/driver/submit-verification' && req.method === 'POST') {
    const dp = await ensureDriverProfile(env, user.id);
    if (!dp.vehicle_make || !dp.plate_number || !dp.license_number) {
      return json(
        { error: 'Complete your vehicle and license details before submitting' },
        400,
        cors
      );
    }

    const { results: docs } = await env.DB.prepare(
      `SELECT doc_type FROM driver_documents WHERE driver_id = ?`
    )
      .bind(dp.id)
      .all<{ doc_type: string }>();
    trackD1Read(docs?.length || 1);

    const uploadedTypes = new Set((docs || []).map((d) => d.doc_type));
    const required = ['drivers_license', 'vehicle_registration', 'vehicle_insurance', 'profile_photo'];
    const missing = required.filter((t) => !uploadedTypes.has(t));
    if (missing.length > 0) {
      return json({ error: `Missing required documents: ${missing.join(', ')}`, missing }, 400, cors);
    }

    await env.DB.prepare(
      `UPDATE driver_profiles
       SET verification_status = 'pending', rejection_reason = NULL, updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(dp.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ?`)
      .bind(dp.id)
      .first();
    trackD1Read(1);
    return json({ driver_profile: updated }, 200, cors);
  }

  // POST /api/driver/toggle-online
  if (path === '/api/driver/toggle-online' && req.method === 'POST') {
    const body = await parseJsonBody<{ is_online?: boolean; lat?: number; lng?: number }>(req);
    const dp = await ensureDriverProfile(env, user.id);
    if (dp.verification_status !== 'approved') {
      return json(
        {
          error:
            dp.verification_status === 'pending'
              ? 'Your documents are still under review by our verification team.'
              : 'Complete driver verification before going online.',
        },
        403,
        cors
      );
    }

    const nextOnline = body.is_online !== undefined ? (body.is_online ? 1 : 0) : dp.is_online ? 0 : 1;
    await env.DB.prepare(
      `UPDATE driver_profiles
       SET is_online = ?,
           current_lat = COALESCE(?, current_lat),
           current_lng = COALESCE(?, current_lng),
           updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(nextOnline, body.lat ?? null, body.lng ?? null, dp.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT * FROM driver_profiles WHERE id = ?`)
      .bind(dp.id)
      .first();
    trackD1Read(1);
    return json({ driver_profile: updated }, 200, cors);
  }

  // POST /api/driver/location
  if (path === '/api/driver/location' && req.method === 'POST') {
    const body = await parseJsonBody<{
      lat?: number;
      lng?: number;
      heading?: number;
      accuracy?: number;
      timestamp?: string | number;
    }>(req);
    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return json({ error: 'Valid coordinates required' }, 400, cors);
    }

    const heading =
      body.heading !== undefined && body.heading !== null && Number.isFinite(Number(body.heading))
        ? ((Number(body.heading) % 360) + 360) % 360
        : null;
    const accuracy =
      body.accuracy !== undefined && body.accuracy !== null && Number.isFinite(Number(body.accuracy))
        ? Number(body.accuracy)
        : null;

    if (accuracy !== null && (accuracy < 0 || accuracy > 500)) {
      return json({ error: 'GPS accuracy out of acceptable range (0-500m)' }, 400, cors);
    }
    if (body.timestamp !== undefined) {
      const tsMs = typeof body.timestamp === 'number' ? body.timestamp : Date.parse(String(body.timestamp));
      if (!Number.isFinite(tsMs) || Math.abs(Date.now() - tsMs) > 120_000) {
        return json({ error: 'Stale or invalid GPS timestamp' }, 400, cors);
      }
    }

    const dp = await ensureDriverProfile(env, user.id);
    if (dp.verification_status !== 'approved' || dp.is_online !== 1) {
      return json({ error: 'Only online verified drivers can broadcast location' }, 403, cors);
    }

    const upd = await env.DB.prepare(
      `UPDATE driver_profiles
       SET current_lat = ?, current_lng = ?,
           current_heading = COALESCE(?, current_heading),
           current_accuracy = COALESCE(?, current_accuracy),
           last_location_at = datetime('now'),
           updated_at = datetime('now')
       WHERE id = ?
         AND (
           current_lat IS NOT ?
           OR current_lng IS NOT ?
           OR (? IS NOT NULL AND ABS(COALESCE(current_heading, -999) - ?) >= 10)
         )`
    )
      .bind(lat, lng, heading, accuracy, dp.id, lat, lng, heading, heading)
      .run();
    if (upd.meta.changes) trackD1Write(1);
    return json({ ok: true, updated: Boolean(upd.meta.changes) }, 200, cors);
  }

  // GET /api/driver/earnings
  if (path === '/api/driver/earnings' && req.method === 'GET') {
    const dp = await ensureDriverProfile(env, user.id);
    const { results: transactions } = await env.DB.prepare(
      `SELECT * FROM wallet_transactions WHERE user_id = ? AND wallet_type = 'driver' ORDER BY created_at DESC LIMIT 40`
    )
      .bind(user.id)
      .all();
    const { results: withdrawals } = await env.DB.prepare(
      `SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 20`
    )
      .bind(user.id)
      .all();
    trackD1Read((transactions?.length || 1) + (withdrawals?.length || 1));

    return json(
      {
        driver_wallet_balance: dp.driver_wallet_balance,
        cash_commission_owed: dp.cash_commission_owed,
        total_earnings: dp.total_earnings,
        total_trips: dp.completed_trips,
        transactions: transactions || [],
        withdrawals: withdrawals || [],
      },
      200,
      cors
    );
  }

  return null;
}

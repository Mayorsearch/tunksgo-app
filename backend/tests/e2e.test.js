import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

// Use isolated temp DB for tests
const tmpDb = path.join(os.tmpdir(), `tunksgo-test-${Date.now()}.db`);
process.env.DATABASE_PATH = tmpDb;
process.env.NODE_ENV = 'test';

const { createApp } = await import('../src/app.js');
const { initRealtime } = await import('../src/realtime.js');

let server;
let baseUrl;

async function api(pathName, { method = 'GET', token, body, isFormData = false } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body && !isFormData) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${pathName}`, {
    method,
    headers,
    body: body ? (isFormData ? body : JSON.stringify(body)) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

describe('TunksGo Full-Stack Backend E2E Journeys', () => {
  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    initRealtime(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    for (const suffix of ['', '-wal', '-shm']) {
      if (fs.existsSync(tmpDb + suffix)) fs.unlinkSync(tmpDb + suffix);
    }
  });

  let passengerToken;
  let driverToken;
  let adminToken;
  let driverProfileId;
  let rideId;

  it('1. Admin login and RBAC enforcement', async () => {
    const login = await api('/api/auth/login', {
      method: 'POST',
      body: { identifier: 'admin@tunksgo.com', password: 'Admin@123456' },
    });
    assert.equal(login.status, 200);
    assert.equal(login.data.user.role, 'super_admin');
    adminToken = login.data.token;
  });

  it('2. Passenger registration, login, saved locations, and payment provider honesty', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        full_name: 'Grace M.',
        email: 'grace@example.com',
        phone: '+2207011122',
        password: 'Password123!',
        initial_mode: 'passenger',
      },
    });
    assert.equal(reg.status, 201);
    passengerToken = reg.data.token;
    assert.equal(reg.data.user.active_mode, 'passenger');

    // Non-admin cannot access admin routes
    const forbidden = await api('/api/admin/analytics', { token: passengerToken });
    assert.equal(forbidden.status, 403);

    // Save Home location
    const loc = await api('/api/passenger/saved-locations', {
      method: 'POST',
      token: passengerToken,
      body: { label: 'Home', address: 'Arch 22, Banjul, The Gambia', lat: 13.4549, lng: -16.579 },
    });
    assert.equal(loc.status, 201);

    // Unconfigured Stripe/Paystack returns 503 instead of faking a real payment
    const stripeRes = await api('/api/payments/wallet/topup', {
      method: 'POST',
      token: passengerToken,
      body: { amount: 5000, provider: 'stripe' },
    });
    assert.equal(stripeRes.status, 503);
    assert.equal(stripeRes.data.code, 'PROVIDER_NOT_CONFIGURED');

    // Explicit sandbox credit for testing wallet rides
    const credit = await api('/api/payments/wallet/sandbox-credit', {
      method: 'POST',
      token: passengerToken,
      body: { amount: 15000 },
    });
    assert.equal(credit.status, 200);
    assert.equal(credit.data.passenger_wallet_balance, 15000);
  });

  it('3. Driver registration, verification restrictions, document upload, and admin approval', async () => {
    const reg = await api('/api/auth/register', {
      method: 'POST',
      body: {
        full_name: 'David A.',
        email: 'david@example.com',
        phone: '+2207033344',
        password: 'Password123!',
        initial_mode: 'driver',
      },
    });
    assert.equal(reg.status, 201);
    driverToken = reg.data.token;
    driverProfileId = reg.data.driver_profile.id;
    assert.equal(reg.data.driver_profile.verification_status, 'not_submitted');

    // Unverified driver cannot go online
    const blockedOnline = await api('/api/driver/toggle-online', {
      method: 'POST',
      token: driverToken,
      body: { is_online: true },
    });
    assert.equal(blockedOnline.status, 403);

    // Setup vehicle details
    const setup = await api('/api/driver/setup', {
      method: 'PUT',
      token: driverToken,
      body: {
        vehicle_make: 'Toyota',
        vehicle_model: 'Corolla',
        vehicle_year: 2021,
        vehicle_color: 'Silver',
        plate_number: 'ABC 123 XY',
        vehicle_category: 'Economy',
        license_number: 'LAG-998877',
        bank_name: 'Trust Bank Gambia',
        account_number: '0123456789',
        account_name: 'David A.',
      },
    });
    assert.equal(setup.status, 200);

    // Upload 4 required documents
    for (const docType of ['drivers_license', 'vehicle_registration', 'vehicle_insurance', 'profile_photo']) {
      const form = new FormData();
      form.append('doc_type', docType);
      form.append('file', new Blob(['test-doc-bytes'], { type: 'image/jpeg' }), `${docType}.jpg`);
      const up = await api('/api/driver/documents', {
        method: 'POST',
        token: driverToken,
        body: form,
        isFormData: true,
      });
      assert.equal(up.status, 201);
    }

    // Submit for verification
    const submit = await api('/api/driver/submit-verification', {
      method: 'POST',
      token: driverToken,
    });
    assert.equal(submit.status, 200);
    assert.equal(submit.data.driver_profile.verification_status, 'pending');

    // Admin approves driver
    const approve = await api(`/api/admin/drivers/${driverProfileId}/verify`, {
      method: 'POST',
      token: adminToken,
      body: { decision: 'approved' },
    });
    assert.equal(approve.status, 200);
    assert.equal(approve.data.driver.verification_status, 'approved');

    // Approved driver goes online with coordinates
    const online = await api('/api/driver/toggle-online', {
      method: 'POST',
      token: driverToken,
      body: { is_online: true, lat: 13.4549, lng: -16.579 },
    });
    assert.equal(online.status, 200);
    assert.equal(online.data.driver_profile.is_online, 1);
  });

  it('4. Complete ride lifecycle, mode-switching locks, payment settlement, and rating', async () => {
    // Fare estimate
    const est = await api('/api/passenger/estimate', {
      method: 'POST',
      token: passengerToken,
      body: { pickup_lat: 13.4549, pickup_lng: -16.579, dropoff_lat: 13.4383, dropoff_lng: -16.6781 },
    });
    assert.equal(est.status, 200);
    assert.equal(est.data.estimates.length, 4);

    // Request Economy ride
    const reqRide = await api('/api/rides', {
      method: 'POST',
      token: passengerToken,
      body: {
        category: 'Economy',
        pickup_address: 'Arch 22, Banjul, The Gambia',
        pickup_lat: 13.4549,
        pickup_lng: -16.579,
        dropoff_address: 'Westfield Junction, Serrekunda',
        dropoff_lat: 13.4383,
        dropoff_lng: -16.6781,
        payment_method: 'wallet',
      },
    });
    assert.equal(reqRide.status, 201);
    rideId = reqRide.data.ride.id;

    // Passenger cannot switch modes during active ride
    const lockedSwitch = await api('/api/auth/switch-mode', {
      method: 'POST',
      token: passengerToken,
      body: { mode: 'driver' },
    });
    assert.equal(lockedSwitch.status, 409);
    assert.equal(lockedSwitch.data.code, 'ACTIVE_RIDE_LOCK');

    // Driver sees available ride & accepts
    const avail = await api('/api/rides/available', { token: driverToken });
    assert.equal(avail.status, 200);
    assert.ok(avail.data.rides.some((r) => r.id === rideId));

    const accept = await api(`/api/rides/${rideId}/accept`, {
      method: 'POST',
      token: driverToken,
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.data.ride.status, 'accepted');

    // In-app chat
    const chat = await api(`/api/rides/${rideId}/messages`, {
      method: 'POST',
      token: passengerToken,
      body: { message: 'I am by the main gate' },
    });
    assert.equal(chat.status, 201);

    // Driver status transitions: arriving -> arrived -> in_progress -> completed
    for (const status of ['arriving', 'arrived', 'in_progress', 'completed']) {
      const upd = await api(`/api/rides/${rideId}/status`, {
        method: 'POST',
        token: driverToken,
        body: { status },
      });
      assert.equal(upd.status, 200);
      assert.equal(upd.data.ride.status, status);
    }

    // Verify wallet settlement & driver earnings separation
    const pOverview = await api('/api/payments/overview', { token: passengerToken });
    assert.ok(pOverview.data.passenger_wallet_balance < 15000);
    assert.equal(pOverview.data.driver_wallet_balance, 0);

    const dOverview = await api('/api/payments/overview', { token: driverToken });
    assert.ok(dOverview.data.driver_wallet_balance > 0);
    assert.equal(dOverview.data.passenger_wallet_balance, 0);

    // Passenger rates driver
    const rate = await api(`/api/rides/${rideId}/rate`, {
      method: 'POST',
      token: passengerToken,
      body: { rating: 5, review: 'Smooth and punctual!' },
    });
    assert.equal(rate.status, 200);
    assert.equal(rate.data.ride.passenger_rating, 5);
  });

  it('5. Mode switching: online lock -> go offline -> switch to passenger -> return to driver', async () => {
    // Driver is still online -> blocked from switching to passenger
    const blocked = await api('/api/auth/switch-mode', {
      method: 'POST',
      token: driverToken,
      body: { mode: 'passenger' },
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.data.code, 'DRIVER_ONLINE_LOCK');

    // Go offline
    const off = await api('/api/driver/toggle-online', {
      method: 'POST',
      token: driverToken,
      body: { is_online: false },
    });
    assert.equal(off.status, 200);

    // Switch to passenger mode
    const toPassenger = await api('/api/auth/switch-mode', {
      method: 'POST',
      token: driverToken,
      body: { mode: 'passenger' },
    });
    assert.equal(toPassenger.status, 200);
    assert.equal(toPassenger.data.user.active_mode, 'passenger');

    // Return to driver mode
    const toDriver = await api('/api/auth/switch-mode', {
      method: 'POST',
      token: driverToken,
      body: { mode: 'driver' },
    });
    assert.equal(toDriver.status, 200);
    assert.equal(toDriver.data.user.active_mode, 'driver');
    assert.equal(toDriver.data.requires_verification, false);
  });

  it('6. Driver withdrawal & Admin analytics/payouts/support', async () => {
    const dOverview = await api('/api/payments/overview', { token: driverToken });
    const withdrawAmt = Math.floor(dOverview.data.driver_wallet_balance / 2);

    const wdl = await api('/api/payments/withdrawals', {
      method: 'POST',
      token: driverToken,
      body: {
        amount: withdrawAmt,
        bank_name: 'Trust Bank Gambia',
        account_number: '0123456789',
        account_name: 'David A.',
      },
    });
    assert.equal(wdl.status, 201);
    const wdlId = wdl.data.withdrawal.id;

    // Admin marks withdrawal paid
    const paid = await api(`/api/admin/withdrawals/${wdlId}/process`, {
      method: 'POST',
      token: adminToken,
      body: { status: 'paid', admin_note: 'Transferred via NIP' },
    });
    assert.equal(paid.status, 200);
    assert.equal(paid.data.withdrawal.status, 'paid');

    // Admin analytics reflects completed ride
    const analytics = await api('/api/admin/analytics', { token: adminToken });
    assert.equal(analytics.status, 200);
    assert.equal(analytics.data.completed_rides, 1);
    assert.ok(analytics.data.total_commission > 0);
  });

  it('7. Courier delivery E2E, PIN verification, Admin fee settings, and Admin team creation', async () => {
    // Driver goes back online
    const on = await api('/api/driver/toggle-online', {
      method: 'POST',
      token: driverToken,
      body: { is_online: true, lat: 13.4549, lng: -16.579 },
    });
    assert.equal(on.status, 200);

    // Admin updates courier & ride fees
    const feeUpd = await api('/api/admin/settings', {
      method: 'PUT',
      token: adminToken,
      body: { base_fare_economy: '85', courier_base_express: '130' },
    });
    assert.equal(feeUpd.status, 200);
    assert.equal(feeUpd.data.settings.base_fare_economy, '85');
    assert.equal(feeUpd.data.settings.courier_base_express, '130');

    // Passenger creates Courier delivery
    const cRes = await api('/api/courier', {
      method: 'POST',
      token: passengerToken,
      body: {
        pickup_address: 'Arch 22, Banjul',
        pickup_lat: 13.4549,
        pickup_lng: -16.579,
        recipient_name: 'Mariama Ceesay',
        recipient_phone: '+2207451122',
        recipient_address: 'Westfield Junction, Serrekunda',
        recipient_lat: 13.4383,
        recipient_lng: -16.6781,
        package_type: 'Documents',
        package_description: 'Legal envelope',
        delivery_type: 'Express',
      },
    });
    assert.equal(cRes.status, 201);
    const courierId = cRes.data.delivery.id;
    const pin = cRes.data.delivery.confirmation_pin;
    assert.equal(pin.length, 4);

    // Driver accepts courier, updates status, verifies PIN
    const acc = await api(`/api/courier/${courierId}/accept`, { method: 'POST', token: driverToken });
    assert.equal(acc.status, 200);

    const transit = await api(`/api/courier/${courierId}/status`, {
      method: 'POST',
      token: driverToken,
      body: { status: 'in_transit' },
    });
    assert.equal(transit.status, 200);

    const wrongPin = await api(`/api/courier/${courierId}/verify-pin`, {
      method: 'POST',
      token: driverToken,
      body: { pin: '0000' },
    });
    if (pin !== '0000') assert.equal(wrongPin.status, 400);

    const done = await api(`/api/courier/${courierId}/verify-pin`, {
      method: 'POST',
      token: driverToken,
      body: { pin },
    });
    assert.equal(done.status, 200);
    assert.equal(done.data.delivery.status, 'delivered');
    assert.equal(done.data.delivery.pin_verified, 1);

    // Admin sees delivered courier & can create team admin
    const adminCouriers = await api('/api/admin/couriers', { token: adminToken });
    assert.equal(adminCouriers.status, 200);
    assert.ok(adminCouriers.data.deliveries.some((c) => c.id === courierId));

    const newAdm = await api('/api/admin/admins', {
      method: 'POST',
      token: adminToken,
      body: {
        full_name: 'Banjul Ops Manager',
        email: 'ops@tunksgo.gm',
        phone: '+2207099988',
        password: 'OpsPassword123!',
        role: 'admin',
      },
    });
    assert.equal(newAdm.status, 201);
    assert.equal(newAdm.data.admin.role, 'admin');
  });

  it('8. Demo OTP, Promo Code, Cash Commission Ledger, SOS, Share Tracking, Fleet & CSV Export', async () => {
    // Demo OTP request & verify
    const otpReq = await api('/api/auth/demo-otp/request', {
      method: 'POST',
      body: { phone: '+2207055566' },
    });
    assert.equal(otpReq.status, 200);
    assert.equal(otpReq.data.demo_mode, true);
    const otpVer = await api('/api/auth/demo-otp/verify', {
      method: 'POST',
      body: { phone: '+2207055566', code: otpReq.data.demo_code },
    });
    assert.equal(otpVer.status, 200);
    assert.equal(otpVer.data.verified, true);

    // Validate seeded promo BANJUL20
    const promo = await api('/api/passenger/promo/validate', {
      method: 'POST',
      token: passengerToken,
      body: { code: 'BANJUL20', fare: 500 },
    });
    assert.equal(promo.status, 200);
    assert.equal(promo.data.discount_amount, 100);

    // Request a cash ride with promo + share_token
    const cashRide = await api('/api/rides', {
      method: 'POST',
      token: passengerToken,
      body: {
        category: 'Economy',
        pickup_address: 'Arch 22, Banjul',
        pickup_lat: 13.4549,
        pickup_lng: -16.579,
        dropoff_address: 'Senegambia Strip, Kololi',
        dropoff_lat: 13.4437,
        dropoff_lng: -16.7224,
        payment_method: 'cash',
        promo_code: 'BANJUL20',
      },
    });
    assert.equal(cashRide.status, 201);
    const cashRideId = cashRide.data.ride.id;
    const shareToken = cashRide.data.ride.share_token;
    assert.ok(shareToken);

    // Public read-only live tracking link works
    const track = await api(`/api/safety/track/${shareToken}`);
    assert.equal(track.status, 200);
    assert.equal(track.data.type, 'ride');

    // Driver accepts & completes cash ride -> records cash_commission_owed
    await api(`/api/rides/${cashRideId}/accept`, { method: 'POST', token: driverToken });
    await api(`/api/rides/${cashRideId}/status`, { method: 'POST', token: driverToken, body: { status: 'in_progress' } });
    await api(`/api/rides/${cashRideId}/status`, { method: 'POST', token: driverToken, body: { status: 'completed' } });

    const drvProf = await api('/api/driver/profile', { token: driverToken });
    assert.ok(drvProf.data.driver_profile.cash_commission_owed > 0);

    // Admin settles driver cash commission
    const settle = await api(`/api/admin/drivers/${driverProfileId}/settle-cash-commission`, {
      method: 'POST',
      token: adminToken,
    });
    assert.equal(settle.status, 200);
    assert.equal(settle.data.driver.cash_commission_owed, 0);

    // Trigger & resolve SOS alert
    const sos = await api('/api/safety/sos', {
      method: 'POST',
      token: passengerToken,
      body: { user_mode: 'passenger', ride_id: cashRideId, lat: 13.45, lng: -16.58, note: 'Test SOS' },
    });
    assert.equal(sos.status, 201);
    const resSos = await api(`/api/admin/sos/${sos.data.alert.id}`, {
      method: 'PATCH',
      token: adminToken,
      body: { status: 'resolved' },
    });
    assert.equal(resSos.status, 200);
    assert.equal(resSos.data.alert.status, 'resolved');

    // Admin Announcement, Fleet Map & CSV Export
    const ann = await api('/api/admin/announcements', {
      method: 'POST',
      token: adminToken,
      body: { title: 'Banjul Launch', body: 'Use BANJUL20 for 20% off!', target: 'all' },
    });
    assert.equal(ann.status, 201);

    const fleet = await api('/api/admin/fleet', { token: adminToken });
    assert.equal(fleet.status, 200);
    assert.ok(Array.isArray(fleet.data.online_drivers));

    const csvRes = await fetch(`${baseUrl}/api/admin/export/rides`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(csvRes.status, 200);
    const csvText = await csvRes.text();
    assert.ok(csvText.includes('total_fare'));
  });

  it('9. Security hardening & Admin Payment Gateways (Wave & APS Wallet + HMAC Webhooks)', async () => {
    // Unauthenticated access to uploaded KYC documents must be rejected
    const unauthDoc = await fetch(`${baseUrl}/uploads/nonexistent.jpg`);
    assert.equal(unauthDoc.status, 401);

    // Malicious HTML upload must be rejected
    const badForm = new FormData();
    badForm.append('doc_type', 'other');
    badForm.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'xss.html');
    const badUpload = await api('/api/driver/documents', {
      method: 'POST',
      token: driverToken,
      body: badForm,
      isFormData: true,
    });
    assert.equal(badUpload.status, 400);

    // Admin configures Wave Mobile Money & APS Wallet with secret + webhook secret
    const waveSecret = 'wave_test_secret_99887766';
    const waveWebhookSecret = 'whsec_wave_gambia_123456';
    const saveWave = await api('/api/admin/payment-gateways/wave', {
      method: 'PUT',
      token: adminToken,
      body: {
        is_enabled: true,
        mode: 'sandbox',
        api_base_url: 'https://api.wave.com/v1',
        public_key: 'wave_pub_gm_001',
        secret_key: waveSecret,
        webhook_secret: waveWebhookSecret,
      },
    });
    assert.equal(saveWave.status, 200);
    assert.equal(saveWave.data.gateway.has_secret_key, true);
    assert.equal(saveWave.data.gateway.has_webhook_secret, true);
    // Secret must NEVER be leaked back in plain text
    assert.equal(JSON.stringify(saveWave.data).includes(waveSecret), false);
    assert.equal(JSON.stringify(saveWave.data).includes(waveWebhookSecret), false);

    const saveAps = await api('/api/admin/payment-gateways/aps_wallet', {
      method: 'PUT',
      token: adminToken,
      body: {
        is_enabled: true,
        mode: 'sandbox',
        public_key: 'aps_merchant_gm',
        secret_key: 'aps_secret_key_8877',
        webhook_secret: 'whsec_aps_1234',
      },
    });
    assert.equal(saveAps.status, 200);
    assert.equal(saveAps.data.gateway.is_enabled, true);

    // GET gateways returns masked secrets only
    const gwList = await api('/api/admin/payment-gateways', { token: adminToken });
    assert.equal(gwList.status, 200);
    assert.ok(gwList.data.gateways.some((g) => g.provider === 'wave' && g.has_secret_key));
    assert.equal(JSON.stringify(gwList.data).includes(waveSecret), false);

    // Invalid webhook signature is rejected with 401
    const meBefore = await api('/api/auth/me', { token: passengerToken });
    const balBefore = meBefore.data.user.passenger_wallet_balance;

    const payload = JSON.stringify({
      id: 'evt_wave_001',
      type: 'checkout.session.completed',
      data: {
        amount: 450,
        metadata: { user_id: meBefore.data.user.id },
      },
    });

    const badSigRes = await fetch(`${baseUrl}/api/payments/webhooks/wave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wave-signature': 'deadbeef',
      },
      body: payload,
    });
    assert.equal(badSigRes.status, 401);

    // Valid HMAC-SHA256 webhook credits wallet & rejects replay
    const validSig = crypto.createHmac('sha256', waveWebhookSecret).update(payload).digest('hex');
    const goodRes = await fetch(`${baseUrl}/api/payments/webhooks/wave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wave-signature': `sha256=${validSig}`,
      },
      body: payload,
    });
    assert.equal(goodRes.status, 200);
    const goodData = await goodRes.json();
    assert.equal(goodData.status, 'processed');

    const meAfter = await api('/api/auth/me', { token: passengerToken });
    assert.equal(meAfter.data.user.passenger_wallet_balance, Number((balBefore + 450).toFixed(2)));

    // Replay same event_id does not double-credit
    const replayRes = await fetch(`${baseUrl}/api/payments/webhooks/wave`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-wave-signature': `sha256=${validSig}`,
      },
      body: payload,
    });
    assert.equal(replayRes.status, 200);
    const replayData = await replayRes.json();
    assert.equal(replayData.duplicate, true);
    const meReplay = await api('/api/auth/me', { token: passengerToken });
    assert.equal(meReplay.data.user.passenger_wallet_balance, meAfter.data.user.passenger_wallet_balance);
  });

  it('10. Server-side Push Notifications for Ride, Courier & Chat events + Preferences', async () => {
    // Register passenger push token
    const regTok = await api('/api/notifications/tokens', {
      method: 'POST',
      token: passengerToken,
      body: { expo_push_token: 'ExponentPushToken[passenger-gm-01]', platform: 'android' },
    });
    assert.equal(regTok.status, 201);

    // Driver already triggered ride_accepted, ride_arriving, ride_in_progress, ride_completed, courier_assigned, package_delivered
    const pNotifs = await api('/api/notifications?limit=30', { token: passengerToken });
    assert.equal(pNotifs.status, 200);
    const types = new Set(pNotifs.data.notifications.map((n) => n.event_type));
    assert.ok(types.has('ride_accepted'));
    assert.ok(types.has('ride_arriving'));
    assert.ok(types.has('ride_in_progress'));
    assert.ok(types.has('ride_completed'));
    assert.ok(types.has('courier_assigned'));
    assert.ok(types.has('package_delivered'));

    // Driver should NOT receive passenger's own ride_accepted notifications
    const dNotifs = await api('/api/notifications?limit=30', { token: driverToken });
    assert.equal(dNotifs.status, 200);
    assert.equal(dNotifs.data.notifications.some((n) => n.event_type === 'ride_accepted'), false);
    // Driver DID receive chat_message from passenger in Test 4
    assert.ok(dNotifs.data.notifications.some((n) => n.event_type === 'chat_message'));

    // Update notification preferences
    const prefUpd = await api('/api/notifications/preferences', {
      method: 'PUT',
      token: passengerToken,
      body: { promotions: true, chat_messages: false },
    });
    assert.equal(prefUpd.status, 200);
    assert.equal(prefUpd.data.preferences.promotions, 1);
    assert.equal(prefUpd.data.preferences.chat_messages, 0);
  });
});


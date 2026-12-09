import crypto from 'node:crypto';
import express from 'express';
import { z } from 'zod';
import { db, getSettingsMap } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { makeId } from '../utils.js';
import { DEFAULT_COUNTRY } from '../config/country.js';
import { decryptSecret, timingSafeEqualHex } from '../crypto.js';

const router = express.Router();

function resolveGateway(provider) {
  const gw = db.prepare(`SELECT * FROM payment_gateways WHERE provider = ?`).get(provider);
  const envFallbackMap = {
    wave: { secret: process.env.WAVE_API_KEY, webhook: process.env.WAVE_WEBHOOK_SECRET },
    aps_wallet: { secret: process.env.APS_WALLET_API_KEY, webhook: process.env.APS_WALLET_WEBHOOK_SECRET },
    stripe: { secret: process.env.STRIPE_SECRET_KEY, webhook: process.env.STRIPE_WEBHOOK_SECRET },
    paystack: { secret: process.env.PAYSTACK_SECRET_KEY, webhook: process.env.PAYSTACK_WEBHOOK_SECRET },
  };
  const fallback = envFallbackMap[provider] || {};
  const secretKey = decryptSecret(gw?.encrypted_secret_key) || fallback.secret || null;
  const webhookSecret = decryptSecret(gw?.encrypted_webhook_secret) || fallback.webhook || null;
  const enabled = Boolean(gw ? gw.is_enabled : secretKey);
  return {
    provider,
    displayName: gw?.display_name || provider,
    enabled,
    mode: gw?.mode || 'sandbox',
    apiBaseUrl: gw?.api_base_url || '',
    publicKey: gw?.public_key || '',
    secretKey,
    webhookSecret,
  };
}

router.get('/overview', requireAuth, (req, res) => {
  const user = db.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`).get(req.user.id);
  const dp = db
    .prepare(
      `SELECT driver_wallet_balance, total_earnings, bank_name, account_number, account_name FROM driver_profiles WHERE user_id = ?`
    )
    .get(req.user.id);

  const walletType = req.query.wallet_type;
  let txnSql = `SELECT * FROM wallet_transactions WHERE user_id = ?`;
  const params = [req.user.id];
  if (walletType === 'passenger' || walletType === 'driver') {
    txnSql += ` AND wallet_type = ?`;
    params.push(walletType);
  }
  txnSql += ` ORDER BY created_at DESC LIMIT 50`;

  const transactions = db.prepare(txnSql).all(...params);
  const methods = db
    .prepare(`SELECT * FROM payment_methods WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`)
    .all(req.user.id);
  const withdrawals = db
    .prepare(`SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`)
    .all(req.user.id);

  const wave = resolveGateway('wave');
  const aps = resolveGateway('aps_wallet');
  const stripe = resolveGateway('stripe');
  const paystack = resolveGateway('paystack');

  res.json({
    passenger_wallet_balance: user.passenger_wallet_balance,
    driver_wallet_balance: dp ? dp.driver_wallet_balance : 0,
    driver_total_earnings: dp ? dp.total_earnings : 0,
    payout_bank: dp
      ? { bank_name: dp.bank_name, account_number: dp.account_number, account_name: dp.account_name }
      : null,
    transactions,
    payment_methods: methods,
    withdrawals,
    providers: {
      wave_configured: Boolean(wave.enabled && wave.secretKey),
      aps_wallet_configured: Boolean(aps.enabled && aps.secretKey),
      stripe_configured: Boolean(stripe.enabled && stripe.secretKey),
      paystack_configured: Boolean(paystack.enabled && paystack.secretKey),
    },
  });
});

router.post('/wallet/topup', requireAuth, async (req, res) => {
  const schema = z.object({
    amount: z.number().positive().max(10000000),
    provider: z.enum(['wave', 'aps_wallet', 'stripe', 'paystack']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid positive amount and supported provider are required' });
  }
  const { amount, provider } = parsed.data;
  const gw = resolveGateway(provider);

  if (!gw.secretKey || !gw.enabled) {
    return res.status(503).json({
      error: `${gw.displayName} is not enabled or configured by Admin yet. Configure its API key in Admin → Payment Gateways.`,
      code: 'PROVIDER_NOT_CONFIGURED',
    });
  }

  const settings = getSettingsMap();
  const currencyCode = settings.currency_code || DEFAULT_COUNTRY.currencyCode;

  if (provider === 'wave') {
    try {
      const resp = await fetch(`${gw.apiBaseUrl.replace(/\/$/, '')}/checkout/sessions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gw.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: String(amount),
          currency: currencyCode,
          client_reference: `TG-WAVE-${req.user.id}-${Date.now()}`,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        return res.status(502).json({ error: data.message || 'Wave checkout initialization failed' });
      }
      return res.json({
        provider: 'wave',
        checkout_url: data.wave_launch_url || data.checkout_url,
        session_id: data.id,
      });
    } catch (err) {
      return res.status(502).json({ error: `Wave request error: ${err.message}` });
    }
  }

  if (provider === 'aps_wallet') {
    try {
      const resp = await fetch(`${gw.apiBaseUrl.replace(/\/$/, '')}/payments/initiate`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gw.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          merchant_id: gw.publicKey,
          amount,
          currency: currencyCode,
          customer_phone: req.user.phone,
          reference: `TG-APS-${req.user.id}-${Date.now()}`,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        return res.status(502).json({ error: data.message || 'APS Wallet initialization failed' });
      }
      return res.json({
        provider: 'aps_wallet',
        payment_url: data.payment_url,
        reference: data.reference,
      });
    } catch (err) {
      return res.status(502).json({ error: `APS Wallet request error: ${err.message}` });
    }
  }

  if (provider === 'stripe') {
    try {
      const params = new URLSearchParams({
        amount: String(Math.round(amount * 100)),
        currency: currencyCode.toLowerCase(),
        'metadata[user_id]': req.user.id,
      });
      const resp = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gw.secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      const data = await resp.json();
      if (!resp.ok) {
        return res.status(502).json({ error: data.error?.message || 'Stripe initialization failed' });
      }
      return res.json({
        provider: 'stripe',
        client_secret: data.client_secret,
        payment_intent_id: data.id,
      });
    } catch (err) {
      return res.status(502).json({ error: `Stripe request error: ${err.message}` });
    }
  }

  if (provider === 'paystack') {
    try {
      const resp = await fetch('https://api.paystack.co/transaction/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gw.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          email: req.user.email,
          amount: Math.round(amount * 100),
          metadata: { user_id: req.user.id },
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.status) {
        return res.status(502).json({ error: data.message || 'Paystack initialization failed' });
      }
      return res.json({
        provider: 'paystack',
        authorization_url: data.data.authorization_url,
        reference: data.data.reference,
      });
    } catch (err) {
      return res.status(502).json({ error: `Paystack request error: ${err.message}` });
    }
  }
});

// Verified HMAC-SHA256 Payment Gateway Webhook Handler (Wave, APS Wallet, Stripe, Paystack)
router.post('/webhooks/:provider', (req, res) => {
  const provider = req.params.provider;
  if (!['wave', 'aps_wallet', 'stripe', 'paystack'].includes(provider)) {
    return res.status(404).json({ error: 'Unknown payment provider' });
  }

  const gw = resolveGateway(provider);
  if (!gw.webhookSecret) {
    return res.status(503).json({
      error: `Webhook signing secret not configured for ${gw.displayName}`,
      code: 'WEBHOOK_NOT_CONFIGURED',
    });
  }

  const rawBody = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body || {});
  const sigHeader =
    req.headers['x-wave-signature'] ||
    req.headers['x-aps-signature'] ||
    req.headers['x-paystack-signature'] ||
    req.headers['x-webhook-signature'] ||
    '';

  let providedSig = String(sigHeader).trim();
  // Support Stripe/Wave "t=...,v1=..." or "sha256=..." header format
  if (providedSig.includes('v1=')) {
    const match = providedSig.match(/v1=([a-fA-F0-9]+)/);
    providedSig = match ? match[1] : '';
  } else if (providedSig.startsWith('sha256=')) {
    providedSig = providedSig.slice(7);
  }

  const expectedSig = crypto
    .createHmac('sha256', gw.webhookSecret)
    .update(rawBody)
    .digest('hex');

  const sigValid = timingSafeEqualHex(providedSig.toLowerCase(), expectedSig.toLowerCase());
  const eventId = String(req.body?.id || req.body?.event_id || req.body?.data?.id || makeId('evt'));
  const eventType = String(req.body?.type || req.body?.event || 'unknown');
  const preview = rawBody.slice(0, 220);

  if (!sigValid) {
    try {
      db.prepare(`
        INSERT OR IGNORE INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_preview)
        VALUES (?, ?, ?, ?, 0, 'rejected', ?)
      `).run(makeId('whk'), provider, `rej_${eventId}_${Date.now()}`, eventType, preview);
    } catch {}
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }

  // Replay protection
  const existing = db
    .prepare(`SELECT id FROM webhook_events WHERE provider = ? AND external_event_id = ?`)
    .get(provider, eventId);
  if (existing) {
    return res.json({ received: true, duplicate: true });
  }

  const data = req.body?.data?.object || req.body?.data || req.body || {};
  const userId = data?.metadata?.user_id || req.body?.metadata?.user_id || data?.user_id;
  const rawAmount = Number(data?.amount || req.body?.amount || 0);
  const isPaidEvent = [
    'checkout.session.completed',
    'payment.succeeded',
    'charge.success',
    'payment_intent.succeeded',
  ].includes(eventType);

  let status = 'ignored';
  db.exec('BEGIN IMMEDIATE');
  try {
    if (isPaidEvent && userId && rawAmount > 0) {
      const creditAmount = provider === 'stripe' || provider === 'paystack' ? Number((rawAmount / 100).toFixed(2)) : rawAmount;
      const updated = db
        .prepare(`UPDATE users SET passenger_wallet_balance = ROUND(passenger_wallet_balance + ?, 2) WHERE id = ?`)
        .run(creditAmount, userId);

      if (updated.changes === 1) {
        const u = db.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`).get(userId);
        db.prepare(`
          INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
          VALUES (?, ?, 'passenger', 'topup', ?, ?, ?, ?, 'completed')
        `).run(
          makeId('txn'),
          userId,
          creditAmount,
          u.passenger_wallet_balance,
          `${provider.toUpperCase()}-${eventId}`,
          `Wallet top-up via ${gw.displayName}`
        );
        status = 'processed';
      }
    }

    db.prepare(`
      INSERT INTO webhook_events (id, provider, external_event_id, event_type, signature_valid, status, payload_preview)
      VALUES (?, ?, ?, ?, 1, ?, ?)
    `).run(makeId('whk'), provider, eventId, eventType, status, preview);

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  res.json({ received: true, status });
});

// Explicit non-production test/sandbox wallet credit endpoint (never claims to be a real card payment)
router.post('/wallet/sandbox-credit', requireAuth, (req, res) => {
  if (process.env.NODE_ENV === 'production') {
    return res.status(403).json({ error: 'Sandbox wallet credit is disabled in production' });
  }
  const schema = z.object({ amount: z.number().positive().max(1000000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Positive amount required' });

  db.exec('BEGIN IMMEDIATE');
  let newBal;
  try {
    db.prepare(`UPDATE users SET passenger_wallet_balance = ROUND(passenger_wallet_balance + ?, 2) WHERE id = ?`).run(
      parsed.data.amount,
      req.user.id
    );
    const user = db.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`).get(req.user.id);
    newBal = user.passenger_wallet_balance;

    db.prepare(`
      INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
      VALUES (?, ?, 'passenger', 'topup', ?, ?, ?, 'Sandbox test wallet credit', 'completed')
    `).run(makeId('txn'), req.user.id, parsed.data.amount, newBal, makeId('SBX'));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  res.json({ passenger_wallet_balance: newBal });
});

router.post('/methods', requireAuth, (req, res) => {
  const schema = z.object({
    provider: z.enum(['wave', 'aps_wallet', 'stripe', 'paystack']),
    brand: z.string().min(2).max(20),
    last4: z.string().regex(/^\d{4}$/),
    exp_month: z.number().int().min(1).max(12),
    exp_year: z.number().int().min(2025).max(2050),
    provider_token: z.string().min(4).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Only tokenized payment metadata (last4 + provider_token) is accepted' });
  }
  const id = makeId('pm');
  const d = parsed.data;
  db.prepare(`
    INSERT INTO payment_methods (id, user_id, provider, brand, last4, exp_month, exp_year, provider_token, is_default)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
  `).run(id, req.user.id, d.provider, d.brand, d.last4, d.exp_month, d.exp_year, d.provider_token);

  res.status(201).json({ method: db.prepare(`SELECT * FROM payment_methods WHERE id = ?`).get(id) });
});

router.delete('/methods/:id', requireAuth, (req, res) => {
  const r = db.prepare(`DELETE FROM payment_methods WHERE id = ? AND user_id = ?`).run(req.params.id, req.user.id);
  if (r.changes === 0) return res.status(404).json({ error: 'Payment method not found' });
  res.json({ deleted: true });
});

router.post('/withdrawals', requireAuth, (req, res) => {
  const schema = z.object({
    amount: z.number().positive().max(10000000),
    bank_name: z.string().min(2).max(80),
    account_number: z.string().min(6).max(20),
    account_name: z.string().min(2).max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Valid amount and bank payout details required' });
  }

  const d = parsed.data;
  const withdrawalId = makeId('wdl');
  db.exec('BEGIN IMMEDIATE');
  try {
    const dp = db.prepare(`SELECT * FROM driver_profiles WHERE user_id = ?`).get(req.user.id);
    if (!dp) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Driver profile not found' });
    }
    const upd = db
      .prepare(`
        UPDATE driver_profiles
        SET driver_wallet_balance = ROUND(driver_wallet_balance - ?, 2),
            bank_name = ?, account_number = ?, account_name = ?, updated_at = datetime('now')
        WHERE id = ? AND driver_wallet_balance >= ?
      `)
      .run(d.amount, d.bank_name.trim(), d.account_number.trim(), d.account_name.trim(), dp.id, d.amount);

    if (upd.changes === 0) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Insufficient driver wallet balance for withdrawal' });
    }

    const updatedDp = db.prepare(`SELECT driver_wallet_balance FROM driver_profiles WHERE id = ?`).get(dp.id);

    db.prepare(`
      INSERT INTO withdrawal_requests (id, driver_id, user_id, amount, bank_name, account_number, account_name, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')
    `).run(withdrawalId, dp.id, req.user.id, d.amount, d.bank_name.trim(), d.account_number.trim(), d.account_name.trim());

    db.prepare(`
      INSERT INTO wallet_transactions (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
      VALUES (?, ?, 'driver', 'withdrawal', ?, ?, ?, ?, 'pending')
    `).run(
      makeId('txn'),
      req.user.id,
      -d.amount,
      updatedDp.driver_wallet_balance,
      withdrawalId,
      `Withdrawal request to ${d.bank_name.trim()} (${d.account_number.trim()})`
    );

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  res.status(201).json({
    withdrawal: db.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`).get(withdrawalId),
  });
});

export default router;

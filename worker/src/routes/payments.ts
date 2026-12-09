import { AuthUser, Env } from '../types';
import { randomId } from '../crypto';
import { trackD1Read, trackD1Write } from '../costGuard';
import {
  DEFAULT_CURRENCY_CODE,
  getSettingsMap,
  json,
  parseJsonBody,
  resolveGateway,
  verifyHmacSha256Hex,
} from '../utils';

export async function handlePaymentRoutes(
  req: Request,
  env: Env,
  path: string,
  user: AuthUser | null,
  cors: Record<string, string>
): Promise<Response | null> {
  if (!path.startsWith('/api/payments')) return null;

  // POST /api/payments/webhooks/:provider (Unauthenticated, HMAC-SHA256 signed)
  const webhookMatch = path.match(/^\/api\/payments\/webhooks\/([^/]+)$/);
  if (webhookMatch && req.method === 'POST') {
    const provider = webhookMatch[1];
    if (!['wave', 'aps_wallet', 'stripe', 'paystack'].includes(provider)) {
      return json({ error: 'Unknown payment provider' }, 404, cors);
    }

    const gw = await resolveGateway(env, provider);
    if (!gw || !gw.webhook_secret) {
      return json({ error: 'Webhook secret not configured for this provider' }, 503, cors);
    }

    const rawBody = await req.text();
    let parsedBody: Record<string, unknown> = {};
    try {
      parsedBody = JSON.parse(rawBody || '{}') as Record<string, unknown>;
    } catch {
      return json({ error: 'Invalid JSON webhook payload' }, 400, cors);
    }

    const sigHeader =
      req.headers.get('stripe-signature') ||
      req.headers.get('x-wave-signature') ||
      req.headers.get('x-aps-signature') ||
      req.headers.get('x-paystack-signature') ||
      req.headers.get('x-webhook-signature') ||
      '';

    let providedSig = sigHeader.trim();
    if (providedSig.includes('v1=')) {
      const m = providedSig.match(/v1=([a-fA-F0-9]+)/);
      providedSig = m ? m[1] : '';
    } else if (providedSig.startsWith('sha256=')) {
      providedSig = providedSig.slice(7);
    }

    const sigValid = await verifyHmacSha256Hex(rawBody, providedSig, gw.webhook_secret);
    const dataObj =
      (parsedBody?.data as Record<string, unknown>)?.object ||
      (parsedBody?.data as Record<string, unknown>) ||
      parsedBody;
    const dataRec = (dataObj || {}) as Record<string, unknown>;
    const eventId = String(
      parsedBody?.id || parsedBody?.event_id || dataRec?.id || randomId('evt')
    );
    const eventType = String(parsedBody?.type || parsedBody?.event || 'unknown');
    const preview = rawBody.slice(0, 220);

    if (!sigValid) {
      await env.DB.prepare(
        `INSERT OR IGNORE INTO webhook_events
         (id, provider, external_event_id, event_type, signature_valid, status, payload_preview)
         VALUES (?, ?, ?, ?, 0, 'rejected', ?)`
      )
        .bind(randomId('whk'), provider, `rej_${eventId}_${Date.now()}`, eventType, preview)
        .run()
        .catch(() => {});
      trackD1Write(1);
      return json({ error: 'Invalid webhook signature' }, 401, cors);
    }

    // Atomic replay protection via UNIQUE(provider, external_event_id)
    const lockInsert = await env.DB.prepare(
      `INSERT OR IGNORE INTO webhook_events
       (id, provider, external_event_id, event_type, signature_valid, status, payload_preview)
       VALUES (?, ?, ?, ?, 1, 'processing', ?)`
    )
      .bind(randomId('whk'), provider, eventId, eventType, preview)
      .run();
    trackD1Write(1);

    if (!lockInsert.meta.changes) {
      return json({ received: true, duplicate: true }, 200, cors);
    }

    const metadata =
      (dataRec?.metadata as Record<string, unknown>) ||
      (parsedBody?.metadata as Record<string, unknown>) ||
      {};
    const userId = String(metadata?.user_id || dataRec?.user_id || '');
    const rawAmount = Number(dataRec?.amount || parsedBody?.amount || 0);
    const isPaidEvent = [
      'checkout.session.completed',
      'payment.succeeded',
      'charge.success',
      'payment_intent.succeeded',
    ].includes(eventType);

    let finalStatus = 'ignored';
    if (isPaidEvent && userId && rawAmount > 0) {
      const creditAmount =
        provider === 'stripe' || provider === 'paystack'
          ? Number((rawAmount / 100).toFixed(2))
          : rawAmount;

      const updated = await env.DB.prepare(
        `UPDATE users SET passenger_wallet_balance = ROUND(passenger_wallet_balance + ?, 2) WHERE id = ?`
      )
        .bind(creditAmount, userId)
        .run();
      trackD1Write(1);

      if (updated.meta.changes === 1) {
        const u = await env.DB.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`)
          .bind(userId)
          .first<{ passenger_wallet_balance: number }>();
        trackD1Read(1);
        await env.DB.prepare(
          `INSERT INTO wallet_transactions
           (id, user_id, wallet_type, type, amount, balance_after, reference, description, status, idempotency_key)
           VALUES (?, ?, 'passenger', 'topup', ?, ?, ?, ?, 'completed', ?)`
        )
          .bind(
            randomId('txn'),
            userId,
            creditAmount,
            u?.passenger_wallet_balance ?? creditAmount,
            `${provider.toUpperCase()}-${eventId}`,
            `Wallet top-up via ${gw.display_name}`,
            `whk_${provider}_${eventId}`
          )
          .run();
        trackD1Write(1);
        finalStatus = 'processed';
      }
    }

    await env.DB.prepare(
      `UPDATE webhook_events SET status = ? WHERE provider = ? AND external_event_id = ?`
    )
      .bind(finalStatus, provider, eventId)
      .run();
    trackD1Write(1);

    return json({ received: true, status: finalStatus }, 200, cors);
  }

  // All remaining /api/payments/* routes require authentication
  if (!user) return json({ error: 'Authentication required' }, 401, cors);

  // GET /api/payments/overview
  if (path === '/api/payments/overview' && req.method === 'GET') {
    const dp = await env.DB.prepare(
      `SELECT driver_wallet_balance, total_earnings, bank_name, account_number, account_name
       FROM driver_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first<{
        driver_wallet_balance: number;
        total_earnings: number;
        bank_name: string | null;
        account_number: string | null;
        account_name: string | null;
      }>();
    trackD1Read(1);

    const url = new URL(req.url);
    const walletType = url.searchParams.get('wallet_type');
    let txnSql = `SELECT * FROM wallet_transactions WHERE user_id = ?`;
    const params: unknown[] = [user.id];
    if (walletType === 'passenger' || walletType === 'driver') {
      txnSql += ` AND wallet_type = ?`;
      params.push(walletType);
    }
    txnSql += ` ORDER BY created_at DESC LIMIT 50`;

    const { results: transactions } = await env.DB.prepare(txnSql).bind(...params).all();
    const { results: methods } = await env.DB.prepare(
      `SELECT * FROM payment_methods WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`
    )
      .bind(user.id)
      .all();
    const { results: withdrawals } = await env.DB.prepare(
      `SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 30`
    )
      .bind(user.id)
      .all();
    trackD1Read((transactions?.length || 1) + (methods?.length || 1) + (withdrawals?.length || 1));

    const [wave, aps, stripe, paystack] = await Promise.all([
      resolveGateway(env, 'wave'),
      resolveGateway(env, 'aps_wallet'),
      resolveGateway(env, 'stripe'),
      resolveGateway(env, 'paystack'),
    ]);

    return json(
      {
        passenger_wallet_balance: Number(user.passenger_wallet_balance || 0),
        driver_wallet_balance: dp ? dp.driver_wallet_balance : 0,
        driver_total_earnings: dp ? dp.total_earnings : 0,
        payout_bank: dp
          ? {
              bank_name: dp.bank_name,
              account_number: dp.account_number,
              account_name: dp.account_name,
            }
          : null,
        transactions: transactions || [],
        payment_methods: methods || [],
        withdrawals: withdrawals || [],
        providers: {
          wave_configured: Boolean(wave?.is_enabled && wave?.api_key),
          aps_wallet_configured: Boolean(aps?.is_enabled && aps?.api_key),
          stripe_configured: Boolean(stripe?.is_enabled && stripe?.api_key),
          paystack_configured: Boolean(paystack?.is_enabled && paystack?.api_key),
        },
      },
      200,
      cors
    );
  }

  // POST /api/payments/wallet/topup
  if (path === '/api/payments/wallet/topup' && req.method === 'POST') {
    const body = await parseJsonBody<{ amount?: number; provider?: string }>(req);
    const amount = Number(body.amount);
    const provider = body.provider || '';
    if (
      !Number.isFinite(amount) ||
      amount <= 0 ||
      amount > 10000000 ||
      !['wave', 'aps_wallet', 'stripe', 'paystack'].includes(provider)
    ) {
      return json({ error: 'Valid positive amount and supported provider are required' }, 400, cors);
    }

    const gw = await resolveGateway(env, provider);
    if (!gw || !gw.is_enabled || !gw.api_key) {
      return json(
        {
          error: `${gw?.display_name || provider} is not enabled or configured by Admin yet. Configure its API key in Admin -> Payment Gateways.`,
          code: 'PROVIDER_NOT_CONFIGURED',
        },
        503,
        cors
      );
    }

    const settings = await getSettingsMap(env);
    const currencyCode = settings.currency_code || DEFAULT_CURRENCY_CODE;
    const baseUrl = (gw.api_base_url || '').replace(/\/$/, '');

    try {
      if (provider === 'wave') {
        const resp = await fetch(`${baseUrl}/checkout/sessions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${gw.api_key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: String(amount),
            currency: currencyCode,
            client_reference: `TG-WAVE-${user.id}-${Date.now()}`,
          }),
        });
        const data = (await resp.json()) as Record<string, unknown>;
        if (!resp.ok) {
          return json({ error: String(data.message || 'Wave checkout initialization failed') }, 502, cors);
        }
        return json(
          {
            provider: 'wave',
            checkout_url: data.wave_launch_url || data.checkout_url,
            session_id: data.id,
          },
          200,
          cors
        );
      }

      if (provider === 'aps_wallet') {
        const resp = await fetch(`${baseUrl}/payments/initiate`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${gw.api_key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount,
            currency: currencyCode,
            reference: `TG-APS-${user.id}-${Date.now()}`,
            customer_email: user.email,
            customer_phone: user.phone,
          }),
        });
        const data = (await resp.json()) as Record<string, unknown>;
        if (!resp.ok) {
          return json({ error: String(data.message || 'APS Wallet initialization failed') }, 502, cors);
        }
        return json(
          {
            provider: 'aps_wallet',
            checkout_url: data.payment_url || data.checkout_url,
            reference: data.reference || data.id,
          },
          200,
          cors
        );
      }

      if (provider === 'paystack') {
        const resp = await fetch(`${baseUrl || 'https://api.paystack.co'}/transaction/initialize`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${gw.api_key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: user.email,
            amount: Math.round(amount * 100),
            currency: currencyCode,
            metadata: { user_id: user.id, purpose: 'wallet_topup' },
          }),
        });
        const data = (await resp.json()) as { status?: boolean; message?: string; data?: Record<string, unknown> };
        if (!data.status) {
          return json({ error: data.message || 'Paystack initialization failed' }, 502, cors);
        }
        return json(
          {
            provider: 'paystack',
            checkout_url: data.data?.authorization_url,
            reference: data.data?.reference,
          },
          200,
          cors
        );
      }

      // Stripe
      const params = new URLSearchParams({
        amount: String(Math.round(amount * 100)),
        currency: currencyCode.toLowerCase(),
        'metadata[user_id]': user.id,
        'metadata[purpose]': 'wallet_topup',
      });
      const resp = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${gw.api_key}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: params.toString(),
      });
      const data = (await resp.json()) as { client_secret?: string; id?: string; error?: { message?: string } };
      if (!resp.ok) {
        return json({ error: data.error?.message || 'Stripe initialization failed' }, 502, cors);
      }
      return json(
        {
          provider: 'stripe',
          client_secret: data.client_secret,
          payment_intent_id: data.id,
        },
        200,
        cors
      );
    } catch (err) {
      return json({ error: `Gateway request error: ${(err as Error).message}` }, 502, cors);
    }
  }

  // POST /api/payments/wallet/sandbox-credit (Disabled in production unless ALLOW_SANDBOX_CREDITS === 'true')
  if (path === '/api/payments/wallet/sandbox-credit' && req.method === 'POST') {
    if (env.ALLOW_SANDBOX_CREDITS !== 'true') {
      return json({ error: 'Sandbox wallet credit is disabled in production' }, 403, cors);
    }
    const body = await parseJsonBody<{ amount?: number }>(req);
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
      return json({ error: 'Positive amount required' }, 400, cors);
    }

    await env.DB.prepare(
      `UPDATE users SET passenger_wallet_balance = ROUND(passenger_wallet_balance + ?, 2) WHERE id = ?`
    )
      .bind(amount, user.id)
      .run();
    trackD1Write(1);

    const updated = await env.DB.prepare(`SELECT passenger_wallet_balance FROM users WHERE id = ?`)
      .bind(user.id)
      .first<{ passenger_wallet_balance: number }>();
    trackD1Read(1);
    const newBal = updated?.passenger_wallet_balance ?? amount;

    await env.DB.prepare(
      `INSERT INTO wallet_transactions
       (id, user_id, wallet_type, type, amount, balance_after, reference, description, status)
       VALUES (?, ?, 'passenger', 'topup', ?, ?, ?, 'Sandbox test wallet credit', 'completed')`
    )
      .bind(randomId('txn'), user.id, amount, newBal, randomId('SBX'))
      .run();
    trackD1Write(1);

    return json({ passenger_wallet_balance: newBal, mode: 'sandbox' }, 200, cors);
  }

  // POST /api/payments/methods
  if (path === '/api/payments/methods' && req.method === 'POST') {
    const body = await parseJsonBody<{
      type?: string;
      label?: string;
      last4?: string;
      brand?: string;
      is_default?: boolean;
    }>(req);

    if (
      !['card', 'wave', 'aps_wallet', 'qmoney', 'afrimoney', 'bank'].includes(body.type || '') ||
      !body.label?.trim()
    ) {
      return json({ error: 'Invalid payment method' }, 400, cors);
    }

    if (body.is_default) {
      await env.DB.prepare(`UPDATE payment_methods SET is_default = 0 WHERE user_id = ?`)
        .bind(user.id)
        .run();
      trackD1Write(1);
    }

    const id = randomId('pm');
    await env.DB.prepare(
      `INSERT INTO payment_methods (id, user_id, type, label, last4, brand, is_default)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        id,
        user.id,
        body.type,
        body.label.trim(),
        body.last4 || null,
        body.brand || null,
        body.is_default ? 1 : 0
      )
      .run();
    trackD1Write(1);

    const method = await env.DB.prepare(`SELECT * FROM payment_methods WHERE id = ?`)
      .bind(id)
      .first();
    trackD1Read(1);
    return json({ payment_method: method }, 201, cors);
  }

  // DELETE /api/payments/methods/:id
  const delMethodMatch = path.match(/^\/api\/payments\/methods\/([^/]+)$/);
  if (delMethodMatch && req.method === 'DELETE') {
    const res = await env.DB.prepare(`DELETE FROM payment_methods WHERE id = ? AND user_id = ?`)
      .bind(delMethodMatch[1], user.id)
      .run();
    trackD1Write(1);
    if (!res.meta.changes) return json({ error: 'Payment method not found' }, 404, cors);
    return json({ ok: true }, 200, cors);
  }

  // POST /api/payments/withdrawals (Atomic balance deduction)
  if (path === '/api/payments/withdrawals' && req.method === 'POST') {
    const body = await parseJsonBody<{ amount?: number }>(req);
    const amount = Number(body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 10000000) {
      return json({ error: 'Valid positive withdrawal amount required' }, 400, cors);
    }

    const dp = await env.DB.prepare(
      `SELECT id, driver_wallet_balance, bank_name, account_number, account_name
       FROM driver_profiles WHERE user_id = ? LIMIT 1`
    )
      .bind(user.id)
      .first<{
        id: string;
        driver_wallet_balance: number;
        bank_name: string | null;
        account_number: string | null;
        account_name: string | null;
      }>();
    trackD1Read(1);

    if (!dp) return json({ error: 'Driver profile not found' }, 404, cors);
    if (!dp.bank_name || !dp.account_number) {
      return json({ error: 'Configure your payout bank/wallet account first' }, 400, cors);
    }

    // Atomic conditional deduction prevents concurrent double-spend
    const debitRes = await env.DB.prepare(
      `UPDATE driver_profiles
       SET driver_wallet_balance = ROUND(driver_wallet_balance - ?, 2),
           updated_at = datetime('now')
       WHERE user_id = ? AND driver_wallet_balance >= ?`
    )
      .bind(amount, user.id, amount)
      .run();
    trackD1Write(1);

    if (!debitRes.meta.changes) {
      return json({ error: 'Insufficient driver wallet balance' }, 400, cors);
    }

    const updatedDp = await env.DB.prepare(
      `SELECT driver_wallet_balance FROM driver_profiles WHERE user_id = ?`
    )
      .bind(user.id)
      .first<{ driver_wallet_balance: number }>();
    trackD1Read(1);
    const newBal = updatedDp?.driver_wallet_balance ?? 0;

    const wId = randomId('wdl');
    await env.DB.prepare(
      `INSERT INTO withdrawal_requests
       (id, driver_id, user_id, amount, bank_name, account_number, account_name, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending')`
    )
      .bind(
        wId,
        dp.id,
        user.id,
        amount,
        dp.bank_name,
        dp.account_number,
        dp.account_name || user.full_name
      )
      .run();
    trackD1Write(1);

    await env.DB.prepare(
      `INSERT INTO wallet_transactions
       (id, user_id, wallet_type, type, amount, balance_after, reference, description, status, idempotency_key)
       VALUES (?, ?, 'driver', 'withdrawal', ?, ?, ?, ?, 'pending', ?)`
    )
      .bind(
        randomId('txn'),
        user.id,
        -amount,
        newBal,
        wId,
        `Withdrawal to ${dp.bank_name} (${dp.account_number})`,
        `wdl_${wId}`
      )
      .run();
    trackD1Write(1);

    const withdrawal = await env.DB.prepare(`SELECT * FROM withdrawal_requests WHERE id = ?`)
      .bind(wId)
      .first();
    trackD1Read(1);
    return json({ withdrawal, driver_wallet_balance: newBal }, 201, cors);
  }

  return null;
}

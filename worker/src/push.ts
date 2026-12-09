import { Env } from './types';
import { randomId } from './crypto';
import { getUsageSummary, trackD1Read, trackD1Write, trackPushAttempt } from './costGuard';

export type NotificationCategory = 'ride' | 'courier' | 'chat' | 'promo' | 'system';

export interface DispatchEventInput {
  userId: string;
  category: NotificationCategory;
  eventType: string;
  eventKey: string; // unique idempotency key
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

export type ExpoFetchFn = typeof fetch;

export async function dispatchPushNotification(
  env: Env,
  input: DispatchEventInput,
  fetchFn: ExpoFetchFn = fetch
): Promise<{ status: 'sent' | 'duplicate' | 'skipped_pref' | 'skipped_throttle' | 'no_tokens' | 'failed'; retries: number }> {
  // 1. Check duplicate event_key first (idempotent)
  const existing = await env.DB.prepare(
    `SELECT id FROM notifications WHERE event_key = ? LIMIT 1`
  )
    .bind(input.eventKey)
    .first();
  trackD1Read(1);
  if (existing) {
    return { status: 'duplicate', retries: 0 };
  }

  // 2. Cost protection: skip non-essential promos if >= 80% daily allowance
  const usage = getUsageSummary(env);
  if (usage.throttle_non_essential && input.category === 'promo') {
    return { status: 'skipped_throttle', retries: 0 };
  }

  // 3. Respect user notification preferences
  const prefs = await env.DB.prepare(
    `SELECT ride_updates, courier_updates, chat_messages, promotions FROM notification_preferences WHERE user_id = ? LIMIT 1`
  )
    .bind(input.userId)
    .first<{
      ride_updates: number;
      courier_updates: number;
      chat_messages: number;
      promotions: number;
    }>();
  trackD1Read(1);

  const prefEnabled =
    !prefs ||
    (input.category === 'ride' && prefs.ride_updates === 1) ||
    (input.category === 'courier' && prefs.courier_updates === 1) ||
    (input.category === 'chat' && prefs.chat_messages === 1) ||
    (input.category === 'promo' && prefs.promotions === 1);

  const notifId = randomId('ntf');
  if (!prefEnabled) {
    await env.DB.prepare(`
      INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped_pref', 0)
    `)
      .bind(notifId, input.userId, input.eventType, input.eventKey, input.title, input.body, JSON.stringify(input.data || {}))
      .run();
    trackD1Write(1);
    return { status: 'skipped_pref', retries: 0 };
  }

  // 4. Fetch active Expo push tokens for user
  const tokenRows = await env.DB.prepare(
    `SELECT id, expo_push_token FROM push_tokens WHERE user_id = ? AND is_active = 1 LIMIT 10`
  )
    .bind(input.userId)
    .all<{ id: string; expo_push_token: string }>();
  trackD1Read(tokenRows.results.length || 1);

  if (!tokenRows.results.length) {
    await env.DB.prepare(`
      INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'failed', 0)
    `)
      .bind(notifId, input.userId, input.eventType, input.eventKey, input.title, input.body, JSON.stringify(input.data || {}))
      .run();
    trackD1Write(1);
    return { status: 'no_tokens', retries: 0 };
  }

  const messages = tokenRows.results.map((t) => ({
    to: t.expo_push_token,
    sound: 'default',
    title: input.title,
    body: input.body,
    data: input.data || { eventType: input.eventType },
  }));

  // 5. Bounded retries (max 2 retries with exponential backoff)
  const MAX_RETRIES = 2;
  let retries = 0;
  let delivered = false;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${env.EXPO_ACCESS_TOKEN}`;
  }

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      const res = await fetchFn('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers,
        body: JSON.stringify(messages),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          data?: Array<{ status: string; details?: { error?: string } }>;
        };
        const tickets = json.data || [];
        // Invalidate any DeviceNotRegistered tokens
        for (let i = 0; i < tickets.length; i++) {
          if (tickets[i]?.status === 'error' && tickets[i]?.details?.error === 'DeviceNotRegistered') {
            const badToken = tokenRows.results[i];
            if (badToken) {
              await env.DB.prepare(`UPDATE push_tokens SET is_active = 0 WHERE id = ?`)
                .bind(badToken.id)
                .run();
              trackD1Write(1);
            }
          }
        }
        delivered = tickets.some((t) => t.status === 'ok');
        break;
      }
      if (res.status < 500) break; // Do not retry 4xx client errors
    } catch {
      // Transient network error — retry if bounded budget remains
    }
    if (attempt < MAX_RETRIES) {
      retries += 1;
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }

  trackPushAttempt(!delivered, retries);
  await env.DB.prepare(`
    INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
    .bind(
      notifId,
      input.userId,
      input.eventType,
      input.eventKey,
      input.title,
      input.body,
      JSON.stringify(input.data || {}),
      delivered ? 'sent' : 'failed',
      retries
    )
    .run();
  trackD1Write(1);

  return { status: delivered ? 'sent' : 'failed', retries };
}


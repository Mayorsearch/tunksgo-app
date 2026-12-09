import { db } from './db.js';
import { makeId } from './utils.js';

let customFetch = null;
export function setPushFetchForTest(fn) {
  customFetch = fn;
}

export async function dispatchPushNotification({
  userId,
  category,
  eventType,
  eventKey,
  title,
  body,
  data = {},
}) {
  if (!userId || !eventKey) return { status: 'invalid' };

  const existing = db.prepare(`SELECT id FROM notifications WHERE event_key = ? LIMIT 1`).get(eventKey);
  if (existing) return { status: 'duplicate' };

  const prefs = db
    .prepare(`SELECT ride_updates, courier_updates, chat_messages, promotions FROM notification_preferences WHERE user_id = ?`)
    .get(userId);

  const allowed =
    !prefs ||
    (category === 'ride' && prefs.ride_updates === 1) ||
    (category === 'courier' && prefs.courier_updates === 1) ||
    (category === 'chat' && prefs.chat_messages === 1) ||
    (category === 'promo' && prefs.promotions === 1);

  const notifId = makeId('ntf');
  if (!allowed) {
    db.prepare(`
      INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'skipped_pref', 0)
    `).run(notifId, userId, eventType, eventKey, title, body, JSON.stringify(data));
    return { status: 'skipped_pref' };
  }

  const tokens = db
    .prepare(`SELECT id, expo_push_token FROM push_tokens WHERE user_id = ? AND is_active = 1 LIMIT 10`)
    .all(userId);

  if (!tokens.length) {
    db.prepare(`
      INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'no_tokens', 0)
    `).run(notifId, userId, eventType, eventKey, title, body, JSON.stringify(data));
    return { status: 'no_tokens' };
  }

  // Skip external network in test mode unless customFetch is injected
  const fetchFn = customFetch || (process.env.NODE_ENV === 'test' ? null : fetch);
  if (!fetchFn) {
    db.prepare(`
      INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'queued_local', 0)
    `).run(notifId, userId, eventType, eventKey, title, body, JSON.stringify(data));
    return { status: 'queued_local' };
  }

  const messages = tokens.map((t) => ({
    to: t.expo_push_token,
    sound: 'default',
    title,
    body,
    data: { ...data, eventType },
  }));

  let retries = 0;
  let delivered = false;
  const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
  if (process.env.EXPO_ACCESS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`;
  }

  for (let attempt = 0; attempt <= 2; attempt++) {
    try {
      const res = await fetchFn('https://exp.host/--/api/v2/push/send', {
        method: 'POST',
        headers,
        body: JSON.stringify(messages),
      });
      if (res.ok) {
        const json = await res.json();
        const tickets = json.data || [];
        for (let i = 0; i < tickets.length; i++) {
          if (tickets[i]?.status === 'error' && tickets[i]?.details?.error === 'DeviceNotRegistered') {
            db.prepare(`UPDATE push_tokens SET is_active = 0 WHERE id = ?`).run(tokens[i].id);
          }
        }
        delivered = tickets.some((t) => t.status === 'ok');
        break;
      }
      if (res.status < 500) break;
    } catch {
      // transient network failure
    }
    if (attempt < 2) {
      retries += 1;
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }

  db.prepare(`
    INSERT INTO notifications (id, user_id, event_type, event_key, title, body, data_json, delivery_status, retry_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(notifId, userId, eventType, eventKey, title, body, JSON.stringify(data), delivered ? 'sent' : 'failed', retries);

  return { status: delivered ? 'sent' : 'failed', retries };
}


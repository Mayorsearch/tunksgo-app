import express from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { makeId } from '../utils.js';

const router = express.Router();

router.post('/tokens', requireAuth, (req, res) => {
  const schema = z.object({
    expo_push_token: z.string().startsWith('ExponentPushToken[').max(200),
    platform: z.enum(['ios', 'android', 'web']).default('android'),
    device_id: z.string().max(120).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid ExponentPushToken[...] required' });

  db.prepare(`
    INSERT INTO push_tokens (id, user_id, expo_push_token, platform, device_id, is_active, last_seen_at)
    VALUES (?, ?, ?, ?, ?, 1, datetime('now'))
    ON CONFLICT(expo_push_token) DO UPDATE SET
      user_id = excluded.user_id,
      platform = excluded.platform,
      is_active = 1,
      last_seen_at = datetime('now')
  `).run(makeId('ptk'), req.user.id, parsed.data.expo_push_token, parsed.data.platform, parsed.data.device_id || null);

  res.status(201).json({ registered: true });
});

router.delete('/tokens', requireAuth, (req, res) => {
  const schema = z.object({ expo_push_token: z.string().min(5).max(200) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'expo_push_token required' });

  db.prepare(`UPDATE push_tokens SET is_active = 0 WHERE expo_push_token = ? AND user_id = ?`).run(
    parsed.data.expo_push_token,
    req.user.id
  );
  res.json({ deactivated: true });
});

router.get('/preferences', requireAuth, (req, res) => {
  let prefs = db.prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`).get(req.user.id);
  if (!prefs) {
    db.prepare(`INSERT OR IGNORE INTO notification_preferences (user_id) VALUES (?)`).run(req.user.id);
    prefs = db.prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`).get(req.user.id);
  }
  res.json({ preferences: prefs });
});

router.put('/preferences', requireAuth, (req, res) => {
  const schema = z.object({
    ride_updates: z.boolean().optional(),
    courier_updates: z.boolean().optional(),
    chat_messages: z.boolean().optional(),
    promotions: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid preferences' });

  const d = parsed.data;
  db.prepare(`
    INSERT INTO notification_preferences (user_id, ride_updates, courier_updates, chat_messages, promotions, updated_at)
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      ride_updates = COALESCE(?, ride_updates),
      courier_updates = COALESCE(?, courier_updates),
      chat_messages = COALESCE(?, chat_messages),
      promotions = COALESCE(?, promotions),
      updated_at = datetime('now')
  `).run(
    req.user.id,
    d.ride_updates === false ? 0 : 1,
    d.courier_updates === false ? 0 : 1,
    d.chat_messages === false ? 0 : 1,
    d.promotions === true ? 1 : 0,
    d.ride_updates === undefined ? null : d.ride_updates ? 1 : 0,
    d.courier_updates === undefined ? null : d.courier_updates ? 1 : 0,
    d.chat_messages === undefined ? null : d.chat_messages ? 1 : 0,
    d.promotions === undefined ? null : d.promotions ? 1 : 0
  );

  res.json({
    preferences: db.prepare(`SELECT * FROM notification_preferences WHERE user_id = ?`).get(req.user.id),
  });
});

router.get('/', requireAuth, (req, res) => {
  const limit = Math.min(50, Math.max(1, Number(req.query.limit || 20)));
  const offset = Math.max(0, Number(req.query.offset || 0));
  const rows = db
    .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(req.user.id, limit, offset);
  res.json({ notifications: rows, limit, offset });
});

export default router;


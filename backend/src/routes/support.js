import express from 'express';
import { z } from 'zod';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { makeId } from '../utils.js';

const router = express.Router();

router.get('/tickets', requireAuth, (req, res) => {
  const rows = db
    .prepare(`SELECT * FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC`)
    .all(req.user.id);
  res.json({ tickets: rows });
});

router.post('/tickets', requireAuth, (req, res) => {
  const schema = z.object({
    user_mode: z.enum(['passenger', 'driver']),
    ride_id: z.string().optional(),
    category: z.string().min(2).max(50),
    subject: z.string().min(3).max(120),
    description: z.string().min(5).max(1500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Please fill in subject and description' });
  }
  const d = parsed.data;
  const id = makeId('tkt');
  db.prepare(`
    INSERT INTO support_tickets (id, user_id, user_mode, ride_id, category, subject, description, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'open')
  `).run(id, req.user.id, d.user_mode, d.ride_id || null, d.category, d.subject.trim(), d.description.trim());

  res.status(201).json({ ticket: db.prepare(`SELECT * FROM support_tickets WHERE id = ?`).get(id) });
});

export default router;


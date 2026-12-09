import jwt from 'jsonwebtoken';
import { db } from '../db.js';
import { sanitizeUser } from '../utils.js';

const JWT_SECRET = process.env.JWT_SECRET || 'tunksgo-dev-secret-change-in-production';

if (process.env.NODE_ENV === 'production' && JWT_SECRET === 'tunksgo-dev-secret-change-in-production') {
  throw new Error('FATAL: JWT_SECRET must be set to a strong secret in production');
}

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, role: user.role, email: user.email },
    JWT_SECRET,
    { algorithm: 'HS256', expiresIn: '7d' }
  );
}

export function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
}

export function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const bearer = header.startsWith('Bearer ') ? header.slice(7) : null;
  const queryToken = typeof req.query?.token === 'string' && req.originalUrl.startsWith('/uploads/') ? req.query.token : null;
  const token = bearer || queryToken;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const payload = verifyToken(token);
    const user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'User account not found' });
    }
    if (user.is_suspended) {
      return res.status(403).json({ error: 'Account is suspended. Contact support.' });
    }
    req.user = sanitizeUser(user);
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function requireAdmin(req, res, next) {
  if (!req.user || !['admin', 'super_admin'].includes(req.user.role)) {
    return res.status(403).json({ error: 'Admin access required' });
  }
  next();
}


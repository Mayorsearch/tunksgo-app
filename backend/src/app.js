import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import path from 'node:path';
import { initDb } from './db.js';
import { requireAuth } from './middleware/auth.js';
import authRoutes from './routes/auth.js';
import passengerRoutes from './routes/passenger.js';
import driverRoutes from './routes/driver.js';
import ridesRoutes from './routes/rides.js';
import paymentsRoutes from './routes/payments.js';
import supportRoutes from './routes/support.js';
import adminRoutes from './routes/admin.js';
import courierRoutes from './routes/courier.js';
import safetyRoutes from './routes/safety.js';
import notificationRoutes from './routes/notifications.js';
import { createRateLimiter } from './middleware/rateLimit.js';

export function createApp() {
  initDb();
  const app = express();
  app.disable('x-powered-by');

  // Security Headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(self)');
    next();
  });

  // Origin-restricted CORS (allows configured origins or standard local dev origins)
  const allowedOrigins = (
    process.env.CORS_ORIGINS ||
    'http://localhost:5173,http://localhost:8081,http://localhost:19006,http://127.0.0.1:5173,http://127.0.0.1:8081'
  )
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
        return cb(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    })
  );

  // Capture rawBody buffer for HMAC-SHA256 webhook signature verification
  app.use(
    express.json({
      limit: '5mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  // Protect uploaded KYC documents behind authentication + safe download headers
  app.use(
    '/uploads',
    requireAuth,
    (req, res, next) => {
      res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'none'");
      res.setHeader('X-Content-Type-Options', 'nosniff');
      next();
    },
    express.static(path.resolve(process.cwd(), 'uploads'))
  );

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'tunksgo-backend', timestamp: new Date().toISOString() });
  });

  const authLimiter = createRateLimiter({ windowMs: 60_000, max: 40 });
  const writeLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });

  app.use('/api/auth', authLimiter, authRoutes);
  app.use('/api/passenger', passengerRoutes);
  app.use('/api/driver', driverRoutes);
  app.use('/api/rides', writeLimiter, ridesRoutes);
  app.use('/api/courier', writeLimiter, courierRoutes);
  app.use('/api/payments', writeLimiter, paymentsRoutes);
  app.use('/api/support', supportRoutes);
  app.use('/api/safety', writeLimiter, safetyRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/admin', adminRoutes);

  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) {
      console.error('[TunksGo API Error]', err);
    }
    const safeMsg =
      process.env.NODE_ENV === 'production' && status >= 500
        ? 'Internal server error'
        : err.message || 'Internal server error';
    res.status(status).json({ error: safeMsg });
  });

  return app;
}

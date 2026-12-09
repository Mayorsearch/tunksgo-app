# TunksGo — Complete Ride-Hailing Platform

**Tagline:** Move Smarter. Live Better.

TunksGo is a full-stack ride-hailing platform featuring **one unified mobile application** with seamless **Passenger Mode** and **Driver Mode** switching, a real-time **Node.js + SQLite + WebSocket** backend, and a role-based **Web Admin Dashboard**.

## Repository Structure

```
├── backend/   # Express + WebSocket + SQLite (node:sqlite) API & tests
├── mobile/    # React Native (Expo) mobile app (Passenger & Driver modes)
├── admin/     # Vite + React + TypeScript Admin Operations Console
└── .env.example
```

## Required Environment Variables

Copy `.env.example` to `backend/.env` and `mobile/.env` as needed:

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | Optional (default `4000`) | Backend HTTP & WebSocket port |
| `JWT_SECRET` | Recommended | Secret for signing 7-day JWT auth tokens |
| `DATABASE_PATH` | Optional | SQLite database file path (default `./data/tunksgo.db`) |
| `PLATFORM_COMMISSION_RATE` | Optional (default `0.20`) | Platform cut of completed fares |
| `STRIPE_SECRET_KEY` | Optional (live cards) | Stripe secret key for card wallet top-ups |
| `PAYSTACK_SECRET_KEY` | Optional (live Paystack) | Paystack secret key for Paystack top-ups |
| `GOOGLE_MAPS_API_KEY` | Optional | Google Maps key (OpenStreetMap/Leaflet + Nominatim used by default) |
| `EXPO_PUBLIC_API_URL` | Mobile | Backend URL (e.g., `http://localhost:4000` or LAN IP for physical devices) |
| `EXPO_PUBLIC_WS_URL` | Mobile | WebSocket URL (e.g., `ws://localhost:4000`) |

> **Payment Honesty:** Card/Paystack top-ups return `503 PROVIDER_NOT_CONFIGURED` if `STRIPE_SECRET_KEY` or `PAYSTACK_SECRET_KEY` is not set. An explicit non-production `/api/payments/wallet/sandbox-credit` endpoint is provided for local testing.

> **Default Admin Seed:** `admin@tunksgo.com` / `Admin@123456` (change or set `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` before first boot).

## Running & Testing

```bash
# 1. Start Backend
npm run dev:backend

# 2. Run Backend E2E Integration Tests
npm run test:backend

# 3. Start Web Admin Dashboard (http://localhost:5173)
npm run dev:admin

# 4. Build Web Admin Dashboard
npm run build:admin

# 5. Start Expo Mobile App (iOS / Android / Web)
npm run dev:mobile
```


# TunksGo — Express (`node:sqlite`) to Cloudflare Workers / D1 / R2 Migration Map

This document maps every existing Express route in `backend/src/` to its target Cloudflare Workers (`worker/`), D1 (`tunksgo-db`), and R2 architecture.

## 1. Route-by-Route Migration Matrix

| Domain | Existing Express Routes | Existing Tables | Target D1 Tables & Indexes | R2 Storage | Auth & Authorization | Complexity | Est. Worker Req / D1 Ops |
| --- | --- | --- | --- | --- | --- | --- | --- |
| **Auth & Profiles** | `POST /api/auth/register`, `login`, `demo-otp/*`, `GET /me`, `PATCH /profile`, `POST /switch-mode` | `users`, `driver_profiles` | `users`, `oauth_accounts`, `sessions`, `user_profiles`, `driver_profiles` (`idx_users_email`, `idx_oauth_user_id`, `idx_sessions_refresh_hash`) | None | Public login/OAuth; JWT Bearer (`HS256`) for `/me`, `/profile`, `/switch-mode` | **Completed in `worker/`** (Google OAuth + Sessions); email/password optional | 1 req; 1–3 D1 reads, 1–3 D1 writes |
| **Passenger Rides & Estimates** | `GET/POST/DELETE /api/passenger/saved-locations`, `POST /estimate`, `GET /nearby-drivers`, `POST /promo/validate` | `saved_locations`, `driver_profiles`, `promo_codes`, `platform_settings` | `saved_locations(user_id)`, `driver_profiles(verification_status, is_online)`, `promo_codes(code)`, `platform_settings(key)` | None | JWT Bearer; user-scoped `user_id = req.user.id` | **Low** | 1 req; 1–2 D1 reads |
| **Ride Lifecycle** | `POST /api/rides`, `GET /available`, `GET /history`, `POST /:id/accept`, `status`, `cancel`, `rate` | `rides`, `users`, `driver_profiles`, `wallet_transactions` | `rides(passenger_id, driver_id, status)`, `wallet_transactions(user_id, wallet_type)` | None | JWT Bearer; role & participant checks (`passenger_id` or `driver_id`); approved online driver check | **Medium** (replace Node `ws` with Expo Push + 5s–10s active-trip polling) | 1 req; 2–4 D1 reads, 1–3 D1 writes |
| **Driver Availability & KYC** | `GET /api/driver/profile`, `PUT /setup`, `POST /documents`, `POST /submit-verification`, `POST /toggle-online`, `POST /location`, `GET /earnings` | `driver_profiles`, `driver_documents`, `rides` | `driver_profiles(user_id)`, `driver_documents(driver_id, doc_type)` | **Yes**: `tunksgo-kyc` R2 bucket (private, signed/auth-gated GET) | JWT Bearer; `user_id` ownership; `verification_status === 'approved'` & cash-limit check for online | **Medium** (replace `multer` disk with R2 `put()`) | 1 req; 1–3 D1 reads, 1 D1 write |
| **Courier Orders & PIN** | `POST /api/courier/estimate`, `POST /`, `GET /available`, `GET /history`, `POST /:id/accept`, `status`, `verify-pin`, `cancel` | `courier_deliveries`, `driver_profiles`, `wallet_transactions` | `courier_deliveries(sender_id, courier_id, status, share_token)` | Optional POD photo later | JWT Bearer; `sender_id` or `courier_id`; 4-digit PIN checked server-side | **Medium** | 1 req; 2–3 D1 reads, 1–2 D1 writes |
| **In-App Chat** | `GET/POST /api/rides/:id/messages` | `ride_messages`, `rides` | `ride_messages(ride_id, created_at)` | None | JWT Bearer; participant check (`passenger_id` or `driver_id`) | **Low** (Expo Push on new message + active chat fetch) | 1 req; 1–2 D1 reads, 1 D1 write |
| **Wallet, Gateways & Webhooks** | `GET /api/payments/overview`, `POST /wallet/topup`, `POST /webhooks/:provider`, `POST /withdrawals` | `wallet_transactions`, `withdrawal_requests`, `payment_methods`, `payment_gateways`, `webhook_events` | Same tables + `UNIQUE(provider, external_event_id)` on `webhook_events` | None | JWT Bearer for user routes; HMAC-SHA256 raw-body verification for `/webhooks/:provider` | **Medium-High** (D1 `batch()` for atomic ledger updates) | 1 req; 2–3 D1 reads, 2 D1 writes |
| **Safety, SOS & Tracking** | `POST /api/safety/sos`, `GET /announcements`, `GET /track/:shareToken` | `sos_alerts`, `announcements`, `rides`, `courier_deliveries` | `sos_alerts(status, user_id)`, `announcements(target)`, `share_token` indexes | None | JWT Bearer for SOS/announcements; unguessable `share_token` for read-only `/track` | **Low** | 1 req; 1–2 D1 reads, 1 D1 write |
| **Admin Operations** | `/api/admin/*` (`analytics`, `fleet`, `drivers`, `users`, `rides`, `couriers`, `payment-gateways`, `sos`, `promos`, `announcements`, `export/:type`) | All operational tables + `support_tickets` | Same D1 tables; `users.role IN ('admin','super_admin')` | R2 signed/auth read for KYC docs | JWT Bearer + `requireAdmin` (`super_admin` for `/admins`) | **Medium** | 1 req; 2–10 D1 reads |

## 2. Recommended Cloudflare WAF & Billing Safeguards (For Dedicated TunksGo Account)
1. **WAF Rate Limiting Rules** (free tier includes basic rule):
   - `/api/auth/*`: max 20 requests/min per IP.
   - `/api/rides` & `/api/courier`: max 30 requests/min per IP.
   - `/api/payments/webhooks/*`: bypass user auth, rely on HMAC-SHA256 signature verification.
2. **Billing Alerts** (Cloudflare Dashboard → Notifications → Billing):
   - Set alerts at **$2.50** (50% of $5 target) and **$4.00** (80% of $5 target).
   - Note: Billing alerts are notifications, not hard spending caps.


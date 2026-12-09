# D1 Migration Rollback Procedures

Always create a D1 backup before applying or rolling back migrations:
```bash
npx wrangler d1 export tunksgo-db --remote --output=./backup-pre-migration.sql
```

## Rollback 0005 (`0005_driver_location_meta.sql`)
```sql
ALTER TABLE driver_profiles DROP COLUMN current_accuracy;
ALTER TABLE driver_profiles DROP COLUMN current_heading;
```

## Rollback 0004 (`0004_password_auth.sql`)
```sql
ALTER TABLE users DROP COLUMN password_hash;
```

## Rollback 0003 (`0003_business_tables.sql`)
```sql
DROP TABLE IF EXISTS platform_settings;
DROP INDEX IF EXISTS idx_tickets_user;
DROP TABLE IF EXISTS support_tickets;
DROP INDEX IF EXISTS idx_sos_status;
DROP TABLE IF EXISTS sos_alerts;
DROP TABLE IF EXISTS announcements;
DROP TABLE IF EXISTS promo_codes;
DROP TABLE IF EXISTS webhook_events;
DROP TABLE IF EXISTS payment_gateways;
DROP TABLE IF EXISTS payment_methods;
DROP INDEX IF EXISTS idx_withdrawals_user;
DROP TABLE IF EXISTS withdrawal_requests;
DROP INDEX IF EXISTS idx_wallet_txns_user;
DROP TABLE IF EXISTS wallet_transactions;
DROP INDEX IF EXISTS idx_courier_share;
DROP INDEX IF EXISTS idx_courier_driver;
DROP INDEX IF EXISTS idx_courier_sender;
DROP TABLE IF EXISTS courier_deliveries;
DROP INDEX IF EXISTS idx_ride_messages_ride;
DROP TABLE IF EXISTS ride_messages;
DROP INDEX IF EXISTS idx_ride_history_ride;
DROP TABLE IF EXISTS ride_status_history;
DROP INDEX IF EXISTS idx_rides_share_token;
DROP INDEX IF EXISTS idx_rides_status_cat;
DROP INDEX IF EXISTS idx_rides_driver_status;
DROP INDEX IF EXISTS idx_rides_passenger_status;
DROP TABLE IF EXISTS rides;
DROP INDEX IF EXISTS idx_driver_docs_driver;
DROP TABLE IF EXISTS driver_documents;
DROP INDEX IF EXISTS idx_driver_online_cat;
DROP TABLE IF EXISTS driver_profiles;
DROP INDEX IF EXISTS idx_saved_locations_user;
DROP TABLE IF EXISTS saved_locations;
```

## Rollback 0002 (`0002_push_and_notifications.sql`)
```sql
DROP INDEX IF EXISTS idx_notifications_user_created;
DROP TABLE IF EXISTS notifications;
DROP TABLE IF EXISTS notification_preferences;
DROP INDEX IF EXISTS idx_push_tokens_user_active;
DROP TABLE IF EXISTS push_tokens;
```

## Rollback 0001 (`0001_auth_and_profiles.sql`)
```sql
DROP TABLE IF EXISTS user_profiles;
DROP INDEX IF EXISTS idx_sessions_refresh_hash;
DROP INDEX IF EXISTS idx_sessions_user_id;
DROP TABLE IF EXISTS sessions;
DROP INDEX IF EXISTS idx_oauth_user_id;
DROP TABLE IF EXISTS oauth_accounts;
DROP INDEX IF EXISTS idx_users_status;
DROP INDEX IF EXISTS idx_users_email;
DROP TABLE IF EXISTS users;
```


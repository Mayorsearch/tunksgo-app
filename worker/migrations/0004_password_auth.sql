-- Migration 0004: Password hash column for email/password login & Admin dashboard authentication
ALTER TABLE users ADD COLUMN password_hash TEXT;


-- Migration 0005: Driver live GPS heading and accuracy metadata
ALTER TABLE driver_profiles ADD COLUMN current_heading REAL;
ALTER TABLE driver_profiles ADD COLUMN current_accuracy REAL;


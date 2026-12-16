-- Additive: leave all existing guide cards and saved property settings untouched.
ALTER TABLE properties ADD COLUMN custom_guide_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE properties ADD COLUMN guest_app_packages_json TEXT DEFAULT NULL;

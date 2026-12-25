-- NULL preserves the existing appearance. Editor and renderer are not enabled by this migration.
ALTER TABLE properties ADD COLUMN tv_appearance_json TEXT;

-- Private storage foundation only; no upload or public serving endpoint is enabled.
-- Contents are intended to come exclusively from the trusted isolated OTS worker.
CREATE TABLE tv_fonts (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL CHECK (mime_type IN ('font/ttf', 'font/otf')),
  data BLOB NOT NULL CHECK (typeof(data) = 'blob' AND length(data) BETWEEN 12 AND 8388608),
  created_at TEXT NOT NULL,
  CHECK ((mime_type = 'font/ttf' AND hex(substr(data, 1, 4)) = '00010000') OR
         (mime_type = 'font/otf' AND hex(substr(data, 1, 4)) = '4F54544F'))
);
CREATE INDEX idx_tv_fonts_property ON tv_fonts(property_id);

import type { DatabaseSync } from 'node:sqlite';

// Pilot extension. Names live in the same database and cascade with the font.
export const DESIGNER_FONT_NAMES_SCHEMA = `CREATE TABLE designer_font_names (
  font_id TEXT PRIMARY KEY REFERENCES tv_fonts(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 80)
);`;

export function createDesignerFontNamesSchema(db: DatabaseSync) {
  db.exec(DESIGNER_FONT_NAMES_SCHEMA);
}

export function parseDesignerFontName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().normalize('NFC');
  if (!name || name.length > 80 || /[\u0000-\u001f\u007f-\u009f]/.test(name)) return null;
  return name;
}

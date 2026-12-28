import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';

/** Synthetic test DB only: never use with a real server database. */
export function assignTestDesigner(db: DatabaseSync, userId: string) {
  if (!db.prepare("SELECT 1 FROM roles WHERE id = 'role-designer'").get()) {
    if (db.isTransaction) throw new Error('Fixture must own schema transaction');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(fs.readFileSync(path.resolve('experiments/designer-role-schema-candidate.sql'), 'utf8'));
      db.exec("INSERT INTO roles VALUES ('role-designer','designer','[]')");
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  db.prepare("UPDATE users SET role = 'designer', role_id = 'role-designer' WHERE id = ?").run(userId);
  const changed = db.prepare("UPDATE property_memberships SET role_id = 'role-designer' WHERE user_id = ?").run(userId);
  if (Number(changed.changes) !== 1) throw new Error('Fixture requires exactly one membership');
}

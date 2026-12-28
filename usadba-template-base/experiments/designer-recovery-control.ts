import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

/**
 * SYNTHETIC EXPERIMENT ONLY. This is a control-plane model, not a restore tool.
 * The caller supplies a separate SQLite connection; there are no file paths,
 * actual restoration operations, distributed fencing or authentication here.
 * A restored/rolled-back control DB can re-enable old generations.
 */
type Phase = 'ready' | 'blocked' | 'restored' | 'reviewed';
type State = { generation: string; phase: Phase; operation: string | null };
const GENERATION = /^gen_[0-9a-f]{32}$/;
const OPERATION = /^op_[0-9a-f]{32}$/;
const query = "SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name IN ('designer_recovery_control','designer_recovery_generations','designer_recovery_operations') ORDER BY name";
let expected: unknown[] | undefined;
function expectedSchema(): unknown[] {
  if (expected) return expected;
  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'designer-recovery-control-candidate.sql'), 'utf8'));
    expected = reference.prepare(query).all(); return expected;
  } finally { reference.close(); }
}
function assertSchema(db: DatabaseSync) {
  if (!isDeepStrictEqual(db.prepare(query).all(), expectedSchema())) throw new Error('Recovery control unavailable');
  if (db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name IN ('designer_recovery_control','designer_recovery_generations','designer_recovery_operations') LIMIT 1").get()) throw new Error('Recovery control unavailable');
  if (db.prepare("SELECT 1 FROM temp.sqlite_schema WHERE type IN ('table','view','trigger') LIMIT 1").get()) throw new Error('Recovery control unavailable');
  if ((db.prepare('PRAGMA database_list').all() as Array<{ name: string }>).some(row => row.name !== 'main' && row.name !== 'temp')) throw new Error('Recovery control unavailable');
}
function state(db: DatabaseSync): State {
  const rows = db.prepare('SELECT generation,phase,operation FROM designer_recovery_control').all() as State[];
  if (rows.length !== 1) throw new Error('Recovery control unavailable');
  const row = rows[0];
  if (!GENERATION.test(row.generation) || !['ready', 'blocked', 'restored', 'reviewed'].includes(row.phase) ||
      (row.operation !== null && !OPERATION.test(row.operation)) || (row.phase !== 'ready' && row.operation === null) ||
      !db.prepare('SELECT 1 FROM designer_recovery_generations WHERE generation=?').get(row.generation) ||
      (row.operation !== null && !db.prepare('SELECT 1 FROM designer_recovery_operations WHERE operation=? AND generation=?').get(row.operation, row.generation))) throw new Error('Recovery control unavailable');
  return row;
}
function transaction<T>(db: DatabaseSync, operation: () => T): T {
  if (db.isTransaction) throw new Error('Control must own transaction');
  db.exec('BEGIN IMMEDIATE');
  try { assertSchema(db); const result = operation(); db.exec('COMMIT'); return result; }
  catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/** Explicit one-time setup of a NEW synthetic control DB; never automatic on read. */
export function initializeLabRecoveryControl(db: DatabaseSync, generation: string): void {
  transaction(db, () => {
    if (!GENERATION.test(generation) || db.prepare('SELECT 1 FROM designer_recovery_control').get() || db.prepare('SELECT 1 FROM designer_recovery_generations').get() || db.prepare('SELECT 1 FROM designer_recovery_operations').get()) throw new Error('Recovery control unavailable');
    db.prepare('INSERT INTO designer_recovery_generations VALUES (?)').run(generation);
    db.prepare("INSERT INTO designer_recovery_control VALUES (1,?,'ready',NULL)").run(generation);
  });
}

/** Source adapter: failure or any recovery phase other than ready denies access. */
export function readLabRecoveryGeneration(db: DatabaseSync): string {
  if (db.isTransaction) throw new Error('Control must own transaction');
  db.exec('BEGIN');
  try {
    assertSchema(db); const current = state(db);
    if (current.phase !== 'ready') throw new Error('Recovery in progress');
    db.exec('COMMIT'); return current.generation;
  } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
}

/**
 * Atomically block service and reserve a previously unused generation.
 * Retrying the same operation is a no-op even after it has finished.
 */
export function beginLabRecovery(db: DatabaseSync, operation: string, generation: string): void {
  if (!OPERATION.test(operation) || !GENERATION.test(generation)) throw new Error('Invalid recovery');
  transaction(db, () => {
    const current = state(db);
    if (current.operation === operation && current.generation === generation) return;
    if (current.phase !== 'ready' || db.prepare('SELECT 1 FROM designer_recovery_operations WHERE operation=?').get(operation)) throw new Error('Recovery unavailable');
    if (db.prepare('SELECT 1 FROM designer_recovery_generations WHERE generation=?').get(generation)) throw new Error('Generation already used');
    db.prepare('INSERT INTO designer_recovery_generations VALUES (?)').run(generation);
    db.prepare('INSERT INTO designer_recovery_operations VALUES (?,?)').run(operation, generation);
    db.prepare("UPDATE designer_recovery_control SET generation=?,phase='blocked',operation=? WHERE singleton=1").run(generation, operation);
  });
}

/** Explicit operator assertions only. These do not actually restore or review anything. */
export function advanceLabRecovery(db: DatabaseSync, operation: string, from: 'blocked' | 'restored' | 'reviewed'): void {
  if (!OPERATION.test(operation) || !['blocked', 'restored', 'reviewed'].includes(from)) throw new Error('Invalid recovery');
  const next = { blocked: 'restored', restored: 'reviewed', reviewed: 'ready' } as const;
  transaction(db, () => {
    const current = state(db);
    if (current.operation !== operation || current.phase !== from) throw new Error('Recovery phase mismatch');
    db.prepare('UPDATE designer_recovery_control SET phase=? WHERE singleton=1').run(next[from]);
  });
}

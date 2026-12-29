import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { issueLabDesignerSession, verifyLabDesignerSession, revokeLabDesignerSession } from './designer-session-service.js';

/**
 * Synthetic-only demonstration. Source must be independent of the restored DB.
 * This interface deliberately supplies no real store or production guarantees.
 * Callers own a SQLite transaction, and MUST roll it back on any issue error.
 */
export interface LabGenerationSource { readCurrent(): string; }
const GENERATION = /^gen_[0-9a-f]{32}$/;
const TOKEN = /^dls_[A-Za-z0-9_-]{43}$/;
const schemaSql = 'SELECT type,name,tbl_name,sql FROM main.sqlite_schema WHERE name = ?';
let reference: unknown;
function expectedSchema(): unknown {
  if (reference) return reference;
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE designer_lab_sessions(token_hash TEXT PRIMARY KEY)');
    db.exec(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'designer-session-generation-candidate.sql'), 'utf8'));
    reference = db.prepare(schemaSql).get('designer_lab_session_generations');
    return reference;
  } finally { db.close(); }
}
export function safeSchema(db: DatabaseSync): boolean {
  if (!db.isTransaction || (db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys !== 1) return false;
  if (!isDeepStrictEqual(db.prepare(schemaSql).get('designer_lab_session_generations'), expectedSchema())) return false;
  if (db.prepare("SELECT 1 FROM main.sqlite_schema WHERE type='trigger' AND tbl_name='designer_lab_session_generations' LIMIT 1").get()) return false;
  if (db.prepare("SELECT 1 FROM temp.sqlite_schema WHERE type IN ('table','view','trigger') LIMIT 1").get()) return false;
  return !(db.prepare('PRAGMA database_list').all() as Array<{ name: string }>).some(row => row.name !== 'main' && row.name !== 'temp');
}
function readGeneration(source: LabGenerationSource): string {
  const generation = source.readCurrent();
  if (typeof generation !== 'string' || !GENERATION.test(generation)) throw new Error('Generation unavailable');
  return generation;
}
function tokenHash(token: string): string { return crypto.createHash('sha256').update(token, 'utf8').digest('hex'); }

/** Issue only after authentication; identity, binding and audit must commit together. */
export function issueGenerationLabSession(db: DatabaseSync, source: LabGenerationSource, userId: string, now = Date.now()): string {
  if (!safeSchema(db)) throw new Error('Generation unavailable');
  const generation = readGeneration(source);
  const token = issueLabDesignerSession(db, userId, now);
  db.prepare('INSERT INTO designer_lab_session_generations(token_hash,generation) VALUES (?,?)').run(tokenHash(token), generation);
  if (readGeneration(source) !== generation) throw new Error('Generation changed');
  return token;
}

/** Run inside the same SQLite snapshot/transaction as the protected operation. */
export function verifyGenerationLabSession(db: DatabaseSync, source: LabGenerationSource, token: string, now = Date.now()): { id: string; propertyId: string } | null {
  if (typeof token !== 'string' || !TOKEN.test(token)) return null;
  try {
    if (!safeSchema(db)) return null;
    const generation = readGeneration(source);
    const binding = db.prepare('SELECT generation FROM designer_lab_session_generations WHERE token_hash=?').get(tokenHash(token)) as { generation: string } | undefined;
    if (!binding || binding.generation !== generation) return null;
    const identity = verifyLabDesignerSession(db, token, now);
    return identity && readGeneration(source) === generation ? identity : null;
  } catch { return null; }
}

/** Revokes only a current, valid session, in the caller's transaction. */
export function revokeGenerationLabSession(db: DatabaseSync, source: LabGenerationSource, token: string, now = Date.now()): boolean {
  if (!safeSchema(db)) throw new Error('Generation unavailable');
  if (!verifyGenerationLabSession(db, source, token, now)) return false;
  return revokeLabDesignerSession(db, token);
}

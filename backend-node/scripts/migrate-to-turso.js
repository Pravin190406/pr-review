'use strict';

/**
 * Controlled, non-destructive migration script: SQLite backup -> Turso (libSQL).
 *
 * Usage:
 *   TURSO_DATABASE_URL=libsql://... TURSO_AUTH_TOKEN=... node scripts/migrate-to-turso.js
 *
 * Never modifies or deletes the original local SQLite database or backup.
 */

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');

const BACKUP_DB_PATH = path.resolve(
  process.env.BACKUP_DB_PATH ||
  path.join(__dirname, '..', '..', '..', 'deployment-backups', 'sqlite-original-backup.db')
);

const TURSO_URL = process.env.TURSO_DATABASE_URL;
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN;

const ORDERED_TABLES = [
  'users',
  'vessels',
  'documents',
  'extraction_results',
  'crew_records',
  'flight_details',
  'review_history',
  'audit_logs',
  'notifications',
];

async function main() {
  if (!TURSO_URL || !TURSO_TOKEN) {
    console.error('ERROR: Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN before running this migration.');
    process.exit(1);
  }
  if (!fs.existsSync(BACKUP_DB_PATH)) {
    console.error(`ERROR: Backup DB not found at ${BACKUP_DB_PATH}`);
    process.exit(1);
  }

  console.log(`Reading backup DB: ${BACKUP_DB_PATH}`);
  const src = new DatabaseSync(BACKUP_DB_PATH, { readOnly: true });
  const dst = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });

  // 1. Export schema statements (tables first, then indexes, then triggers)
  const ddlRows = src
    .prepare(
      `SELECT type, name, sql FROM sqlite_master
       WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'
       ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'trigger' THEN 2 ELSE 3 END, name`
    )
    .all();

  console.log(`Applying ${ddlRows.length} schema statement(s) to Turso...`);
  for (const row of ddlRows) {
    const safeSql = row.sql
      .replace(/^CREATE TABLE /i, 'CREATE TABLE IF NOT EXISTS ')
      .replace(/^CREATE INDEX /i, 'CREATE INDEX IF NOT EXISTS ')
      .replace(/^CREATE UNIQUE INDEX /i, 'CREATE UNIQUE INDEX IF NOT EXISTS ')
      .replace(/^CREATE TRIGGER /i, 'CREATE TRIGGER IF NOT EXISTS ');
    await dst.execute(safeSql);
  }

  // 2. Temporarily disable FK checks during ordered idempotent insert, then re-enable & verify
  await dst.execute('PRAGMA foreign_keys = OFF;');

  const summary = [];
  for (const table of ORDERED_TABLES) {
    const rows = src.prepare(`SELECT * FROM "${table}"`).all();
    const existingCount = Number((await dst.execute(`SELECT COUNT(*) AS cnt FROM "${table}"`)).rows[0].cnt || 0);

    if (existingCount > 0) {
      console.log(`  [SKIP] ${table}: Turso already has ${existingCount} row(s) (source: ${rows.length}).`);
      summary.push({ table, source: rows.length, turso: existingCount, status: existingCount === rows.length ? 'MATCH' : 'DIFF' });
      continue;
    }

    if (rows.length > 0) {
      const cols = Object.keys(rows[0]);
      const colSql = cols.map((c) => `"${c}"`).join(', ');
      const placeholders = cols.map(() => '?').join(', ');
      const sql = `INSERT INTO "${table}" (${colSql}) VALUES (${placeholders})`;
      const stmts = rows.map((r) => ({ sql, args: cols.map((c) => (r[c] === undefined ? null : r[c])) }));
      await dst.batch(stmts, 'write');
    }

    const afterCount = Number((await dst.execute(`SELECT COUNT(*) AS cnt FROM "${table}"`)).rows[0].cnt || 0);
    summary.push({ table, source: rows.length, turso: afterCount, status: afterCount === rows.length ? 'OK' : 'MISMATCH' });
    console.log(`  [MIGRATED] ${table}: ${rows.length} -> ${afterCount}`);
  }

  await dst.execute('PRAGMA foreign_keys = ON;');
  const fkCheck = await dst.execute('PRAGMA foreign_key_check;');
  src.close();

  console.log('\n--- MIGRATION VERIFICATION SUMMARY ---');
  console.table(summary);
  console.log(`Foreign key issues in Turso: ${fkCheck.rows.length}`);

  const hasMismatch = summary.some((s) => s.status === 'MISMATCH' || s.status === 'DIFF');
  if (hasMismatch || fkCheck.rows.length > 0) {
    console.error('Migration verification reported discrepancies — DO NOT switch production yet!');
    process.exit(2);
  }
  console.log('Turso migration verified successfully.');
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});

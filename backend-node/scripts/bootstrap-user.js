'use strict';

/**
 * Safely create or update a user account on a fresh deployment VM database.
 * NEVER hardcodes production passwords — reads values from environment variables.
 *
 * Usage:
 *   BOOTSTRAP_EMAIL=admin@example.com BOOTSTRAP_PASSWORD='...' BOOTSTRAP_NAME='Port Admin' BOOTSTRAP_ROLE=admin node scripts/bootstrap-user.js
 */

const { getDb, utcNow } = require('../src/db');
const { hashPassword } = require('../src/auth');

const email = (process.env.BOOTSTRAP_EMAIL || '').trim();
const password = process.env.BOOTSTRAP_PASSWORD || '';
const fullName = (process.env.BOOTSTRAP_NAME || 'Port Operations User').trim();
const role = ['coordinator', 'reviewer', 'admin'].includes(process.env.BOOTSTRAP_ROLE)
  ? process.env.BOOTSTRAP_ROLE
  : 'admin';
const title = (process.env.BOOTSTRAP_TITLE || (role === 'admin' ? 'System Administrator' : role === 'reviewer' ? 'Senior Port Reviewer' : 'Port Coordinator')).trim();

if (!email || !password || password.length < 8) {
  console.error('ERROR: Provide BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD (min 8 chars) via environment variables.');
  process.exit(1);
}

const db = getDb();
const now = utcNow();
const existing = db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE').get(email);

if (existing) {
  db.prepare(
    'UPDATE users SET full_name = ?, role = ?, title = ?, password_hash = ?, is_active = 1, updated_at = ? WHERE id = ?'
  ).run(fullName, role, title, hashPassword(password), now, existing.id);
  console.log(`Updated existing user '${email}' (role=${role}, id=${existing.id}).`);
} else {
  const info = db
    .prepare(
      'INSERT INTO users (email, full_name, role, title, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
    )
    .run(email, fullName, role, title, hashPassword(password), now, now);
  console.log(`Created user '${email}' (role=${role}, id=${info.lastInsertRowid}).`);
}

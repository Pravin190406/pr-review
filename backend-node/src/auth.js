'use strict';

const crypto = require('node:crypto');
const { SESSION_COOKIE_NAME, SESSION_TTL_SECONDS, getSecretKey } = require('./config');

// Matches the Python backend format: scrypt$<salt_b64>$<dk_b64>
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const dk = crypto.scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${dk.toString('base64')}`;
}

function verifyPassword(password, storedHash) {
  try {
    const [algo, saltB64, dkB64] = String(storedHash || '').split('$');
    if (!saltB64 || !dkB64) return false;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(dkB64, 'base64');
    let actual;
    if (algo === 'scrypt') {
      actual = crypto.scryptSync(password, salt, expected.length, { N: 16384, r: 8, p: 1 });
    } else if (algo === 'pbkdf2') {
      actual = crypto.pbkdf2Sync(password, salt, 260000, expected.length, 'sha256');
    } else {
      return false;
    }
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function b64urlEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}

function createSessionToken(user) {
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    sub: user.id,
    email: user.email,
    role: user.role,
    name: user.full_name,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const body = b64urlEncode(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', getSecretKey()).update(body).digest();
  return `${body}.${b64urlEncode(sig)}`;
}

function verifySessionToken(token) {
  if (!token || !token.includes('.')) return null;
  try {
    const [body, sigStr] = token.split('.', 2);
    const expected = crypto.createHmac('sha256', getSecretKey()).update(body).digest();
    const actual = Buffer.from(sigStr, 'base64url');
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      return null;
    }
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (Number(payload.exp || 0) < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function publicUser(row) {
  return {
    id: row.id,
    email: row.email,
    full_name: row.full_name,
    role: row.role,
    title: row.title,
    is_active: Boolean(row.is_active),
  };
}

function authenticateUser(db, email, password) {
  if (!email || !password) return null;
  const row = db
    .prepare('SELECT id, email, full_name, role, title, password_hash, is_active FROM users WHERE email = ? COLLATE NOCASE')
    .get(String(email).trim());
  if (!row || !row.is_active) return null;
  if (!verifyPassword(String(password), row.password_hash)) return null;
  return publicUser(row);
}

function getUserById(db, userId) {
  const row = db
    .prepare('SELECT id, email, full_name, role, title, is_active FROM users WHERE id = ?')
    .get(Number(userId));
  if (!row || !row.is_active) return null;
  return publicUser(row);
}

function hasRole(user, allowedRoles) {
  return Boolean(user && allowedRoles.includes(user.role));
}

function extractSessionToken(req) {
  const authHeader = req.headers.authorization || '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return (req.cookies && req.cookies[SESSION_COOKIE_NAME]) || null;
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  publicUser,
  authenticateUser,
  getUserById,
  hasRole,
  extractSessionToken,
};

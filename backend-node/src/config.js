'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const DATA_DIR = path.resolve(process.env.PORT_OCR_DATA_DIR || path.join(PROJECT_ROOT, 'data'));
const STORAGE_DIR = path.resolve(process.env.PORT_OCR_STORAGE_DIR || path.join(PROJECT_ROOT, 'storage', 'documents'));
const FRONTEND_ROOT = path.join(PROJECT_ROOT, 'frontend');
const FRONTEND_DIST = path.join(FRONTEND_ROOT, 'dist');
const FRONTEND_DIR = fs.existsSync(path.join(FRONTEND_DIST, 'index.html')) ? FRONTEND_DIST : FRONTEND_ROOT;
const DB_PATH = path.resolve(process.env.PORT_OCR_DB_PATH || path.join(DATA_DIR, 'port_ocr.db'));

// Emphas Document Extraction API (from official user manual)
const EMPHAS_BASE_URL = (
  process.env.EMPHAS_API_BASE_URL ||
  process.env.EMPHAS_BASE_URL ||
  'https://dev.emphas.ai/document_extraction'
).replace(/\/+$/, '');
const EMPHAS_LAYOUT_ID = process.env.EMPHAS_LAYOUT_ID || 'letter_of_guarantee';
const EMPHAS_TOKEN_TTL_SECONDS = 30 * 60;
const EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS = 120;
const EMPHAS_TIMEOUT_MS = Number(process.env.EMPHAS_TIMEOUT_SECONDS || 90) * 1000;

// Upload constraints
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_EXTENSIONS = new Set(['.pdf', '.png', '.jpg', '.jpeg']);
const MIME_BY_EXTENSION = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

// Server & session
const NODE_ENV = process.env.NODE_ENV || 'development';
const IS_PROD = NODE_ENV === 'production';
const HOST = process.env.PORT_OCR_HOST || (IS_PROD ? '0.0.0.0' : '127.0.0.1');
const PORT = Number(process.env.PORT || process.env.PORT_OCR_PORT || (IS_PROD ? 10000 : 8080));
const FRONTEND_ORIGINS = (process.env.FRONTEND_URL || '')
  .split(',')
  .map((s) => s.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const SESSION_COOKIE_NAME = 'dw_port_session';
const SESSION_TTL_SECONDS = 8 * 60 * 60; // 8 hours

function getSecretKey() {
  const envSecret = process.env.APP_SECRET_KEY || process.env.JWT_SECRET;
  if (envSecret) {
    return Buffer.from(envSecret, 'utf8');
  }
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const keyFile = path.join(DATA_DIR, '.secret_key');
  if (fs.existsSync(keyFile)) {
    const existing = fs.readFileSync(keyFile, 'utf8').trim();
    if (existing.length >= 32) {
      return Buffer.from(existing, 'utf8');
    }
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(keyFile, generated, 'utf8');
  return Buffer.from(generated, 'utf8');
}

module.exports = {
  PROJECT_ROOT,
  DATA_DIR,
  STORAGE_DIR,
  FRONTEND_DIR,
  DB_PATH,
  EMPHAS_BASE_URL,
  EMPHAS_LAYOUT_ID,
  EMPHAS_TOKEN_TTL_SECONDS,
  EMPHAS_TOKEN_REFRESH_MARGIN_SECONDS,
  EMPHAS_TIMEOUT_MS,
  MAX_UPLOAD_BYTES,
  ALLOWED_EXTENSIONS,
  MIME_BY_EXTENSION,
  NODE_ENV,
  IS_PROD,
  FRONTEND_ORIGINS,
  HOST,
  PORT,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
  getSecretKey,
};

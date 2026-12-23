'use strict';

const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const multer = require('multer');

const {
  ALLOWED_EXTENSIONS,
  EMPHAS_BASE_URL,
  EMPHAS_LAYOUT_ID,
  FRONTEND_DIR,
  FRONTEND_ORIGINS,
  HOST,
  IS_PROD,
  MAX_UPLOAD_BYTES,
  PORT,
  SESSION_COOKIE_NAME,
  SESSION_TTL_SECONDS,
} = require('./config');
const { getDb } = require('./db');
const { getStorageMode } = require('./storageService');
const {
  authenticateUser,
  createSessionToken,
  extractSessionToken,
  getUserById,
  hasRole,
  verifySessionToken,
} = require('./auth');
const { emphasClient } = require('./emphasClient');
const {
  getDocumentById,
  getDocumentFileInfo,
  listDocuments,
  runExtractionForDocument,
  saveUploadedDocument,
} = require('./documents');
const { getRecordDetail, listRecords, updateRecordDraft } = require('./records');
const { exportRecordsCsv, getActionCentre, getDashboardSummary, getProcessingTrends, getReportsSummary, getVesselSummary } = require('./reports');
const { getNotifications, markAllNotificationsRead, markNotificationRead } = require('./notifications');
const { addComment, approveRecord, rejectRecord, reopenRecord, verifyRecord } = require('./workflow');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Safe non-PII request logging
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    console.log(`[EXPRESS] ${req.method} ${req.path} -> ${res.statusCode} (${Date.now() - start}ms)`);
  });
  next();
});

app.use(cookieParser());
app.use(express.json({ limit: '2mb' }));

// CORS allowlist for cross-origin production frontends (e.g., Vercel -> Render)
if (FRONTEND_ORIGINS.length > 0) {
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin) return cb(null, true);
        const clean = origin.replace(/\/+$/, '');
        if (FRONTEND_ORIGINS.includes(clean)) return cb(null, true);
        return cb(new Error('CORS origin not allowed.'));
      },
      credentials: true,
    })
  );
}

// Multipart parser in memory capped at 25 MB
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function requireAuth(req, res, next) {
  const db = getDb();
  const token = extractSessionToken(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Authentication required. Please sign in.', code: 'UNAUTHORIZED' });
  }
  const user = getUserById(db, payload.sub);
  if (!user) {
    return res.status(401).json({ error: 'Session is no longer valid.', code: 'UNAUTHORIZED' });
  }
  req.user = user;
  next();
}

// Health check (reports app, database, and storage readiness without revealing secrets/PII)
app.get('/api/health', (_req, res) => {
  let dbStatus = 'ok';
  try {
    getDb().prepare('SELECT 1').get();
  } catch {
    dbStatus = 'error';
  }
  const healthy = dbStatus === 'ok';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    database: dbStatus,
    storage: getStorageMode(),
    runtime: `node ${process.version}`,
    backend: 'express',
  });
});

// Auth routes
app.post('/api/auth/login', (req, res) => {
  const db = getDb();
  const email = String((req.body && req.body.email) || '');
  const password = String((req.body && req.body.password) || '');
  const user = authenticateUser(db, email, password);
  if (!user) {
    return res.status(401).json({ error: 'Invalid email or password.', code: 'INVALID_CREDENTIALS' });
  }
  const token = createSessionToken(user);
  const crossOrigin = IS_PROD && FRONTEND_ORIGINS.length > 0;
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: crossOrigin ? 'none' : 'lax',
    secure: crossOrigin ? true : isHttps,
    path: '/',
    maxAge: SESSION_TTL_SECONDS * 1000,
  });
  res.json({ user, token, token_type: 'bearer' });
});

app.post('/api/auth/logout', (req, res) => {
  const crossOrigin = IS_PROD && FRONTEND_ORIGINS.length > 0;
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: crossOrigin ? 'none' : 'lax',
    secure: crossOrigin ? true : isHttps,
    path: '/',
  });
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// Dashboard & Notifications
app.get('/api/dashboard/summary', requireAuth, (_req, res) => {
  res.json(getDashboardSummary(getDb()));
});

app.get('/api/dashboard/processing-trends', requireAuth, (req, res) => {
  res.json(getProcessingTrends(getDb(), String(req.query.range || '30d')));
});

app.get('/api/dashboard/action-centre', requireAuth, (_req, res) => {
  res.json(getActionCentre(getDb()));
});

app.get('/api/dashboard/recent-records', requireAuth, (req, res) => {
  res.json(listRecords(getDb(), { page: '1', page_size: '8', sort_by: 'updated_at', sort_dir: 'desc', ...req.query }));
});

app.get('/api/dashboard/vessel-summary', requireAuth, (_req, res) => {
  res.json({ items: getVesselSummary(getDb()) });
});

app.get('/api/dashboard/notifications', requireAuth, (_req, res) => {
  res.json(getNotifications(getDb()));
});

app.post('/api/dashboard/notifications/read-all', requireAuth, (_req, res) => {
  res.json(markAllNotificationsRead(getDb()));
});

app.post('/api/dashboard/notifications/:id/read', requireAuth, (req, res) => {
  res.json(markNotificationRead(getDb(), req.params.id));
});

app.get('/api/notifications', requireAuth, (_req, res) => {
  res.json(getNotifications(getDb()));
});

// Documents & Emphas OCR Upload
app.get('/api/documents', requireAuth, (req, res) => {
  const limit = Number.parseInt(req.query.limit || '50', 10) || 50;
  res.json({ items: listDocuments(getDb(), limit) });
});

app.get('/api/documents/:id', requireAuth, (req, res) => {
  const doc = getDocumentById(getDb(), req.params.id);
  if (!doc) return res.status(404).json({ error: 'Document not found.', code: 'NOT_FOUND' });
  res.json({ document: doc });
});

app.get('/api/documents/:id/file', requireAuth, (req, res) => {
  const info = getDocumentFileInfo(getDb(), req.params.id);
  if (!info) return res.status(404).json({ error: 'Original document file not found.', code: 'NOT_FOUND' });
  const disposition = req.query.download === '1' ? 'attachment' : 'inline';
  res.setHeader('Content-Type', info.mimeType);
  res.setHeader('Content-Disposition', `${disposition}; filename="${info.originalFilename}"`);
  fs.createReadStream(info.filePath).pipe(res);
});

app.post('/api/documents/upload', requireAuth, upload.single('file'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file field provided.', code: 'FILE_MISSING' });
    }
    const allowDuplicate = ['1', 'true', 'yes'].includes(String(req.body.allow_duplicate || '').toLowerCase());
    const autoExtract = !['0', 'false', 'no'].includes(String(req.body.auto_extract || 'true').toLowerCase());

    const db = getDb();
    let saved;
    try {
      saved = saveUploadedDocument(db, req.file.originalname, req.file.buffer, req.user, { allowDuplicate });
    } catch (err) {
      return res.status(400).json({ error: err.message, code: 'VALIDATION_ERROR' });
    }

    if (saved.duplicate_warning) {
      return res.status(409).json(saved);
    }

    if (autoExtract) {
      const extraction = await runExtractionForDocument(db, saved.document_id, req.user);
      return res.status(201).json({ ...saved, extraction });
    }

    res.status(201).json(saved);
  } catch (err) {
    next(err);
  }
});

app.post('/api/documents/:id/extract', requireAuth, async (req, res, next) => {
  try {
    const result = await runExtractionForDocument(getDb(), req.params.id, req.user);
    res.status(result.success ? 200 : 502).json(result);
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ error: err.message, code: 'NOT_FOUND' });
    next(err);
  }
});

// Records & Workflow
app.get('/api/records', requireAuth, (req, res) => {
  res.json(listRecords(getDb(), req.query));
});

app.get('/api/records/:id', requireAuth, (req, res) => {
  const detail = getRecordDetail(getDb(), req.params.id);
  if (!detail) return res.status(404).json({ error: 'Record not found.', code: 'NOT_FOUND' });
  res.json(detail);
});

app.patch('/api/records/:id', requireAuth, (req, res, next) => {
  try {
    const updated = updateRecordDraft(getDb(), req.params.id, req.body || {}, req.user);
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

app.get('/api/records/:id/audit', requireAuth, (req, res) => {
  const detail = getRecordDetail(getDb(), req.params.id);
  if (!detail) return res.status(404).json({ error: 'Record not found.', code: 'NOT_FOUND' });
  res.json({ audit_logs: detail.audit_logs, review_history: detail.review_history });
});

app.post('/api/records/:id/verify', requireAuth, (req, res, next) => {
  try {
    res.json(verifyRecord(getDb(), req.params.id, req.user, String((req.body && req.body.comments) || '')));
  } catch (err) {
    next(err);
  }
});

app.post('/api/records/:id/approve', requireAuth, (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(
      approveRecord(getDb(), req.params.id, req.user, String(b.comments || ''), {
        override: Boolean(b.override),
        overrideReason: String(b.override_reason || ''),
      })
    );
  } catch (err) {
    next(err);
  }
});

app.post('/api/records/:id/reject', requireAuth, (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(rejectRecord(getDb(), req.params.id, req.user, String(b.comments || b.reason || '')));
  } catch (err) {
    next(err);
  }
});

app.post('/api/records/:id/reopen', requireAuth, (req, res, next) => {
  try {
    res.json(reopenRecord(getDb(), req.params.id, req.user, String((req.body && req.body.comments) || '')));
  } catch (err) {
    next(err);
  }
});

app.post('/api/records/:id/comments', requireAuth, (req, res, next) => {
  try {
    const b = req.body || {};
    res.json(addComment(getDb(), req.params.id, req.user, String(b.comment || b.comments || '')));
  } catch (err) {
    next(err);
  }
});

// Vessels, Reports, Settings
app.get('/api/vessels', requireAuth, (_req, res) => {
  res.json({ items: getVesselSummary(getDb()) });
});

app.get('/api/reports/summary', requireAuth, (req, res) => {
  res.json(getReportsSummary(getDb(), req.query));
});

app.get('/api/reports/export', requireAuth, (req, res) => {
  const csv = exportRecordsCsv(getDb(), req.query);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="delisle_walwyn_port_ocr_records.csv"');
  res.send(csv);
});

app.get('/api/settings', requireAuth, (req, res) => {
  const users = hasRole(req.user, ['admin'])
    ? getDb()
        .prepare('SELECT id, email, full_name, role, title, is_active, created_at FROM users ORDER BY id')
        .all()
    : [];
  res.json({
    ocr_api: emphasClient.getStatus(),
    upload_rules: {
      allowed_extensions: [...ALLOWED_EXTENSIONS].sort(),
      max_size_mb: Math.floor(MAX_UPLOAD_BYTES / (1024 * 1024)),
    },
    current_user: req.user,
    users,
  });
});

app.post('/api/settings/test-emphas', requireAuth, async (_req, res) => {
  try {
    await emphasClient.getToken(true);
    res.json({
      connected: true,
      message: 'Emphas session token acquired successfully.',
      status: emphasClient.getStatus(),
    });
  } catch (err) {
    res.status(502).json({
      connected: false,
      code: err.code || 'API_UNAVAILABLE',
      message: err.message,
      status: emphasClient.getStatus(),
    });
  }
});

// Unknown API endpoint handler
app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'Endpoint not found.', code: 'NOT_FOUND' });
});

// Static frontend assets + SPA fallback
app.use(express.static(FRONTEND_DIR));
app.use((req, res, next) => {
  if (req.method !== 'GET' || req.path.startsWith('/api/')) return next();
  if (!path.extname(req.path)) {
    return res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
  }
  res.status(404).json({ error: 'Asset not found.', code: 'NOT_FOUND' });
});

// Centralized error handler (including multer file-size errors)
app.use((err, _req, res, _next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File exceeds the 25 MB maximum upload size.', code: 'FILE_TOO_LARGE' });
  }
  if (err && err.status) {
    return res.status(err.status).json({ error: err.message, code: err.code || 'ERROR' });
  }
  console.error('[EXPRESS ERROR]', err && err.message ? err.message : err);
  res.status(500).json({ error: 'An internal server error occurred.', code: 'SERVER_ERROR' });
});

if (require.main === module) {
  getDb();
  const server = app.listen(PORT, HOST, () => {
    if (!server.address()) return;
    console.log(`Delisle Walwyn Port OCR (Node.js ${process.version} + Express) running at http://${HOST}:${PORT}`);
    console.log(`Serving frontend from: ${FRONTEND_DIR}`);
    console.log(`Emphas OCR Base URL: ${EMPHAS_BASE_URL} (layout_id=${EMPHAS_LAYOUT_ID})`);
  });
  server.on('error', (err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`[ERROR] Port ${PORT} is already in use! Stop the old server first.`);
    } else {
      console.error('[ERROR] Server failed to start:', err && err.message ? err.message : err);
    }
    process.exit(1);
  });
}

module.exports = { app };

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Isolate test DB + storage before importing backend modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dw-node-test-'));
process.env.PORT_OCR_DATA_DIR = tmpDir;
process.env.PORT_OCR_DB_PATH = path.join(tmpDir, 'test.db');
process.env.PORT_OCR_STORAGE_DIR = path.join(tmpDir, 'docs');

const { getDb, utcNow } = require('../src/db');
const { authenticateUser, createSessionToken, hashPassword, verifySessionToken } = require('../src/auth');
const { EmphasClient } = require('../src/emphasClient');
const { runExtractionForDocument, saveUploadedDocument, validateUploadFile } = require('../src/documents');
const { updateRecordDraft } = require('../src/records');
const { approveRecord, rejectRecord, reopenRecord, verifyRecord } = require('../src/workflow');
const { exportRecordsCsv, getDashboardSummary } = require('../src/reports');

const SAMPLE_PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF\n');

const db = getDb();
const now = utcNow();
db.prepare(
  'INSERT INTO users (email, full_name, role, title, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
).run('User', 'Port User', 'coordinator', 'Port Coordinator', hashPassword('User@1234'), now, now);
db.prepare(
  'INSERT INTO users (email, full_name, role, title, password_hash, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)'
).run('reviewer@delislewalwyn.com', 'Marcia Foga', 'reviewer', 'Reviewer', hashPassword('PortReview2024!'), now, now);

test('1. Auth scrypt hashing, login, and session tokens', () => {
  const user = authenticateUser(db, 'User', 'User@1234');
  assert.ok(user);
  assert.equal(user.role, 'coordinator');
  assert.equal(authenticateUser(db, 'User', 'Wrong'), null);

  const tok = createSessionToken(user);
  const decoded = verifySessionToken(tok);
  assert.equal(decoded.sub, user.id);
});

test('2. Immutable audit_logs trigger blocks UPDATE/DELETE', () => {
  const coord = authenticateUser(db, 'User', 'User@1234');
  saveUploadedDocument(db, 'audit_check.pdf', Buffer.concat([SAMPLE_PDF, Buffer.from('a')]), coord);
  const first = db.prepare('SELECT id FROM audit_logs LIMIT 1').get();
  assert.ok(first);
  assert.throws(() => db.prepare("UPDATE audit_logs SET comments='tampered' WHERE id=?").run(first.id));
  assert.throws(() => db.prepare('DELETE FROM audit_logs WHERE id=?').run(first.id));
});

test('3. Upload validation & SHA-256 duplicate detection', () => {
  assert.throws(() => validateUploadFile('malware.exe', Buffer.from('MZ')));
  assert.throws(() => validateUploadFile('fake.pdf', Buffer.from('not-pdf')));
  const coord = authenticateUser(db, 'User', 'User@1234');
  const first = saveUploadedDocument(db, 'dup_test.pdf', Buffer.concat([SAMPLE_PDF, Buffer.from('dup')]), coord);
  assert.equal(first.duplicate_warning, false);
  const dup = saveUploadedDocument(db, 'dup_copy.pdf', Buffer.concat([SAMPLE_PDF, Buffer.from('dup')]), coord);
  assert.equal(dup.duplicate_warning, true);
});

test('4. EmphasClient token caching, 401 refresh, no confidence fabrication', async () => {
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, auth: opts && opts.headers && opts.headers.Authorization });
    if (url.endsWith('/assign_token_session')) {
      const n = calls.filter((c) => c.url.endsWith('/assign_token_session')).length;
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: `tok_${n}` }) };
    }
    if (url.endsWith('/file_upload')) {
      const uploadCalls = calls.filter((c) => c.url.endsWith('/file_upload')).length;
      assert.ok(opts.body instanceof FormData);
      assert.equal(opts.body.get('layout_id'), 'letter_of_guarantee');
      // Must NOT manually set Content-Type
      assert.equal(opts.headers['Content-Type'], undefined);
      if (uploadCalls === 2) {
        return { ok: false, status: 401, text: async () => '' };
      }
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          status: 'success',
          data: {
            HeaderDetails: {
              letter_title: 'Letter of Guarantee',
              name: 'DOE, JANE',
              position: 'Sous Chef',
              nationality: 'Canada',
              date_of_birth: '1991-06-12',
              hotel_details: 'Oyster Bay',
              reason_for_stay: 'EMBARKING',
              transportation: 'DELISLE WALWYN',
              issuer_email: 'ops@cruise.example',
            },
            LineItemDetails: [
              { 'Flight#': 'AF 0498', Date: '17 DEC', From: 'CDG', To: 'SXM', Depart: '10:40', Arrive: '15:00' },
            ],
            Handwritten: {},
          },
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const pdfPath = path.join(tmpDir, 'mock.pdf');
  fs.writeFileSync(pdfPath, SAMPLE_PDF);
  const client = new EmphasClient({ fetchFn: fakeFetch });

  const r1 = await client.extractDocument(pdfPath, 'mock.pdf', 'application/pdf');
  assert.equal(r1.api_status, 'success');
  assert.equal(r1.confidence, null);
  assert.equal(calls.filter((c) => c.url.endsWith('/assign_token_session')).length, 1);
  assert.ok(!JSON.stringify(client.getStatus()).includes('tok_1'));

  const r2 = await client.extractDocument(pdfPath, 'mock.pdf', 'application/pdf');
  assert.equal(r2.api_status, 'success');
  assert.equal(calls.filter((c) => c.url.endsWith('/assign_token_session')).length, 2);
});

test('5. Provenance preservation, validation, approval workflow, CSV export', async () => {
  const fakeFetch = async (url) => {
    if (url.endsWith('/assign_token_session')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok_x' }) };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        status: 'success',
        data: {
          HeaderDetails: { name: 'TEST, SAILOR', position: 'Bosun', nationality: 'Norway' },
          LineItemDetails: [],
          Handwritten: { note: 'check visa' },
        },
      }),
    };
  };

  const coord = authenticateUser(db, 'User', 'User@1234');
  const reviewer = authenticateUser(db, 'reviewer@delislewalwyn.com', 'PortReview2024!');
  const saved = saveUploadedDocument(db, 'sailor.pdf', Buffer.concat([SAMPLE_PDF, Buffer.from('sailor')]), coord);
  const ext = await runExtractionForDocument(db, saved.document_id, coord, new EmphasClient({ fetchFn: fakeFetch }));
  assert.equal(ext.success, true);
  assert.equal(ext.processing_status, 'NEEDS_REVIEW');

  const id = ext.record_id;
  assert.throws(() => approveRecord(db, id, coord));
  assert.throws(() => approveRecord(db, id, coord, '', { override: true, overrideReason: 'Urgent' }));

  const updated = updateRecordDraft(
    db,
    id,
    {
      full_name: 'TEST, SAILOR SR.',
      date_of_birth: '1990-01-15',
      passport_number: 'NO123456',
      passport_expiration_date: '2030-05-01',
      vessel_name: 'Rhapsody of the Seas',
      arrival_date: '2025-12-06',
      embarkation_date: '2025-12-07',
      flights: [{ flight_number: 'KL 775', travel_date: 'DEC 6', origin: 'AMS', destination: 'SXM', depart_time: '13:10', arrive_time: '17:30' }],
    },
    coord
  );
  assert.equal(updated.record.original_ocr_values.full_name, 'TEST, SAILOR');
  assert.equal(updated.record.field_meta.full_name.status, 'corrected');
  assert.equal(updated.record.field_meta.date_of_birth.status, 'manually_entered');
  assert.equal(updated.validation.valid_for_approval, true);

  verifyRecord(db, id, reviewer, 'Verified');
  approveRecord(db, id, reviewer, 'Approved');
  assert.throws(() => updateRecordDraft(db, id, { position: 'Master' }, coord));
  reopenRecord(db, id, reviewer, 'Reopened');
  assert.throws(() => rejectRecord(db, id, reviewer, ''));
  const rejected = rejectRecord(db, id, reviewer, 'Missing visa scan');
  assert.equal(rejected.record.review_status, 'REJECTED');

  const csv = exportRecordsCsv(db, { q: 'SAILOR' });
  assert.ok(csv.includes('TEST, SAILOR SR.'));
  assert.ok(csv.includes('LIVE'));

  const dash = getDashboardSummary(db);
  assert.equal(dash.kpis.ocr_real_runs, 1);
  assert.equal(dash.kpis.ocr_success_rate, 100);
});

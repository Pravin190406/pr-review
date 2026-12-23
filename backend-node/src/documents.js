'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ALLOWED_EXTENSIONS, MAX_UPLOAD_BYTES, MIME_BY_EXTENSION, STORAGE_DIR } = require('./config');
const { utcNow } = require('./db');
const { logAudit } = require('./audit');
const { createNotification } = require('./notifications');
const { emphasClient, mapHeaderToRecordFields, mapLineItemsToFlights } = require('./emphasClient');
const { validateRecord } = require('./validation');

function sanitizeFilename(filename) {
  const base = path.basename(filename || 'document.pdf').trim();
  const cleaned = base.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/^[._]+|[._]+$/g, '');
  return cleaned || 'document.pdf';
}

function sniffMagicMime(buf) {
  if (buf.length >= 4 && buf.subarray(0, 4).toString('ascii') === '%PDF') return 'application/pdf';
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

function validateUploadFile(filename, buffer) {
  const safeName = sanitizeFilename(filename);
  const ext = path.extname(safeName).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error('Unsupported file format. Please upload PDF, PNG, or JPG files only.');
  }
  if (!buffer || buffer.length === 0) {
    throw new Error('Uploaded file is empty.');
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 25 MB maximum upload size.');
  }
  const magic = sniffMagicMime(buffer);
  const expected = MIME_BY_EXTENSION[ext];
  if (magic && magic !== expected) {
    throw new Error('File contents do not match its file extension.');
  }
  if (!magic) {
    throw new Error('File does not appear to be a valid PDF, PNG, or JPG document.');
  }
  return { safeName, mimeType: expected };
}

function computeSha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function ensureVessel(db, vesselName, cruiseLine = '') {
  const name = String(vesselName || '').trim();
  if (!name) return null;
  const existing = db.prepare('SELECT id FROM vessels WHERE name = ? COLLATE NOCASE').get(name);
  if (existing) return Number(existing.id);
  const now = utcNow();
  const info = db
    .prepare('INSERT INTO vessels (name, cruise_line, is_demo, created_at, updated_at) VALUES (?, ?, 0, ?, ?)')
    .run(name, String(cruiseLine || 'Unassigned').trim(), now, now);
  return Number(info.lastInsertRowid);
}

function saveUploadedDocument(db, filename, buffer, user, { allowDuplicate = false } = {}) {
  const { safeName, mimeType } = validateUploadFile(filename, buffer);
  const sha256 = computeSha256(buffer);

  const existing = db
    .prepare('SELECT id, original_filename, processing_status, created_at FROM documents WHERE sha256_hash = ? ORDER BY id ASC LIMIT 1')
    .get(sha256);

  if (existing && !allowDuplicate) {
    return {
      duplicate_warning: true,
      existing_document: existing,
      message: `A file with identical contents already exists ('${existing.original_filename}'). Confirm to upload again or open the existing record.`,
    };
  }

  const ext = path.extname(safeName).toLowerCase();
  const storageKey = `${crypto.randomBytes(16).toString('hex')}${ext}`;
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  fs.writeFileSync(path.join(STORAGE_DIR, storageKey), buffer);

  const now = utcNow();
  const docInfo = db
    .prepare(
      `INSERT INTO documents (
         original_filename, storage_key, mime_type, file_size, sha256_hash,
         processing_status, duplicate_of_document_id, uploaded_by_user_id,
         is_demo, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, 'WAITING_FOR_EXTRACTION', ?, ?, 0, ?, ?)`
    )
    .run(safeName, storageKey, mimeType, buffer.length, sha256, existing ? existing.id : null, user.id, now, now);
  const docId = Number(docInfo.lastInsertRowid);

  const recInfo = db
    .prepare(
      `INSERT INTO crew_records (document_id, ocr_status, review_status, is_demo, created_at, updated_at)
       VALUES (?, 'UPLOADED', 'UPLOADED', 0, ?, ?)`
    )
    .run(docId, now, now);
  const recordId = Number(recInfo.lastInsertRowid);

  logAudit(db, 'document', docId, 'DOCUMENT_UPLOADED', user, {
    newValue: safeName,
    comments: existing ? 'Duplicate upload explicitly confirmed.' : '',
  });
  createNotification(db, {
    type: 'DOCUMENT_UPLOADED',
    message: `New Letter of Guarantee uploaded: ${safeName}`,
    entityType: 'document',
    entityId: docId,
    recordId,
  });

  return {
    duplicate_warning: false,
    document_id: docId,
    record_id: recordId,
    original_filename: safeName,
    mime_type: mimeType,
    file_size: buffer.length,
    processing_status: 'WAITING_FOR_EXTRACTION',
  };
}

async function runExtractionForDocument(db, documentId, user, client = emphasClient) {
  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(Number(documentId));
  if (!doc) {
    const err = new Error('Document not found.');
    err.status = 404;
    throw err;
  }

  let record = db.prepare('SELECT * FROM crew_records WHERE document_id = ?').get(Number(documentId));
  let recordId;
  if (!record) {
    const now = utcNow();
    const info = db
      .prepare(
        `INSERT INTO crew_records (document_id, ocr_status, review_status, is_demo, created_at, updated_at)
         VALUES (?, 'PROCESSING', 'PROCESSING', 0, ?, ?)`
      )
      .run(Number(documentId), now, now);
    recordId = Number(info.lastInsertRowid);
  } else {
    recordId = Number(record.id);
  }

  const setStage = (stage) => {
    const ts = utcNow();
    db.prepare('UPDATE documents SET processing_status = ?, updated_at = ? WHERE id = ?').run(stage, ts, Number(documentId));
    db.prepare("UPDATE crew_records SET ocr_status = 'PROCESSING', review_status = 'PROCESSING', updated_at = ? WHERE id = ?").run(ts, recordId);
  };

  logAudit(db, 'document', documentId, 'OCR_STARTED', user, {
    comments: 'Calling Emphas Document Extraction API.',
  });

  const filePath = path.join(STORAGE_DIR, doc.storage_key);
  let result;
  try {
    result = await client.extractDocument(filePath, doc.original_filename, doc.mime_type, setStage);
  } catch (exc) {
    const now = utcNow();
    db.prepare(
      `INSERT INTO extraction_results (document_id, provider, layout_id, api_status, error_message, is_demo, created_at)
       VALUES (?, 'emphas', ?, 'failed', ?, 0, ?)`
    ).run(Number(documentId), client.layoutId, exc.message, now);
    db.prepare("UPDATE documents SET processing_status = 'FAILED', processing_error = ?, updated_at = ? WHERE id = ?").run(
      exc.message,
      now,
      Number(documentId)
    );
    db.prepare("UPDATE crew_records SET ocr_status = 'FAILED', review_status = 'FAILED', updated_at = ? WHERE id = ?").run(
      now,
      recordId
    );
    logAudit(db, 'document', documentId, 'OCR_FAILED', user, { comments: exc.message });
    createNotification(db, {
      type: 'OCR_FAILED',
      message: `OCR processing failed: ${doc.original_filename}`,
      entityType: 'document',
      entityId: Number(documentId),
      recordId,
    });
    return {
      success: false,
      document_id: Number(documentId),
      record_id: recordId,
      processing_status: 'FAILED',
      error_code: exc.code || 'EXTRACTION_FAILED',
      error: exc.message,
      retryable: Boolean(exc.retryable),
    };
  }

  const now = utcNow();
  const header = result.header_details;
  const lineItems = result.line_items;
  const handwritten = result.handwritten;
  const confScore = typeof result.confidence === 'number' ? result.confidence : null;

  db.prepare(
    `INSERT INTO extraction_results (
       document_id, provider, layout_id, api_status, raw_response_json,
       header_details_json, line_items_json, handwritten_json,
       confidence_json, processing_time_ms, is_demo, created_at
     ) VALUES (?, 'emphas', ?, 'success', ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    Number(documentId),
    client.layoutId,
    JSON.stringify(result.raw_response),
    JSON.stringify(header),
    JSON.stringify(lineItems),
    JSON.stringify(handwritten),
    result.confidence !== null ? JSON.stringify(result.confidence) : null,
    result.processing_time_ms,
    now
  );

  const mapped = mapHeaderToRecordFields(header);
  const flights = mapLineItemsToFlights(lineItems);
  const vesselId = ensureVessel(db, mapped.vessel_name, mapped.cruise_line);

  const originalSnapshot = {};
  const fieldMeta = {};
  for (const [k, v] of Object.entries(mapped)) {
    originalSnapshot[k] = v;
    fieldMeta[k] = {
      status: v ? 'extracted' : 'not_extracted',
      original_value: v,
    };
  }

  const validation = validateRecord({ ...mapped, handwritten }, flights, fieldMeta);
  const needsReview = !validation.valid_for_approval || validation.has_handwritten;
  const docStage = needsReview ? 'NEEDS_REVIEW' : 'EXTRACTION_COMPLETED';
  const ocrStatus = needsReview ? 'NEEDS_REVIEW' : 'EXTRACTED';
  const reviewStatus = needsReview ? 'NEEDS_REVIEW' : 'EXTRACTED';

  db.prepare(
    `UPDATE crew_records SET
       vessel_id = ?,
       letter_title = ?, full_name = ?, position = ?, nationality = ?,
       date_of_birth = ?, passport_number = ?, passport_expiration_date = ?,
       cruise_line = ?, vessel_name = ?, arrival_date = ?, embarkation_date = ?,
       hotel_name = ?, reason_for_stay = ?, transportation_provider = ?,
       issuer_address = ?, issuer_phone = ?, issuer_email = ?,
       original_ocr_values_json = ?, field_meta_json = ?, handwritten_json = ?,
       ocr_status = ?, review_status = ?, confidence_score = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    vesselId,
    mapped.letter_title,
    mapped.full_name,
    mapped.position,
    mapped.nationality,
    mapped.date_of_birth,
    mapped.passport_number,
    mapped.passport_expiration_date,
    mapped.cruise_line,
    mapped.vessel_name,
    mapped.arrival_date,
    mapped.embarkation_date,
    mapped.hotel_name,
    mapped.reason_for_stay,
    mapped.transportation_provider,
    mapped.issuer_address,
    mapped.issuer_phone,
    mapped.issuer_email,
    JSON.stringify(originalSnapshot),
    JSON.stringify(fieldMeta),
    JSON.stringify(handwritten),
    ocrStatus,
    reviewStatus,
    confScore,
    now,
    recordId
  );

  db.prepare('DELETE FROM flight_details WHERE crew_record_id = ?').run(recordId);
  const insertFlight = db.prepare(
    `INSERT INTO flight_details (
       crew_record_id, flight_number, travel_date, origin, destination,
       depart_time, arrive_time, source, sort_order, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'extracted', ?, ?, ?)`
  );
  flights.forEach((f, idx) => {
    insertFlight.run(
      recordId,
      f.flight_number,
      f.travel_date,
      f.origin,
      f.destination,
      f.depart_time,
      f.arrive_time,
      idx,
      now,
      now
    );
  });

  db.prepare('UPDATE documents SET processing_status = ?, processing_error = NULL, updated_at = ? WHERE id = ?').run(
    docStage,
    now,
    Number(documentId)
  );

  logAudit(db, 'document', documentId, 'OCR_COMPLETED', user, {
    comments: `Extracted in ${result.processing_time_ms} ms via Emphas layout '${client.layoutId}'. ${validation.error_count} validation error(s) flagged.`,
  });
  createNotification(db, {
    type: needsReview ? 'MISSING_INFO' : 'OCR_COMPLETED',
    message: needsReview
      ? `Missing info / review needed: ${mapped.full_name || doc.original_filename}`
      : `OCR extraction completed: ${mapped.full_name || doc.original_filename}`,
    entityType: 'crew_record',
    entityId: recordId,
    recordId,
  });

  return {
    success: true,
    document_id: Number(documentId),
    record_id: recordId,
    processing_status: docStage,
    review_status: reviewStatus,
    processing_time_ms: result.processing_time_ms,
    validation,
  };
}

function listDocuments(db, limit = 50) {
  return db
    .prepare(
      `SELECT d.id, d.original_filename, d.mime_type, d.file_size, d.processing_status,
              d.processing_error, d.duplicate_of_document_id, d.is_demo, d.created_at, d.updated_at,
              r.id AS record_id, r.full_name AS crew_name, r.vessel_name, r.ocr_status,
              r.review_status, r.confidence_score
       FROM documents d
       LEFT JOIN crew_records r ON r.document_id = d.id
       ORDER BY d.created_at DESC, d.id DESC
       LIMIT ?`
    )
    .all(Math.min(Number(limit) || 50, 200));
}

function getDocumentById(db, documentId) {
  const row = db
    .prepare(
      `SELECT d.*, r.id AS record_id, r.full_name AS crew_name, r.vessel_name, r.review_status
       FROM documents d
       LEFT JOIN crew_records r ON r.document_id = d.id
       WHERE d.id = ?`
    )
    .get(Number(documentId));
  if (!row) return null;
  const copy = { ...row };
  delete copy.storage_key;
  return copy;
}

function getDocumentFileInfo(db, documentId) {
  const row = db
    .prepare('SELECT storage_key, original_filename, mime_type FROM documents WHERE id = ?')
    .get(Number(documentId));
  if (!row) return null;
  const resolved = path.resolve(STORAGE_DIR, row.storage_key);
  if (!resolved.startsWith(path.resolve(STORAGE_DIR))) return null;
  if (!fs.existsSync(resolved)) return null;
  return { filePath: resolved, originalFilename: row.original_filename, mimeType: row.mime_type };
}

module.exports = {
  validateUploadFile,
  ensureVessel,
  saveUploadedDocument,
  runExtractionForDocument,
  listDocuments,
  getDocumentById,
  getDocumentFileInfo,
};

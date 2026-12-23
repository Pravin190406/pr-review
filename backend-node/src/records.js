'use strict';

const { utcNow } = require('./db');
const { getRecordAudit, logAudit } = require('./audit');
const { ensureVessel } = require('./documents');
const { validateRecord } = require('./validation');

const EDITABLE_FIELDS = [
  'full_name',
  'position',
  'nationality',
  'date_of_birth',
  'passport_number',
  'passport_expiration_date',
  'cruise_line',
  'vessel_name',
  'arrival_date',
  'embarkation_date',
  'hotel_name',
  'reason_for_stay',
  'transportation_provider',
  'issuer_address',
  'issuer_phone',
  'issuer_email',
  'enclosed_notes',
];

const SORT_COLUMNS = {
  full_name: 'r.full_name',
  passport_number: 'r.passport_number',
  nationality: 'r.nationality',
  vessel_name: 'r.vessel_name',
  arrival_date: 'r.arrival_date',
  embarkation_date: 'r.embarkation_date',
  ocr_status: 'r.ocr_status',
  review_status: 'r.review_status',
  updated_at: 'r.updated_at',
};

function safeJson(text, fallback) {
  if (!text) return fallback;
  try { return JSON.parse(text); } catch { return fallback; }
}

function listRecords(db, query = {}) {
  const where = [];
  const args = [];

  const q = String(query.q || '').trim();
  if (q) {
    const like = `%${q}%`;
    where.push('(r.full_name LIKE ? OR r.passport_number LIKE ? OR r.vessel_name LIKE ? OR r.nationality LIKE ? OR d.original_filename LIKE ?)');
    args.push(like, like, like, like, like);
  }

  const passport = String(query.passport || '').trim();
  if (passport) {
    where.push('r.passport_number LIKE ?');
    args.push(`%${passport}%`);
  }

  const vessel = String(query.vessel || '').trim();
  if (vessel) {
    where.push('r.vessel_name = ?');
    args.push(vessel);
  }

  const country = String(query.country || '').trim();
  if (country) {
    where.push('LOWER(r.nationality) = LOWER(?)');
    args.push(country);
  }

  if (String(query.missing || '') === '1') {
    where.push("(TRIM(r.passport_number) = '' OR TRIM(r.date_of_birth) = '' OR TRIM(r.nationality) = '' OR TRIM(r.vessel_name) = '' OR TRIM(r.arrival_date) = '' OR TRIM(r.embarkation_date) = '')");
  }

  const status = String(query.status || '').trim().toUpperCase();
  if (status) {
    const statuses = status.split(',').map((s) => s.trim()).filter(Boolean);
    if (statuses.length) {
      where.push(`r.review_status IN (${statuses.map(() => '?').join(',')})`);
      args.push(...statuses);
    }
  }

  const ocrStatus = String(query.ocr_status || '').trim().toUpperCase();
  if (ocrStatus) {
    where.push('r.ocr_status = ?');
    args.push(ocrStatus);
  }

  if (query.arrival_from) { where.push('r.arrival_date >= ?'); args.push(String(query.arrival_from).trim()); }
  if (query.arrival_to) { where.push('r.arrival_date <= ?'); args.push(String(query.arrival_to).trim()); }
  if (query.embark_from) { where.push('r.embarkation_date >= ?'); args.push(String(query.embark_from).trim()); }
  if (query.embark_to) { where.push('r.embarkation_date <= ?'); args.push(String(query.embark_to).trim()); }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sortCol = SORT_COLUMNS[query.sort_by] || 'r.embarkation_date';
  const sortDir = String(query.sort_dir || 'asc').toLowerCase() === 'desc' ? 'DESC' : 'ASC';

  const page = Math.max(1, Number.parseInt(query.page || '1', 10) || 1);
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.page_size || '10', 10) || 10));

  const totalRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM crew_records r JOIN documents d ON d.id = r.document_id ${whereSql}`)
    .get(...args);
  const total = Number(totalRow.cnt || 0);

  const offset = (page - 1) * pageSize;
  const rows = db
    .prepare(
      `SELECT r.id, r.document_id, r.full_name, r.position, r.nationality,
              r.date_of_birth, r.passport_number, r.passport_expiration_date,
              r.cruise_line, r.vessel_name, r.arrival_date, r.embarkation_date,
              r.hotel_name, r.reason_for_stay, r.ocr_status, r.review_status,
              r.confidence_score, r.handwritten_json, r.is_demo, r.updated_at,
              d.original_filename, d.mime_type, d.file_size, d.created_at AS uploaded_at
       FROM crew_records r
       JOIN documents d ON d.id = r.document_id
       ${whereSql}
       ORDER BY ${sortCol} ${sortDir}, r.id DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, pageSize, offset);

  const items = rows.map((row) => {
    const hw = safeJson(row.handwritten_json, {});
    const item = { ...row, has_handwritten: Boolean(hw && typeof hw === 'object' && Object.keys(hw).length > 0) };
    delete item.handwritten_json;
    return item;
  });

  const summary = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN review_status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END) AS needs_review,
         SUM(CASE WHEN review_status = 'VERIFIED' THEN 1 ELSE 0 END) AS verified,
         SUM(CASE WHEN review_status = 'APPROVED' THEN 1 ELSE 0 END) AS approved,
         SUM(CASE WHEN review_status IN ('UPLOADED', 'PROCESSING') THEN 1 ELSE 0 END) AS processing,
         SUM(CASE WHEN review_status = 'FAILED' THEN 1 ELSE 0 END) AS failed
       FROM crew_records`
    )
    .get();

  return {
    items,
    total,
    page,
    page_size: pageSize,
    summary: {
      total: Number(summary.total || 0),
      needs_review: Number(summary.needs_review || 0),
      verified: Number(summary.verified || 0),
      approved: Number(summary.approved || 0),
      processing: Number(summary.processing || 0),
      failed: Number(summary.failed || 0),
    },
  };
}

function getRecordDetail(db, recordId) {
  const row = db
    .prepare(
      `SELECT r.*, d.original_filename, d.mime_type, d.file_size, d.page_count,
              d.processing_status, d.processing_error, d.sha256_hash, d.created_at AS uploaded_at,
              u_ver.full_name AS verified_by_name,
              u_app.full_name AS approved_by_name,
              u_rej.full_name AS rejected_by_name
       FROM crew_records r
       JOIN documents d ON d.id = r.document_id
       LEFT JOIN users u_ver ON u_ver.id = r.verified_by_user_id
       LEFT JOIN users u_app ON u_app.id = r.approved_by_user_id
       LEFT JOIN users u_rej ON u_rej.id = r.rejected_by_user_id
       WHERE r.id = ?`
    )
    .get(Number(recordId));
  if (!row) return null;

  const originalOcr = safeJson(row.original_ocr_values_json, {});
  const fieldMeta = safeJson(row.field_meta_json, {});
  const handwritten = safeJson(row.handwritten_json, {});

  const record = { ...row };
  delete record.original_ocr_values_json;
  delete record.field_meta_json;
  delete record.handwritten_json;

  const flights = db
    .prepare(
      `SELECT id, flight_number, travel_date, origin, destination, depart_time, arrive_time, source, sort_order
       FROM flight_details WHERE crew_record_id = ? ORDER BY sort_order ASC, id ASC`
    )
    .all(Number(recordId));

  const extraction = db
    .prepare(
      `SELECT id, provider, layout_id, api_status, processing_time_ms, error_message, raw_response_json, is_demo, created_at
       FROM extraction_results WHERE document_id = ? ORDER BY id DESC LIMIT 1`
    )
    .get(Number(record.document_id)) || null;

  const reviewHistory = db
    .prepare(
      `SELECT id, reviewer_name, action, previous_status, new_status, comments, created_at
       FROM review_history WHERE crew_record_id = ? ORDER BY created_at DESC, id DESC`
    )
    .all(Number(recordId));

  const auditLogs = getRecordAudit(db, Number(recordId), Number(record.document_id));
  const validation = validateRecord({ ...record, handwritten }, flights, fieldMeta);

  return {
    record: {
      ...record,
      enclosed_passport_copy: Boolean(record.enclosed_passport_copy),
      enclosed_travel_itinerary: Boolean(record.enclosed_travel_itinerary),
      enclosed_hotel_reservation: Boolean(record.enclosed_hotel_reservation),
      original_ocr_values: originalOcr,
      field_meta: fieldMeta,
      handwritten,
    },
    flights,
    validation,
    extraction,
    review_history: reviewHistory,
    audit_logs: auditLogs,
  };
}

function updateRecordDraft(db, recordId, payload, user) {
  const existing = db.prepare('SELECT * FROM crew_records WHERE id = ?').get(Number(recordId));
  if (!existing) {
    const err = new Error('Record not found.');
    err.status = 404;
    throw err;
  }
  if (existing.review_status === 'APPROVED') {
    const err = new Error('Approved records are locked. Reopen the record before making edits.');
    err.status = 403;
    throw err;
  }

  const originalOcr = safeJson(existing.original_ocr_values_json, {});
  const fieldMeta = safeJson(existing.field_meta_json, {});
  const updates = {};
  let changedCount = 0;

  for (const field of EDITABLE_FIELDS) {
    if (!(field in payload)) continue;
    const newVal = String(payload[field] ?? '').trim();
    const oldVal = String(existing[field] || '').trim();
    if (newVal !== oldVal) {
      updates[field] = newVal;
      changedCount += 1;
      const origVal = String(originalOcr[field] || '');
      if (field !== 'enclosed_notes') {
        let status = 'corrected';
        if (!newVal) status = 'missing';
        else if (!origVal) status = 'manually_entered';
        else if (newVal === origVal) status = 'extracted';
        fieldMeta[field] = {
          status,
          original_value: origVal,
          updated_by: user.full_name,
          updated_at: utcNow(),
        };
      }
      logAudit(db, 'crew_record', recordId, 'FIELD_MODIFIED', user, {
        fieldName: field,
        previousValue: oldVal,
        newValue: newVal,
      });
    }
  }

  for (const flag of ['enclosed_passport_copy', 'enclosed_travel_itinerary', 'enclosed_hotel_reservation']) {
    if (flag in payload) {
      const nextBool = payload[flag] ? 1 : 0;
      if (nextBool !== Number(existing[flag])) {
        updates[flag] = nextBool;
        changedCount += 1;
        logAudit(db, 'crew_record', recordId, 'ENCLOSED_DOC_TOGGLED', user, {
          fieldName: flag,
          previousValue: Boolean(existing[flag]),
          newValue: Boolean(nextBool),
        });
      }
    }
  }

  if ('vessel_name' in updates) {
    updates.vessel_id = ensureVessel(db, updates.vessel_name, updates.cruise_line ?? existing.cruise_line);
  }

  const now = utcNow();
  updates.field_meta_json = JSON.stringify(fieldMeta);
  updates.updated_at = now;

  const keys = Object.keys(updates);
  db.prepare(`UPDATE crew_records SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(
    ...keys.map((k) => updates[k]),
    Number(recordId)
  );

  if (Array.isArray(payload.flights)) {
    const oldFlights = db
      .prepare('SELECT id FROM flight_details WHERE crew_record_id = ?')
      .all(Number(recordId));
    db.prepare('DELETE FROM flight_details WHERE crew_record_id = ?').run(Number(recordId));
    const ins = db.prepare(
      `INSERT INTO flight_details (
         crew_record_id, flight_number, travel_date, origin, destination,
         depart_time, arrive_time, source, sort_order, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const kept = [];
    payload.flights.forEach((leg, idx) => {
      if (!leg || typeof leg !== 'object') return;
      const fn = String(leg.flight_number || '').trim();
      const td = String(leg.travel_date || '').trim();
      const ori = String(leg.origin || '').trim().toUpperCase();
      const dst = String(leg.destination || '').trim().toUpperCase();
      const dep = String(leg.depart_time || '').trim();
      const arr = String(leg.arrive_time || '').trim();
      const src = ['extracted', 'corrected', 'manual'].includes(leg.source) ? leg.source : 'manual';
      if (!fn && !td && !ori && !dst && !dep && !arr) return;
      ins.run(Number(recordId), fn, td, ori, dst, dep, arr, src, idx, now, now);
      kept.push(`${fn} ${ori}->${dst}`.trim());
    });
    if (oldFlights.length !== kept.length || changedCount === 0) {
      logAudit(db, 'crew_record', recordId, 'FLIGHTS_UPDATED', user, {
        previousValue: `${oldFlights.length} leg(s)`,
        newValue: `${kept.length} leg(s)`,
      });
    }
  }

  return getRecordDetail(db, recordId);
}

module.exports = {
  listRecords,
  getRecordDetail,
  updateRecordDraft,
};

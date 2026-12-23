'use strict';

const { utcNow } = require('./db');
const { hasRole } = require('./auth');
const { addReviewHistory, logAudit } = require('./audit');
const { createNotification } = require('./notifications');
const { getRecordDetail } = require('./records');

function loadOrThrow(db, recordId) {
  const detail = getRecordDetail(db, recordId);
  if (!detail) {
    const err = new Error('Record not found.');
    err.status = 404;
    throw err;
  }
  return detail;
}

function verifyRecord(db, recordId, user, comments = '') {
  const detail = loadOrThrow(db, recordId);
  const prev = detail.record.review_status;
  if (prev === 'APPROVED') {
    const err = new Error('Approved record cannot be re-verified without reopening.');
    err.status = 403;
    throw err;
  }

  const meta = { ...detail.record.field_meta };
  for (const [k, st] of Object.entries(detail.validation.field_statuses)) {
    if (!['missing', 'not_extracted', 'needs_correction'].includes(st)) {
      meta[k] = { ...(meta[k] || {}), status: 'verified' };
    }
  }

  const now = utcNow();
  db.prepare(
    `UPDATE crew_records
     SET review_status = 'VERIFIED', field_meta_json = ?,
         verified_by_user_id = ?, verified_at = ?, updated_at = ?
     WHERE id = ?`
  ).run(JSON.stringify(meta), user.id, now, now, Number(recordId));

  addReviewHistory(db, recordId, user, 'VERIFIED', prev, 'VERIFIED', comments);
  logAudit(db, 'crew_record', recordId, 'RECORD_VERIFIED', user, {
    previousValue: prev,
    newValue: 'VERIFIED',
    comments,
  });
  createNotification(db, {
    type: 'RECORD_VERIFIED',
    message: `Crew record verified: ${detail.record.full_name || detail.record.original_filename}`,
    entityType: 'crew_record',
    entityId: Number(recordId),
    recordId: Number(recordId),
  });
  return getRecordDetail(db, recordId);
}

function approveRecord(db, recordId, user, comments = '', { override = false, overrideReason = '' } = {}) {
  const detail = loadOrThrow(db, recordId);
  const prev = detail.record.review_status;
  if (prev === 'APPROVED') return detail;

  let overrideUsed = 0;
  let appliedReason = null;

  if (!detail.validation.valid_for_approval) {
    if (!override) {
      const msgs = detail.validation.issues.filter((i) => i.severity === 'error').map((i) => i.message).join('; ');
      const err = new Error(`Cannot approve incomplete record: ${msgs}`);
      err.status = 400;
      throw err;
    }
    if (!hasRole(user, ['admin', 'reviewer'])) {
      const err = new Error('Only a Reviewer or Administrator may override mandatory validation errors.');
      err.status = 403;
      throw err;
    }
    if (!String(overrideReason || '').trim()) {
      const err = new Error('An override reason is required to approve an incomplete record.');
      err.status = 400;
      throw err;
    }
    overrideUsed = 1;
    appliedReason = String(overrideReason).trim();
  }

  const now = utcNow();
  db.prepare(
    `UPDATE crew_records
     SET review_status = 'APPROVED', approved_by_user_id = ?, approved_at = ?,
         override_used = ?, override_reason = ?, updated_at = ?
     WHERE id = ?`
  ).run(user.id, now, overrideUsed, appliedReason, now, Number(recordId));

  const note = overrideUsed ? `[OVERRIDE: ${appliedReason}] ${comments || ''}`.trim() : (comments || '');
  const action = overrideUsed ? 'RECORD_APPROVED_OVERRIDE' : 'RECORD_APPROVED';
  addReviewHistory(db, recordId, user, overrideUsed ? 'APPROVED_OVERRIDE' : 'APPROVED', prev, 'APPROVED', note);
  logAudit(db, 'crew_record', recordId, action, user, {
    previousValue: prev,
    newValue: 'APPROVED',
    comments: note,
  });
  createNotification(db, {
    type: 'RECORD_APPROVED',
    message: `Crew record approved: ${detail.record.full_name || detail.record.original_filename}`,
    entityType: 'crew_record',
    entityId: Number(recordId),
    recordId: Number(recordId),
  });
  return getRecordDetail(db, recordId);
}

function rejectRecord(db, recordId, user, comments = '') {
  const detail = loadOrThrow(db, recordId);
  const reason = String(comments || '').trim();
  if (!reason) {
    const err = new Error('Please provide a rejection reason.');
    err.status = 400;
    throw err;
  }
  const prev = detail.record.review_status;
  const now = utcNow();
  db.prepare(
    `UPDATE crew_records
     SET review_status = 'REJECTED', rejected_by_user_id = ?, rejected_at = ?,
         rejection_reason = ?, updated_at = ?
     WHERE id = ?`
  ).run(user.id, now, reason, now, Number(recordId));

  addReviewHistory(db, recordId, user, 'REJECTED', prev, 'REJECTED', reason);
  logAudit(db, 'crew_record', recordId, 'RECORD_REJECTED', user, {
    previousValue: prev,
    newValue: 'REJECTED',
    comments: reason,
  });
  createNotification(db, {
    type: 'RECORD_REJECTED',
    message: `Crew record rejected: ${detail.record.full_name || detail.record.original_filename}`,
    entityType: 'crew_record',
    entityId: Number(recordId),
    recordId: Number(recordId),
  });
  return getRecordDetail(db, recordId);
}

function reopenRecord(db, recordId, user, comments = '') {
  if (!hasRole(user, ['admin', 'reviewer'])) {
    const err = new Error('Only a Reviewer or Administrator may reopen a finalized record.');
    err.status = 403;
    throw err;
  }
  const detail = loadOrThrow(db, recordId);
  const prev = detail.record.review_status;
  if (!['APPROVED', 'REJECTED', 'VERIFIED'].includes(prev)) return detail;

  const now = utcNow();
  db.prepare("UPDATE crew_records SET review_status = 'NEEDS_REVIEW', updated_at = ? WHERE id = ?").run(
    now,
    Number(recordId)
  );
  addReviewHistory(db, recordId, user, 'REOPENED', prev, 'NEEDS_REVIEW', comments);
  logAudit(db, 'crew_record', recordId, 'RECORD_REOPENED', user, {
    previousValue: prev,
    newValue: 'NEEDS_REVIEW',
    comments,
  });
  return getRecordDetail(db, recordId);
}

function addComment(db, recordId, user, comment = '') {
  const text = String(comment || '').trim();
  if (!text) {
    const err = new Error('Comment cannot be empty.');
    err.status = 400;
    throw err;
  }
  const detail = loadOrThrow(db, recordId);
  const st = detail.record.review_status;
  addReviewHistory(db, recordId, user, 'COMMENT', st, st, text);
  logAudit(db, 'crew_record', recordId, 'COMMENT_ADDED', user, { comments: text });
  return getRecordDetail(db, recordId);
}

module.exports = {
  verifyRecord,
  approveRecord,
  rejectRecord,
  reopenRecord,
  addComment,
};

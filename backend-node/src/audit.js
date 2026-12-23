'use strict';

const { utcNow } = require('./db');

const SENSITIVE_FIELDS = new Set(['passport_number', 'date_of_birth', 'passport_expiration_date']);

function maskForAudit(fieldName, value) {
  if (value === null || value === undefined) return null;
  const text = String(value);
  if (!text) return '';
  if (SENSITIVE_FIELDS.has(fieldName) && text.length > 4) {
    return `${text.slice(0, 2)}${'•'.repeat(text.length - 4)}${text.slice(-2)}`;
  }
  return text.slice(0, 500);
}

function logAudit(db, entityType, entityId, action, actor, opts = {}) {
  const { fieldName = null, previousValue = null, newValue = null, comments = '' } = opts;
  db.prepare(
    `INSERT INTO audit_logs (
       entity_type, entity_id, action, actor_user_id, actor_name,
       field_name, previous_value, new_value, comments, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    entityType,
    Number(entityId),
    action,
    actor ? actor.id : null,
    actor ? actor.full_name : 'System',
    fieldName,
    maskForAudit(fieldName, previousValue),
    maskForAudit(fieldName, newValue),
    String(comments || '').slice(0, 1000),
    utcNow()
  );
}

function addReviewHistory(db, crewRecordId, reviewer, action, previousStatus, newStatus, comments = '') {
  db.prepare(
    `INSERT INTO review_history (
       crew_record_id, reviewer_user_id, reviewer_name, action,
       previous_status, new_status, comments, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Number(crewRecordId),
    reviewer ? reviewer.id : null,
    reviewer ? reviewer.full_name : 'System',
    action,
    previousStatus,
    newStatus,
    String(comments || '').slice(0, 1000),
    utcNow()
  );
}

function getRecordAudit(db, crewRecordId, documentId) {
  return db
    .prepare(
      `SELECT id, entity_type, entity_id, action, actor_user_id, actor_name,
              field_name, previous_value, new_value, comments, created_at
       FROM audit_logs
       WHERE (entity_type = 'crew_record' AND entity_id = ?)
          OR (entity_type = 'document' AND entity_id = ?)
       ORDER BY created_at DESC, id DESC`
    )
    .all(Number(crewRecordId), Number(documentId));
}

module.exports = {
  logAudit,
  addReviewHistory,
  getRecordAudit,
};

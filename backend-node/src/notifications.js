'use strict';

const { utcNow } = require('./db');

function createNotification(db, { type, message, entityType = 'crew_record', entityId = null, recordId = null }) {
  db.prepare(
    `INSERT INTO notifications (type, message, entity_type, entity_id, record_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  ).run(String(type), String(message).slice(0, 500), entityType, entityId, recordId, utcNow());
}

function ensureInitialNotificationsFromAudit(db) {
  const existing = Number(db.prepare('SELECT COUNT(*) AS cnt FROM notifications').get().cnt || 0);
  if (existing > 0) return;

  // Derive real initial notifications strictly from existing operational audit_logs (never fake alerts)
  const rows = db
    .prepare(
      `SELECT a.id, a.entity_type, a.entity_id, a.action, a.comments, a.new_value, a.created_at,
              r.id AS resolved_record_id, r.full_name, d.original_filename
       FROM audit_logs a
       LEFT JOIN crew_records r ON (a.entity_type = 'crew_record' AND r.id = a.entity_id)
                                OR (a.entity_type = 'document' AND r.document_id = a.entity_id)
       LEFT JOIN documents d ON (a.entity_type = 'document' AND d.id = a.entity_id)
                             OR (a.entity_type = 'crew_record' AND d.id = r.document_id)
       WHERE a.action IN ('DOCUMENT_UPLOADED', 'OCR_COMPLETED', 'OCR_FAILED', 'RECORD_VERIFIED', 'RECORD_APPROVED', 'RECORD_REJECTED')
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT 15`
    )
    .all();

  const ins = db.prepare(
    `INSERT INTO notifications (type, message, entity_type, entity_id, record_id, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`
  );

  for (const row of rows.reverse()) {
    const label = row.full_name || row.original_filename || row.new_value || `Record #${row.entity_id}`;
    const map = {
      DOCUMENT_UPLOADED: `New Letter of Guarantee uploaded: ${label}`,
      OCR_COMPLETED: `OCR extraction completed: ${label}`,
      OCR_FAILED: `OCR extraction failed: ${label}`,
      RECORD_VERIFIED: `Crew record verified: ${label}`,
      RECORD_APPROVED: `Crew record approved: ${label}`,
      RECORD_REJECTED: `Crew record rejected: ${label}`,
    };
    const msg = map[row.action] || `${row.action}: ${label}`;
    // Mark historical seed/demo items as read so only latest actionable items remain unread
    const isOld = row.created_at < '2026-01-01';
    ins.run(row.action, msg, row.entity_type, row.entity_id, row.resolved_record_id || null, row.created_at);
    if (isOld) {
      db.prepare('UPDATE notifications SET is_read = 1 WHERE id = last_insert_rowid()').run();
    }
  }
}

function getNotifications(db, limit = 25) {
  ensureInitialNotificationsFromAudit(db);
  const items = db
    .prepare(
      `SELECT id, type, message, entity_type, entity_id, record_id, is_read, created_at
       FROM notifications
       ORDER BY is_read ASC, created_at DESC, id DESC
       LIMIT ?`
    )
    .all(Math.min(Number(limit) || 25, 100))
    .map((r) => ({ ...r, is_read: Boolean(r.is_read) }));

  const unreadCount = Number(db.prepare('SELECT COUNT(*) AS cnt FROM notifications WHERE is_read = 0').get().cnt || 0);
  return { items, unread_count: unreadCount };
}

function markNotificationRead(db, notificationId) {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(Number(notificationId));
  return getNotifications(db);
}

function markAllNotificationsRead(db) {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE is_read = 0').run();
  return getNotifications(db);
}

module.exports = {
  createNotification,
  getNotifications,
  markNotificationRead,
  markAllNotificationsRead,
};

'use strict';

const MANDATORY_FIELDS = [
  ['full_name', 'Full Name'],
  ['position', 'Position'],
  ['nationality', 'Nationality'],
  ['date_of_birth', 'Date of Birth'],
  ['passport_number', 'Passport Number'],
  ['passport_expiration_date', 'Passport Expiration Date'],
  ['vessel_name', 'Vessel Name'],
  ['arrival_date', 'Arrival Date'],
  ['embarkation_date', 'Joining / Embarkation Date'],
];

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

function parseFlexibleDate(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const dt = new Date(`${text}T00:00:00Z`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const normalized = text.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  // Support DD-MM-YYYY or DD/MM/YYYY
  const dmy = normalized.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const dt = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const parsed = Date.parse(normalized);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed);
  }
  return null;
}

function validateRecord(record, flights = [], fieldMeta = {}) {
  const issues = [];
  const fieldStatuses = {};

  function statusFor(field, val) {
    if (!val.trim()) return 'missing';
    const src = fieldMeta[field] && fieldMeta[field].status;
    if (['verified', 'manually_entered', 'corrected', 'extracted'].includes(src)) {
      return src;
    }
    return 'extracted';
  }

  for (const [field, label] of MANDATORY_FIELDS) {
    const val = String(record[field] || '').trim();
    if (!val) {
      issues.push({
        field,
        severity: 'error',
        code: 'REQUIRED_MISSING',
        message: `${label} is required.`,
      });
      fieldStatuses[field] = 'missing';
    } else {
      fieldStatuses[field] = statusFor(field, val);
    }
  }

  const parsedDates = {};
  for (const [df, label] of [
    ['date_of_birth', 'Date of Birth'],
    ['passport_expiration_date', 'Passport Expiration Date'],
    ['arrival_date', 'Arrival Date'],
    ['embarkation_date', 'Joining / Embarkation Date'],
  ]) {
    const val = String(record[df] || '').trim();
    if (val) {
      const dt = parseFlexibleDate(val);
      if (!dt) {
        issues.push({
          field: df,
          severity: 'error',
          code: 'INVALID_DATE',
          message: `${label} has an unrecognized date format (use YYYY-MM-DD or DD Mon YYYY).`,
        });
        fieldStatuses[df] = 'needs_correction';
      } else {
        parsedDates[df] = dt;
      }
    }
  }

  if (parsedDates.passport_expiration_date && parsedDates.embarkation_date) {
    if (parsedDates.passport_expiration_date < parsedDates.embarkation_date) {
      issues.push({
        field: 'passport_expiration_date',
        severity: 'error',
        code: 'PASSPORT_EXPIRED',
        message: 'Passport expires before the embarkation date.',
      });
      fieldStatuses.passport_expiration_date = 'needs_correction';
    }
  }

  if (parsedDates.arrival_date && parsedDates.embarkation_date) {
    if (parsedDates.arrival_date.getTime() > parsedDates.embarkation_date.getTime()) {
      issues.push({
        field: 'arrival_date',
        severity: 'warning',
        code: 'ARRIVAL_AFTER_EMBARK',
        message: 'Arrival date is after the embarkation date.',
      });
    }
  }

  const issuerEmail = String(record.issuer_email || '').trim();
  if (issuerEmail) {
    if (!EMAIL_RE.test(issuerEmail)) {
      issues.push({
        field: 'issuer_email',
        severity: 'error',
        code: 'INVALID_EMAIL',
        message: 'Issuer Email format is invalid.',
      });
      fieldStatuses.issuer_email = 'needs_correction';
    } else {
      fieldStatuses.issuer_email = statusFor('issuer_email', issuerEmail);
    }
  } else {
    fieldStatuses.issuer_email = 'not_extracted';
  }

  for (const opt of [
    'cruise_line',
    'hotel_name',
    'reason_for_stay',
    'transportation_provider',
    'issuer_address',
    'issuer_phone',
  ]) {
    const val = String(record[opt] || '').trim();
    fieldStatuses[opt] = val ? statusFor(opt, val) : 'not_extracted';
  }

  if (!flights.length) {
    issues.push({
      field: 'flights',
      severity: 'warning',
      code: 'NO_FLIGHTS',
      message: 'No flight legs recorded.',
    });
  } else {
    flights.forEach((leg, idx) => {
      const missingCols = [
        ['flight_number', 'Flight #'],
        ['travel_date', 'Date'],
        ['origin', 'From'],
        ['destination', 'To'],
        ['depart_time', 'Depart'],
        ['arrive_time', 'Arrive'],
      ]
        .filter(([k]) => !String(leg[k] || '').trim())
        .map(([, label]) => label);
      if (missingCols.length) {
        issues.push({
          field: `flights.${idx}`,
          severity: 'warning',
          code: 'INCOMPLETE_FLIGHT',
          message: `Flight leg ${idx + 1} is missing: ${missingCols.join(', ')}.`,
        });
      }
    });
  }

  const hw = record.handwritten;
  const hasHandwritten = Boolean(hw && typeof hw === 'object' && !Array.isArray(hw) && Object.keys(hw).length > 0);
  if (hasHandwritten) {
    issues.push({
      field: 'handwritten',
      severity: 'warning',
      code: 'HANDWRITTEN_DETECTED',
      message: 'Handwritten content detected — manual verification recommended.',
    });
  }

  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');

  return {
    valid_for_approval: errors.length === 0,
    error_count: errors.length,
    warning_count: warnings.length,
    issues,
    field_statuses: fieldStatuses,
    has_handwritten: hasHandwritten,
  };
}

module.exports = {
  MANDATORY_FIELDS,
  validateRecord,
  parseFlexibleDate,
};

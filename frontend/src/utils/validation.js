// Client-side validation mirroring backend Smart Validation Engine

const MANDATORY = [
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

function parseLooseDate(str) {
  const s = (str || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const d = new Date(`${s}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const normalized = s.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const dmy = normalized.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const d = new Date(Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1])));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function validateClientSide(record, flights = []) {
  const errors = {};
  const warnings = [];

  for (const [field, label] of MANDATORY) {
    if (!String(record[field] || '').trim()) {
      errors[field] = `${label} is required.`;
    }
  }

  for (const [field, label] of [
    ['date_of_birth', 'Date of Birth'],
    ['passport_expiration_date', 'Passport Expiration Date'],
    ['arrival_date', 'Arrival Date'],
    ['embarkation_date', 'Joining / Embarkation Date'],
  ]) {
    const v = String(record[field] || '').trim();
    if (v && !parseLooseDate(v)) {
      errors[field] = `${label} has an unrecognized date format (use YYYY-MM-DD or DD Mon YYYY).`;
    }
  }

  const exp = parseLooseDate(record.passport_expiration_date);
  const emb = parseLooseDate(record.embarkation_date);
  if (exp && emb && exp < emb) {
    errors.passport_expiration_date = 'Passport expires before the embarkation date.';
  }

  const email = String(record.issuer_email || '').trim();
  if (email && !EMAIL_RE.test(email)) {
    errors.issuer_email = 'Issuer Email format is invalid.';
  }

  flights.forEach((f, idx) => {
    const missing = ['flight_number', 'travel_date', 'origin', 'destination', 'depart_time', 'arrive_time']
      .filter((k) => !String(f[k] || '').trim());
    if (missing.length) warnings.push(`Flight leg ${idx + 1} is incomplete.`);
  });

  return { errors, warnings, isValid: Object.keys(errors).length === 0 };
}

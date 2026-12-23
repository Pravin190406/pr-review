export function formatBytes(bytes) {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function initials(name) {
  return String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0].toUpperCase())
    .join('');
}

export function statusLabel(code) {
  const map = {
    UPLOADED: 'Uploaded',
    WAITING_FOR_EXTRACTION: 'Waiting for extraction',
    AUTHENTICATING: 'Authenticating',
    EXTRACTING: 'Extracting',
    PROCESSING: 'Processing',
    EXTRACTED: 'Extracted',
    EXTRACTION_COMPLETED: 'Extraction completed',
    NEEDS_REVIEW: 'Needs Review',
    VERIFIED: 'Verified',
    APPROVED: 'Approved',
    REJECTED: 'Rejected',
    FAILED: 'Failed',
  };
  return map[code] || code || '—';
}

export function statusBadgeClass(code) {
  const clsMap = {
    APPROVED: 'badge-green',
    VERIFIED: 'badge-green',
    EXTRACTION_COMPLETED: 'badge-green',
    EXTRACTED: 'badge-blue',
    NEEDS_REVIEW: 'badge-amber',
    WAITING_FOR_EXTRACTION: 'badge-blue',
    AUTHENTICATING: 'badge-blue',
    EXTRACTING: 'badge-blue',
    PROCESSING: 'badge-blue',
    UPLOADED: 'badge-slate',
    REJECTED: 'badge-red',
    FAILED: 'badge-red',
  };
  return clsMap[code] || 'badge-slate';
}

export async function withMinSkeleton(promise, ms = 360) {
  const start = Date.now();
  try {
    const result = await promise;
    const elapsed = Date.now() - start;
    if (elapsed < ms) {
      await new Promise((r) => setTimeout(r, ms - elapsed));
    }
    return result;
  } catch (err) {
    const elapsed = Date.now() - start;
    if (elapsed < ms) {
      await new Promise((r) => setTimeout(r, ms - elapsed));
    }
    throw err;
  }
}

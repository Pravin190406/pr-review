'use strict';

/**
 * Controlled, non-destructive upload script: local storage/documents -> Cloudflare R2 private bucket.
 *
 * Usage:
 *   R2_ACCOUNT_ID=... R2_ACCESS_KEY_ID=... R2_SECRET_ACCESS_KEY=... R2_BUCKET_NAME=delisle-port-documents node scripts/migrate-documents-to-r2.js
 *
 * Never deletes local files!
 */

const fs = require('node:fs');
const path = require('node:path');
const { STORAGE_DIR, MIME_BY_EXTENSION } = require('../src/config');
const { isR2Configured, uploadDocument } = require('../src/storageService');

async function main() {
  if (!isR2Configured()) {
    console.error('ERROR: Set R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, and R2_BUCKET_NAME first.');
    process.exit(1);
  }
  if (!fs.existsSync(STORAGE_DIR)) {
    console.error(`ERROR: Local storage folder not found: ${STORAGE_DIR}`);
    process.exit(1);
  }
  const files = fs.readdirSync(STORAGE_DIR).filter((f) => f !== '.gitkeep');
  console.log(`Uploading ${files.length} file(s) from ${STORAGE_DIR} to Cloudflare R2...`);
  for (const name of files) {
    const full = path.join(STORAGE_DIR, name);
    if (!fs.statSync(full).isFile()) continue;
    const ext = path.extname(name).toLowerCase();
    const mime = MIME_BY_EXTENSION[ext] || 'application/octet-stream';
    const buf = fs.readFileSync(full);
    await uploadDocument(name, buf, mime);
    console.log(`  [UPLOADED] ${name} (${buf.length} bytes, ${mime})`);
  }
  console.log('R2 upload complete. Local originals preserved.');
}

main().catch((err) => {
  console.error('R2 upload failed:', err.message);
  process.exit(1);
});

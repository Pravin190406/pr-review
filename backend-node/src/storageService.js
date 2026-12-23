'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { STORAGE_DIR } = require('./config');

const R2_CONFIG = {
  accountId: process.env.R2_ACCOUNT_ID || '',
  accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
  secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
  bucket: process.env.R2_BUCKET_NAME || '',
};

function isR2Configured() {
  return Boolean(R2_CONFIG.accountId && R2_CONFIG.accessKeyId && R2_CONFIG.secretAccessKey && R2_CONFIG.bucket);
}

let _s3 = null;
function getS3Client() {
  if (_s3) return _s3;
  const { S3Client } = require('@aws-sdk/client-s3');
  _s3 = new S3Client({
    region: 'auto',
    endpoint: `https://${R2_CONFIG.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: R2_CONFIG.accessKeyId,
      secretAccessKey: R2_CONFIG.secretAccessKey,
    },
  });
  return _s3;
}

function getStorageMode() {
  return isR2Configured() ? 'r2' : 'local';
}

async function uploadDocument(objectKey, buffer, contentType = 'application/octet-stream') {
  if (isR2Configured()) {
    const { PutObjectCommand } = require('@aws-sdk/client-s3');
    await getS3Client().send(
      new PutObjectCommand({
        Bucket: R2_CONFIG.bucket,
        Key: objectKey,
        Body: buffer,
        ContentType: contentType,
      })
    );
    return { storage: 'r2', key: objectKey };
  }
  const target = path.resolve(STORAGE_DIR, objectKey);
  if (!target.startsWith(path.resolve(STORAGE_DIR))) {
    throw new Error('Invalid storage key.');
  }
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
  fs.writeFileSync(target, buffer);
  return { storage: 'local', key: objectKey };
}

async function getDocument(objectKey) {
  if (isR2Configured()) {
    const { GetObjectCommand } = require('@aws-sdk/client-s3');
    const resp = await getS3Client().send(
      new GetObjectCommand({ Bucket: R2_CONFIG.bucket, Key: objectKey })
    );
    const chunks = [];
    for await (const chunk of resp.Body) chunks.push(chunk);
    const buffer = Buffer.concat(chunks);
    return {
      storage: 'r2',
      buffer,
      contentType: resp.ContentType || 'application/octet-stream',
      contentLength: buffer.length,
    };
  }
  const resolved = path.resolve(STORAGE_DIR, objectKey);
  if (!resolved.startsWith(path.resolve(STORAGE_DIR)) || !fs.existsSync(resolved)) {
    return null;
  }
  const buffer = fs.readFileSync(resolved);
  return { storage: 'local', buffer, contentType: null, contentLength: buffer.length };
}

async function deleteDocument(objectKey) {
  if (isR2Configured()) {
    const { DeleteObjectCommand } = require('@aws-sdk/client-s3');
    await getS3Client().send(
      new DeleteObjectCommand({ Bucket: R2_CONFIG.bucket, Key: objectKey })
    );
    return true;
  }
  const resolved = path.resolve(STORAGE_DIR, objectKey);
  if (resolved.startsWith(path.resolve(STORAGE_DIR)) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
    return true;
  }
  return false;
}

async function generateSignedUrl(objectKey, expiresInSeconds = 300) {
  if (!isR2Configured()) {
    throw new Error('Signed URLs require Cloudflare R2 configuration (R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME).');
  }
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const cmd = new GetObjectCommand({ Bucket: R2_CONFIG.bucket, Key: objectKey });
  return getSignedUrl(getS3Client(), cmd, { expiresIn: expiresInSeconds });
}

module.exports = {
  isR2Configured,
  getStorageMode,
  uploadDocument,
  getDocument,
  deleteDocument,
  generateSignedUrl,
};

const path = require('path');
require('dotenv').config();

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function normalizePrefix(value) {
  return String(value || 'kompress')
    .trim()
    .replace(/^\/+|\/+$/g, '');
}

function cleanEnv(value) {
  return String(value || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
}

function normalizeR2Endpoint(rawEndpoint, accountId) {
  const cleaned = cleanEnv(rawEndpoint);
  if (!cleaned) {
    return accountId ? `https://${accountId}.r2.cloudflarestorage.com` : '';
  }
  try {
    const parsed = new URL(cleaned);
    // R2 S3 endpoint harus berupa origin saja (tanpa /<nama-bucket> di belakangnya)
    return parsed.origin;
  } catch {
    return cleaned.replace(/\/+$/, '');
  }
}

const r2AccountId = cleanEnv(process.env.R2_ACCOUNT_ID);
const r2Endpoint = normalizeR2Endpoint(process.env.R2_ENDPOINT, r2AccountId);
const r2AccessKeyId = cleanEnv(process.env.R2_ACCESS_KEY_ID);
const r2SecretAccessKey = cleanEnv(process.env.R2_SECRET_ACCESS_KEY);
const r2BucketName = cleanEnv(process.env.R2_BUCKET_NAME);

const r2Configured = Boolean(
  r2Endpoint && r2AccessKeyId && r2SecretAccessKey && r2BucketName
);

const requestedDriver = (process.env.STORAGE_DRIVER || 'auto').trim().toLowerCase();
let storageDriver = 'local';
if (requestedDriver === 'r2') {
  storageDriver = 'r2';
} else if (requestedDriver === 'auto' && r2Configured) {
  storageDriver = 'r2';
}

const r2DownloadMode =
  (process.env.R2_DOWNLOAD_MODE || 'presigned').trim().toLowerCase() === 'proxy'
    ? 'proxy'
    : 'presigned';

const config = {
  port: parsePositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  maxFileSizeMB: parsePositiveInt(process.env.MAX_FILE_SIZE_MB, 50),
  maxBatchFiles: parsePositiveInt(process.env.MAX_BATCH_FILES, 20),
  cleanupTtlMinutes: parsePositiveInt(process.env.CLEANUP_TTL_MINUTES, 30),
  storageDir: path.resolve(process.env.STORAGE_DIR || path.join(__dirname, '..', 'tmp')),
  storageDriver,
  requestedStorageDriver: requestedDriver,
  r2: {
    configured: r2Configured,
    accountId: r2AccountId,
    endpoint: r2Endpoint,
    accessKeyId: r2AccessKeyId,
    secretAccessKey: r2SecretAccessKey,
    bucketName: r2BucketName,
    prefix: normalizePrefix(process.env.R2_PREFIX || 'kompress'),
    downloadMode: r2DownloadMode,
  },
};

config.maxFileSizeBytes = config.maxFileSizeMB * 1024 * 1024;
config.cleanupTtlMs = config.cleanupTtlMinutes * 60 * 1000;

module.exports = config;

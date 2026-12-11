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

const r2AccountId = (process.env.R2_ACCOUNT_ID || '').trim();
const r2Endpoint =
  (process.env.R2_ENDPOINT || '').trim() ||
  (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '');
const r2AccessKeyId = (process.env.R2_ACCESS_KEY_ID || '').trim();
const r2SecretAccessKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
const r2BucketName = (process.env.R2_BUCKET_NAME || '').trim();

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

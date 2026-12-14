const path = require('path');
const crypto = require('crypto');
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
  (process.env.R2_DOWNLOAD_MODE || 'proxy').trim().toLowerCase() === 'presigned'
    ? 'presigned'
    : 'proxy';

// Database config (MySQL 8.4 or automatic in-memory fallback for local dev/tests)
const dbHost = cleanEnv(process.env.DB_HOST);
const dbUser = cleanEnv(process.env.DB_USER);
const dbPassword = cleanEnv(process.env.DB_PASSWORD);
const dbName = cleanEnv(process.env.DB_NAME) || 'kompress_saas';
const dbPort = parsePositiveInt(process.env.DB_PORT, 3306);
const dbConfigured = Boolean(dbHost && dbUser);
const requestedDbDriver = (process.env.DB_DRIVER || 'auto').trim().toLowerCase();
const dbDriver =
  requestedDbDriver === 'mysql'
    ? 'mysql'
    : requestedDbDriver === 'memory'
    ? 'memory'
    : dbConfigured
    ? 'mysql'
    : 'memory';

// Auth / SaaS config
const jwtSecret =
  cleanEnv(process.env.JWT_SECRET) ||
  crypto.createHash('sha256').update(`kompress-dev-secret-${dbName}`).digest('hex');

const saasEnforcePlans = cleanEnv(process.env.SAAS_ENFORCE_PLANS || 'true').toLowerCase() !== 'false';

// Midtrans config
const midtransServerKey = cleanEnv(process.env.MIDTRANS_SERVER_KEY);
const midtransClientKey = cleanEnv(process.env.MIDTRANS_CLIENT_KEY);
const midtransIsProduction =
  cleanEnv(process.env.MIDTRANS_IS_PRODUCTION || 'false').toLowerCase() === 'true';

// AI Document Assistant config (supports Gemini API & OpenAI-compatible: OpenAI / OpenRouter / Groq / 9router)
const geminiApiKey = cleanEnv(process.env.GEMINI_API_KEY);
const geminiModel = cleanEnv(process.env.GEMINI_MODEL) || 'gemini-2.5-flash';
const openaiApiKey = cleanEnv(process.env.OPENAI_API_KEY);
const aiBaseUrl = (cleanEnv(process.env.AI_BASE_URL) || 'https://api.openai.com/v1').replace(/\/+$/, '');
const openaiModel = cleanEnv(process.env.OPENAI_MODEL) || 'gpt-4o-mini';
const requestedAiProvider = cleanEnv(process.env.AI_PROVIDER || 'auto').toLowerCase();

let aiProvider = 'none';
if (requestedAiProvider === 'gemini' || (requestedAiProvider === 'auto' && geminiApiKey)) {
  aiProvider = 'gemini';
} else if (requestedAiProvider === 'openai' || (requestedAiProvider === 'auto' && openaiApiKey)) {
  aiProvider = 'openai';
}
const aiConfigured =
  (aiProvider === 'gemini' && Boolean(geminiApiKey)) ||
  (aiProvider === 'openai' && Boolean(openaiApiKey || cleanEnv(process.env.AI_BASE_URL)));

const config = {
  port: parsePositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: cleanEnv(process.env.APP_URL) || (cleanEnv(process.env.APP_DOMAIN) ? `https://${cleanEnv(process.env.APP_DOMAIN)}` : 'http://localhost:3000'),
  maxFileSizeMB: parsePositiveInt(process.env.MAX_FILE_SIZE_MB, 100),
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
  db: {
    driver: dbDriver,
    configured: dbConfigured,
    host: dbHost,
    port: dbPort,
    user: dbUser,
    password: dbPassword,
    database: dbName,
    ssl: cleanEnv(process.env.DB_SSL || 'false').toLowerCase() === 'true',
    allowPublicKeyRetrieval:
      cleanEnv(process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL || 'true').toLowerCase() !== 'false',
  },
  auth: {
    jwtSecret,
    tokenTtlDays: parsePositiveInt(process.env.AUTH_TOKEN_TTL_DAYS, 14),
    adminEmail: cleanEnv(process.env.ADMIN_EMAIL).toLowerCase(),
    adminPassword: cleanEnv(process.env.ADMIN_PASSWORD),
    adminName: cleanEnv(process.env.ADMIN_NAME) || 'Administrator',
  },
  saas: {
    enforcePlans: saasEnforcePlans,
    guestDailyQuota: parsePositiveInt(process.env.GUEST_DAILY_QUOTA, 3),
    guestMaxFileMB: parsePositiveInt(process.env.GUEST_MAX_FILE_MB, 10),
  },
  midtrans: {
    configured: Boolean(midtransServerKey && midtransClientKey),
    serverKey: midtransServerKey,
    clientKey: midtransClientKey,
    isProduction: midtransIsProduction,
    snapBaseUrl: midtransIsProduction
      ? 'https://app.midtrans.com'
      : 'https://app.sandbox.midtrans.com',
    apiBaseUrl: midtransIsProduction
      ? 'https://api.midtrans.com'
      : 'https://api.sandbox.midtrans.com',
  },
  ai: {
    configured: aiConfigured,
    provider: aiProvider,
    geminiApiKey,
    geminiModel,
    openaiApiKey,
    openaiModel,
    proModel: cleanEnv(process.env.AI_PRO_MODEL),
    fastModel: cleanEnv(process.env.AI_FAST_MODEL),
    baseUrl: aiBaseUrl,
    timeoutMs: parsePositiveInt(process.env.AI_TIMEOUT_MS, 170000),
    maxChars: parsePositiveInt(process.env.AI_MAX_CHARS, 30000),
    qaMaxChars: parsePositiveInt(process.env.AI_QA_MAX_CHARS, 14000),
    ragTopK: parsePositiveInt(process.env.AI_RAG_TOP_K, 5),
    chunkChars: parsePositiveInt(process.env.AI_CHUNK_CHARS, 2200),
    promptCacheMaxChars: parsePositiveInt(process.env.AI_PROMPT_CACHE_MAX_CHARS, 12000),
    mapReduceThresholdChars: parsePositiveInt(process.env.AI_MAP_REDUCE_THRESHOLD, 24000),
    freeDailyQuota: parsePositiveInt(process.env.AI_FREE_DAILY_QUOTA, 1),
    freeMaxPages: parsePositiveInt(process.env.AI_FREE_MAX_PAGES, 5),
    freeFollowups: parsePositiveInt(process.env.AI_FREE_FOLLOWUPS, 2),
    proMaxPages: parsePositiveInt(process.env.AI_PRO_MAX_PAGES, 100),
  },
  webSearch: {
    provider: cleanEnv(process.env.WEB_SEARCH_PROVIDER || 'auto').toLowerCase(),
    tavilyApiKey: cleanEnv(process.env.TAVILY_API_KEY),
    serperApiKey: cleanEnv(process.env.SERPER_API_KEY),
    maxResults: parsePositiveInt(process.env.WEB_SEARCH_MAX_RESULTS, 4),
    timeoutMs: parsePositiveInt(process.env.WEB_SEARCH_TIMEOUT_MS, 8000),
  },
};

config.maxFileSizeBytes = config.maxFileSizeMB * 1024 * 1024;
config.cleanupTtlMs = config.cleanupTtlMinutes * 60 * 1000;

module.exports = config;

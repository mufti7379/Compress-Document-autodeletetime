const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const config = require('../config');

const JOB_ID_RE = /^[a-f0-9-]{16,64}$/i;

function isValidJobId(jobId) {
  return typeof jobId === 'string' && JOB_ID_RE.test(jobId);
}

function sanitizeBaseName(filename) {
  const base = path.basename(filename, path.extname(filename));
  const cleaned = base
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .slice(0, 80);
  return cleaned || 'file';
}

function buildContentDisposition(filename) {
  const safeAscii = String(filename || 'download')
    .replace(/["\\\r\n]/g, '')
    .replace(/[^\x20-\x7E]/g, '_');
  const encoded = encodeURIComponent(filename || 'download');
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

async function bodyToString(body) {
  if (!body) return '';
  if (typeof body.transformToString === 'function') {
    return body.transformToString('utf8');
  }
  const chunks = [];
  for await (const chunk of body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function toNodeReadable(body) {
  if (!body) return null;
  if (body instanceof Readable || typeof body.pipe === 'function') {
    return body;
  }
  if (typeof body.transformToWebStream === 'function') {
    return Readable.fromWeb(body.transformToWebStream());
  }
  return Readable.from(body);
}

function createStorage(cfg = config, deps = {}) {
  const isR2 = cfg.storageDriver === 'r2';

  let s3Client = deps.s3Client || null;
  let sdkCommands = deps.sdkCommands || null;
  let presigner = deps.getSignedUrl || null;
  let healthCache = { checkedAt: 0, result: null };

  function ensureR2Sdk() {
    if (!cfg.r2 || !cfg.r2.configured) {
      throw new Error(
        'STORAGE_DRIVER=r2 aktif tetapi kredensial R2 belum lengkap (R2_ACCOUNT_ID/R2_ENDPOINT, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME).'
      );
    }

    if (!sdkCommands) {
      sdkCommands = require('@aws-sdk/client-s3');
    }
    if (!presigner) {
      presigner = require('@aws-sdk/s3-request-presigner').getSignedUrl;
    }
    if (!s3Client) {
      const { S3Client } = sdkCommands;
      s3Client = new S3Client({
        region: 'auto',
        endpoint: cfg.r2.endpoint,
        forcePathStyle: true,
        credentials: {
          accessKeyId: cfg.r2.accessKeyId,
          secretAccessKey: cfg.r2.secretAccessKey,
        },
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
    }
    return { s3Client, sdkCommands, presigner };
  }

  function r2PrefixBase() {
    return cfg.r2.prefix ? `${cfg.r2.prefix}/` : '';
  }

  function r2JobPrefix(jobId) {
    return `${r2PrefixBase()}${jobId}/`;
  }

  function r2MetaKey(jobId) {
    return `${r2JobPrefix(jobId)}meta.json`;
  }

  function r2OutputKey(jobId, storedFilename) {
    return `${r2JobPrefix(jobId)}output/${storedFilename}`;
  }

  function getLocalJobDir(jobId) {
    if (!isValidJobId(jobId)) return null;
    const resolved = path.resolve(cfg.storageDir, jobId);
    if (!resolved.startsWith(cfg.storageDir + path.sep)) return null;
    return resolved;
  }

  async function ensureLocalRoot() {
    await fsp.mkdir(cfg.storageDir, { recursive: true });
  }

  function getInfo() {
    if (isR2) {
      return {
        driver: 'r2',
        bucket: cfg.r2.bucketName,
        prefix: cfg.r2.prefix,
        downloadMode: cfg.r2.downloadMode,
      };
    }
    return {
      driver: 'local',
    };
  }

  async function checkHealth(force = false) {
    const now = Date.now();
    if (!force && healthCache.result && now - healthCache.checkedAt < 60000) {
      return healthCache.result;
    }

    let result;
    if (!isR2) {
      try {
        await ensureLocalRoot();
        result = { ok: true, driver: 'local' };
      } catch (err) {
        result = { ok: false, driver: 'local', error: err.message };
      }
    } else {
      try {
        const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
        // Gunakan ListObjectsV2 (MaxKeys: 1) alih-alih HeadBucket agar:
        // 1. Kompatibel dengan token R2 "Object Read & Write" scoped per bucket
        // 2. Mengembalikan kode & pesan error XML asli dari R2 (bukan "UnknownError")
        await client.send(
          new sdk.ListObjectsV2Command({
            Bucket: cfg.r2.bucketName,
            Prefix: r2PrefixBase(),
            MaxKeys: 1,
          })
        );
        result = {
          ok: true,
          driver: 'r2',
          bucket: cfg.r2.bucketName,
          prefix: cfg.r2.prefix,
          downloadMode: cfg.r2.downloadMode,
        };
      } catch (err) {
        const httpStatus = err && err.$metadata ? err.$metadata.httpStatusCode : null;
        const code = (err && (err.Code || err.name)) || '';
        const msg = (err && err.message) || 'Gagal terhubung ke bucket Cloudflare R2';
        const parts = [];
        if (code && code !== 'Error' && code !== msg) parts.push(code);
        if (msg) parts.push(msg);
        if (httpStatus) parts.push(`HTTP ${httpStatus}`);
        result = {
          ok: false,
          driver: 'r2',
          bucket: cfg.r2.bucketName,
          prefix: cfg.r2.prefix,
          downloadMode: cfg.r2.downloadMode,
          error: parts.join(' - '),
        };
      }
    }

    healthCache = { checkedAt: now, result };
    return result;
  }

  async function createJob() {
    const jobId = crypto.randomUUID();
    const createdAt = Date.now();
    const expiresAt = createdAt + cfg.cleanupTtlMs;

    if (!isR2) {
      await ensureLocalRoot();
      const outputDir = path.join(cfg.storageDir, jobId, 'output');
      await fsp.mkdir(outputDir, { recursive: true });
    } else {
      ensureR2Sdk();
    }

    return { jobId, createdAt, expiresAt };
  }

  async function putOutputFile(jobId, storedFilename, buffer, { contentType } = {}) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job ID');

    if (!isR2) {
      const jobDir = getLocalJobDir(jobId);
      await fsp.mkdir(path.join(jobDir, 'output'), { recursive: true });
      await fsp.writeFile(path.join(jobDir, 'output', storedFilename), buffer);
      return { key: storedFilename };
    }

    const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
    const key = r2OutputKey(jobId, storedFilename);
    await client.send(
      new sdk.PutObjectCommand({
        Bucket: cfg.r2.bucketName,
        Key: key,
        Body: buffer,
        ContentType: contentType || 'application/octet-stream',
      })
    );
    return { key };
  }

  async function saveJobMeta(jobId, meta) {
    if (!isValidJobId(jobId)) throw new Error('Invalid job ID');
    const serialized = JSON.stringify(meta, null, 2);

    if (!isR2) {
      const jobDir = getLocalJobDir(jobId);
      await fsp.mkdir(jobDir, { recursive: true });
      await fsp.writeFile(path.join(jobDir, 'meta.json'), serialized, 'utf8');
      return;
    }

    const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
    await client.send(
      new sdk.PutObjectCommand({
        Bucket: cfg.r2.bucketName,
        Key: r2MetaKey(jobId),
        Body: Buffer.from(serialized, 'utf8'),
        ContentType: 'application/json',
      })
    );
  }

  async function loadJobMeta(jobId) {
    if (!isValidJobId(jobId)) return null;

    let meta = null;
    if (!isR2) {
      const jobDir = getLocalJobDir(jobId);
      try {
        const raw = await fsp.readFile(path.join(jobDir, 'meta.json'), 'utf8');
        meta = JSON.parse(raw);
      } catch {
        return null;
      }
    } else {
      try {
        const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
        const res = await client.send(
          new sdk.GetObjectCommand({
            Bucket: cfg.r2.bucketName,
            Key: r2MetaKey(jobId),
          })
        );
        const raw = await bodyToString(res.Body);
        meta = JSON.parse(raw);
      } catch {
        return null;
      }
    }

    if (meta && meta.expiresAt && Date.now() > meta.expiresAt) {
      deleteJob(jobId).catch(() => {});
      return null;
    }

    return meta;
  }

  async function openOutputStream(jobId, storedFilename) {
    if (!isValidJobId(jobId)) return null;

    if (!isR2) {
      const jobDir = getLocalJobDir(jobId);
      const filePath = path.join(jobDir, 'output', storedFilename);
      try {
        await fsp.access(filePath);
        return fs.createReadStream(filePath);
      } catch {
        return null;
      }
    }

    try {
      const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
      const res = await client.send(
        new sdk.GetObjectCommand({
          Bucket: cfg.r2.bucketName,
          Key: r2OutputKey(jobId, storedFilename),
        })
      );
      return toNodeReadable(res.Body);
    } catch {
      return null;
    }
  }

  async function getDownloadAction(jobId, fileEntry, meta, options = {}) {
    if (!isValidJobId(jobId)) return null;

    if (!isR2 || options.forceStream || cfg.r2.downloadMode === 'proxy') {
      const stream = await openOutputStream(jobId, fileEntry.storedFilename);
      if (!stream) return null;
      return { mode: 'stream', stream };
    }

    const { s3Client: client, sdkCommands: sdk, presigner: signUrl } = ensureR2Sdk();
    const key = r2OutputKey(jobId, fileEntry.storedFilename);

    // Ensure object exists before signing URL
    try {
      await client.send(new sdk.HeadObjectCommand({ Bucket: cfg.r2.bucketName, Key: key }));
    } catch {
      return null;
    }

    const remainingSec = meta && meta.expiresAt
      ? Math.floor((meta.expiresAt - Date.now()) / 1000)
      : 300;
    const expiresIn = Math.max(60, Math.min(900, remainingSec));

    const safeAsciiName = String(fileEntry.outputName || 'download')
      .replace(/["\\\r\n]/g, '')
      .replace(/[^\x20-\x7E]/g, '_');

    const command = new sdk.GetObjectCommand({
      Bucket: cfg.r2.bucketName,
      Key: key,
      ResponseContentType: fileEntry.mimeType || 'application/octet-stream',
      ResponseContentDisposition: `attachment; filename="${safeAsciiName}"`,
    });

    const url = await signUrl(client, command, { expiresIn });
    return { mode: 'redirect', url };
  }

  async function deleteR2Keys(keys) {
    if (!keys || keys.length === 0) return;
    const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
    for (let i = 0; i < keys.length; i += 1000) {
      const chunk = keys.slice(i, i + 1000);
      await client.send(
        new sdk.DeleteObjectsCommand({
          Bucket: cfg.r2.bucketName,
          Delete: {
            Objects: chunk.map((Key) => ({ Key })),
            Quiet: true,
          },
        })
      );
    }
  }

  async function listR2Objects(prefix) {
    const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();
    const all = [];
    let continuationToken;
    do {
      const res = await client.send(
        new sdk.ListObjectsV2Command({
          Bucket: cfg.r2.bucketName,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        })
      );
      if (Array.isArray(res.Contents)) {
        all.push(...res.Contents);
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);
    return all;
  }

  async function deleteJob(jobId) {
    if (!isValidJobId(jobId)) return false;

    if (!isR2) {
      const jobDir = getLocalJobDir(jobId);
      await fsp.rm(jobDir, { recursive: true, force: true });
      return true;
    }

    const objects = await listR2Objects(r2JobPrefix(jobId));
    await deleteR2Keys(objects.map((o) => o.Key));
    return true;
  }

  async function cleanupExpiredJobs() {
    const now = Date.now();

    if (!isR2) {
      try {
        await ensureLocalRoot();
        const entries = await fsp.readdir(cfg.storageDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const fullPath = path.join(cfg.storageDir, entry.name);
          try {
            let expired = false;
            try {
              const raw = await fsp.readFile(path.join(fullPath, 'meta.json'), 'utf8');
              const meta = JSON.parse(raw);
              if (meta.expiresAt && now > meta.expiresAt) expired = true;
            } catch {
              const stat = await fsp.stat(fullPath);
              if (now - stat.mtimeMs > cfg.cleanupTtlMs) expired = true;
            }
            if (expired) {
              await fsp.rm(fullPath, { recursive: true, force: true });
            }
          } catch {
            // Ignore transient cleanup race conditions
          }
        }
      } catch {
        // Ignore storage root errors
      }
      return;
    }

    try {
      const basePrefix = r2PrefixBase();
      const objects = await listR2Objects(basePrefix);
      if (objects.length === 0) return;

      const byJob = new Map();
      for (const obj of objects) {
        if (!obj.Key || !obj.Key.startsWith(basePrefix)) continue;
        const rel = obj.Key.slice(basePrefix.length);
        const slashIdx = rel.indexOf('/');
        if (slashIdx <= 0) continue;
        const jobId = rel.slice(0, slashIdx);
        if (!byJob.has(jobId)) {
          byJob.set(jobId, { keys: [], latestModified: 0, hasMeta: false });
        }
        const entry = byJob.get(jobId);
        entry.keys.push(obj.Key);
        const modMs = obj.LastModified ? new Date(obj.LastModified).getTime() : 0;
        if (modMs > entry.latestModified) entry.latestModified = modMs;
        if (rel === `${jobId}/meta.json`) entry.hasMeta = true;
      }

      const keysToDelete = [];
      const { s3Client: client, sdkCommands: sdk } = ensureR2Sdk();

      for (const [jobId, info] of byJob.entries()) {
        let expired = false;
        if (info.hasMeta) {
          try {
            const res = await client.send(
              new sdk.GetObjectCommand({
                Bucket: cfg.r2.bucketName,
                Key: r2MetaKey(jobId),
              })
            );
            const meta = JSON.parse(await bodyToString(res.Body));
            if (meta.expiresAt && now > meta.expiresAt) {
              expired = true;
            }
          } catch {
            if (info.latestModified && now - info.latestModified > cfg.cleanupTtlMs) {
              expired = true;
            }
          }
        } else if (info.latestModified && now - info.latestModified > cfg.cleanupTtlMs) {
          expired = true;
        }

        if (expired) {
          keysToDelete.push(...info.keys);
        }
      }

      if (keysToDelete.length > 0) {
        await deleteR2Keys(keysToDelete);
      }
    } catch (err) {
      console.error('[Kompress] Gagal menjalankan cleanup R2:', err.message);
    }
  }

  function startCleanupScheduler() {
    const intervalMs = Math.min(cfg.cleanupTtlMs, 5 * 60 * 1000);
    const timer = setInterval(cleanupExpiredJobs, intervalMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }
    return timer;
  }

  return {
    isValidJobId,
    sanitizeBaseName,
    buildContentDisposition,
    getInfo,
    checkHealth,
    createJob,
    putOutputFile,
    saveJobMeta,
    loadJobMeta,
    openOutputStream,
    getDownloadAction,
    deleteJob,
    cleanupExpiredJobs,
    startCleanupScheduler,
  };
}

const defaultStorage = createStorage(config);

module.exports = {
  ...defaultStorage,
  createStorage,
};

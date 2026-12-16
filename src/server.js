const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const multer = require('multer');
const archiver = require('archiver');
const sharp = require('sharp');

const config = require('./config');
const defaultStorage = require('./services/storage');
const { defaultDb } = require('./db');
const authService = require('./services/auth');
const { createMidtransService } = require('./services/midtrans');
const { createAuthMiddleware } = require('./middleware/auth');
const { compressImage } = require('./services/imageCompressor');
const { compressPdf } = require('./services/pdfCompressor');
const { detectEngines } = require('./services/pdfTools');
const { createPdfToolsRouter } = require('./routes/pdfTools');
const { createAiDocumentService } = require('./services/aiDocument');
const { createAiDocumentRouter } = require('./routes/aiDocument');
const { createAuthRouter } = require('./routes/auth');
const { createBillingRouter } = require('./routes/billing');
const { createAdminRouter } = require('./routes/admin');
const googleFonts = require('./services/googleFonts');

const ALLOWED_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/avif',
  'image/tiff',
]);
const ALLOWED_PDF_MIMES = new Set(['application/pdf']);

function classifyFile(file) {
  const mime = (file.mimetype || '').toLowerCase();
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (ALLOWED_PDF_MIMES.has(mime) || ext === '.pdf') {
    return 'pdf';
  }
  if (
    ALLOWED_IMAGE_MIMES.has(mime) ||
    ['.jpg', '.jpeg', '.png', '.webp', '.avif', '.tif', '.tiff'].includes(ext)
  ) {
    return 'image';
  }
  return null;
}

function parseOptionalPositiveNumber(val) {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num > 0 ? num : null;
}

function createApp(options = {}) {
  const cfg = options.config || config;
  const storage = options.storage || defaultStorage;
  const db = options.db || defaultDb;
  const midtrans = options.midtrans || createMidtransService(cfg);
  const aiService = options.aiService || createAiDocumentService(cfg);
  const authMiddleware = createAuthMiddleware(db, cfg);

  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: [
            "'self'",
            "'unsafe-eval'",
            "'wasm-unsafe-eval'",
            'blob:',
            'https://app.midtrans.com',
            'https://app.sandbox.midtrans.com',
            'https://static.cloudflareinsights.com',
            'https://staticimgly.com',
          ],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
          frameSrc: [
            "'self'",
            'https://app.midtrans.com',
            'https://app.sandbox.midtrans.com',
          ],
          connectSrc: [
            "'self'",
            'blob:',
            'data:',
            'https://app.midtrans.com',
            'https://app.sandbox.midtrans.com',
            'https://api.midtrans.com',
            'https://api.sandbox.midtrans.com',
            'https://cloudflareinsights.com',
            'https://fonts.googleapis.com',
            'https://fonts.gstatic.com',
            'https://staticimgly.com',
          ],
          fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
          workerSrc: ["'self'", 'blob:'],
          objectSrc: ["'none'"],
        },
      },
    })
  );

  app.use(cors());
  app.use(express.json({ limit: '5mb' }));
  app.use(authMiddleware.attachUser);

  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: cfg.maxFileSizeBytes,
      fieldSize: 25 * 1024 * 1024,
      files: cfg.maxBatchFiles,
    },
  });

  app.use(
    express.static(path.join(__dirname, '..', 'public'), {
      etag: true,
      lastModified: true,
      setHeaders: (res, filePath) => {
        if (/\.(html|js|css)$/i.test(filePath)) {
          res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
        }
      },
    })
  );

  // Serve system URW Bookman / Bookman Old Style font (exact Indonesian SK/UU standard font)
  app.get('/vendor/fonts/bookman/:variant', (req, res) => {
    const v = String(req.params.variant || 'regular').toLowerCase();
    const bold = v === 'bold' || v === 'bold-italic';
    const italic = v === 'italic' || v === 'bold-italic';
    const fontPath = googleFonts.findLocalBookmanFontPath({ bold, italic });
    if (!fontPath) return res.status(404).end();
    const isOtf = fontPath.toLowerCase().endsWith('.otf');
    res.setHeader('Content-Type', isOtf ? 'font/otf' : 'font/ttf');
    res.setHeader('Cache-Control', 'public, max-age=604800');
    return res.sendFile(fontPath);
  });

  // Self-hosted PDF.js for instant client-side rendering in /editor (zero external CDN needed)
  app.use(
    '/vendor/pdfjs',
    express.static(path.join(__dirname, '..', 'node_modules', 'pdfjs-dist', 'build'), {
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        }
      },
    })
  );

  // Self-hosted @imgly/background-removal & onnxruntime-web (Canva-grade AI BG Remover in browser)
  let bgRemovalBundleCache = null;
  app.get('/vendor/bg-removal/index.mjs', (_req, res) => {
    try {
      if (!bgRemovalBundleCache) {
        const srcPath = path.join(
          __dirname,
          '..',
          'node_modules',
          '@imgly',
          'background-removal',
          'dist',
          'index.mjs'
        );
        bgRemovalBundleCache = fs
          .readFileSync(srcPath, 'utf8')
          .replace(/"onnxruntime-web\/webgpu"/g, '"/vendor/ort/ort.webgpu.bundle.min.mjs"')
          .replace(/"onnxruntime-web"/g, '"/vendor/ort/ort.bundle.min.mjs"');
      }
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=604800');
      return res.send(bgRemovalBundleCache);
    } catch {
      return res.status(404).send('// @imgly/background-removal not installed');
    }
  });

  app.use(
    '/vendor/ort',
    express.static(path.join(__dirname, '..', 'node_modules', 'onnxruntime-web', 'dist'), {
      maxAge: '7d',
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.mjs')) {
          res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        } else if (filePath.endsWith('.wasm')) {
          res.setHeader('Content-Type', 'application/wasm');
        }
      },
    })
  );

  app.get('/favicon.ico', (_req, res) => {
    res.redirect(302, '/favicon.svg');
  });

  app.get('/remove-bg', (_req, res) => {
    res.redirect(302, '/?tool=removebg');
  });

  // Dedicated Auth, Online PDF Editor & Admin Dashboard Pages
  app.get(['/login', '/register'], (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(__dirname, '..', 'public', 'login.html'));
  });

  app.get('/editor', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(__dirname, '..', 'public', 'editor.html'));
  });

  app.get('/admin', (_req, res) => {
    res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
  });

  app.get('/api/health', async (_req, res) => {
    const [engines, storageHealth, dbHealth] = await Promise.all([
      detectEngines(),
      storage.checkHealth(),
      db.checkHealth(),
    ]);
    const allOk = Boolean(storageHealth.ok && dbHealth.ok);
    res.status(allOk ? 200 : 503).json({
      status: allOk ? 'ok' : 'degraded',
      ghostscript: engines.ghostscript,
      engines: {
        ghostscript: engines.ghostscript,
        pdftoppm: engines.pdftoppm,
        qpdf: engines.qpdf,
        libreoffice: engines.libreoffice,
        tesseract: engines.tesseract,
        rapidocr: engines.rapidocr,
        ocrEngine: engines.ocrEngine,
      },
      storage: storageHealth,
      database: dbHealth,
      midtrans: {
        configured: midtrans.isConfigured(),
        isProduction: cfg.midtrans.isProduction,
      },
      ai: aiService.getInfo(),
      limits: {
        maxFileSizeMB: cfg.maxFileSizeMB,
        maxBatchFiles: cfg.maxBatchFiles,
        cleanupTtlMinutes: cfg.cleanupTtlMinutes,
      },
    });
  });

  // SaaS Auth, Billing (Midtrans) & Admin Routes
  app.use('/api/auth', createAuthRouter({ db, config: cfg, midtrans }));
  app.use('/api/billing', createBillingRouter({ db, midtrans, authMiddleware }));
  app.use('/api/admin', createAdminRouter({ db, authMiddleware }));

  // Kompress Pro PDF Suite & AI Document Routes
  app.use(
    '/api/pdf',
    createPdfToolsRouter({ storage, upload, config: cfg, db, authMiddleware })
  );
  app.use(
    '/api/ai',
    createAiDocumentRouter({ aiService, storage, upload, config: cfg, db, authMiddleware })
  );

  // Batch Image & PDF Compression Route
  app.post(
    '/api/compress',
    authMiddleware.enforcePlan({ tool: 'compress', proOnly: false }),
    upload.array('files', cfg.maxBatchFiles),
    async (req, res) => {
      try {
        const files = req.files || [];
        if (files.length === 0) {
          return res.status(400).json({ error: 'Tidak ada file yang diunggah.' });
        }
        if (!authMiddleware.validateUploadLimits(req, res)) return;

        const compressOptions = {
          preset: ['extreme', 'balanced', 'high', 'custom'].includes(req.body.preset)
            ? req.body.preset
            : 'balanced',
          quality: parseOptionalPositiveNumber(req.body.quality),
          targetSizeKB: parseOptionalPositiveNumber(req.body.targetSizeKB),
          imageFormat: ['keep', 'jpeg', 'jpg', 'png', 'webp'].includes(req.body.imageFormat)
            ? req.body.imageFormat
            : 'keep',
          maxWidth: parseOptionalPositiveNumber(req.body.maxWidth),
          maxHeight: parseOptionalPositiveNumber(req.body.maxHeight),
          stripMetadata: req.body.stripMetadata !== 'false',
          pdfVersion: req.body.pdfVersion === '2.0' ? '2.0' : '1.7',
        };

        const job = await storage.createJob();
        const usedOutputNames = new Set();
        const results = [];

        let totalOriginalBytes = 0;
        let totalCompressedBytes = 0;
        let succeeded = 0;
        let failed = 0;

        for (const file of files) {
          const fileId = crypto.randomUUID().slice(0, 12);
          const kind = classifyFile(file);
          const originalSize = file.buffer.length;
          totalOriginalBytes += originalSize;

          if (!kind) {
            failed += 1;
            results.push({
              id: fileId,
              originalName: file.originalname,
              type: 'unknown',
              originalSize,
              error: 'Format file tidak didukung. Gunakan JPG, PNG, WebP, atau PDF.',
            });
            continue;
          }

          try {
            const compressed =
              kind === 'image'
                ? await compressImage(file.buffer, compressOptions)
                : await compressPdf(file.buffer, compressOptions);

            const baseName = storage.sanitizeBaseName(file.originalname);
            let outputName = `${baseName}-compressed${compressed.extension}`;
            let suffix = 2;
            while (usedOutputNames.has(outputName.toLowerCase())) {
              outputName = `${baseName}-compressed-${suffix}${compressed.extension}`;
              suffix += 1;
            }
            usedOutputNames.add(outputName.toLowerCase());

            const storedFilename = `${fileId}${compressed.extension}`;
            await storage.putOutputFile(job.jobId, storedFilename, compressed.buffer, {
              contentType: compressed.mimeType,
              originalName: outputName,
            });

            const compressedSize = compressed.buffer.length;
            totalCompressedBytes += compressedSize;
            succeeded += 1;

            const savedBytes = originalSize - compressedSize;
            const savedPercent =
              originalSize > 0 ? Number(((savedBytes / originalSize) * 100).toFixed(1)) : 0;

            results.push({
              id: fileId,
              originalName: file.originalname,
              outputName,
              storedFilename,
              mimeType: compressed.mimeType,
              type: kind,
              originalSize,
              compressedSize,
              savedBytes,
              savedPercent,
              targetMet: compressed.targetMet,
              keptOriginal: compressed.keptOriginal,
              engine: compressed.engine,
              note: compressed.note || null,
              dimensions:
                kind === 'image'
                  ? {
                      originalWidth: compressed.originalWidth,
                      originalHeight: compressed.originalHeight,
                      width: compressed.width,
                      height: compressed.height,
                    }
                  : null,
              pageCount: kind === 'pdf' ? compressed.pageCount : null,
              pdfVersion: kind === 'pdf' ? compressed.pdfVersion || '1.7' : null,
              downloadUrl: `/api/download/${job.jobId}/${fileId}`,
            });
          } catch (err) {
            failed += 1;
            results.push({
              id: fileId,
              originalName: file.originalname,
              type: kind,
              originalSize,
              error: `Gagal mengompresi file: ${err.message || 'Kesalahan tidak diketahui'}`,
            });
          }
        }

        const meta = {
          jobId: job.jobId,
          createdAt: job.createdAt,
          expiresAt: job.expiresAt,
          files: results,
        };
        await storage.saveJobMeta(job.jobId, meta);

        await db
          .recordUsage({
            userId: req.user ? req.user.id : null,
            clientIp: req.clientIp || '',
            tool: 'compress',
            fileCount: files.length,
            totalBytes: totalOriginalBytes,
          })
          .catch(() => {});

        const totalSavedBytes = totalOriginalBytes - totalCompressedBytes;
        const totalSavedPercent =
          totalOriginalBytes > 0
            ? Number(((totalSavedBytes / totalOriginalBytes) * 100).toFixed(1))
            : 0;

        return res.json({
          jobId: job.jobId,
          expiresAt: job.expiresAt,
          storage: storage.getInfo(),
          zipDownloadUrl: succeeded > 0 ? `/api/download-zip/${job.jobId}` : null,
          summary: {
            count: files.length,
            succeeded,
            failed,
            totalOriginalBytes,
            totalCompressedBytes,
            savedBytes: totalSavedBytes,
            savedPercent: totalSavedPercent,
          },
          files: results.map(({ storedFilename, ...publicItem }) => publicItem),
        });
      } catch (err) {
        return res.status(500).json({
          error: err.message || 'Terjadi kesalahan pada server saat memproses file.',
        });
      }
    }
  );

  // AI Background Remover Save & Export (Standard <=900px Free, Full HD Original -> Kompress Pro + R2)
  app.post('/api/bg/save', upload.single('file'), async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Unggah gambar hasil hapus background terlebih dahulu.' });
      }
      const qualityMode = String(req.body.quality || 'standard').toLowerCase() === 'hd' ? 'hd' : 'standard';
      const format = ['png', 'jpg', 'webp'].includes(String(req.body.format || 'png').toLowerCase())
        ? String(req.body.format).toLowerCase()
        : 'png';

      const enforce = cfg.saas && cfg.saas.enforcePlans;
      if (enforce && qualityMode === 'hd' && !req.isPro) {
        return res.status(403).json({
          code: 'PRO_REQUIRED',
          upgradeRequired: true,
          error:
            'Unduh Resolusi Penuh (HD Asli) khusus pelanggan Kompress Pro. Gunakan Unduh Standar secara gratis atau Upgrade ke Pro!',
        });
      }

      if (!authMiddleware.validateUploadLimits(req, res)) return;

      let pipeline = sharp(req.file.buffer, { failOn: 'none' }).rotate();
      if (qualityMode === 'standard') {
        pipeline = pipeline.resize({
          width: 900,
          height: 900,
          fit: 'inside',
          withoutEnlargement: true,
        });
      }

      let outBuf;
      let ext = '.png';
      let mimeType = 'image/png';
      if (format === 'jpg') {
        outBuf = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: 92, mozjpeg: true }).toBuffer();
        ext = '.jpg';
        mimeType = 'image/jpeg';
      } else if (format === 'webp') {
        outBuf = await pipeline.webp({ quality: 90 }).toBuffer();
        ext = '.webp';
        mimeType = 'image/webp';
      } else {
        outBuf = await pipeline.png({ compressionLevel: 8 }).toBuffer();
      }

      const metaOut = await sharp(outBuf).metadata();
      const job = await storage.createJob();
      const fileId = crypto.randomUUID().slice(0, 12);
      const baseName = storage.sanitizeBaseName(req.body.originalName || req.file.originalname || 'hapus-bg');
      const outputName = `${baseName}-nobg${qualityMode === 'hd' ? '-hd' : ''}${ext}`;
      const storedFilename = `${fileId}${ext}`;

      await storage.putOutputFile(job.jobId, storedFilename, outBuf, {
        contentType: mimeType,
        originalName: outputName,
      });

      const savedFile = {
        id: fileId,
        outputName,
        storedFilename,
        mimeType,
        size: outBuf.length,
        width: metaOut.width || null,
        height: metaOut.height || null,
        qualityMode,
        detail: `${qualityMode === 'hd' ? 'HD Penuh' : 'Standar'} (${metaOut.width || '?'}×${metaOut.height || '?'} px)`,
        downloadUrl: `/api/download/${job.jobId}/${fileId}`,
      };

      await storage.saveJobMeta(job.jobId, {
        jobId: job.jobId,
        createdAt: job.createdAt,
        expiresAt: job.expiresAt,
        files: [savedFile],
      });

      await db
        .recordUsage({
          userId: req.user ? req.user.id : null,
          clientIp: req.clientIp || '',
          tool: 'remove-bg',
          fileCount: 1,
          totalBytes: req.file.buffer.length,
        })
        .catch(() => {});

      const { storedFilename: _hidden, ...pubFile } = savedFile;
      return res.json({
        jobId: job.jobId,
        expiresAt: job.expiresAt,
        storage: storage.getInfo(),
        file: pubFile,
      });
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menyimpan hasil hapus background.' });
    }
  });

  app.get('/api/download/:jobId/:fileId', async (req, res) => {
    try {
      const { jobId, fileId } = req.params;
      const meta = await storage.loadJobMeta(jobId);
      if (!meta) {
        return res
          .status(404)
          .json({ error: 'Sesi hasil kompresi tidak ditemukan atau sudah kedaluwarsa.' });
      }

      const fileEntry = meta.files.find((f) => f.id === fileId && !f.error);
      if (!fileEntry) {
        return res.status(404).json({ error: 'File tidak ditemukan.' });
      }

      const forceStream = req.query.stream === '1' || req.query.stream === 'true';
      const action = await storage.getDownloadAction(jobId, fileEntry, meta, { forceStream });
      if (!action) {
        return res.status(404).json({ error: 'File sudah dihapus atau kedaluwarsa.' });
      }

      res.setHeader('Cache-Control', 'private, no-store');

      if (action.mode === 'redirect') {
        return res.redirect(302, action.url);
      }

      res.setHeader('Content-Type', fileEntry.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', storage.buildContentDisposition(fileEntry.outputName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (Number.isFinite(fileEntry.size) && fileEntry.size > 0) {
        res.setHeader('Content-Length', String(fileEntry.size));
      }
      action.stream.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Gagal membaca file dari penyimpanan.' });
        } else {
          res.end();
        }
      });
      return action.stream.pipe(res);
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Gagal menyiapkan unduhan.' });
    }
  });

  app.get('/api/download-zip/:jobId', async (req, res) => {
    try {
      const { jobId } = req.params;
      const meta = await storage.loadJobMeta(jobId);
      if (!meta) {
        return res
          .status(404)
          .json({ error: 'Sesi hasil kompresi tidak ditemukan atau sudah kedaluwarsa.' });
      }

      const validFiles = meta.files.filter((f) => !f.error && f.storedFilename);
      if (validFiles.length === 0) {
        return res
          .status(404)
          .json({ error: 'Tidak ada file berhasil diproses untuk diunduh.' });
      }

      const streams = [];
      for (const item of validFiles) {
        const stream = await storage.openOutputStream(jobId, item.storedFilename);
        if (stream) {
          streams.push({ name: item.outputName, stream });
        }
      }

      if (streams.length === 0) {
        return res.status(404).json({ error: 'File hasil sudah kedaluwarsa.' });
      }

      const zipName = `kompress-batch-${jobId.slice(0, 8)}.zip`;
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${zipName}"`);

      const archive = archiver('zip', { zlib: { level: 6 } });
      archive.on('error', (err) => {
        if (!res.headersSent) {
          res.status(500).json({ error: err.message });
        } else {
          res.end();
        }
      });

      archive.pipe(res);
      for (const entry of streams) {
        archive.append(entry.stream, { name: entry.name });
      }
      await archive.finalize();
    } catch (err) {
      if (!res.headersSent) {
        return res.status(500).json({ error: err.message || 'Gagal membuat arsip ZIP.' });
      }
    }
  });

  app.delete('/api/jobs/:jobId', async (req, res) => {
    await storage.deleteJob(req.params.jobId);
    res.json({ deleted: true });
  });

  app.use((err, _req, res, _next) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          error: `Ukuran file melebihi batas maksimal ${cfg.maxFileSizeMB} MB per file.`,
        });
      }
      if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({
          error: `Maksimal ${cfg.maxBatchFiles} file dalam satu kali proses.`,
        });
      }
      return res.status(400).json({ error: `Kesalahan unggah: ${err.message}` });
    }
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan internal server.' });
  });

  return app;
}

if (require.main === module) {
  (async () => {
    try {
      await defaultDb.init();
      await authService.ensureSeedAdmin(defaultDb, config);
    } catch (err) {
      console.error('[Kompress] Peringatan inisialisasi database:', err.message);
    }

    const app = createApp();
    defaultStorage.cleanupExpiredJobs();
    defaultStorage.startCleanupScheduler();

    const server = app.listen(config.port, '0.0.0.0', async () => {
      const [engines, storageHealth, dbHealth] = await Promise.all([
        detectEngines(),
        defaultStorage.checkHealth(true),
        defaultDb.checkHealth(),
      ]);
      const storageLabel =
        storageHealth.driver === 'r2'
          ? `Cloudflare R2 (bucket: ${storageHealth.bucket}, status: ${storageHealth.ok ? 'OK' : 'ERROR - ' + storageHealth.error})`
          : 'Lokal';
      const dbLabel =
        dbHealth.driver === 'mysql'
          ? `MySQL (${dbHealth.host}/${dbHealth.database}, status: ${dbHealth.ok ? 'OK' : 'ERROR - ' + dbHealth.error})`
          : 'Memory (dev)';
      console.log(
        `[Kompress Studio] Aktif di http://0.0.0.0:${config.port} | Engines: GS=${engines.ghostscript} PDF=${engines.pdftoppm} QPDF=${engines.qpdf} LO=${engines.libreoffice} OCR=${engines.ocrEngine || 'off'}(RapidOCR=${engines.rapidocr},Tess=${engines.tesseract}) | Storage: ${storageLabel} | DB: ${dbLabel}`
      );
    });

    const shutdown = () => {
      console.log('[Kompress] Menutup server...');
      try { require('./services/rapidOcr').shutdownWorker(); } catch {}
      server.close(async () => {
        await defaultDb.close().catch(() => {});
        process.exit(0);
      });
    };
    process.on('SIGTERM', shutdown);
    process.on('SIGINT', shutdown);
  })();
}

module.exports = { createApp };

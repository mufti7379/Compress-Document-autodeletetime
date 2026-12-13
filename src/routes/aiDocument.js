const express = require('express');
const crypto = require('crypto');

async function persistAiFiles(storage, items) {
  const job = await storage.createJob();
  const savedFiles = [];

  for (const item of items) {
    const fileId = crypto.randomUUID().slice(0, 12);
    const safeBase = storage.sanitizeBaseName(item.baseName || 'hasil-ai');
    const outputName = `${safeBase}${item.extension}`;
    const storedFilename = `${fileId}${item.extension}`;

    await storage.putOutputFile(job.jobId, storedFilename, item.buffer, {
      contentType: item.mimeType,
      originalName: outputName,
    });

    savedFiles.push({
      id: fileId,
      outputName,
      storedFilename,
      mimeType: item.mimeType,
      size: item.buffer.length,
      detail: item.detail || null,
      downloadUrl: `/api/download/${job.jobId}/${fileId}`,
    });
  }

  await storage.saveJobMeta(job.jobId, {
    jobId: job.jobId,
    createdAt: job.createdAt,
    expiresAt: job.expiresAt,
    files: savedFiles,
  });

  return {
    jobId: job.jobId,
    expiresAt: job.expiresAt,
    zipDownloadUrl: savedFiles.length > 1 ? `/api/download-zip/${job.jobId}` : null,
    files: savedFiles.map(({ storedFilename, ...pub }) => pub),
  };
}

function createAiDocumentRouter({ aiService, storage, upload, config, db, authMiddleware }) {
  const router = express.Router();

  router.post(
    '/analyze',
    upload.array('files', config.maxBatchFiles),
    async (req, res) => {
      try {
        const files = req.files || [];
        if (files.length === 0) {
          return res.status(400).json({ error: 'Unggah minimal 1 dokumen PDF terlebih dahulu.' });
        }

        const mode = ['summary', 'invoice', 'contract', 'study'].includes(req.body.mode)
          ? req.body.mode
          : 'summary';
        const language = req.body.language === 'en' ? 'en' : 'id';
        const customQuestion = String(req.body.customQuestion || '').trim();

        // Freemium Hook enforcement
        const enforce = config.saas && config.saas.enforcePlans;
        const isPro = Boolean(req.isPro);

        if (enforce && !isPro) {
          if (files.length > 1) {
            return res.status(403).json({
              code: 'PRO_REQUIRED',
              upgradeRequired: true,
              error:
                'Analisis batch banyak dokumen sekaligus khusus Kompress Pro. Coba 1 dokumen dulu secara gratis atau Upgrade ke Pro!',
            });
          }

          const aiUsedToday = await db.countDailyUsageByTool({
            userId: req.user ? req.user.id : null,
            clientIp: req.clientIp || '',
            tool: 'ai-document',
          });
          const freeLimit = config.ai ? config.ai.freeDailyQuota : 1;
          if (aiUsedToday >= freeLimit) {
            return res.status(429).json({
              code: 'AI_QUOTA_EXCEEDED',
              upgradeRequired: true,
              error: `Kuota coba gratis AI Dokumen (${freeLimit}×/hari) sudah terpakai. Upgrade ke Kompress Pro untuk analisis tak terbatas hingga 100 halaman & batch invoice!`,
            });
          }
        } else if (enforce && isPro && authMiddleware) {
          // Pro users still obey their generous daily quota
          const usedToday = await db.countDailyUsage({
            userId: req.user ? req.user.id : null,
            clientIp: req.clientIp || '',
          });
          if (usedToday >= (req.plan?.daily_quota || 500)) {
            return res.status(429).json({
              code: 'QUOTA_EXCEEDED',
              upgradeRequired: false,
              error: 'Kuota harian paket Anda sudah tercapai.',
            });
          }
        }

        if (authMiddleware && !authMiddleware.validateUploadLimits(req, res)) {
          return;
        }

        const maxPages = isPro
          ? config.ai?.proMaxPages || 100
          : config.ai?.freeMaxPages || 5;

        const targetFiles = mode === 'invoice' ? files : [files[0]];
        const analysis = await aiService.analyzeDocuments(targetFiles, {
          mode,
          language,
          maxPages,
          customQuestion,
        });

        const baseName = storage.sanitizeBaseName(targetFiles[0].originalname);
        const outputs = [];

        if (mode === 'invoice' && analysis.csvBuffer) {
          outputs.push({
            buffer: analysis.csvBuffer,
            baseName: `${baseName}-ekstrak-invoice`,
            extension: '.csv',
            mimeType: 'text/csv; charset=utf-8',
            detail: `Siap buka di Excel (${analysis.invoiceRows.length} baris)`,
          });
        }

        outputs.push({
          buffer: Buffer.from(analysis.markdown, 'utf8'),
          baseName: `${baseName}-ai-${mode}`,
          extension: '.md',
          mimeType: 'text/markdown; charset=utf-8',
          detail: `${analysis.modeLabel} (Markdown / Teks)`,
        });

        const persisted = await persistAiFiles(storage, outputs);

        const totalBytes = targetFiles.reduce((s, f) => s + (f.buffer ? f.buffer.length : 0), 0);
        if (db) {
          await db
            .recordUsage({
              userId: req.user ? req.user.id : null,
              clientIp: req.clientIp || '',
              tool: 'ai-document',
              fileCount: targetFiles.length,
              totalBytes,
            })
            .catch(() => {});
        }

        const truncatedForFree = Boolean(!isPro && analysis.totalSourcePages > maxPages);

        return res.json({
          ...persisted,
          storage: storage.getInfo(),
          aiResult: {
            mode: analysis.mode,
            modeLabel: analysis.modeLabel,
            provider: analysis.provider,
            model: analysis.model,
            markdown: analysis.markdown,
            invoiceRows: analysis.invoiceRows,
            totalSourcePages: analysis.totalSourcePages,
            totalAnalyzedPages: analysis.totalAnalyzedPages,
            usedOcr: analysis.usedOcr,
            truncatedForFree,
            freeMaxPages: maxPages,
          },
        });
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal menganalisis dokumen dengan AI.' });
      }
    }
  );

  return router;
}

module.exports = { createAiDocumentRouter };

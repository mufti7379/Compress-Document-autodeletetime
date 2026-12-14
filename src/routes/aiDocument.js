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

  // Ephemeral in-memory AI chat sessions & async background jobs (immune to Cloudflare 100s HTTP 524!)
  const sessions = new Map();
  const aiJobs = new Map();

  function pruneMaps() {
    const now = Date.now();
    for (const [id, s] of sessions.entries()) {
      if (now > s.expiresAt) sessions.delete(id);
    }
    if (sessions.size > 100) {
      const oldestKey = sessions.keys().next().value;
      if (oldestKey) sessions.delete(oldestKey);
    }
    for (const [id, j] of aiJobs.entries()) {
      if (now > j.expiresAt) aiJobs.delete(id);
    }
    if (aiJobs.size > 150) {
      const oldestJob = aiJobs.keys().next().value;
      if (oldestJob) aiJobs.delete(oldestJob);
    }
  }

  function buildFullConversationMarkdown(session) {
    const lines = [
      `# Hasil Analisis & Tanya Jawab AI — ${session.filename}`,
      '',
      `- **Mode:** ${session.modeLabel}`,
      `- **Halaman Dianalisis:** ${session.totalAnalyzedPages} / ${session.totalSourcePages}`,
      '',
      '---',
      '',
    ];

    for (const turn of session.messages) {
      if (turn.role === 'user') {
        lines.push(`## Pertanyaan`, '', `> ${turn.content}`, '');
      } else {
        lines.push(turn.content, '');
        if (Array.isArray(turn.webSources) && turn.webSources.length > 0) {
          lines.push('### Referensi Web Eksternal', '');
          for (const src of turn.webSources) {
            lines.push(`- **[Web ${src.index}]** [${src.title}](${src.url})`);
          }
          lines.push('');
        }
        lines.push('---', '');
      }
    }
    return lines.join('\n');
  }

  router.post(
    '/analyze',
    upload.array('files', config.maxBatchFiles),
    async (req, res) => {
      try {
        pruneMaps();
        const files = req.files || [];
        const mode = ['qa', 'summary', 'invoice', 'contract', 'study', 'web'].includes(req.body.mode)
          ? req.body.mode
          : 'qa';
        const language = req.body.language === 'en' ? 'en' : 'id';
        const detailLevel = req.body.detailLevel === 'brief' ? 'brief' : 'detailed';
        const customQuestion = String(req.body.customQuestion || '').trim();
        const webSearch =
          req.body.webSearch === 'true' || req.body.webSearch === true || mode === 'web';
        const wantAsync = req.body.async === 'true' || req.body.async === true;

        if (files.length === 0 && !(webSearch && customQuestion)) {
          return res.status(400).json({
            error:
              'Unggah minimal 1 dokumen PDF, atau aktifkan Pencarian Web lalu ketik pertanyaan riset Anda.',
          });
        }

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
              error: `Kuota coba gratis AI Dokumen (${freeLimit}×/hari) sudah terpakai. Upgrade ke Kompress Pro untuk analisis tak terbatas hingga 100 halaman & tanya jawab tanpa batas!`,
            });
          }
        } else if (enforce && isPro && authMiddleware) {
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
        const targetFiles = files.length === 0 ? [] : mode === 'invoice' ? files : [files[0]];
        const isWebOnly = targetFiles.length === 0;
        const ownerUserId = req.user ? req.user.id : null;
        const ownerIp = req.clientIp || '';

        const executeAnalyze = async (onStage, onChunk = null) => {
          onStage(
            isWebOnly
              ? 'Mencari referensi Web terbaru dengan AI...'
              : 'Membersihkan teks PDF & membangun indeks chunk RAG...'
          );
          const analysis = await aiService.analyzeDocuments(targetFiles, {
            mode,
            language,
            detailLevel,
            maxPages,
            customQuestion,
            webSearch,
            isPro,
            onStage,
            onChunk,
          });

          onStage('Menyimpan hasil dokumen ke penyimpanan...');
          const sessionId = crypto.randomUUID();
          const ttlMs = config.cleanupTtlMs || 30 * 60 * 1000;
          const initialUserPrompt =
            customQuestion ||
            (mode === 'qa'
              ? 'Jabarkan seluruh isi penting dokumen ini secara lengkap.'
              : `${analysis.modeLabel}`);

          const sessionObj = {
            sessionId,
            ownerUserId,
            ownerIp,
            isWebOnly,
            webSearchDefault: webSearch,
            filename: isWebOnly
              ? 'riset-web-ai'
              : targetFiles.map((f) => f.originalname).join(', '),
            baseName: isWebOnly
              ? storage.sanitizeBaseName(customQuestion.slice(0, 40) || 'riset-web-ai')
              : storage.sanitizeBaseName(targetFiles[0].originalname),
            mode: analysis.mode,
            modeLabel: analysis.modeLabel,
            language,
            pages: Array.isArray(analysis.pages) ? analysis.pages : [],
            chunks: Array.isArray(analysis.chunks) ? analysis.chunks : [],
            staticCachePrefix: analysis.staticCachePrefix || null,
            staticCachePrefixHybrid: analysis.staticCachePrefixHybrid || null,
            contextText: analysis.combinedContext || '',
            totalSourcePages: analysis.totalSourcePages,
            totalAnalyzedPages: analysis.totalAnalyzedPages,
            followupCount: 0,
            messages: [
              { role: 'user', content: initialUserPrompt },
              {
                role: 'assistant',
                content: analysis.markdown,
                webSources: analysis.webSources || [],
              },
            ],
            expiresAt: Date.now() + ttlMs,
          };
          sessions.set(sessionId, sessionObj);

          const baseName = sessionObj.baseName;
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
            buffer: Buffer.from(buildFullConversationMarkdown(sessionObj), 'utf8'),
            baseName: `${baseName}-ai-${analysis.mode}`,
            extension: '.md',
            mimeType: 'text/markdown; charset=utf-8',
            detail: `${analysis.modeLabel} (Markdown)`,
          });

          const persisted = await persistAiFiles(storage, outputs);

          const totalBytes = targetFiles.reduce((s, f) => s + (f.buffer ? f.buffer.length : 0), 0);
          if (db) {
            await db
              .recordUsage({
                userId: ownerUserId,
                clientIp: ownerIp,
                tool: 'ai-document',
                fileCount: Math.max(1, targetFiles.length),
                totalBytes,
              })
              .catch(() => {});
          }

          const truncatedForFree = Boolean(!isPro && !isWebOnly && analysis.totalSourcePages > maxPages);
          const freeFollowups = config.ai?.freeFollowups ?? 2;

          return {
            ...persisted,
            storage: storage.getInfo(),
            aiResult: {
              sessionId,
              mode: analysis.mode,
              modeLabel: analysis.modeLabel,
              isWebOnly,
              webSearchEnabled: webSearch,
              webSources: analysis.webSources || [],
              webQuery: analysis.webQuery || '',
              webProvider: analysis.webProvider || 'none',
              provider: analysis.provider,
              model: analysis.model,
              initialPrompt: initialUserPrompt,
              markdown: analysis.markdown,
              invoiceRows: analysis.invoiceRows,
              totalSourcePages: analysis.totalSourcePages,
              totalAnalyzedPages: analysis.totalAnalyzedPages,
              usedOcr: analysis.usedOcr,
              ragStats: analysis.ragStats || null,
              truncatedForFree,
              freeMaxPages: maxPages,
              remainingFollowups: isPro ? null : freeFollowups,
              exportTranscriptUrl: `/api/ai/export/${sessionId}`,
            },
          };
        };

        if (wantAsync) {
          const aiJobId = crypto.randomUUID();
          const jobEntry = {
            aiJobId,
            ownerUserId,
            ownerIp,
            status: 'processing',
            stage: 'Memulai analisis PDF dengan AI...',
            partialText: '',
            startedAt: Date.now(),
            expiresAt: Date.now() + 20 * 60 * 1000,
            result: null,
            error: null,
          };
          aiJobs.set(aiJobId, jobEntry);

          // Run in background so Cloudflare never hits 100s HTTP 524!
          executeAnalyze(
            (st) => {
              jobEntry.stage = st;
            },
            (partial) => {
              jobEntry.partialText = partial;
              jobEntry.stage = 'AI sedang menulis penjabaran...';
            }
          )
            .then((result) => {
              jobEntry.status = 'done';
              jobEntry.stage = 'Selesai';
              jobEntry.result = result;
            })
            .catch((err) => {
              jobEntry.status = 'error';
              jobEntry.error = err.message || 'Gagal menganalisis dokumen dengan AI.';
            });

          return res.status(202).json({
            async: true,
            aiJobId,
            status: 'processing',
            pollUrl: `/api/ai/jobs/${aiJobId}`,
          });
        }

        const result = await executeAnalyze(() => {});
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal menganalisis dokumen dengan AI.' });
      }
    }
  );

  // Follow-up interactive Q&A on an already-uploaded PDF session (supports async to avoid HTTP 524)
  router.post('/chat', async (req, res) => {
    try {
      pruneMaps();
      const sessionId = String(req.body.sessionId || '').trim();
      const question = String(req.body.question || '').trim();
      const wantAsync = req.body.async === 'true' || req.body.async === true;

      if (!sessionId || !sessions.has(sessionId)) {
        return res.status(404).json({
          error: 'Sesi tanya jawab dokumen sudah kedaluwarsa. Unggah ulang PDF untuk memulai sesi baru.',
        });
      }
      if (!question) {
        return res.status(400).json({ error: 'Ketik pertanyaan Anda terlebih dahulu.' });
      }

      const session = sessions.get(sessionId);
      const isOwner =
        (session.ownerUserId && req.user && session.ownerUserId === req.user.id) ||
        (!session.ownerUserId && session.ownerIp === (req.clientIp || '')) ||
        (req.user && req.user.role === 'admin');

      if (!isOwner) {
        return res.status(403).json({ error: 'Akses sesi dokumen tidak diizinkan.' });
      }

      const enforce = config.saas && config.saas.enforcePlans;
      const isPro = Boolean(req.isPro);
      const freeFollowups = config.ai?.freeFollowups ?? 2;
      const useWebSearch =
        req.body.webSearch === 'true' ||
        req.body.webSearch === true ||
        Boolean(session.isWebOnly);

      if (enforce && !isPro && session.followupCount >= freeFollowups) {
        return res.status(429).json({
          code: 'AI_FOLLOWUP_LIMIT',
          upgradeRequired: true,
          error: `Batas pertanyaan lanjutan gratis (${freeFollowups}×) tercapai. Upgrade ke Kompress Pro untuk tanya jawab tanpa batas pada seluruh dokumen!`,
        });
      }

      const executeChat = async (onStage = null, onChunk = null) => {
        const reply = await aiService.chatWithDocument({
          pages: session.pages,
          chunks: session.chunks,
          staticCachePrefix: session.staticCachePrefix,
          staticCachePrefixHybrid: session.staticCachePrefixHybrid,
          contextText: session.contextText,
          filename: session.filename,
          isWebOnly: Boolean(session.isWebOnly),
          webSearch: useWebSearch,
          question,
          history: session.messages,
          language: session.language,
          isPro,
          onStage,
          onChunk,
        });

        session.followupCount += 1;
        session.messages.push({ role: 'user', content: question });
        session.messages.push({
          role: 'assistant',
          content: reply.answer,
          webSources: reply.webSources || [],
        });

        return {
          sessionId,
          question,
          answer: reply.answer,
          provider: reply.provider,
          model: reply.model,
          strategy: reply.strategy || null,
          chunksUsed: reply.chunksUsed ?? null,
          chunksTotal: reply.chunksTotal ?? null,
          webSources: reply.webSources || [],
          webQuery: reply.webQuery || '',
          remainingFollowups: isPro ? null : Math.max(0, freeFollowups - session.followupCount),
          exportTranscriptUrl: `/api/ai/export/${sessionId}`,
        };
      };

      if (wantAsync) {
        const aiJobId = crypto.randomUUID();
        const jobEntry = {
          aiJobId,
          ownerUserId: req.user ? req.user.id : null,
          ownerIp: req.clientIp || '',
          status: 'processing',
          stage: useWebSearch
            ? 'Mencari referensi Web & memilih konteks relevan...'
            : 'Memilih halaman relevan & mengirim ke AI...',
          partialText: '',
          startedAt: Date.now(),
          expiresAt: Date.now() + 20 * 60 * 1000,
          result: null,
          error: null,
        };
        aiJobs.set(aiJobId, jobEntry);

        executeChat(
          (st) => {
            jobEntry.stage = st;
          },
          (partial) => {
            jobEntry.partialText = partial;
            jobEntry.stage = 'AI sedang menulis jawaban...';
          }
        )
          .then((result) => {
            jobEntry.status = 'done';
            jobEntry.result = result;
          })
          .catch((err) => {
            jobEntry.status = 'error';
            jobEntry.error = err.message || 'Gagal menjawab pertanyaan.';
          });

        return res.status(202).json({
          async: true,
          aiJobId,
          status: 'processing',
          pollUrl: `/api/ai/jobs/${aiJobId}`,
        });
      }

      const result = await executeChat();
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menjawab pertanyaan.' });
    }
  });

  // Poll status of async AI job (fast <10ms response, completely avoids Cloudflare 524!)
  router.get('/jobs/:aiJobId', (req, res) => {
    pruneMaps();
    const job = aiJobs.get(req.params.aiJobId);
    if (!job) {
      return res.status(404).json({ error: 'Proses AI tidak ditemukan atau sudah kedaluwarsa.' });
    }

    const isOwner =
      (job.ownerUserId && req.user && job.ownerUserId === req.user.id) ||
      (!job.ownerUserId && job.ownerIp === (req.clientIp || '')) ||
      (req.user && req.user.role === 'admin');

    if (!isOwner) {
      return res.status(403).json({ error: 'Akses proses AI tidak diizinkan.' });
    }

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      aiJobId: job.aiJobId,
      status: job.status,
      stage: job.stage,
      partialText: job.partialText || '',
      elapsedSec: Math.round((Date.now() - job.startedAt) / 1000),
      result: job.status === 'done' ? job.result : null,
      error: job.status === 'error' ? job.error : null,
    });
  });

  // Export complete Q&A + detailed breakdown as downloadable Markdown (.md)
  router.get('/export/:sessionId', (req, res) => {
    pruneMaps();
    const session = sessions.get(req.params.sessionId);
    if (!session) {
      return res.status(404).json({ error: 'Sesi dokumen tidak ditemukan atau sudah kedaluwarsa.' });
    }
    const md = buildFullConversationMarkdown(session);
    const filename = `${session.baseName}-tanya-jawab-ai.md`;
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader('Content-Disposition', storage.buildContentDisposition(filename));
    return res.send(md);
  });

  return router;
}

module.exports = { createAiDocumentRouter };

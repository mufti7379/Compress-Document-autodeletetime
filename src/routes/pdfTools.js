const express = require('express');
const crypto = require('crypto');
const pdfTools = require('../services/pdfTools');

async function persistOutputs(storage, items) {
  const job = await storage.createJob();
  const usedNames = new Set();
  const savedFiles = [];

  for (const item of items) {
    const fileId = crypto.randomUUID().slice(0, 12);
    const ext = item.extension || '.pdf';
    const mimeType = item.mimeType || 'application/pdf';
    const safeBase = storage.sanitizeBaseName(item.baseName || 'dokumen');

    let outputName = `${safeBase}${ext}`;
    let suffix = 2;
    while (usedNames.has(outputName.toLowerCase())) {
      outputName = `${safeBase}-${suffix}${ext}`;
      suffix += 1;
    }
    usedNames.add(outputName.toLowerCase());

    const storedFilename = `${fileId}${ext}`;
    await storage.putOutputFile(job.jobId, storedFilename, item.buffer, {
      contentType: mimeType,
      originalName: outputName,
    });

    savedFiles.push({
      id: fileId,
      outputName,
      storedFilename,
      mimeType,
      size: item.buffer.length,
      pageCount: item.pageCount ?? null,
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
    storage: storage.getInfo(),
    zipDownloadUrl: savedFiles.length > 1 ? `/api/download-zip/${job.jobId}` : null,
    files: savedFiles.map(({ storedFilename, ...pub }) => pub),
  };
}

function createPdfToolsRouter({ storage, upload, config, db, authMiddleware }) {
  const router = express.Router();

  const guard = (tool, proOnly = false) =>
    authMiddleware ? authMiddleware.enforcePlan({ tool, proOnly }) : (_req, _res, next) => next();

  const checkUpload = (req, res) =>
    authMiddleware ? authMiddleware.validateUploadLimits(req, res) : true;

  const logUsage = async (req, tool, filesArr) => {
    if (!db) return;
    const totalBytes = filesArr.reduce((sum, f) => sum + (f && f.buffer ? f.buffer.length : 0), 0);
    await db
      .recordUsage({
        userId: req.user ? req.user.id : null,
        clientIp: req.clientIp || '',
        tool,
        fileCount: filesArr.length || 1,
        totalBytes,
      })
      .catch(() => {});
  };

  // Inspect PDF page count / encryption status (free helper)
  router.post('/inspect', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      const info = await pdfTools.inspectPdf(req.file.buffer);
      return res.json(info);
    } catch (err) {
      return res.status(400).json({ error: `Gagal membaca PDF: ${err.message}` });
    }
  });

  // Render thumbnails for Visual Page Editor & E-Signature preview (Pro tools helper)
  router.post('/thumbnails', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const dpi = Number(req.body.dpi || 65);
      const maxPages = Math.min(40, Number(req.body.maxPages || 30));
      const data = await pdfTools.renderPageThumbnails(req.file.buffer, { maxPages, dpi });
      return res.json(data);
    } catch (err) {
      return res.status(400).json({ error: `Gagal memuat preview halaman: ${err.message}` });
    }
  });

  // 1. Merge PDFs (Free + Pro)
  router.post(
    '/merge',
    guard('merge', false),
    upload.array('files', config.maxBatchFiles),
    async (req, res) => {
      try {
        const files = req.files || [];
        if (files.length < 2) {
          return res.status(400).json({ error: 'Pilih minimal 2 file PDF untuk digabungkan.' });
        }
        if (!checkUpload(req, res)) return;
        const { buffer, pageCount } = await pdfTools.mergePdfs(files.map((f) => f.buffer));
        const baseName = (req.body.outputName || '').trim() || 'gabungan-pdf';
        const result = await persistOutputs(storage, [
          {
            buffer,
            baseName,
            extension: '.pdf',
            mimeType: 'application/pdf',
            pageCount,
            detail: `Gabungan ${files.length} dokumen (${pageCount} halaman)`,
          },
        ]);
        await logUsage(req, 'merge', files);
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal menggabungkan PDF.' });
      }
    }
  );

  // 2. Organize PDF (Free + Pro)
  router.post('/organize', guard('organize', false), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const mode = req.body.mode || 'extract';
      const pages = req.body.pages || '';
      const angle = Number(req.body.angle || 90);

      const { outputs, totalSourcePages } = await pdfTools.organizePdf(req.file.buffer, {
        mode,
        pages,
        angle,
      });

      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const modeLabels = {
        extract: 'ekstrak',
        split_all: 'hal',
        delete: 'edit',
        rotate: `putar-${angle}`,
      };
      const tag = modeLabels[mode] || 'hasil';

      const items = outputs.map((out) => ({
        buffer: out.buffer,
        baseName: out.pageNumber ? `${sourceBase}-${tag}-${out.pageNumber}` : `${sourceBase}-${tag}`,
        extension: '.pdf',
        mimeType: 'application/pdf',
        pageCount: out.pageCount,
        detail:
          mode === 'split_all'
            ? `Halaman ${out.pageNumber} dari ${totalSourcePages}`
            : mode === 'rotate'
            ? `Diputar ${angle}° (${out.pageCount} halaman)`
            : `${out.pageCount} halaman (dari ${totalSourcePages} hal. awal)`,
      }));

      const result = await persistOutputs(storage, items);
      await logUsage(req, 'organize', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal memproses halaman PDF.' });
    }
  });

  // 3a. Images to PDF (Free + Pro)
  router.post(
    '/images-to-pdf',
    guard('images-to-pdf', false),
    upload.array('files', config.maxBatchFiles),
    async (req, res) => {
      try {
        const files = req.files || [];
        if (files.length === 0) {
          return res.status(400).json({ error: 'Unggah minimal 1 gambar (JPG/PNG/WebP).' });
        }
        if (!checkUpload(req, res)) return;
        const { buffer, pageCount } = await pdfTools.imagesToPdf(files, {
          pageSize: req.body.pageSize,
          orientation: req.body.orientation,
          margin: req.body.margin,
        });
        const baseName = (req.body.outputName || '').trim() || 'gambar-ke-pdf';
        const result = await persistOutputs(storage, [
          {
            buffer,
            baseName,
            extension: '.pdf',
            mimeType: 'application/pdf',
            pageCount,
            detail: `${pageCount} gambar digabung menjadi PDF`,
          },
        ]);
        await logUsage(req, 'images-to-pdf', files);
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal mengonversi gambar ke PDF.' });
      }
    }
  );

  // 3b. PDF to Images (PRO)
  router.post('/pdf-to-images', guard('pdf-to-images', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const { images, engine } = await pdfTools.pdfToImages(req.file.buffer, {
        format: req.body.format,
        dpi: req.body.dpi,
        pages: req.body.pages,
      });
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const items = images.map((img) => ({
        buffer: img.buffer,
        baseName: `${sourceBase}-hal-${String(img.pageNumber).padStart(2, '0')}`,
        extension: img.extension,
        mimeType: img.mimeType,
        detail: `Halaman ${img.pageNumber} (${engine})`,
      }));
      const result = await persistOutputs(storage, items);
      await logUsage(req, 'pdf-to-images', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengonversi PDF ke gambar.' });
    }
  });

  // 4. Watermark & Page Numbers (Free + Pro)
  router.post('/annotate', guard('annotate', false), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const { buffer, pageCount } = await pdfTools.annotatePdf(req.file.buffer, {
        watermarkText: req.body.watermarkText,
        watermarkOpacity: req.body.watermarkOpacity,
        watermarkSize: req.body.watermarkSize,
        watermarkAngle: req.body.watermarkAngle,
        watermarkColor: req.body.watermarkColor,
        watermarkPosition: req.body.watermarkPosition,
        addPageNumbers: req.body.addPageNumbers === 'true' || req.body.addPageNumbers === true,
        pageNumberFormat: req.body.pageNumberFormat,
        pageNumberPosition: req.body.pageNumberPosition,
        pageNumberStart: req.body.pageNumberStart,
        pageNumberSize: req.body.pageNumberSize,
        pageNumberColor: req.body.pageNumberColor,
        pages: req.body.pages,
      });

      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer,
          baseName: `${sourceBase}-stamped`,
          extension: '.pdf',
          mimeType: 'application/pdf',
          pageCount,
          detail: `Watermark / Nomor halaman diterapkan (${pageCount} hal.)`,
        },
      ]);
      await logUsage(req, 'annotate', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menambahkan watermark/nomor halaman.' });
    }
  });

  // 5a. Protect PDF (PRO)
  router.post('/protect', guard('protect', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const { buffer } = await pdfTools.protectPdf(req.file.buffer, {
        userPassword: req.body.userPassword,
        ownerPassword: req.body.ownerPassword,
        allowPrint: req.body.allowPrint !== 'false',
        allowCopy: req.body.allowCopy !== 'false',
      });
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer,
          baseName: `${sourceBase}-protected`,
          extension: '.pdf',
          mimeType: 'application/pdf',
          detail: 'Terenkripsi AES-256 (qpdf)',
        },
      ]);
      await logUsage(req, 'protect', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengunci PDF.' });
    }
  });

  // 5b. Unlock PDF (PRO)
  router.post('/unlock', guard('unlock', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const { buffer, pageCount } = await pdfTools.unlockPdf(
        req.file.buffer,
        req.body.password || ''
      );
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer,
          baseName: `${sourceBase}-unlocked`,
          extension: '.pdf',
          mimeType: 'application/pdf',
          pageCount,
          detail: 'Password PDF berhasil dihapus',
        },
      ]);
      await logUsage(req, 'unlock', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal membuka kunci PDF.' });
    }
  });

  // 6. Office to PDF (PRO)
  router.post(
    '/office-to-pdf',
    guard('office-to-pdf', true),
    upload.array('files', config.maxBatchFiles),
    async (req, res) => {
      try {
        const files = req.files || [];
        if (files.length === 0) {
          return res.status(400).json({ error: 'Unggah minimal 1 dokumen Office (DOCX, XLSX, PPTX).' });
        }
        if (!checkUpload(req, res)) return;
        const items = [];
        for (const file of files) {
          const converted = await pdfTools.officeToPdf(file.buffer, file.originalname);
          items.push({
            buffer: converted.buffer,
            baseName: storage.sanitizeBaseName(file.originalname),
            extension: '.pdf',
            mimeType: 'application/pdf',
            pageCount: converted.pageCount,
            detail: `Dikonversi dari ${file.originalname} (LibreOffice)`,
          });
        }
        const result = await persistOutputs(storage, items);
        await logUsage(req, 'office-to-pdf', files);
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal mengonversi dokumen Office ke PDF.' });
      }
    }
  );

  // 7. Visual Page Editor (PRO)
  router.post('/visual-edit', guard('visual-edit', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      let operations = [];
      try {
        operations =
          typeof req.body.operations === 'string'
            ? JSON.parse(req.body.operations)
            : req.body.operations;
      } catch {
        return res.status(400).json({ error: 'Format data operasi halaman tidak valid.' });
      }

      const { buffer, pageCount, totalSourcePages } = await pdfTools.visualEditPdf(
        req.file.buffer,
        operations
      );
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer,
          baseName: `${sourceBase}-edited`,
          extension: '.pdf',
          mimeType: 'application/pdf',
          pageCount,
          detail: `${pageCount} halaman tersimpan (dari ${totalSourcePages} hal. awal)`,
        },
      ]);
      await logUsage(req, 'visual-edit', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menyimpan perubahan halaman.' });
    }
  });

  // 8. Digital E-Signature (PRO)
  router.post(
    '/sign',
    guard('sign', true),
    upload.fields([
      { name: 'file', maxCount: 1 },
      { name: 'signature', maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        const pdfFile = req.files && req.files.file ? req.files.file[0] : null;
        if (!pdfFile) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
        req.file = pdfFile;
        if (!checkUpload(req, res)) return;

        let sigBuffer =
          req.files && req.files.signature && req.files.signature[0]
            ? req.files.signature[0].buffer
            : null;

        if (!sigBuffer && req.body.signatureDataUrl) {
          const match = String(req.body.signatureDataUrl).match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
          if (match) {
            sigBuffer = Buffer.from(match[1], 'base64');
          }
        }

        if (!sigBuffer) {
          return res.status(400).json({ error: 'Buat atau unggah tanda tangan terlebih dahulu.' });
        }

        const { buffer, pageCount, signedPages } = await pdfTools.signPdf(
          pdfFile.buffer,
          sigBuffer,
          {
            pageNumber: req.body.pageNumber,
            applyAllPages: req.body.applyAllPages === 'true',
            xRatio: req.body.xRatio,
            yRatio: req.body.yRatio,
            widthRatio: req.body.widthRatio,
            caption: req.body.caption,
          }
        );

        const sourceBase = storage.sanitizeBaseName(pdfFile.originalname);
        const result = await persistOutputs(storage, [
          {
            buffer,
            baseName: `${sourceBase}-signed`,
            extension: '.pdf',
            mimeType: 'application/pdf',
            pageCount,
            detail: `Ditandatangani pada ${signedPages} halaman`,
          },
        ]);
        await logUsage(req, 'sign', [pdfFile]);
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal menandatangani PDF.' });
      }
    }
  );

  // 9. PDF to Word DOCX (PRO)
  router.post('/pdf-to-word', guard('pdf-to-word', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const { buffer, pageCount, usedOcr } = await pdfTools.pdfToWord(req.file.buffer);
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer,
          baseName: sourceBase,
          extension: '.docx',
          mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          pageCount: pageCount || null,
          detail: usedOcr
            ? `Dikonversi ke Word (.docx · ${pageCount} hal. via OCR Tabel & Teks)`
            : `Dikonversi ke Microsoft Word (.docx${pageCount ? ` · ${pageCount} hal.` : ''})`,
        },
      ]);
      await logUsage(req, 'pdf-to-word', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengonversi PDF ke Word.' });
    }
  });

  // 10. OCR PDF -> Searchable PDF + Extracted TXT (PRO)
  router.post('/ocr', guard('ocr', true), upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      if (!checkUpload(req, res)) return;
      const ocr = await pdfTools.ocrPdf(req.file.buffer, {
        lang: req.body.lang,
        dpi: req.body.dpi,
        pages: req.body.pages,
      });
      const sourceBase = storage.sanitizeBaseName(req.file.originalname);
      const result = await persistOutputs(storage, [
        {
          buffer: ocr.pdfBuffer,
          baseName: `${sourceBase}-searchable`,
          extension: '.pdf',
          mimeType: 'application/pdf',
          pageCount: ocr.pageCount,
          detail: `PDF Searchable OCR (${ocr.lang}, ${ocr.pageCount} hal.)`,
        },
        {
          buffer: ocr.textBuffer,
          baseName: `${sourceBase}-teks-ocr`,
          extension: '.txt',
          mimeType: 'text/plain; charset=utf-8',
          detail: `Hasil ekstrak teks OCR (.txt)`,
        },
      ]);
      result.textPreview = ocr.textPreview;
      await logUsage(req, 'ocr', [req.file]);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menjalankan OCR PDF.' });
    }
  });

  // 10b. Live Single-Page OCR Bounding Boxes for Online PDF Editor (allows editing scanned PDFs directly!)
  router.post('/ocr-page-boxes', upload.single('image'), async (req, res) => {
    try {
      if (!req.file || !req.file.buffer) {
        return res.status(400).json({ error: 'Kirim gambar halaman PDF untuk dipindai OCR.' });
      }
      if (req.file.size > 20 * 1024 * 1024) {
        return res.status(400).json({ error: 'Ukuran gambar halaman terlalu besar (maks. 20 MB).' });
      }
      const data = await pdfTools.ocrImageBoxes(req.file.buffer, {
        lang: req.body.lang || 'ind+eng',
      });
      await logUsage(req, 'editor-ocr-page', [req.file]);
      return res.json(data);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menjalankan OCR pada halaman.' });
    }
  });

  // 11. Interactive Online PDF Editor — Save & Export Edited PDF (PRO ONLY!)
  router.post(
    '/editor-save',
    guard('pdf-editor-save', true),
    upload.single('file'),
    async (req, res) => {
      try {
        if (!req.file) {
          return res.status(400).json({ error: 'Unggah dokumen PDF sumber terlebih dahulu.' });
        }
        if (!checkUpload(req, res)) return;

        let payload = {};
        try {
          payload = req.body.payload ? JSON.parse(req.body.payload) : {};
        } catch {
          return res.status(400).json({ error: 'Format data editan tidak valid.' });
        }

        const { buffer, pageCount, appliedCount } = await pdfTools.saveEditedPdf(
          req.file.buffer,
          payload
        );

        const sourceBase = storage.sanitizeBaseName(req.body.outputName || req.file.originalname);
        const result = await persistOutputs(storage, [
          {
            buffer,
            baseName: `${sourceBase}-edited`,
            extension: '.pdf',
            mimeType: 'application/pdf',
            pageCount,
            detail: `PDF Diedit (${appliedCount} elemen, ${pageCount} hal.)`,
          },
        ]);
        await logUsage(req, 'pdf-editor-save', [req.file]);
        return res.json(result);
      } catch (err) {
        return res.status(400).json({ error: err.message || 'Gagal menyimpan hasil edit PDF.' });
      }
    }
  );

  return router;
}

module.exports = { createPdfToolsRouter };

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

function createPdfToolsRouter({ storage, upload, config }) {
  const router = express.Router();

  // Inspect PDF page count / encryption status
  router.post('/inspect', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
      const info = await pdfTools.inspectPdf(req.file.buffer);
      return res.json(info);
    } catch (err) {
      return res.status(400).json({ error: `Gagal membaca PDF: ${err.message}` });
    }
  });

  // 1. Merge PDFs
  router.post('/merge', upload.array('files', config.maxBatchFiles), async (req, res) => {
    try {
      const files = req.files || [];
      if (files.length < 2) {
        return res.status(400).json({ error: 'Pilih minimal 2 file PDF untuk digabungkan.' });
      }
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menggabungkan PDF.' });
    }
  });

  // 2. Organize PDF (Extract / Split All / Delete / Rotate)
  router.post('/organize', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal memproses halaman PDF.' });
    }
  });

  // 3a. Images to PDF
  router.post('/images-to-pdf', upload.array('files', config.maxBatchFiles), async (req, res) => {
    try {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Unggah minimal 1 gambar (JPG/PNG/WebP).' });
      }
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengonversi gambar ke PDF.' });
    }
  });

  // 3b. PDF to Images
  router.post('/pdf-to-images', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengonversi PDF ke gambar.' });
    }
  });

  // 4. Watermark & Page Numbers
  router.post('/annotate', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal menambahkan watermark/nomor halaman.' });
    }
  });

  // 5a. Protect PDF with password
  router.post('/protect', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengunci PDF.' });
    }
  });

  // 5b. Unlock PDF password
  router.post('/unlock', upload.single('file'), async (req, res) => {
    try {
      if (!req.file) return res.status(400).json({ error: 'Unggah 1 file PDF terlebih dahulu.' });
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal membuka kunci PDF.' });
    }
  });

  // 6. Office (DOCX, XLSX, PPTX, etc.) to PDF
  router.post('/office-to-pdf', upload.array('files', config.maxBatchFiles), async (req, res) => {
    try {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: 'Unggah minimal 1 dokumen Office (DOCX, XLSX, PPTX).' });
      }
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
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ error: err.message || 'Gagal mengonversi dokumen Office ke PDF.' });
    }
  });

  return router;
}

module.exports = { createPdfToolsRouter };

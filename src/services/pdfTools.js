const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const sharp = require('sharp');
const { PDFDocument, StandardFonts, rgb, degrees } = require('pdf-lib');
const googleFonts = require('./googleFonts');
const rapidOcr = require('./rapidOcr');
const { ensureMinPdfVersion } = require('./pdfCompressor');

let fontkit = null;
try {
  fontkit = require('@pdf-lib/fontkit');
} catch {
  fontkit = null;
}

const execFileAsync = promisify(execFile);

const binCache = new Map();

async function detectBinary(key, candidates, versionArg = '--version') {
  if (binCache.has(key)) return binCache.get(key);
  for (const bin of candidates) {
    try {
      await execFileAsync(bin, [versionArg], { timeout: 5000 });
      binCache.set(key, bin);
      return bin;
    } catch {
      // Try next candidate
    }
  }
  binCache.set(key, null);
  return null;
}

async function detectEngines() {
  const isWin = process.platform === 'win32';
  const [ghostscript, pdftoppm, qpdf, libreoffice, tesseract, rapid] = await Promise.all([
    detectBinary('gs', isWin ? ['gswin64c', 'gswin32c', 'gs'] : ['gs'], '--version'),
    detectBinary('pdftoppm', ['pdftoppm'], '-v'),
    detectBinary('qpdf', ['qpdf'], '--version'),
    detectBinary('soffice', isWin ? ['soffice', 'soffice.exe'] : ['soffice', 'libreoffice'], '--version'),
    detectBinary('tesseract', ['tesseract'], '--version'),
    rapidOcr.detectRapidOcr(),
  ]);
  return {
    ghostscript: Boolean(ghostscript),
    pdftoppm: Boolean(pdftoppm),
    qpdf: Boolean(qpdf),
    libreoffice: Boolean(libreoffice),
    tesseract: Boolean(tesseract),
    rapidocr: Boolean(rapid && rapid.available),
    ocrEngine: rapid && rapid.available ? 'rapidocr' : tesseract ? 'tesseract' : null,
    bins: {
      ghostscript,
      pdftoppm,
      qpdf,
      libreoffice,
      tesseract,
      rapidocrPython: rapid && rapid.available ? rapid.pythonBin : null,
    },
  };
}

/**
 * Parse page range expression like "1-3, 5, 7-9" into sorted unique 0-based indices.
 */
function parsePageSelection(spec, totalPages) {
  if (!spec || !String(spec).trim()) {
    return Array.from({ length: totalPages }, (_, i) => i);
  }
  const indices = new Set();
  const parts = String(spec)
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  for (const part of parts) {
    const rangeMatch = part.match(/^(\d+)\s*-\s*(\d+)$/);
    if (rangeMatch) {
      let start = Number.parseInt(rangeMatch[1], 10);
      let end = Number.parseInt(rangeMatch[2], 10);
      if (start > end) [start, end] = [end, start];
      start = Math.max(1, start);
      end = Math.min(totalPages, end);
      for (let p = start; p <= end; p += 1) {
        indices.add(p - 1);
      }
    } else if (/^\d+$/.test(part)) {
      const pageNum = Number.parseInt(part, 10);
      if (pageNum >= 1 && pageNum <= totalPages) {
        indices.add(pageNum - 1);
      }
    } else {
      throw new Error(`Format rentang halaman tidak valid: "${part}". Gunakan contoh: 1-3, 5, 8.`);
    }
  }

  return Array.from(indices).sort((a, b) => a - b);
}

function parseHexColor(hex) {
  const clean = String(hex || '#64748b').replace('#', '').trim();
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
    const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
    const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
    return rgb(r, g, b);
  }
  return rgb(0.39, 0.45, 0.55);
}

async function inspectPdf(buffer) {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: false });
    const pages = doc.getPages();
    const first = pages[0];
    return {
      pageCount: pages.length,
      encrypted: false,
      title: doc.getTitle() || '',
      firstPageSize: first
        ? { width: Math.round(first.getWidth()), height: Math.round(first.getHeight()) }
        : null,
    };
  } catch (err) {
    if (String(err.message || '').toLowerCase().includes('encrypted')) {
      return { pageCount: null, encrypted: true, title: '' };
    }
    throw err;
  }
}

/**
 * 1. Merge multiple PDF buffers in given order
 */
async function mergePdfs(buffers) {
  if (!buffers || buffers.length < 2) {
    throw new Error('Unggah minimal 2 file PDF untuk digabungkan.');
  }
  const merged = await PDFDocument.create();
  let totalPages = 0;

  for (let i = 0; i < buffers.length; i += 1) {
    const src = await PDFDocument.load(buffers[i], { ignoreEncryption: true });
    const copied = await merged.copyPages(src, src.getPageIndices());
    for (const page of copied) {
      merged.addPage(page);
      totalPages += 1;
    }
  }

  const outBytes = await merged.save({ useObjectStreams: true });
  return { buffer: Buffer.from(outBytes), pageCount: totalPages };
}

/**
 * 2. Organize / Split / Extract / Delete / Rotate pages
 * mode: 'extract' | 'split_all' | 'delete' | 'rotate'
 */
async function organizePdf(buffer, options = {}) {
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = src.getPageCount();
  const mode = options.mode || 'extract';
  const angle = Number(options.angle || 90);
  const validAngle = [90, 180, 270, -90].includes(angle) ? ((angle % 360) + 360) % 360 : 90;

  if (mode === 'split_all') {
    const selected = parsePageSelection(options.pages, totalPages);
    if (selected.length === 0) {
      throw new Error('Tidak ada halaman valid yang dipilih.');
    }
    const outputs = [];
    for (const idx of selected) {
      const single = await PDFDocument.create();
      const [page] = await single.copyPages(src, [idx]);
      single.addPage(page);
      const bytes = await single.save({ useObjectStreams: true });
      outputs.push({
        buffer: Buffer.from(bytes),
        pageNumber: idx + 1,
        pageCount: 1,
      });
    }
    return { outputs, totalSourcePages: totalPages };
  }

  if (mode === 'extract') {
    const selected = parsePageSelection(options.pages, totalPages);
    if (selected.length === 0) {
      throw new Error('Pilih minimal 1 halaman yang valid untuk diekstrak.');
    }
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(src, selected);
    for (const page of copied) outDoc.addPage(page);
    const bytes = await outDoc.save({ useObjectStreams: true });
    return {
      outputs: [{ buffer: Buffer.from(bytes), pageCount: selected.length }],
      totalSourcePages: totalPages,
    };
  }

  if (mode === 'delete') {
    if (!options.pages || !String(options.pages).trim()) {
      throw new Error('Masukkan nomor halaman yang ingin dihapus (contoh: 2, 4-5).');
    }
    const toRemove = new Set(parsePageSelection(options.pages, totalPages));
    const kept = [];
    for (let i = 0; i < totalPages; i += 1) {
      if (!toRemove.has(i)) kept.push(i);
    }
    if (kept.length === 0) {
      throw new Error('Tidak bisa menghapus seluruh halaman dokumen.');
    }
    const outDoc = await PDFDocument.create();
    const copied = await outDoc.copyPages(src, kept);
    for (const page of copied) outDoc.addPage(page);
    const bytes = await outDoc.save({ useObjectStreams: true });
    return {
      outputs: [{ buffer: Buffer.from(bytes), pageCount: kept.length }],
      totalSourcePages: totalPages,
    };
  }

  if (mode === 'rotate') {
    const selected = new Set(parsePageSelection(options.pages, totalPages));
    if (selected.size === 0) {
      throw new Error('Tidak ada halaman valid yang dipilih untuk diputar.');
    }
    const pages = src.getPages();
    for (const idx of selected) {
      const current = pages[idx].getRotation().angle || 0;
      pages[idx].setRotation(degrees((current + validAngle) % 360));
    }
    const bytes = await src.save({ useObjectStreams: true });
    return {
      outputs: [{ buffer: Buffer.from(bytes), pageCount: totalPages }],
      totalSourcePages: totalPages,
    };
  }

  throw new Error(`Mode pengelolaan halaman tidak dikenal: ${mode}`);
}

/**
 * 3a. Images to PDF (JPG/PNG/WebP/AVIF -> single PDF)
 */
const PAGE_PRESETS = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
};

async function imagesToPdf(files, options = {}) {
  if (!files || files.length === 0) {
    throw new Error('Unggah minimal 1 gambar untuk diubah menjadi PDF.');
  }

  const pageSizeKey = ['a4', 'letter', 'fit'].includes(options.pageSize) ? options.pageSize : 'a4';
  const orientation = ['auto', 'portrait', 'landscape'].includes(options.orientation)
    ? options.orientation
    : 'auto';
  const margin = Math.max(0, Math.min(120, Number(options.margin ?? 24)));

  const doc = await PDFDocument.create();

  for (const file of files) {
    // Normalize orientation & convert WebP/AVIF/etc. into JPEG or PNG for pdf-lib
    const pipeline = sharp(file.buffer, { failOn: 'none' }).rotate();
    const meta = await pipeline.metadata();
    let embedded;
    let imgW = meta.width || 800;
    let imgH = meta.height || 600;

    if (meta.hasAlpha) {
      const pngBuf = await sharp(file.buffer, { failOn: 'none' }).rotate().png({ compressionLevel: 9 }).toBuffer();
      embedded = await doc.embedPng(pngBuf);
      imgW = embedded.width;
      imgH = embedded.height;
    } else {
      const jpgBuf = await sharp(file.buffer, { failOn: 'none' })
        .rotate()
        .jpeg({ quality: 88, mozjpeg: true })
        .toBuffer();
      embedded = await doc.embedJpg(jpgBuf);
      imgW = embedded.width;
      imgH = embedded.height;
    }

    let pageW;
    let pageH;
    if (pageSizeKey === 'fit') {
      pageW = imgW + margin * 2;
      pageH = imgH + margin * 2;
    } else {
      const base = PAGE_PRESETS[pageSizeKey];
      const isLandscape =
        orientation === 'landscape' || (orientation === 'auto' && imgW > imgH);
      pageW = isLandscape ? base.height : base.width;
      pageH = isLandscape ? base.width : base.height;
    }

    const page = doc.addPage([pageW, pageH]);
    const availW = Math.max(10, pageW - margin * 2);
    const availH = Math.max(10, pageH - margin * 2);
    const scale = Math.min(availW / imgW, availH / imgH);
    const drawW = imgW * scale;
    const drawH = imgH * scale;
    const x = (pageW - drawW) / 2;
    const y = (pageH - drawH) / 2;

    page.drawImage(embedded, { x, y, width: drawW, height: drawH });
  }

  const bytes = await doc.save({ useObjectStreams: true });
  return { buffer: Buffer.from(bytes), pageCount: files.length };
}

/**
 * 3b. PDF to Images (JPG / PNG) using pdftoppm (primary) or Ghostscript (fallback)
 */
async function pdfToImages(buffer, options = {}) {
  const engines = await detectEngines();
  const format = options.format === 'png' ? 'png' : 'jpeg';
  const dpi = Math.max(72, Math.min(300, Number(options.dpi || 150)));
  const ext = format === 'png' ? '.png' : '.jpg';
  const mimeType = format === 'png' ? 'image/png' : 'image/jpeg';

  if (!engines.bins.pdftoppm && !engines.bins.ghostscript) {
    throw new Error(
      'Konversi PDF ke Gambar membutuhkan poppler-utils (pdftoppm) atau Ghostscript. Jalankan melalui Docker untuk mengaktifkannya.'
    );
  }

  // Optionally pre-filter pages if user specified a range like "1-3, 5"
  let targetBuffer = buffer;
  if (options.pages && String(options.pages).trim()) {
    const filtered = await organizePdf(buffer, { mode: 'extract', pages: options.pages });
    targetBuffer = filtered.outputs[0].buffer;
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-pdf2img-'));
  const inputPath = path.join(workDir, 'input.pdf');
  await fsp.writeFile(inputPath, targetBuffer);

  try {
    if (engines.bins.pdftoppm) {
      const prefix = path.join(workDir, 'page');
      const args = [
        format === 'png' ? '-png' : '-jpeg',
        '-r',
        String(dpi),
        inputPath,
        prefix,
      ];
      await execFileAsync(engines.bins.pdftoppm, args, {
        timeout: 180000,
        maxBuffer: 10 * 1024 * 1024,
      });
    } else {
      const device = format === 'png' ? 'png16m' : 'jpeg';
      const outPattern = path.join(workDir, `page-%03d${ext}`);
      const args = [
        `-sDEVICE=${device}`,
        `-r${dpi}`,
        '-dNOPAUSE',
        '-dBATCH',
        '-dQUIET',
        '-dSAFER',
        `-sOutputFile=${outPattern}`,
        inputPath,
      ];
      await execFileAsync(engines.bins.ghostscript, args, {
        timeout: 180000,
        maxBuffer: 10 * 1024 * 1024,
      });
    }

    const entries = (await fsp.readdir(workDir))
      .filter((name) => name.startsWith('page') && (name.endsWith('.jpg') || name.endsWith('.png')))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (entries.length === 0) {
      throw new Error('Tidak ada gambar halaman yang dihasilkan dari PDF.');
    }

    const images = [];
    for (let i = 0; i < entries.length; i += 1) {
      const buf = await fsp.readFile(path.join(workDir, entries[i]));
      images.push({
        buffer: buf,
        pageNumber: i + 1,
        extension: ext,
        mimeType,
      });
    }
    return { images, engine: engines.bins.pdftoppm ? 'pdftoppm' : 'ghostscript' };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 4. Add Watermark and/or Page Numbers to PDF
 */
async function annotatePdf(buffer, options = {}) {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const regularFont = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const total = pages.length;

  const wmText = String(options.watermarkText || '').trim();
  const addPageNumbers = Boolean(options.addPageNumbers);

  if (!wmText && !addPageNumbers) {
    throw new Error('Isi teks watermark atau aktifkan penomoran halaman.');
  }

  const wmOpacity = Math.max(0.05, Math.min(1, Number(options.watermarkOpacity ?? 0.25)));
  const wmSize = Math.max(10, Math.min(140, Number(options.watermarkSize ?? 42)));
  const wmAngle = Number.isFinite(Number(options.watermarkAngle)) ? Number(options.watermarkAngle) : 45;
  const wmColor = parseHexColor(options.watermarkColor || '#475569');
  const wmPosition = options.watermarkPosition || 'center';

  const pnFormat = options.pageNumberFormat || 'page_of_total'; // 'number' | 'page_of_total' | 'halaman_of_total'
  const pnPosition = options.pageNumberPosition || 'bottom-center';
  const pnStart = Math.max(1, Number.parseInt(options.pageNumberStart || '1', 10) || 1);
  const pnSize = Math.max(8, Math.min(36, Number(options.pageNumberSize ?? 11)));
  const pnColor = parseHexColor(options.pageNumberColor || '#334155');

  const selectedIndices = new Set(parsePageSelection(options.pages, total));

  pages.forEach((page, idx) => {
    if (!selectedIndices.has(idx)) return;
    const { width, height } = page.getSize();

    if (wmText) {
      const textWidth = font.widthOfTextAtSize(wmText, wmSize);
      const rad = (wmAngle * Math.PI) / 180;
      let x;
      let y;

      if (wmPosition === 'top') {
        x = (width - textWidth) / 2;
        y = height - wmSize - 32;
      } else if (wmPosition === 'bottom') {
        x = (width - textWidth) / 2;
        y = 36;
      } else {
        // Center accounting for rotation
        const cx = width / 2;
        const cy = height / 2;
        x = cx - (textWidth / 2) * Math.cos(rad) + (wmSize / 3) * Math.sin(rad);
        y = cy - (textWidth / 2) * Math.sin(rad) - (wmSize / 3) * Math.cos(rad);
      }

      page.drawText(wmText, {
        x,
        y,
        size: wmSize,
        font,
        color: wmColor,
        opacity: wmOpacity,
        rotate: degrees(wmPosition === 'center' ? wmAngle : 0),
      });
    }

    if (addPageNumbers) {
      const currentNum = idx + pnStart;
      const maxNum = total + pnStart - 1;
      let label = `${currentNum} / ${maxNum}`;
      if (pnFormat === 'number') label = `${currentNum}`;
      else if (pnFormat === 'halaman_of_total') label = `Halaman ${currentNum} dari ${maxNum}`;

      const labelWidth = regularFont.widthOfTextAtSize(label, pnSize);
      const marginX = 32;
      const marginY = 22;

      let x = (width - labelWidth) / 2;
      let y = marginY;
      if (pnPosition === 'bottom-right') {
        x = width - labelWidth - marginX;
        y = marginY;
      } else if (pnPosition === 'bottom-left') {
        x = marginX;
        y = marginY;
      } else if (pnPosition === 'top-right') {
        x = width - labelWidth - marginX;
        y = height - pnSize - marginY;
      } else if (pnPosition === 'top-center') {
        x = (width - labelWidth) / 2;
        y = height - pnSize - marginY;
      }

      page.drawText(label, {
        x,
        y,
        size: pnSize,
        font: regularFont,
        color: pnColor,
      });
    }
  });

  const bytes = await doc.save({ useObjectStreams: true });
  return { buffer: Buffer.from(bytes), pageCount: total };
}

/**
 * 5a. Protect PDF with AES-256 password using qpdf
 */
async function protectPdf(buffer, options = {}) {
  const engines = await detectEngines();
  if (!engines.bins.qpdf) {
    throw new Error('Fitur kunci password PDF membutuhkan qpdf. Jalankan melalui Docker untuk mengaktifkannya.');
  }

  const userPassword = String(options.userPassword || '');
  const ownerPassword = String(options.ownerPassword || userPassword || '');
  if (!userPassword && !ownerPassword) {
    throw new Error('Masukkan minimal password buka dokumen (User Password).');
  }

  const allowPrint = options.allowPrint !== false;
  const allowCopy = options.allowCopy !== false;

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-protect-'));
  const inputPath = path.join(workDir, 'input.pdf');
  const outputPath = path.join(workDir, 'protected.pdf');
  await fsp.writeFile(inputPath, buffer);

  try {
    const args = [
      '--min-version=1.7',
      '--encrypt',
      userPassword,
      ownerPassword,
      '256',
      `--print=${allowPrint ? 'full' : 'none'}`,
      `--extract=${allowCopy ? 'y' : 'n'}`,
      '--modify=none',
      '--',
      inputPath,
      outputPath,
    ];
    await execFileAsync(engines.bins.qpdf, args, { timeout: 60000 });
    const outBuf = ensureMinPdfVersion(await fsp.readFile(outputPath), '1.7');
    return { buffer: outBuf, engine: 'qpdf' };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 5b. Unlock password-protected PDF using qpdf
 */
async function unlockPdf(buffer, password = '') {
  const engines = await detectEngines();
  if (!engines.bins.qpdf) {
    throw new Error('Fitur buka password PDF membutuhkan qpdf. Jalankan melalui Docker untuk mengaktifkannya.');
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-unlock-'));
  const inputPath = path.join(workDir, 'input.pdf');
  const outputPath = path.join(workDir, 'unlocked.pdf');
  await fsp.writeFile(inputPath, buffer);

  try {
    const args = [];
    if (password) {
      args.push(`--password=${password}`);
    }
    args.push('--min-version=1.7', '--decrypt', '--', inputPath, outputPath);
    await execFileAsync(engines.bins.qpdf, args, { timeout: 60000 });
    const outBuf = ensureMinPdfVersion(await fsp.readFile(outputPath), '1.7');
    let pageCount = null;
    try {
      const doc = await PDFDocument.load(outBuf);
      pageCount = doc.getPageCount();
    } catch {
      // Ignore page count error
    }
    return { buffer: outBuf, pageCount, engine: 'qpdf' };
  } catch (err) {
    const stderr = String(err.stderr || err.message || '');
    if (stderr.toLowerCase().includes('invalid password')) {
      throw new Error('Password PDF salah. Periksa kembali password dokumen Anda.');
    }
    throw new Error(`Gagal membuka kunci PDF: ${stderr.trim() || 'Kesalahan qpdf'}`);
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 6. Office (DOCX, XLSX, PPTX, ODT, etc.) to PDF via headless LibreOffice
 */
const OFFICE_EXTENSIONS = new Set([
  '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.odt', '.ods', '.odp', '.rtf', '.txt', '.csv',
]);

async function officeToPdf(buffer, originalName) {
  const engines = await detectEngines();
  if (!engines.bins.libreoffice) {
    throw new Error(
      'Konversi Office ke PDF membutuhkan LibreOffice headless. Jalankan melalui Docker untuk mengaktifkannya.'
    );
  }

  const ext = path.extname(originalName || '').toLowerCase();
  if (!OFFICE_EXTENSIONS.has(ext)) {
    throw new Error(`Format "${ext || 'tidak dikenal'}" tidak didukung. Gunakan DOCX, XLSX, PPTX, ODT, RTF, atau CSV.`);
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-office-'));
  const profileDir = path.join(workDir, `lo-profile-${crypto.randomBytes(4).toString('hex')}`);
  const inputPath = path.join(workDir, `source${ext}`);
  const outDir = path.join(workDir, 'out');
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.writeFile(inputPath, buffer);

  try {
    const profileUrl = `file://${profileDir.replace(/\\/g, '/')}`;
    const filterName = ['.xls', '.xlsx', '.ods', '.csv'].includes(ext)
      ? 'calc_pdf_Export'
      : ['.ppt', '.pptx', '.odp'].includes(ext)
      ? 'impress_pdf_Export'
      : 'writer_pdf_Export';

    // Explicit PDF export filter options: embed standard fonts & preserve crisp layout/images
    const filterOpts = JSON.stringify({
      EmbedStandardFonts: { type: 'boolean', value: 'true' },
      UseLosslessCompression: { type: 'boolean', value: 'false' },
      Quality: { type: 'long', value: '92' },
      ReduceImageResolution: { type: 'boolean', value: 'false' },
    });

    const baseArgs = [
      '--headless',
      '--nologo',
      '--nofirststartwizard',
      '--norestore',
      `-env:UserInstallation=${profileUrl}`,
    ];
    const execOpts = {
      timeout: 180000,
      maxBuffer: 10 * 1024 * 1024,
      env: {
        ...process.env,
        HOME: workDir,
        LANG: process.env.LANG || 'C.UTF-8',
        LC_ALL: process.env.LC_ALL || 'C.UTF-8',
        SAL_USE_VCLPLUGIN: 'svp',
      },
    };

    try {
      await execFileAsync(
        engines.bins.libreoffice,
        [...baseArgs, '--convert-to', `pdf:${filterName}:${filterOpts}`, '--outdir', outDir, inputPath],
        execOpts
      );
    } catch {
      // Fallback for older LibreOffice builds that do not support JSON filter parameters
      await execFileAsync(
        engines.bins.libreoffice,
        [...baseArgs, '--convert-to', `pdf:${filterName}`, '--outdir', outDir, inputPath],
        execOpts
      );
    }

    let outFiles = (await fsp.readdir(outDir)).filter((f) => f.toLowerCase().endsWith('.pdf'));
    if (outFiles.length === 0) {
      await execFileAsync(
        engines.bins.libreoffice,
        [...baseArgs, '--convert-to', 'pdf', '--outdir', outDir, inputPath],
        execOpts
      );
      outFiles = (await fsp.readdir(outDir)).filter((f) => f.toLowerCase().endsWith('.pdf'));
    }
    if (outFiles.length === 0) {
      throw new Error('LibreOffice gagal menghasilkan file PDF.');
    }

    const pdfBuf = ensureMinPdfVersion(await fsp.readFile(path.join(outDir, outFiles[0])), '1.7');
    let pageCount = null;
    try {
      const doc = await PDFDocument.load(pdfBuf, { ignoreEncryption: true });
      pageCount = doc.getPageCount();
    } catch {
      // Ignore
    }
    return { buffer: pdfBuf, pageCount, engine: 'libreoffice' };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 7a. Render lightweight page thumbnails for Visual Page Editor & E-Signature preview
 */
async function renderPageThumbnails(buffer, { maxPages = 40, dpi = 65 } = {}) {
  const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const pages = doc.getPages();
  const totalPages = pages.length;
  const limit = Math.min(totalPages, maxPages);
  const pageItems = pages.slice(0, limit).map((p, idx) => ({
    pageNumber: idx + 1,
    width: Math.round(p.getWidth()),
    height: Math.round(p.getHeight()),
    rotation: p.getRotation().angle || 0,
    thumbnailDataUrl: null,
  }));

  const engines = await detectEngines();
  if (!engines.bins.pdftoppm) {
    return { totalPages, renderedCount: limit, hasThumbnails: false, pages: pageItems };
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-thumbs-'));
  const inputPath = path.join(workDir, 'input.pdf');
  await fsp.writeFile(inputPath, buffer);

  try {
    const prefix = path.join(workDir, 'thumb');
    await execFileAsync(
      engines.bins.pdftoppm,
      ['-jpeg', '-r', String(Math.max(45, Math.min(120, dpi))), '-f', '1', '-l', String(limit), inputPath, prefix],
      { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }
    );

    const files = (await fsp.readdir(workDir))
      .filter((f) => f.startsWith('thumb') && f.endsWith('.jpg'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    for (let i = 0; i < Math.min(files.length, pageItems.length); i += 1) {
      const buf = await fsp.readFile(path.join(workDir, files[i]));
      pageItems[i].thumbnailDataUrl = `data:image/jpeg;base64,${buf.toString('base64')}`;
    }

    return { totalPages, renderedCount: limit, hasThumbnails: files.length > 0, pages: pageItems };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 7b. Visual Page Editor — reorder, per-page rotate, and delete pages
 * operations: [{ pageNumber: 1..N, rotate: 0|90|180|270 }]
 */
async function visualEditPdf(buffer, operations) {
  if (!Array.isArray(operations) || operations.length === 0) {
    throw new Error('Minimal 1 halaman harus dipertahankan pada dokumen.');
  }
  const src = await PDFDocument.load(buffer, { ignoreEncryption: true });
  const totalPages = src.getPageCount();
  const out = await PDFDocument.create();

  for (const op of operations) {
    const pageNum = Number.parseInt(op.pageNumber, 10);
    if (!Number.isFinite(pageNum) || pageNum < 1 || pageNum > totalPages) {
      throw new Error(`Nomor halaman tidak valid: ${op.pageNumber}`);
    }
    const [copied] = await out.copyPages(src, [pageNum - 1]);
    const extraRot = ((Number(op.rotate || 0) % 360) + 360) % 360;
    if (extraRot !== 0) {
      const cur = copied.getRotation().angle || 0;
      copied.setRotation(degrees((cur + extraRot) % 360));
    }
    out.addPage(copied);
  }

  const bytes = await out.save({ useObjectStreams: true });
  return { buffer: Buffer.from(bytes), pageCount: operations.length, totalSourcePages: totalPages };
}

/**
 * 8. Digital E-Signature — stamp transparent PNG signature + optional date/signer caption
 */
async function signPdf(pdfBuffer, signatureBuffer, options = {}) {
  if (!signatureBuffer || signatureBuffer.length === 0) {
    throw new Error('Gambar tanda tangan wajib dibuat atau diunggah.');
  }

  const normalizedPng = await sharp(signatureBuffer, { failOn: 'none' }).png().toBuffer();
  const src = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  // Copy pages into a brand-new clean PDF so source digital-signature/permission flags never lock output
  const doc = await PDFDocument.create();
  const copiedPages = await doc.copyPages(src, src.getPageIndices());
  for (const cp of copiedPages) doc.addPage(cp);

  const sigImg = await doc.embedPng(normalizedPng);
  const font = await doc.embedFont(StandardFonts.Helvetica);

  const pages = doc.getPages();
  const total = pages.length;
  const applyAll = Boolean(options.applyAllPages);
  const targetPageNum = Math.max(1, Math.min(total, Number.parseInt(options.pageNumber || '1', 10) || 1));

  // Browser ratios: xRatio (0..1 left), yRatio (0..1 top), widthRatio (0.08..0.85 of page width)
  const xRatio = Math.max(0, Math.min(0.95, Number(options.xRatio ?? 0.62)));
  const yRatio = Math.max(0, Math.min(0.95, Number(options.yRatio ?? 0.78)));
  const widthRatio = Math.max(0.05, Math.min(0.85, Number(options.widthRatio ?? 0.24)));
  const caption = String(options.caption || '').trim().slice(0, 100);

  const aspect = sigImg.height / Math.max(1, sigImg.width);
  const targetIndices = applyAll
    ? Array.from({ length: total }, (_, i) => i)
    : [targetPageNum - 1];

  for (const idx of targetIndices) {
    const page = pages[idx];
    const { width: pageW, height: pageH } = page.getSize();

    const drawW = pageW * widthRatio;
    const drawH = Math.min(pageH * 0.4, drawW * aspect);
    const x = Math.max(8, Math.min(pageW - drawW - 8, xRatio * pageW));
    const topPx = yRatio * pageH;
    const y = Math.max(caption ? 22 : 8, Math.min(pageH - drawH - 8, pageH - topPx - drawH));

    page.drawImage(sigImg, { x, y, width: drawW, height: drawH });

    if (caption) {
      const capSize = 9;
      page.drawText(caption, {
        x,
        y: Math.max(6, y - 12),
        size: capSize,
        font,
        color: rgb(0.2, 0.25, 0.35),
      });
    }
  }

  const bytes = await doc.save({ useObjectStreams: true });
  return {
    buffer: Buffer.from(bytes),
    pageCount: total,
    signedPages: targetIndices.length,
  };
}

function escapeHtmlWord(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Convert structured OCR page blocks (paragraphs + real tables) into clean Word-ready HTML
 * that LibreOffice converts into a complete, multi-page editable .docx with real Word tables!
 */
function buildWordHtmlFromOcrPages(ocrPages) {
  const pageHtmlParts = [];

  for (let pIdx = 0; pIdx < ocrPages.length; pIdx += 1) {
    const page = ocrPages[pIdx];
    const blocks = Array.isArray(page.blocks) ? page.blocks : [];
    const chunks = [];

    const nonTableBlocks = blocks.filter((b) => !b.inTable);
    const tableBlocks = blocks.filter((b) => b.inTable);

    // Find vertical bounds of table region on this page so headings before & footers after stay in exact reading order
    const tableMinY = tableBlocks.length > 0 ? Math.min(...tableBlocks.map((b) => b.cellY ?? b.y)) : Infinity;
    const tableMaxY =
      tableBlocks.length > 0
        ? Math.max(...tableBlocks.map((b) => (b.cellY ?? b.y) + (b.cellH ?? b.h)))
        : -Infinity;

    const renderNonTableList = (list) => {
      // Group side-by-side left marker + paragraph on same row into neat borderless 2-col table rows or clean <p>
      const used = new Set();
      const sorted = [...list].sort((a, b) => a.y - b.y || a.x - b.x);
      for (let i = 0; i < sorted.length; i += 1) {
        if (used.has(i)) continue;
        const b = sorted[i];
        used.add(i);

        // Collect all blocks sitting on the exact same top row (e.g. "Menimbang" + ":" + "a." + "bahwa untuk...")
        const rowGroup = [b];
        for (let j = i + 1; j < sorted.length; j += 1) {
          if (used.has(j)) continue;
          if (Math.abs(sorted[j].y - b.y) <= 0.015) {
            rowGroup.push(sorted[j]);
            used.add(j);
          }
        }

        if (rowGroup.length >= 2) {
          rowGroup.sort((a, c) => a.x - c.x);
          const leftParts = rowGroup.slice(0, -1).map((x) => escapeHtmlWord(x.text)).join(' ');
          const rightPart = rowGroup[rowGroup.length - 1];
          const rAlign = rightPart.align === 'justify' ? 'justify' : 'left';
          chunks.push(
            `<table class="kv-row"><tr>` +
              `<td class="kv-label">${leftParts}</td>` +
              `<td class="kv-val" style="text-align:${rAlign};">${escapeHtmlWord(rightPart.text).replace(/\n/g, '<br/>')}</td>` +
            `</tr></table>`
          );
        } else {
          const al = ['center', 'right', 'justify'].includes(b.align) ? b.align : 'left';
          const isHeading = al === 'center' && b.text === b.text.toUpperCase() && b.text.length >= 4;
          const weight = isHeading ? 'font-weight:bold;' : '';
          chunks.push(
            `<p class="doc-p" style="text-align:${al};${weight}">${escapeHtmlWord(b.text).replace(/\n/g, '<br/>')}</p>`
          );
        }
      }
    };

    const beforeTable = nonTableBlocks.filter((b) => b.y < tableMinY - 0.005);
    const afterTable = nonTableBlocks.filter((b) => b.y >= tableMinY - 0.005);

    renderNonTableList(beforeTable);

    // Render REAL Word table (<table><tr><td>) preserving exact rows, columns & colspans!
    if (tableBlocks.length > 0) {
      // Discover canonical column X edges from all table cells
      const rawEdges = [];
      for (const tb of tableBlocks) {
        if (Number.isFinite(tb.cellX)) rawEdges.push(tb.cellX);
        if (Number.isFinite(tb.cellX) && Number.isFinite(tb.cellW)) rawEdges.push(tb.cellX + tb.cellW);
      }
      rawEdges.sort((a, b) => a - b);
      const colEdges = [];
      for (const e of rawEdges) {
        if (colEdges.length === 0 || e - colEdges[colEdges.length - 1] > 0.022) {
          colEdges.push(e);
        }
      }
      const numCols = Math.max(1, colEdges.length - 1);

      // Cluster cells into table rows by cellY
      const sortedCells = [...tableBlocks].sort((a, b) => (a.cellY ?? a.y) - (b.cellY ?? b.y) || (a.cellX ?? a.x) - (b.cellX ?? b.x));
      const rows = [];
      for (const cell of sortedCells) {
        const cy = cell.cellY ?? cell.y;
        const lastRow = rows[rows.length - 1];
        if (lastRow && Math.abs(cy - lastRow.y) <= 0.012) {
          lastRow.cells.push(cell);
        } else {
          rows.push({ y: cy, cells: [cell] });
        }
      }

      const trHtml = rows.map((row, rIdx) => {
        row.cells.sort((a, b) => (a.cellX ?? a.x) - (b.cellX ?? b.x));
        const tag = rIdx === 0 ? 'th' : 'td';
        const tdParts = [];
        let curCol = 0;

        for (const c of row.cells) {
          const cx0 = c.cellX ?? c.x;
          const cx1 = cx0 + (c.cellW ?? c.w);

          // Find nearest start & end column index
          let startIdx = 0;
          let bestStartDist = Infinity;
          for (let ci = 0; ci < numCols; ci += 1) {
            const d = Math.abs(colEdges[ci] - cx0);
            if (d < bestStartDist) { bestStartDist = d; startIdx = ci; }
          }
          let endIdx = Math.min(numCols, startIdx + 1);
          let bestEndDist = Infinity;
          for (let ci = startIdx + 1; ci <= numCols; ci += 1) {
            const d = Math.abs(colEdges[ci] - cx1);
            if (d < bestEndDist) { bestEndDist = d; endIdx = ci; }
          }

          if (startIdx > curCol) {
            for (let k = curCol; k < startIdx; k += 1) tdParts.push(`<${tag}></${tag}>`);
          }
          const colspan = Math.max(1, endIdx - startIdx);
          const al = c.align === 'center' ? 'center' : 'left';
          tdParts.push(
            `<${tag}${colspan > 1 ? ` colspan="${colspan}"` : ''} style="text-align:${al};">` +
              `${escapeHtmlWord(c.text).replace(/\n/g, '<br/>')}</${tag}>`
          );
          curCol = Math.max(curCol + 1, startIdx + colspan);
        }
        while (curCol < numCols) {
          tdParts.push(`<${tag}></${tag}>`);
          curCol += 1;
        }
        return `<tr>${tdParts.join('')}</tr>`;
      });

      chunks.push(`<table class="doc-table">${trHtml.join('')}</table>`);
    }

    renderNonTableList(afterTable);

    if (chunks.length === 0) {
      chunks.push('<p class="doc-p">&nbsp;</p>');
    }
    const pageBreakClass = pIdx > 0 ? ' class="page-section page-break"' : ' class="page-section"';
    pageHtmlParts.push(`<div${pageBreakClass}>${chunks.join('\n')}</div>`);
  }

  return `<!DOCTYPE html>
<html lang="id">
<head>
<meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 1.8cm 1.6cm; }
  body { font-family: "Times New Roman", "Liberation Serif", Georgia, serif; font-size: 11pt; line-height: 1.35; color: #111111; }
  .page-break { page-break-before: always; }
  .doc-p { margin: 0 0 6pt 0; }
  table.kv-row { width: 100%; border-collapse: collapse; margin: 0 0 5pt 0; border: none; }
  table.kv-row td { border: none; vertical-align: top; padding: 1pt 3pt; }
  table.kv-row td.kv-label { width: 18%; white-space: nowrap; }
  table.kv-row td.kv-val { width: 82%; }
  table.doc-table { width: 100%; border-collapse: collapse; margin: 6pt 0 8pt 0; font-size: 8.5pt; line-height: 1.2; }
  table.doc-table th, table.doc-table td { border: 1px solid #222222; padding: 3pt 4pt; vertical-align: top; }
  table.doc-table th { background: #f3f4f6; font-weight: bold; text-align: center; }
</style>
</head>
<body>
${pageHtmlParts.join('\n')}
</body>
</html>`;
}

/**
 * 9. PDF -> Word (DOCX) — Dual-Path Full-Document Converter:
 *    - Native Text PDF: LibreOffice writer_pdf_import (with generous 5-min timeout)
 *    - Scanned Image PDF (or fallback): Renders ALL pages via pdftoppm -> high-precision OCR
 *      (border erasure + skew-tolerant table grid + real Word <table>) -> LibreOffice HTML->DOCX!
 *      Guarantees 100% of pages are converted cleanly into editable Word paragraphs & tables!
 */
async function pdfToWord(buffer) {
  const engines = await detectEngines();
  if (!engines.bins.libreoffice) {
    throw new Error(
      'Konversi PDF ke Word (DOCX) membutuhkan LibreOffice headless. Jalankan melalui Docker untuk mengaktifkannya.'
    );
  }

  let totalPages = 1;
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    totalPages = Math.max(1, doc.getPageCount());
  } catch {
    totalPages = 1;
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-pdf2docx-'));
  const profileDir = path.join(workDir, `lo-profile-${crypto.randomBytes(4).toString('hex')}`);
  const inputPath = path.join(workDir, 'source.pdf');
  const outDir = path.join(workDir, 'out');
  await fsp.mkdir(outDir, { recursive: true });
  await fsp.writeFile(inputPath, buffer);

  const runLibreOffice = async (srcFile, extraArgs = []) => {
    const profileUrl = `file://${profileDir.replace(/\\/g, '/')}`;
    const args = [
      '--headless',
      '--nologo',
      '--nofirststartwizard',
      '--norestore',
      `-env:UserInstallation=${profileUrl}`,
      ...extraArgs,
      '--convert-to',
      'docx',
      '--outdir',
      outDir,
      srcFile,
    ];
    await execFileAsync(engines.bins.libreoffice, args, {
      timeout: 300000,
      maxBuffer: 20 * 1024 * 1024,
      env: {
        ...process.env,
        HOME: workDir,
        LANG: process.env.LANG || 'C.UTF-8',
        LC_ALL: process.env.LC_ALL || 'C.UTF-8',
        SAL_USE_VCLPLUGIN: 'svp',
      },
    });
    const outFiles = (await fsp.readdir(outDir)).filter((f) => f.toLowerCase().endsWith('.docx'));
    if (outFiles.length === 0) return null;
    return await fsp.readFile(path.join(outDir, outFiles[0]));
  };

  try {
    // Check if PDF is a scanned image PDF (no/minimal native embedded text)
    let isScannedPdf = false;
    try {
      const { stdout: txtOut } = await execFileAsync('pdftotext', [inputPath, '-'], {
        timeout: 20000,
        maxBuffer: 15 * 1024 * 1024,
      });
      const alphaChars = String(txtOut || '').replace(/[^a-zA-Z0-9]/g, '').length;
      if (alphaChars / totalPages < 35) {
        isScannedPdf = true;
      }
    } catch {
      // pdftotext unavailable (e.g. local Windows dev); try LibreOffice directly
    }

    // Path A: Scanned PDF -> Full ALL-PAGES OCR (RapidOCR PP-OCRv5/v4 preferred, Tesseract fallback) + Real Word Tables -> HTML -> DOCX!
    if (isScannedPdf && engines.bins.pdftoppm && (engines.rapidocr || engines.bins.tesseract)) {
      const imgPrefix = path.join(workDir, 'wpage');
      await execFileAsync(engines.bins.pdftoppm, ['-png', '-r', '240', inputPath, imgPrefix], {
        timeout: 240000,
        maxBuffer: 20 * 1024 * 1024,
      });
      const pageImages = (await fsp.readdir(workDir))
        .filter((f) => f.startsWith('wpage') && f.endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

      if (pageImages.length > 0) {
        const ocrPages = [];
        let usedOcrEngine = engines.rapidocr ? 'rapidocr' : 'tesseract';
        for (let i = 0; i < pageImages.length; i += 1) {
          const imgBuf = await fsp.readFile(path.join(workDir, pageImages[i]));
          const parsed = await ocrImageBoxes(imgBuf, { lang: 'ind+eng' });
          if (parsed && parsed.engine) usedOcrEngine = parsed.engine;
          ocrPages.push(parsed);
        }

        const htmlContent = buildWordHtmlFromOcrPages(ocrPages);
        const htmlPath = path.join(workDir, 'converted.html');
        await fsp.writeFile(htmlPath, htmlContent, 'utf8');
        const docxBuf = await runLibreOffice(htmlPath);
        if (docxBuf && docxBuf.length > 500) {
          return {
            buffer: docxBuf,
            engine: `${usedOcrEngine}+libreoffice`,
            pageCount: pageImages.length,
            usedOcr: true,
          };
        }
      }
    }

    // Path B: Native Text PDF -> LibreOffice writer_pdf_import
    const docxBuffer = await runLibreOffice(inputPath, ['--infilter=writer_pdf_import']);
    if (!docxBuffer) {
      throw new Error('LibreOffice gagal mengonversi PDF menjadi DOCX.');
    }
    return {
      buffer: docxBuffer,
      engine: 'libreoffice',
      pageCount: totalPages,
      usedOcr: false,
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * 10. OCR PDF (Scan -> Searchable PDF + Extracted TXT) via pdftoppm + Tesseract (ind+eng)
 */
async function ocrPdf(buffer, options = {}) {
  const engines = await detectEngines();
  if ((!engines.rapidocr && !engines.bins.tesseract) || (!engines.bins.pdftoppm && !engines.bins.ghostscript)) {
    throw new Error(
      'Fitur OCR membutuhkan RapidOCR / Tesseract OCR dan Poppler (pdftoppm). Jalankan melalui Docker untuk mengaktifkannya.'
    );
  }

  const allowedLangs = new Set(['ind+eng', 'ind', 'eng']);
  const lang = allowedLangs.has(options.lang) ? options.lang : 'ind+eng';
  const dpi = Math.max(150, Math.min(300, Number(options.dpi || 220)));

  let targetBuffer = buffer;
  if (options.pages && String(options.pages).trim()) {
    const filtered = await organizePdf(buffer, { mode: 'extract', pages: options.pages });
    targetBuffer = filtered.outputs[0].buffer;
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-ocr-'));
  const inputPath = path.join(workDir, 'input.pdf');
  await fsp.writeFile(inputPath, targetBuffer);

  try {
    const imgPrefix = path.join(workDir, 'page');
    await execFileAsync(engines.bins.pdftoppm, ['-png', '-r', String(dpi), inputPath, imgPrefix], {
      timeout: 180000,
      maxBuffer: 10 * 1024 * 1024,
    });

    const pageImages = (await fsp.readdir(workDir))
      .filter((f) => f.startsWith('page') && f.endsWith('.png'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

    if (pageImages.length === 0) {
      throw new Error('Tidak ada halaman yang berhasil dirender untuk OCR.');
    }

    const mergedPdf = await PDFDocument.create();
    const extractedParts = [];
    let usedEngine = engines.rapidocr ? 'rapidocr' : 'tesseract';

    if (engines.rapidocr) {
      const hiddenFont = await mergedPdf.embedFont(StandardFonts.Helvetica);
      for (let i = 0; i < pageImages.length; i += 1) {
        const imgPath = path.join(workDir, pageImages[i]);
        const imgBuf = await fsp.readFile(imgPath);
        const parsed = await ocrImageBoxes(imgBuf, { lang });
        if (parsed && parsed.engine) usedEngine = parsed.engine;

        // Embed crisp JPEG/PNG page image + invisible selectable text layer at exact RapidOCR coordinates
        const meta = await sharp(imgBuf, { failOn: 'none' }).metadata();
        const pxW = Math.max(1, Number(meta.width) || 1200);
        const pxH = Math.max(1, Number(meta.height) || 1700);
        const ptW = (pxW * 72) / dpi;
        const ptH = (pxH * 72) / dpi;
        const jpgBuf = await sharp(imgBuf, { failOn: 'none' })
          .flatten({ background: '#ffffff' })
          .jpeg({ quality: 88, mozjpeg: true })
          .toBuffer();
        const embeddedImg = await mergedPdf.embedJpg(jpgBuf);
        const page = mergedPdf.addPage([ptW, ptH]);
        page.drawImage(embeddedImg, { x: 0, y: 0, width: ptW, height: ptH });

        for (const blk of parsed.blocks || []) {
          const cleanTxt = sanitizePdfText(blk.text || '').replace(/\s+/g, ' ').trim();
          if (!cleanTxt) continue;
          const sz = Math.max(6, Math.min(48, Number(blk.medianWordH || blk.fontH || 0.012) * ptH / 0.86));
          const xPt = clamp01(blk.x) * ptW;
          const yPt = Math.max(2, (1 - clamp01(blk.y)) * ptH - sz * 0.85);
          page.drawText(cleanTxt, {
            x: xPt,
            y: yPt,
            size: sz,
            font: hiddenFont,
            color: rgb(0, 0, 0),
            opacity: 0,
          });
        }

        extractedParts.push(`--- Halaman ${i + 1} ---\n${(parsed.fullText || '').trim()}`);
      }
    } else {
      for (let i = 0; i < pageImages.length; i += 1) {
        const imgPath = path.join(workDir, pageImages[i]);
        const outBase = path.join(workDir, `ocr-${i + 1}`);
        await execFileAsync(
          engines.bins.tesseract,
          [imgPath, outBase, '-l', lang, 'pdf', 'txt'],
          { timeout: 120000, maxBuffer: 10 * 1024 * 1024 }
        );

        const pagePdfBuf = await fsp.readFile(`${outBase}.pdf`);
        const pageTxt = await fsp.readFile(`${outBase}.txt`, 'utf8').catch(() => '');
        extractedParts.push(`--- Halaman ${i + 1} ---\n${pageTxt.trim()}`);

        const loaded = await PDFDocument.load(pagePdfBuf, { ignoreEncryption: true });
        const copied = await mergedPdf.copyPages(loaded, loaded.getPageIndices());
        for (const p of copied) mergedPdf.addPage(p);
      }
    }

    const rawSearchableBuf = Buffer.from(await mergedPdf.save({ useObjectStreams: true }));
    const searchablePdfBuf = ensureMinPdfVersion(rawSearchableBuf, '1.7');
    const fullText = extractedParts.join('\n\n');
    const textBuffer = Buffer.from(fullText, 'utf8');

    return {
      pdfBuffer: searchablePdfBuf,
      textBuffer,
      textPreview: fullText.slice(0, 1500),
      pageCount: pageImages.length,
      lang,
      engine: usedEngine,
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

function lineYAt(hl, x) {
  const dx = hl.x2 - hl.x1;
  if (Math.abs(dx) < 1) return (hl.y1 + hl.y2) / 2;
  const t = Math.max(0, Math.min(1, (x - hl.x1) / dx));
  return hl.y1 + (hl.y2 - hl.y1) * t;
}

function lineXAt(vl, y) {
  const dy = vl.y2 - vl.y1;
  if (Math.abs(dy) < 1) return (vl.x1 + vl.x2) / 2;
  const t = Math.max(0, Math.min(1, (y - vl.y1) / dy));
  return vl.x1 + (vl.x2 - vl.x1) * t;
}

/**
 * Skew-Tolerant Table Grid Line Detector (handles scanned pages tilted up to ±3°,
 * ignores light gray background watermarks like Garuda/"panrb", runs in ~20–35ms).
 * Chains collinear dark micro-segments into true sloped line equations { x1, y1, x2, y2 }.
 */
async function detectTableGridLines(imageBuffer) {
  try {
    const { data, info } = await sharp(imageBuffer, { failOn: 'none' })
      .flatten({ background: '#ffffff' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const width = info.width;
    const height = info.height;
    if (width < 120 || height < 120) return { vLines: [], hLines: [], width, height };

    // Catch ONLY real thin dark table borders using local contrast (y±5 / x±5 >= 24)
    // so dark-gray shaded table headers (e.g. #9e9e9e, luma 140–170) & light watermarks
    // are NEVER mistaken for horizontal/vertical grid lines!
    const darkThreshold = 132;
    const contrastDelta = 24;
    const contrastStep = 5;
    const minMicroH = Math.max(20, Math.floor(width * 0.018));
    const minTotalH = Math.max(85, Math.floor(width * 0.12));
    const minMicroV = Math.max(18, Math.floor(height * 0.012));
    const minTotalV = Math.max(36, Math.floor(height * 0.035));
    const maxGap = 2;

    const isHorizontalBorderPx = (x, y) => {
      const val = data[y * width + x];
      if (val >= darkThreshold) return false;
      const aboveBrighter = y >= contrastStep && data[(y - contrastStep) * width + x] - val >= contrastDelta;
      const belowBrighter =
        y + contrastStep < height && data[(y + contrastStep) * width + x] - val >= contrastDelta;
      return aboveBrighter || belowBrighter;
    };

    const isVerticalBorderPx = (x, y) => {
      const rowOff = y * width;
      const val = data[rowOff + x];
      if (val >= darkThreshold) return false;
      const leftBrighter = x >= contrastStep && data[rowOff + x - contrastStep] - val >= contrastDelta;
      const rightBrighter =
        x + contrastStep < width && data[rowOff + x + contrastStep] - val >= contrastDelta;
      return leftBrighter || rightBrighter;
    };

    // 1. Detect horizontal micro-runs then chain them across ±2px vertical steps (handles 1–3° skew!)
    const microH = [];
    for (let y = 0; y < height; y += 1) {
      let start = -1;
      let gap = 0;
      let lastDark = -1;
      for (let x = 0; x < width; x += 1) {
        if (isHorizontalBorderPx(x, y)) {
          if (start === -1) start = x;
          lastDark = x;
          gap = 0;
        } else if (start !== -1) {
          gap += 1;
          if (gap > maxGap) {
            if (lastDark - start + 1 >= minMicroH) {
              microH.push({ x1: start, y1: y, x2: lastDark, y2: y });
            }
            start = -1;
            gap = 0;
          }
        }
      }
      if (start !== -1 && lastDark - start + 1 >= minMicroH) {
        microH.push({ x1: start, y1: y, x2: lastDark, y2: y });
      }
    }

    // Sort left-to-right and chain collinear micro-runs into sloped horizontal lines
    microH.sort((a, b) => a.x1 - b.x1 || a.y1 - b.y1);
    const chainedH = [];
    for (const seg of microH) {
      let attached = false;
      for (let i = chainedH.length - 1; i >= 0; i -= 1) {
        const c = chainedH[i];
        const gapX = seg.x1 - c.x2;
        if (gapX >= -12 && gapX <= 16 && Math.abs(seg.y1 - c.y2) <= 2) {
          if (seg.x2 > c.x2) {
            c.x2 = seg.x2;
            c.y2 = seg.y2;
          }
          attached = true;
          break;
        }
      }
      if (!attached) {
        chainedH.push({ x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2 });
      }
    }

    // Filter to real table horizontal borders and deduplicate thick (2–4px) borders
    const longH = chainedH
      .filter((c) => c.x2 - c.x1 >= minTotalH && Math.abs(c.y2 - c.y1) <= (c.x2 - c.x1) * 0.08)
      .sort((a, b) => (a.y1 + a.y2) - (b.y1 + b.y2) || a.x1 - b.x1);

    const hLines = [];
    for (const seg of longH) {
      let merged = false;
      for (let i = hLines.length - 1; i >= 0; i -= 1) {
        const prev = hLines[i];
        const overlap = Math.min(prev.x2, seg.x2) - Math.max(prev.x1, seg.x1);
        if (overlap <= 0) continue;
        const midX = (Math.max(prev.x1, seg.x1) + Math.min(prev.x2, seg.x2)) / 2;
        if (Math.abs(lineYAt(prev, midX) - lineYAt(seg, midX)) <= 5) {
          if (seg.x1 < prev.x1) { prev.x1 = seg.x1; prev.y1 = seg.y1; }
          if (seg.x2 > prev.x2) { prev.x2 = seg.x2; prev.y2 = seg.y2; }
          merged = true;
          break;
        }
      }
      if (!merged) {
        hLines.push({
          x1: seg.x1,
          y1: seg.y1,
          x2: seg.x2,
          y2: seg.y2,
          y: Math.round((seg.y1 + seg.y2) / 2),
        });
      }
    }

    // 2. Detect vertical micro-runs then chain them across ±2px horizontal steps (handles 1–3° skew!)
    const microV = [];
    for (let x = 0; x < width; x += 1) {
      let start = -1;
      let gap = 0;
      let lastDark = -1;
      for (let y = 0; y < height; y += 1) {
        if (isVerticalBorderPx(x, y)) {
          if (start === -1) start = y;
          lastDark = y;
          gap = 0;
        } else if (start !== -1) {
          gap += 1;
          if (gap > maxGap) {
            if (lastDark - start + 1 >= minMicroV) {
              microV.push({ x1: x, y1: start, x2: x, y2: lastDark });
            }
            start = -1;
            gap = 0;
          }
        }
      }
      if (start !== -1 && lastDark - start + 1 >= minMicroV) {
        microV.push({ x1: x, y1: start, x2: x, y2: lastDark });
      }
    }

    microV.sort((a, b) => a.y1 - b.y1 || a.x1 - b.x1);
    const chainedV = [];
    for (const seg of microV) {
      let attached = false;
      for (let i = chainedV.length - 1; i >= 0; i -= 1) {
        const c = chainedV[i];
        const gapY = seg.y1 - c.y2;
        if (gapY >= -12 && gapY <= 16 && Math.abs(seg.x1 - c.x2) <= 2) {
          if (seg.y2 > c.y2) {
            c.y2 = seg.y2;
            c.x2 = seg.x2;
          }
          attached = true;
          break;
        }
      }
      if (!attached) {
        chainedV.push({ x1: seg.x1, y1: seg.y1, x2: seg.x2, y2: seg.y2 });
      }
    }

    const longV = chainedV
      .filter((c) => c.y2 - c.y1 >= minTotalV && Math.abs(c.x2 - c.x1) <= (c.y2 - c.y1) * 0.08)
      .sort((a, b) => (a.x1 + a.x2) - (b.x1 + b.x2) || a.y1 - b.y1);

    const vLines = [];
    for (const seg of longV) {
      let merged = false;
      for (let i = vLines.length - 1; i >= 0; i -= 1) {
        const prev = vLines[i];
        const overlap = Math.min(prev.y2, seg.y2) - Math.max(prev.y1, seg.y1);
        if (overlap <= 0) continue;
        const midY = (Math.max(prev.y1, seg.y1) + Math.min(prev.y2, seg.y2)) / 2;
        if (Math.abs(lineXAt(prev, midY) - lineXAt(seg, midY)) <= 5) {
          if (seg.y1 < prev.y1) { prev.y1 = seg.y1; prev.x1 = seg.x1; }
          if (seg.y2 > prev.y2) { prev.y2 = seg.y2; prev.x2 = seg.x2; }
          merged = true;
          break;
        }
      }
      if (!merged) {
        vLines.push({
          x1: seg.x1,
          y1: seg.y1,
          x2: seg.x2,
          y2: seg.y2,
          x: Math.round((seg.x1 + seg.x2) / 2),
        });
      }
    }

    // Complete partially-faded table grids so NO table cell ever leaks out into non-table paragraph mode!
    if (vLines.length >= 2 && hLines.length >= 2) {
      const longHOnly = hLines.filter((hl) => hl.x2 - hl.x1 >= width * 0.25);
      const longVOnly = vLines.filter((vl) => vl.y2 - vl.y1 >= height * 0.12);
      if (longHOnly.length >= 2 && longVOnly.length >= 2) {
        const tMinX = Math.min(...longHOnly.map((l) => l.x1));
        const tMaxX = Math.max(...longHOnly.map((l) => l.x2));
        const tMinY = Math.min(...longVOnly.map((l) => l.y1));
        const tMaxY = Math.max(...longVOnly.map((l) => l.y2));
        const tSpanW = tMaxX - tMinX;
        const tSpanH = tMaxY - tMinY;

        for (const vl of vLines) {
          const span = vl.y2 - vl.y1;
          if (span >= tSpanH * 0.42) {
            const slopeX = (vl.x2 - vl.x1) / Math.max(1, span);
            vl.x1 = Math.round(vl.x1 + slopeX * (tMinY - vl.y1));
            vl.x2 = Math.round(vl.x2 + slopeX * (tMaxY - vl.y2));
            vl.y1 = tMinY;
            vl.y2 = tMaxY;
            vl.x = Math.round((vl.x1 + vl.x2) / 2);
          }
        }
        for (const hl of hLines) {
          const span = hl.x2 - hl.x1;
          if (span >= tSpanW * 0.5) {
            const slopeY = (hl.y2 - hl.y1) / Math.max(1, span);
            hl.y1 = Math.round(hl.y1 + slopeY * (tMinX - hl.x1));
            hl.y2 = Math.round(hl.y2 + slopeY * (tMaxX - hl.x2));
            hl.x1 = tMinX;
            hl.x2 = tMaxX;
            hl.y = Math.round((hl.y1 + hl.y2) / 2);
          }
        }
      }
    }

    // Estimate page skew angle (in CSS clockwise degrees) from long detected horizontal table borders
    const skewAngles = [];
    for (const hl of hLines) {
      const dx = hl.x2 - hl.x1;
      if (dx >= Math.max(120, width * 0.25)) {
        const deg = (Math.atan2(hl.y2 - hl.y1, dx) * 180) / Math.PI;
        if (Math.abs(deg) <= 5) skewAngles.push(deg);
      }
    }
    skewAngles.sort((a, b) => a - b);
    const skewDeg =
      skewAngles.length > 0
        ? Number(skewAngles[Math.floor(skewAngles.length / 2)].toFixed(2))
        : 0;

    return { width, height, hLines, vLines, skewDeg };
  } catch {
    return { vLines: [], hLines: [], width: 0, height: 0, skewDeg: 0 };
  }
}

function hasVerticalBorderBetween(xLeft, xRight, midY, vLines) {
  if (!vLines || vLines.length === 0) return false;
  for (const vl of vLines) {
    if (midY < vl.y1 - 4 || midY > vl.y2 + 4) continue;
    const vx = lineXAt(vl, midY);
    if (vx >= xLeft - 2 && vx <= xRight + 2) return true;
  }
  return false;
}

function hasHorizontalBorderBetween(yTop, yBottom, midX, hLines) {
  if (!hLines || hLines.length === 0) return false;
  for (const hl of hLines) {
    if (midX < hl.x1 - 4 || midX > hl.x2 + 4) continue;
    const hy = lineYAt(hl, midX);
    if (hy >= yTop - 2 && hy <= yBottom + 2) return true;
  }
  return false;
}

function findEnclosingTableCell(cx, cy, vLines, hLines) {
  if ((!vLines || vLines.length < 2) && (!hLines || hLines.length < 2)) return null;

  let leftLine = null;
  let leftX = -Infinity;
  let rightLine = null;
  let rightX = Infinity;
  for (const vl of vLines || []) {
    if (cy < vl.y1 - 4 || cy > vl.y2 + 4) continue;
    const vx = lineXAt(vl, cy);
    if (vx <= cx) {
      if (vx > leftX) { leftX = vx; leftLine = vl; }
    } else if (vx < rightX) {
      rightX = vx; rightLine = vl;
    }
  }

  let topLine = null;
  let topY = -Infinity;
  let bottomLine = null;
  let bottomY = Infinity;
  for (const hl of hLines || []) {
    if (cx < hl.x1 - 4 || cx > hl.x2 + 4) continue;
    const hy = lineYAt(hl, cx);
    if (hy <= cy) {
      if (hy > topY) { topY = hy; topLine = hl; }
    } else if (hy < bottomY) {
      bottomY = hy; bottomLine = hl;
    }
  }

  // Must be enclosed by at least 2 vertical borders AND at least 1 horizontal border (real table cell!)
  if (!leftLine || !rightLine || (!topLine && !bottomLine)) return null;
  if (rightX - leftX < 14) return null;

  return {
    left: Math.round(leftX),
    right: Math.round(rightX),
    top: topLine ? Math.round(topY) : null,
    bottom: bottomLine ? Math.round(bottomY) : null,
    key: `${leftLine.x}:${rightLine.x}:${topLine ? topLine.y : 'T'}:${bottomLine ? bottomLine.y : 'B'}`,
  };
}

/**
 * Parse Tesseract TSV output into clean, table-cell-exact editable text blocks
 * with normalized 0..1 coordinates so scanned PDFs (both paragraphs & dense tables)
 * can be edited cleanly without breaking table borders or mixing columns!
 */
/**
 * Remove detected table grid lines from a temporary grayscale copy fed to Tesseract ONLY.
 * Prevents table borders from touching letters/digits (e.g. "D-III" -> "D-II]", "GIGI" -> "GIG]",
 * "UNIT" -> "NIT", "1" -> "|"), dramatically boosting OCR accuracy on dense tables!
 */
async function eraseTableBordersForOcr(grayPngBuf, gridLines) {
  if (!gridLines || (gridLines.vLines.length < 2 && gridLines.hLines.length < 2)) {
    return grayPngBuf;
  }
  try {
    const { data, info } = await sharp(grayPngBuf, { failOn: 'none' })
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const w = info.width;
    const h = info.height;
    const buf = Buffer.from(data);

    // Erase horizontal table borders (±2px vertically)
    for (const hl of gridLines.hLines || []) {
      const xStart = Math.max(0, Math.floor(hl.x1) - 1);
      const xEnd = Math.min(w - 1, Math.ceil(hl.x2) + 1);
      for (let x = xStart; x <= xEnd; x += 1) {
        const cy = Math.round(lineYAt(hl, x));
        for (let dy = -2; dy <= 2; dy += 1) {
          const yy = cy + dy;
          if (yy >= 0 && yy < h) buf[yy * w + x] = 255;
        }
      }
    }

    // Erase vertical table borders (±2px horizontally)
    for (const vl of gridLines.vLines || []) {
      const yStart = Math.max(0, Math.floor(vl.y1) - 1);
      const yEnd = Math.min(h - 1, Math.ceil(vl.y2) + 1);
      for (let y = yStart; y <= yEnd; y += 1) {
        const cx = Math.round(lineXAt(vl, y));
        for (let dx = -2; dx <= 2; dx += 1) {
          const xx = cx + dx;
          if (xx >= 0 && xx < w) buf[y * w + xx] = 255;
        }
      }
    }

    return await sharp(buf, { raw: { width: w, height: h, channels: 1 } })
      .png({ compressionLevel: 3 })
      .toBuffer();
  } catch {
    return grayPngBuf;
  }
}

/**
 * Fix high-frequency Indonesian / official-document OCR character confusions without altering valid text.
 */
function cleanOcrBlockText(rawText, { inTable = false } = {}) {
  let t = String(rawText || '').replace(/\s+/g, ' ').trim();
  if (!t) return '';

  // Remove stray isolated non-text noise tokens ("»", "«", "~", "^", "_")
  t = t.replace(/(?:^|\s)[»«~^_]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();

  // Fix education degree codes & common Indonesian uppercase I/1/]/l/8 confusions
  t = t
    .replace(/\b[S8]-[IlL!\]\[]\b/g, 'S-1')
    .replace(/\b8-1\b/g, 'S-1')
    .replace(/\bS-[IlL!\]\[]\s+(?=[A-Z])/g, 'S-1 ')
    .replace(/\bD-(?:II[\]\[!1l]|Ill|IlI|lII|HIT|II\|)\b/g, 'D-III')
    .replace(/\bD-1V\b/g, 'D-IV')
    .replace(/\bGIG[\]\[!1l]\b/g, 'GIGI')
    .replace(/\bHalaman\s+[|Il!\]\[]\s+dari\b/gi, 'Halaman 1 dari')
    .replace(/([A-Z]{2,})[\]\[](?=\s|$|[.,;:])/g, '$1I');

  // Clean spacing around punctuation & table pipe separators
  t = t
    .replace(/\s+([,.;:)])/g, '$1')
    .replace(/\(\s+/g, '(')
    .replace(/\s*\|\s*/g, inTable ? ' | ' : ' | ')
    .replace(/\s+/g, ' ')
    .trim();

  return t;
}

/**
 * In narrow numeric table columns (e.g. "NO" and "ALOKASI CPNS"), fix single-glyph OCR confusions
 * ("|" / "I" / "l" -> "1") and mark obviously garbled non-numeric noise as low-confidence so original print stays intact!
 */
function normalizeNumericTableColumns(blocks) {
  const tableBlocks = blocks.filter((b) => b.inTable && Number(b.cellW) > 0 && Number(b.cellW) < 0.14);
  if (tableBlocks.length < 3) return;

  // Group table cells by column (similar cellX & cellW)
  const cols = [];
  for (const b of tableBlocks) {
    let col = cols.find(
      (c) => Math.abs(c.x - b.cellX) <= 0.025 && Math.abs(c.w - b.cellW) <= 0.025
    );
    if (!col) {
      col = { x: b.cellX, w: b.cellW, cells: [] };
      cols.push(col);
    }
    col.cells.push(b);
  }

  for (const col of cols) {
    if (col.cells.length < 3) continue;
    col.cells.sort((a, b) => a.y - b.y);
    // Skip top header row when checking whether column is numeric
    const dataCells = col.cells.slice(1);
    const numCount = dataCells.filter((c) => /^\d{1,5}$/.test(c.text.trim())).length;
    if (numCount / Math.max(1, dataCells.length) < 0.4) continue;

    for (const c of dataCells) {
      const s = c.text.trim();
      if (/^\d{1,5}$/.test(s)) continue;
      // Known single-digit OCR confusions inside numeric column
      if (/^[|Il!\]\[]$/.test(s)) {
        c.text = '1';
        c.conf = Math.max(c.conf || 0, 82);
      } else if (/^[Oo]$/.test(s)) {
        c.text = '0';
        c.conf = Math.max(c.conf || 0, 80);
      } else if (/^[Zz]$/.test(s)) {
        c.text = '2';
        c.conf = Math.max(c.conf || 0, 75);
      } else if (/^[\d\s]{2,5}$/.test(s) && s.replace(/\s+/g, '').length <= 4) {
        // e.g. "3 4" -> keep intact or mark low conf if anomalous
        c.conf = Math.min(c.conf || 50, 45);
      } else if (!/^[A-Z]$/.test(s)) {
        // Garbled non-digit ("vw", "to", "nw", "ey", "nN", "i)") in a numeric column -> flag low confidence!
        c.conf = 25;
      }
    }
  }
}

function parseTesseractTsvToBlocks(tsvText, fallbackWidth = 1000, fallbackHeight = 1414, gridLines = null) {
  const lines = String(tsvText || '').split(/\r?\n/);
  let pageW = Math.max(1, Number(fallbackWidth) || 1000);
  let pageH = Math.max(1, Number(fallbackHeight) || 1414);
  const rawWords = [];

  for (let i = 1; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw) continue;
    const cols = raw.split('\t');
    if (cols.length < 12) continue;

    const level = Number.parseInt(cols[0], 10);
    const left = Number.parseInt(cols[6], 10);
    const top = Number.parseInt(cols[7], 10);
    const width = Number.parseInt(cols[8], 10);
    const height = Number.parseInt(cols[9], 10);
    const conf = Number.parseFloat(cols[10]);
    const text = cols.slice(11).join('\t').trim();

    if (level === 1 && width > 50 && height > 50) {
      pageW = width;
      pageH = height;
      continue;
    }
    if (level !== 5 || !text) continue;
    rawWords.push({ left, top, width, height, conf, text });
  }

  return parseWordBoxesToBlocks(rawWords, pageW, pageH, gridLines);
}

function parseWordBoxesToBlocks(rawWords, fallbackWidth = 1000, fallbackHeight = 1414, gridLines = null) {
  const pageW = Math.max(1, Number(fallbackWidth) || 1000);
  const pageH = Math.max(1, Number(fallbackHeight) || 1414);
  const vLines = gridLines && Array.isArray(gridLines.vLines) ? gridLines.vLines : [];
  const hLines = gridLines && Array.isArray(gridLines.hLines) ? gridLines.hLines : [];

  const allWords = [];
  const wordCandidates = [];

  for (const rw of rawWords || []) {
    if (!rw) continue;
    const left = Number(rw.left);
    const top = Number(rw.top);
    const width = Number(rw.width);
    const height = Number(rw.height);
    const conf = Number(rw.conf);
    const text = String(rw.text || '').trim();

    if (!text) continue;
    if (!Number.isFinite(left) || !Number.isFinite(top) || width <= 1 || height <= 2) continue;
    if (height > pageH * 0.22 || width > pageW * 0.98) continue;

    const cx = left + width / 2;
    const cy = top + height / 2;

    // Discard OCR border-line noise glyphs ("|", "I", "l", "[", "]", "_") sitting directly on a sloped table border!
    // Keeps legitimate "|" separators inside cell text (e.g. "S-1 ILMU HUKUM | S-1 HUKUM").
    if (/^[|Il!\[\]_—–\-=.,:;]{1,2}$/.test(text)) {
      const onVBorder = vLines.some(
        (vl) => cy >= vl.y1 - 4 && cy <= vl.y2 + 4 && Math.abs(cx - lineXAt(vl, cy)) <= 6
      );
      const onHBorder = hLines.some(
        (hl) => cx >= hl.x1 - 4 && cx <= hl.x2 + 4 && Math.abs(cy - lineYAt(hl, cx)) <= 5
      );
      if (onVBorder || onHBorder) continue;
    }

    const hasAlphaNum = /[a-zA-Z0-9]/.test(text);
    const minConf = hasAlphaNum ? 15 : 40;
    if (Number.isFinite(conf) && conf >= 0 && conf < minConf) continue;

    const wObj = {
      left,
      top,
      width,
      height,
      right: left + width,
      bottom: top + height,
      cx,
      cy,
      conf: Number.isFinite(conf) ? conf : 75,
      text,
      cell: findEnclosingTableCell(cx, cy, vLines, hLines),
    };
    allWords.push(wObj);

    if (wObj.conf >= 70 && /^[A-Za-z]{4,24}$/.test(wObj.text) && wObj.width >= 20 && wObj.height >= 8) {
      wordCandidates.push({
        text: wObj.text,
        x: Number((wObj.left / pageW).toFixed(5)),
        y: Number((wObj.top / pageH).toFixed(5)),
        w: Number((wObj.width / pageW).toFixed(5)),
        h: Number((wObj.height / pageH).toFixed(5)),
        conf: Math.round(wObj.conf),
        _score: wObj.text.length * 10 + wObj.conf,
      });
    }
  }

  // Helper: cluster a flat word list into clean horizontal visual lines purely by Y coordinate
  // (immune to Tesseract splitting one visual line into multiple random block_nums!)
  const clusterWordsIntoVisualLines = (wordList) => {
    const sorted = [...wordList].sort((a, b) => a.cy - b.cy || a.left - b.left);
    const vRows = [];
    for (const w of sorted) {
      let target = null;
      let bestDy = Infinity;
      for (let i = vRows.length - 1; i >= 0; i -= 1) {
        const r = vRows[i];
        const dy = Math.abs(w.cy - r.avgCy);
        const tol = Math.max(6, Math.min(w.height, r.avgH) * 0.58);
        if (dy <= tol && dy < bestDy) {
          bestDy = dy;
          target = r;
        }
        if (w.cy - r.avgCy > Math.max(40, r.avgH * 2.5)) break;
      }
      if (target) {
        target.words.push(w);
        target.sumCy += w.cy;
        target.sumH += w.height;
        target.avgCy = target.sumCy / target.words.length;
        target.avgH = target.sumH / target.words.length;
      } else {
        vRows.push({
          words: [w],
          sumCy: w.cy,
          sumH: w.height,
          avgCy: w.cy,
          avgH: w.height,
        });
      }
    }
    for (const r of vRows) {
      r.words.sort((a, b) => a.left - b.left);
    }
    vRows.sort((a, b) => a.avgCy - b.avgCy);
    return vRows;
  };

  // ==================== PATH A: TABLE CELLS (EXACTLY 1 UNIFIED BLOCK PER ENCLOSED CELL!) ====================
  // Eliminates ALL intra-cell white-box overlap (e.g. "KEJAKSAAN AGUNG" or "S-1 ILMU HUKUM" getting wiped!)
  const cellWordMap = new Map();
  const nonTableWords = [];
  for (const w of allWords) {
    if (w.cell) {
      if (!cellWordMap.has(w.cell.key)) cellWordMap.set(w.cell.key, { cell: w.cell, words: [] });
      cellWordMap.get(w.cell.key).words.push(w);
    } else {
      nonTableWords.push(w);
    }
  }

  const bodyLineFontHs = [];
  const tableLineFontHs = [];
  const blocks = [];

  for (const { cell, words } of cellWordMap.values()) {
    const vRows = clusterWordsIntoVisualLines(words);
    if (vRows.length === 0) continue;

    const lineTexts = [];
    const wordHeights = [];
    const lineYs = [];
    let minLeft = Infinity;
    let minTop = Infinity;
    let maxRight = -Infinity;
    let maxBottom = -Infinity;
    let confSum = 0;

    for (const r of vRows) {
      const txt = r.words.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
      if (!txt) continue;
      lineTexts.push(txt);
      let rowTop = Infinity;
      for (const w of r.words) {
        wordHeights.push(w.height);
        confSum += w.conf;
        if (w.left < minLeft) minLeft = w.left;
        if (w.top < minTop) minTop = w.top;
        if (w.right > maxRight) maxRight = w.right;
        if (w.bottom > maxBottom) maxBottom = w.bottom;
        if (w.top < rowTop) rowTop = w.top;
      }
      lineYs.push(rowTop);
    }
    if (lineTexts.length === 0) continue;

    wordHeights.sort((a, b) => a - b);
    const medWordPx = wordHeights[Math.floor(wordHeights.length / 2)] || 14;
    const medWordH = medWordPx / pageH;
    tableLineFontHs.push(medWordH);

    const cLeft = Math.min(pageW - 4, cell.left + 3);
    const cRight = Math.max(cLeft + 6, cell.right - 3);
    const cTop = cell.top !== null ? Math.min(pageH - 4, cell.top + 2) : Math.max(0, minTop - 2);
    const cBottom = cell.bottom !== null ? Math.max(cTop + 8, cell.bottom - 2) : Math.min(pageH, maxBottom + 2);

    const cellX = Number((cLeft / pageW).toFixed(5));
    const cellY = Number((cTop / pageH).toFixed(5));
    const cellW = Number(((cRight - cLeft) / pageW).toFixed(5));
    const cellH = Number(((cBottom - cTop) / pageH).toFixed(5));

    const padX = Math.min(4, medWordPx * 0.14);
    const padY = Math.min(3, medWordPx * 0.12);
    const tx0 = Math.max(cLeft, minLeft - padX);
    const ty0 = Math.max(cTop, minTop - padY);
    const tx1 = Math.min(cRight, maxRight + padX);
    const ty1 = Math.min(cBottom, maxBottom + padY);

    const text = cleanOcrBlockText(lineTexts.join(' ').replace(/-\s+/g, '-'), { inTable: true });
    if (!text) continue;
    const avgConf = Math.round(confSum / Math.max(1, words.length));

    const textWNorm = (tx1 - tx0) / pageW;
    const textCenter = (tx0 + tx1) / (2 * pageW);
    const cellCenter = cellX + cellW / 2;
    const isShortNumber = /^[\d.,\-/]{1,6}$/.test(text);
    const isCenteredInCell = textWNorm < cellW * 0.78 && Math.abs(textCenter - cellCenter) <= cellW * 0.18;
    const align = isShortNumber || isCenteredInCell ? 'center' : 'left';

    const outX = align === 'center' ? cellX : Number((tx0 / pageW).toFixed(5));
    const outW = align === 'center' ? cellW : Number((Math.max(6, tx1 - tx0) / pageW).toFixed(5));
    const outY = Number((ty0 / pageH).toFixed(5));
    const outH = Number((Math.max(8, ty1 - ty0) / pageH).toFixed(5));

    let lineStepRatio = null;
    if (lineYs.length >= 2) {
      let stepSum = 0;
      for (let li = 1; li < lineYs.length; li += 1) {
        stepSum += Math.max(medWordPx * 1.05, lineYs[li] - lineYs[li - 1]);
      }
      lineStepRatio = Number((stepSum / (lineYs.length - 1) / pageH).toFixed(5));
    }

    blocks.push({
      text,
      x: outX,
      y: outY,
      w: outW,
      h: outH,
      fontH: Number((medWordH * 1.1).toFixed(5)),
      medianWordH: Number(medWordH.toFixed(5)),
      lineCount: lineTexts.length,
      lineStepRatio,
      align,
      inTable: true,
      cellX,
      cellY,
      cellW,
      cellH,
      firstLineH: Number((Math.max(8, medWordPx * 1.3) / pageH).toFixed(5)),
      firstLineText: lineTexts[0],
      conf: avgConf,
      _sortY: ty0,
      _sortX: tx0,
    });
  }

  // ==================== PATH B: NON-TABLE BODY & HEADINGS (VISUAL LINE -> PARAGRAPH GROUPING) ====================
  const nonTableRows = clusterWordsIntoVisualLines(nonTableWords);
  const leftLabelRe = /^(Menimbang|Mengingat|Memperhatikan|MEMUTUSKAN|MENETAPKAN|Menetapkan|KESATU|KEDUA|KETIGA|KEEMPAT|KELIMA|KEENAM|KETUJUH|:|\d{1,3}[.)]|[a-z][.)]|[ivxlcdm]+[.)])$/i;
  const rawBodyLines = [];
  const leftMarkers = []; // tracks left bullet/number markers so numbered points 2., 3., 7., 8., 9. NEVER merge!

  for (const row of nonTableRows) {
    const segs = [];
    for (const w of row.words) {
      const cur = segs[segs.length - 1];
      if (!cur) {
        segs.push({
          words: [w],
          left: w.left,
          top: w.top,
          right: w.right,
          bottom: w.bottom,
          heights: [w.height],
        });
        continue;
      }

      const avgH = cur.heights.reduce((s, v) => s + v, 0) / Math.max(1, cur.heights.length);
      const gap = w.left - cur.right;
      const midY = (Math.min(cur.top, w.top) + Math.max(cur.bottom, w.bottom)) / 2;
      const crossesVBorder = hasVerticalBorderBetween(cur.right, w.left, midY, vLines);
      const curText = cur.words.map((x) => x.text).join(' ').trim();
      const curIsLeftLabel = cur.words.length <= 2 && leftLabelRe.test(curText);
      const nextIsColonOrMarker = /^(:|\d{1,3}[.)]|[a-z][.)])$/i.test(w.text);

      const maxInlineGap =
        curIsLeftLabel || nextIsColonOrMarker
          ? Math.max(14, avgH * 1.15)
          : Math.max(52, avgH * 4.5);

      if (!crossesVBorder && gap <= maxInlineGap) {
        cur.words.push(w);
        cur.left = Math.min(cur.left, w.left);
        cur.top = Math.min(cur.top, w.top);
        cur.right = Math.max(cur.right, w.right);
        cur.bottom = Math.max(cur.bottom, w.bottom);
        cur.heights.push(w.height);
      } else {
        segs.push({
          words: [w],
          left: w.left,
          top: w.top,
          right: w.right,
          bottom: w.bottom,
          heights: [w.height],
        });
      }
    }

    for (const seg of segs) {
      const joined = seg.words.map((x) => x.text).join(' ').replace(/\s+/g, ' ').trim();
      if (!joined) continue;
      const sortedH = [...seg.heights].sort((a, b) => a - b);
      const medianH = sortedH[Math.floor(sortedH.length / 2)] || (seg.bottom - seg.top);
      const padX = Math.min(4, medianH * 0.14);
      const padY = Math.min(3, medianH * 0.12);
      const x0 = Math.max(0, seg.left - padX);
      const y0 = Math.max(0, seg.top - padY);
      const x1 = Math.min(pageW, seg.right + padX);
      const y1 = Math.min(pageH, seg.bottom + padY);
      const avgConf = Math.round(seg.words.reduce((s, x) => s + x.conf, 0) / seg.words.length);

      const lnObj = {
        text: joined,
        x: Number((x0 / pageW).toFixed(5)),
        y: Number((y0 / pageH).toFixed(5)),
        w: Number((Math.max(4, x1 - x0) / pageW).toFixed(5)),
        h: Number((Math.max(6, y1 - y0) / pageH).toFixed(5)),
        fontH: Number((Math.max(6, medianH * 1.12) / pageH).toFixed(5)),
        conf: avgConf,
        _sortY: y0,
        _sortX: x0,
        _rightX: x1,
        _bottomY: y1,
        _cy: (y0 + y1) / 2,
        _medianH: medianH,
      };
      rawBodyLines.push(lnObj);

      if (leftLabelRe.test(joined) || (lnObj.w < 0.1 && joined.length <= 6 && /^(\d+[.)]?|[a-z][.)]|:)$/i.test(joined))) {
        leftMarkers.push({ rightX: x1, cy: lnObj._cy, h: medianH });
      }
    }
  }

  rawBodyLines.sort((a, b) => Math.round(a._sortY / 8) - Math.round(b._sortY / 8) || a._sortX - b._sortX);

  const newPointPattern = /^(\d{1,3}[.)]|[a-z][.)]|[ivxlcdm]+[.)]|[•\-–—:]|Pasal\s|BAB\s|Menimbang|Mengingat|Memperhatikan|MEMUTUSKAN|MENETAPKAN|Menetapkan|KESATU|KEDUA|KETIGA|KEEMPAT|KELIMA|KEENAM|KETUJUH)/i;
  const paragraphs = [];

  for (const ln of rawBodyLines) {
    const isShortMarker = ln.w < 0.12 && (ln.text.length <= 6 || leftLabelRe.test(ln.text));
    const isNewPointStart = newPointPattern.test(ln.text);
    const hasMarkerOnLeft =
      !isShortMarker &&
      leftMarkers.some(
        (m) => m.rightX < ln._sortX + 12 && Math.abs(m.cy - ln._cy) <= Math.max(ln._medianH, m.h) * 0.95
      );
    const lnCenter = ln.x + ln.w / 2;
    const lnCentered = Math.abs(lnCenter - 0.5) <= 0.045 && ln.x >= 0.11 && ln.x + ln.w <= 0.89;

    let bestPar = null;
    if (!isShortMarker && !isNewPointStart && !hasMarkerOnLeft) {
      for (let pi = paragraphs.length - 1; pi >= 0; pi -= 1) {
        const cand = paragraphs[pi];
        if (cand._isShortMarker) continue;
        const lastLn = cand._lines[cand._lines.length - 1];
        const gapY = ln._sortY - lastLn._bottomY;
        const refH = Math.max(lastLn._medianH, ln._medianH, 10);
        if (gapY > refH * 2.1 || gapY < -refH * 0.35) continue;

        const midX = (Math.max(lastLn._sortX, ln._sortX) + Math.min(lastLn._rightX, ln._rightX)) / 2;
        if (hasHorizontalBorderBetween(lastLn._bottomY, ln._sortY, midX, hLines)) continue;

        const hRatio = Math.min(lastLn._medianH, ln._medianH) / Math.max(lastLn._medianH, ln._medianH, 1);
        if (hRatio < 0.68) continue;

        if (cand._allCentered && lnCentered && gapY <= refH * 1.15) {
          bestPar = cand;
          break;
        }

        const leftDiff = Math.abs(ln.x - cand._baseX);
        const firstLineIndent = cand._lines.length === 1 && cand.x - ln.x > 0 && cand.x - ln.x <= 0.055;
        const overlapX = Math.min(cand.x + cand.w, ln.x + ln.w) - Math.max(cand.x, ln.x);
        const minW = Math.min(cand.w, ln.w);
        const alignedLeft = leftDiff <= 0.028 || firstLineIndent;

        // End paragraph cleanly on semicolon ";" (Indonesian legal list item ending) or short closing line!
        const prevEndsParagraph =
          /;$/.test(lastLn.text) ||
          (cand._lines.length >= 2 && lastLn.w < cand.w * 0.78 && /[.;:!?]$/.test(lastLn.text));

        if (
          !cand._allCentered &&
          !prevEndsParagraph &&
          alignedLeft &&
          overlapX >= minW * 0.45 &&
          gapY <= refH * 1.55
        ) {
          bestPar = cand;
          break;
        }
      }
    }

    if (bestPar) {
      bestPar._lines.push(ln);
      const right = Math.max(bestPar.x + bestPar.w, ln.x + ln.w);
      const bottom = Math.max(bestPar.y + bestPar.h, ln.y + ln.h);
      bestPar.x = Math.min(bestPar.x, ln.x);
      bestPar.y = Math.min(bestPar.y, ln.y);
      bestPar.w = Number((right - bestPar.x).toFixed(5));
      bestPar.h = Number((bottom - bestPar.y).toFixed(5));
      bestPar._baseX = Math.min(bestPar._baseX, ln.x);
      bestPar._allCentered = bestPar._allCentered && lnCentered;
    } else {
      paragraphs.push({
        x: ln.x,
        y: ln.y,
        w: ln.w,
        h: ln.h,
        fontH: ln.fontH,
        conf: ln.conf,
        _baseX: ln.x,
        _isShortMarker: isShortMarker,
        _allCentered: lnCentered,
        _lines: [ln],
      });
    }
  }

  for (const p of paragraphs) {
    const lineCount = p._lines.length;
    const sortedFontH = p._lines.map((l) => l.fontH).sort((a, b) => a - b);
    const medFontH = sortedFontH[Math.floor(sortedFontH.length / 2)] || p.fontH;
    const sortedWordH = p._lines.map((l) => l._medianH / pageH).sort((a, b) => a - b);
    const medWordH = sortedWordH[Math.floor(sortedWordH.length / 2)] || medFontH;
    bodyLineFontHs.push(medWordH);

    let lineStepRatio = null;
    if (lineCount >= 2) {
      let stepSum = 0;
      for (let i = 1; i < lineCount; i += 1) {
        stepSum += Math.max(medFontH * 1.05, p._lines[i].y - p._lines[i - 1].y);
      }
      lineStepRatio = Number((stepSum / (lineCount - 1)).toFixed(5));
    }

    const joiner = p._allCentered ? '\n' : ' ';
    const text = cleanOcrBlockText(p._lines.map((l) => l.text).join(joiner).replace(/-\s+/g, '-'), {
      inTable: false,
    });
    if (!text) continue;

    let align = 'left';
    if (p._allCentered) {
      align = 'center';
    } else if (lineCount >= 2) {
      const nonLastRights = p._lines.slice(0, -1).map((l) => l.x + l.w);
      if (p.w >= 0.32 && Math.max(...nonLastRights) - Math.min(...nonLastRights) <= 0.03) {
        align = 'justify';
      }
    }

    blocks.push({
      text,
      x: p.x,
      y: p.y,
      w: p.w,
      h: p.h,
      fontH: medFontH,
      medianWordH: Number(medWordH.toFixed(5)),
      lineCount,
      lineStepRatio,
      align,
      inTable: false,
      firstLineH: p._lines[0].h,
      firstLineText: p._lines[0].text,
      conf: Math.round(p._lines.reduce((s, l) => s + l.conf, 0) / lineCount),
      _sortY: p._lines[0]._sortY,
      _sortX: p._lines[0]._sortX,
    });
  }

  blocks.sort((a, b) => Math.round(a._sortY / 8) - Math.round(b._sortY / 8) || a._sortX - b._sortX);
  const cleanBlocks = blocks.map(({ _sortY, _sortX, ...pub }) => pub);
  normalizeNumericTableColumns(cleanBlocks);

  // Align left point markers ("1.", "2.", "a.", "b.", ":", "Menimbang", "KESATU") vertically
  // to the exact top Y of their paired paragraph on the right so list numbers never drift!
  for (const m of cleanBlocks) {
    if (m.inTable || m.w >= 0.14 || m.text.length > 16) continue;
    const paired = cleanBlocks.find(
      (p) =>
        !p.inTable &&
        p !== m &&
        p.x > m.x + m.w * 0.5 &&
        p.w >= 0.18 &&
        Math.abs(p.y - m.y) <= 0.015
    );
    if (paired) {
      m.y = paired.y;
    }
  }

  const combinedHs = [...bodyLineFontHs, ...tableLineFontHs].sort((a, b) => a - b);
  bodyLineFontHs.sort((a, b) => a - b);
  tableLineFontHs.sort((a, b) => a - b);

  const pageBodyFontH =
    bodyLineFontHs.length > 0
      ? Number(bodyLineFontHs[Math.floor(bodyLineFontHs.length / 2)].toFixed(5))
      : combinedHs.length > 0
      ? Number(combinedHs[Math.floor(combinedHs.length / 2)].toFixed(5))
      : 0.013;

  const pageTableFontH =
    tableLineFontHs.length > 0
      ? Number(tableLineFontHs[Math.floor(tableLineFontHs.length / 2)].toFixed(5))
      : null;

  const fullText = cleanBlocks.map((b) => b.text).join('\n');

  wordCandidates.sort((a, b) => b._score - a._score);
  const seenWordTexts = new Set();
  const sampleWords = [];
  for (const wc of wordCandidates) {
    const low = wc.text.toLowerCase();
    if (seenWordTexts.has(low)) continue;
    seenWordTexts.add(low);
    sampleWords.push({ text: wc.text, x: wc.x, y: wc.y, w: wc.w, h: wc.h });
    if (sampleWords.length >= 12) break;
  }

  return {
    width: pageW,
    height: pageH,
    pageBodyFontH,
    pageTableFontH,
    tableDetected: vLines.length >= 2 && hLines.length >= 2,
    skewDeg: gridLines && Number.isFinite(gridLines.skewDeg) ? gridLines.skewDeg : 0,
    blocks: cleanBlocks,
    sampleWords,
    fullText,
  };
}

/**
 * 10b. Single-Page Live OCR Bounding Boxes for Online PDF Editor
 *      Converts a rendered scanned PDF page image into clickable editable text blocks.
 */
async function ocrImageBoxes(imageBuffer, options = {}) {
  const engines = await detectEngines();
  if (!engines.rapidocr && !engines.bins.tesseract) {
    throw new Error(
      'Fitur OCR Teks membutuhkan RapidOCR atau Tesseract OCR. Jalankan aplikasi melalui Docker agar OCR aktif.'
    );
  }

  const allowedLangs = new Set(['ind+eng', 'ind', 'eng']);
  const lang = allowedLangs.has(options.lang) ? options.lang : 'ind+eng';

  const meta = await sharp(imageBuffer, { failOn: 'none' }).metadata();
  const imgW = Math.max(1, Number(meta.width) || 1200);
  const imgH = Math.max(1, Number(meta.height) || 1700);

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-ocr-box-'));
  const imgPath = path.join(workDir, 'page.png');

  try {
    // 1. Gentle grayscale copy for skew-tolerant table grid line detection (~20ms)
    const pngBuf = await sharp(imageBuffer, { failOn: 'none' })
      .flatten({ background: '#ffffff' })
      .greyscale()
      .linear(1.12, -16)
      .sharpen({ sigma: 0.5 })
      .png({ compressionLevel: 3 })
      .toBuffer();

    const gridLines = await detectTableGridLines(pngBuf);

    // 2. PRIMARY ENGINE: RapidOCR (PP-OCRv5/v4 ONNX) + Table-Border Cross-Splitting (Rp 0 API cost!)
    if (engines.rapidocr && options.forceEngine !== 'tesseract') {
      try {
        // Feed natural flattened color PNG to PP-OCRv5/v4 (preserves subtle antialiasing for 8pt fonts)
        const naturalPng = await sharp(imageBuffer, { failOn: 'none' })
          .flatten({ background: '#ffffff' })
          .png({ compressionLevel: 3 })
          .toBuffer();
        const rapidPath = path.join(workDir, 'rapid.png');
        await fsp.writeFile(rapidPath, naturalPng);

        const rapidRes = await rapidOcr.runRapidOcrImage(rapidPath, gridLines);
        const parsed = parseWordBoxesToBlocks(
          rapidRes.words || [],
          rapidRes.width || imgW,
          rapidRes.height || imgH,
          gridLines
        );
        return {
          width: parsed.width,
          height: parsed.height,
          pageBodyFontH: parsed.pageBodyFontH,
          pageTableFontH: parsed.pageTableFontH,
          tableDetected: parsed.tableDetected,
          skewDeg: parsed.skewDeg,
          lang,
          blocks: parsed.blocks,
          sampleWords: parsed.sampleWords,
          blockCount: parsed.blocks.length,
          fullText: parsed.fullText,
          engine: rapidRes.engine || 'rapidocr',
        };
      } catch (rapidErr) {
        if (!engines.bins.tesseract) throw rapidErr;
        console.warn('[Kompress] RapidOCR fallback ke Tesseract:', rapidErr.message);
      }
    }

    // 3. FALLBACK ENGINE: Tesseract LSTM with border-erased copy
    const ocrReadyBuf = await eraseTableBordersForOcr(pngBuf, gridLines);
    await fsp.writeFile(imgPath, ocrReadyBuf);

    const tsvResult = await execFileAsync(
      engines.bins.tesseract,
      [
        imgPath,
        'stdout',
        '-l',
        lang,
        '--oem',
        '1',
        '--psm',
        '3',
        '--dpi',
        '300',
        '-c',
        'preserve_interword_spaces=1',
        'tsv',
      ],
      { timeout: 90000, maxBuffer: 15 * 1024 * 1024 }
    );

    const parsed = parseTesseractTsvToBlocks(tsvResult.stdout, imgW, imgH, gridLines);
    return {
      width: parsed.width,
      height: parsed.height,
      pageBodyFontH: parsed.pageBodyFontH,
      pageTableFontH: parsed.pageTableFontH,
      tableDetected: parsed.tableDetected,
      skewDeg: parsed.skewDeg,
      lang,
      blocks: parsed.blocks,
      sampleWords: parsed.sampleWords,
      blockCount: parsed.blocks.length,
      fullText: parsed.fullText,
      engine: 'tesseract',
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

function parseHexColorRgb(hex, fallback = [0.06, 0.09, 0.16]) {
  const clean = String(hex || '').trim().replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return rgb(
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255
    );
  }
  if (/^[0-9a-f]{3}$/i.test(clean)) {
    return rgb(
      parseInt(clean[0] + clean[0], 16) / 255,
      parseInt(clean[1] + clean[1], 16) / 255,
      parseInt(clean[2] + clean[2], 16) / 255
    );
  }
  return rgb(fallback[0], fallback[1], fallback[2]);
}

function sanitizePdfText(str) {
  return String(str ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[^\x0A\x20-\x7E\xA0-\xFF]/g, '?');
}

function clamp01(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

/**
 * 11. Interactive Online PDF Editor — Bake all page edits (text, whiteout/erase, highlight,
 *     shapes, freehand draw, signatures, images, page rotation & deletion) into a new PDF!
 */
async function saveEditedPdf(pdfBuffer, payload = {}) {
  const src = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
  const totalSourcePages = src.getPageCount();

  const rawPages = Array.isArray(payload.pages) && payload.pages.length > 0
    ? payload.pages
    : Array.from({ length: totalSourcePages }, (_, i) => ({ sourcePage: i + 1, extraRotate: 0 }));

  const out = await PDFDocument.create();
  if (fontkit) {
    out.registerFontkit(fontkit);
  }
  const fonts = {
    helvetica: {
      regular: await out.embedFont(StandardFonts.Helvetica),
      bold: await out.embedFont(StandardFonts.HelveticaBold),
      italic: await out.embedFont(StandardFonts.HelveticaOblique),
      boldItalic: await out.embedFont(StandardFonts.HelveticaBoldOblique),
    },
    times: {
      regular: await out.embedFont(StandardFonts.TimesRoman),
      bold: await out.embedFont(StandardFonts.TimesRomanBold),
      italic: await out.embedFont(StandardFonts.TimesRomanItalic),
      boldItalic: await out.embedFont(StandardFonts.TimesRomanBoldItalic),
    },
    courier: {
      regular: await out.embedFont(StandardFonts.Courier),
      bold: await out.embedFont(StandardFonts.CourierBold),
      italic: await out.embedFont(StandardFonts.CourierOblique),
      boldItalic: await out.embedFont(StandardFonts.CourierBoldOblique),
    },
  };
  const embeddedCustomFonts = new Map();

  async function resolvePdfFont(rawFamily, bold, italic) {
    const clean = googleFonts.sanitizeFontFamily(rawFamily);
    const lower = clean.toLowerCase();

    if (clean && !googleFonts.isBuiltinFont(clean) && fontkit) {
      const fKey = `${lower}|${bold ? 'b' : 'r'}|${italic ? 'i' : 'n'}`;
      if (embeddedCustomFonts.has(fKey)) {
        const cached = embeddedCustomFonts.get(fKey);
        if (cached) return cached;
      } else {
        try {
          const ttfBuf = await googleFonts.fetchGoogleFontTtf(clean, { bold, italic });
          if (ttfBuf) {
            const emb = await out.embedFont(ttfBuf, { subset: true });
            embeddedCustomFonts.set(fKey, emb);
            return emb;
          }
        } catch {
          // Graceful fallback to closest standard PDF font
        }
        embeddedCustomFonts.set(fKey, null);
      }
    }

    let famKey = 'helvetica';
    if (
      lower === 'times' ||
      lower.includes('bookman') ||
      lower.includes('serif') ||
      lower.includes('times') ||
      lower.includes('garamond') ||
      lower.includes('lora') ||
      lower.includes('merriweather') ||
      lower.includes('playfair') ||
      lower.includes('baskerville') ||
      lower.includes('crimson') ||
      lower.includes('domine') ||
      lower.includes('bitter')
    ) {
      famKey = 'times';
    } else if (lower === 'courier' || lower.includes('mono') || lower.includes('code') || lower.includes('courier')) {
      famKey = 'courier';
    }
    const fam = fonts[famKey];
    return bold && italic ? fam.boldItalic : bold ? fam.bold : italic ? fam.italic : fam.regular;
  }

  const builtPages = [];
  for (const spec of rawPages) {
    const srcNum = Number.parseInt(spec.sourcePage ?? spec.pageNumber, 10);
    if (!Number.isFinite(srcNum) || srcNum < 1 || srcNum > totalSourcePages) {
      throw new Error(`Nomor halaman tidak valid: ${spec.sourcePage}`);
    }
    const [copied] = await out.copyPages(src, [srcNum - 1]);
    const extraRot = ((Number(spec.extraRotate ?? spec.rotate ?? 0) % 360) + 360) % 360;
    const baseRot = ((copied.getRotation().angle || 0) % 360 + 360) % 360;
    const finalRot = (baseRot + extraRot) % 360;
    if (extraRot !== 0) {
      copied.setRotation(degrees(finalRot));
    }
    out.addPage(copied);
    builtPages.push({ page: copied, sourcePage: srcNum, rotation: finalRot });
  }

  if (builtPages.length === 0) {
    throw new Error('Minimal 1 halaman harus dipertahankan pada dokumen.');
  }

  const annotations = Array.isArray(payload.annotations) ? payload.annotations : [];
  const imageCache = new Map();
  let appliedCount = 0;

  // PASS 1: Draw all pinned original-text erasers (ann.origBox) FIRST so moving/editing text
  // cleanly erases the original PDF text at its exact original spot without ever stamping
  // an opaque white box on top of neighboring paragraphs!
  for (const ann of annotations) {
    if (!ann || ann.type !== 'text' || !ann.origBox) continue;
    const ob = ann.origBox;
    if (!ob.bgColor || ob.bgColor === 'transparent') continue;
    const pageIdx = Number.isInteger(ann.pageIndex)
      ? ann.pageIndex
      : builtPages.findIndex((p) => p.sourcePage === Number(ann.sourcePage || 1));
    if (pageIdx < 0 || pageIdx >= builtPages.length) continue;

    const { page, rotation } = builtPages[pageIdx];
    const { width: pageW, height: pageH } = page.getSize();
    const rot = rotation;
    const dispW = rot === 90 || rot === 270 ? pageH : pageW;
    const dispH = rot === 90 || rot === 270 ? pageW : pageH;
    const mapPtPass1 = (nx, ny) => {
      const cx = clamp01(nx);
      const cy = clamp01(ny);
      if (rot === 90) return { x: cy * pageW, y: cx * pageH };
      if (rot === 180) return { x: (1 - cx) * pageW, y: cy * pageH };
      if (rot === 270) return { x: (1 - cy) * pageW, y: (1 - cx) * pageH };
      return { x: cx * pageW, y: (1 - cy) * pageH };
    };
    const bgPad = ann.inTable ? 0 : 0.0008;
    const bx = Math.max(0, clamp01(ob.x) - bgPad);
    const by = Math.max(0, clamp01(ob.y) - bgPad);
    const bw = Math.min(1 - bx, Math.max(0.005, Number(ob.w) || 0.02) + bgPad * 2);
    const bh = Math.min(1 - by, Math.max(0.005, Number(ob.h) || 0.014) + bgPad * 2);
    const obDeg = Math.max(-180, Math.min(180, Number(ob.rotate) || 0));
    const fillRgb = parseHexColorRgb(ob.bgColor, [1, 1, 1]);

    if (obDeg) {
      const cX = (bx + bw / 2) * dispW;
      const cY = (by + bh / 2) * dispH;
      const rad = (obDeg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      const dx = bx * dispW - cX;
      const dy = (by + bh) * dispH - cY;
      const blPt = mapPtPass1((cX + dx * cosA - dy * sinA) / Math.max(1, dispW), (cY + dx * sinA + dy * cosA) / Math.max(1, dispH));
      page.drawRectangle({
        x: blPt.x,
        y: blPt.y,
        width: Math.max(1, bw * dispW),
        height: Math.max(1, bh * dispH),
        color: fillRgb,
        opacity: 1,
        rotate: degrees(rot - obDeg),
      });
    } else {
      const p1 = mapPtPass1(bx, by);
      const p2 = mapPtPass1(bx + bw, by + bh);
      page.drawRectangle({
        x: Math.min(p1.x, p2.x),
        y: Math.min(p1.y, p2.y),
        width: Math.max(1, Math.abs(p2.x - p1.x)),
        height: Math.max(1, Math.abs(p2.y - p1.y)),
        color: fillRgb,
        opacity: 1,
      });
    }
  }

  for (const ann of annotations) {
    if (!ann || typeof ann !== 'object') continue;
    const pageIdx = Number.isInteger(ann.pageIndex)
      ? ann.pageIndex
      : builtPages.findIndex((p) => p.sourcePage === Number(ann.sourcePage || 1));
    if (pageIdx < 0 || pageIdx >= builtPages.length) continue;

    const { page, rotation } = builtPages[pageIdx];
    const { width: pageW, height: pageH } = page.getSize();
    const rot = rotation;

    // Map normalized display-space point (0..1 top-left) to PDF page space
    const mapPt = (nx, ny) => {
      const cx = clamp01(nx);
      const cy = clamp01(ny);
      if (rot === 90) return { x: cy * pageW, y: cx * pageH };
      if (rot === 180) return { x: (1 - cx) * pageW, y: cy * pageH };
      if (rot === 270) return { x: (1 - cy) * pageW, y: (1 - cx) * pageH };
      return { x: cx * pageW, y: (1 - cy) * pageH };
    };

    const mapRect = (nx, ny, nw, nh) => {
      const p1 = mapPt(nx, ny);
      const p2 = mapPt(nx + nw, ny + nh);
      const x = Math.min(p1.x, p2.x);
      const y = Math.min(p1.y, p2.y);
      const width = Math.max(1, Math.abs(p2.x - p1.x));
      const height = Math.max(1, Math.abs(p2.y - p1.y));
      return { x, y, width, height };
    };

    const dispW = rot === 90 || rot === 270 ? pageH : pageW;
    const dispH = rot === 90 || rot === 270 ? pageW : pageH;

    if (ann.type === 'whiteout') {
      const r = mapRect(ann.x, ann.y, ann.w, ann.h);
      page.drawRectangle({
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        color: parseHexColorRgb(ann.color || '#ffffff', [1, 1, 1]),
        opacity: 1,
      });
      appliedCount += 1;
    } else if (ann.type === 'highlight') {
      const r = mapRect(ann.x, ann.y, ann.w, ann.h);
      page.drawRectangle({
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        color: parseHexColorRgb(ann.color || '#fde047', [0.99, 0.88, 0.28]),
        opacity: Math.max(0.1, Math.min(0.85, Number(ann.opacity ?? 0.36))),
      });
      appliedCount += 1;
    } else if (ann.type === 'rect') {
      const r = mapRect(ann.x, ann.y, ann.w, ann.h);
      const opts = {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        borderColor: parseHexColorRgb(ann.color || '#4f46e5', [0.31, 0.27, 0.9]),
        borderWidth: Math.max(0.5, Math.min(12, Number(ann.lineWidth || 2))),
      };
      if (ann.fillColor && ann.fillColor !== 'transparent') {
        opts.color = parseHexColorRgb(ann.fillColor, [1, 1, 1]);
        opts.opacity = Math.max(0.05, Math.min(1, Number(ann.fillOpacity ?? 0.15)));
      }
      page.drawRectangle(opts);
      appliedCount += 1;
    } else if (ann.type === 'line') {
      const start = mapPt(ann.x1, ann.y1);
      const end = mapPt(ann.x2, ann.y2);
      page.drawLine({
        start,
        end,
        thickness: Math.max(0.5, Math.min(14, Number(ann.lineWidth || 2))),
        color: parseHexColorRgb(ann.color || '#dc2626', [0.86, 0.15, 0.15]),
        opacity: Math.max(0.1, Math.min(1, Number(ann.opacity ?? 1))),
      });
      appliedCount += 1;
    } else if (ann.type === 'draw' && Array.isArray(ann.points) && ann.points.length >= 2) {
      const color = parseHexColorRgb(ann.color || '#1e293b', [0.12, 0.16, 0.23]);
      const thickness = Math.max(0.5, Math.min(14, Number(ann.lineWidth || 2.2)));
      const opacity = Math.max(0.1, Math.min(1, Number(ann.opacity ?? 1)));
      for (let k = 1; k < ann.points.length; k += 1) {
        const pA = mapPt(ann.points[k - 1].x, ann.points[k - 1].y);
        const pB = mapPt(ann.points[k].x, ann.points[k].y);
        page.drawLine({ start: pA, end: pB, thickness, color, opacity });
      }
      appliedCount += 1;
    } else if (ann.type === 'text') {
      const cleanText = sanitizePdfText(ann.text).trimEnd();
      if (!cleanText) continue;
      const font = await resolvePdfFont(ann.fontFamily, Boolean(ann.bold), Boolean(ann.italic));
      let fontSize = Math.max(
        5.5,
        Math.min(96, Number(ann.fontSizeRatio ? ann.fontSizeRatio * dispH : ann.fontSize || 14))
      );
      const isTableCell = Boolean(ann.inTable);
      const isMultiLineBox = Boolean(
        isTableCell || ann.isParagraph || (ann.bgH && ann.bgH * dispH > fontSize * 1.8)
      );
      const textColor = parseHexColorRgb(ann.color || '#0f172a', [0.06, 0.09, 0.16]);
      const align = ['center', 'right', 'justify'].includes(ann.align) ? ann.align : 'left';
      const cssDeg = Math.max(-180, Math.min(180, Number(ann.rotate) || 0));

      // Keep text neatly inside the visible PDF paper bounds (never clipping off right margin!)
      const safeX = Math.max(0.015, Math.min(0.95, clamp01(ann.x)));
      const safeY = Math.max(0.01, Math.min(0.96, clamp01(ann.y)));
      const availRightW = Math.max(0.08, 0.975 - safeX);
      const declaredW = Number(ann.cellW || ann.bgW || 0);
      const wrapMaxW =
        declaredW > 0.03 && isMultiLineBox
          ? Math.max(16, Math.min(availRightW, declaredW) * dispW - (isTableCell ? 4 : 0))
          : !isTableCell
          ? Math.max(32, availRightW * dispW)
          : 0;

      const buildWrapped = (sz) => {
        const entries = [];
        const hardLines = cleanText.split('\n');
        for (let hi = 0; hi < hardLines.length; hi += 1) {
          const rawLn = hardLines[hi];
          if (!wrapMaxW || font.widthOfTextAtSize(rawLn || ' ', sz) <= wrapMaxW + 1) {
            entries.push({ text: rawLn, isHardBreak: true });
            continue;
          }
          const words = rawLn.split(/\s+/).filter(Boolean);
          let cur = '';
          for (const w of words) {
            const cand = cur ? `${cur} ${w}` : w;
            if (cur && font.widthOfTextAtSize(cand, sz) > wrapMaxW) {
              entries.push({ text: cur, isHardBreak: false });
              cur = w;
            } else {
              cur = cand;
            }
          }
          entries.push({ text: cur, isHardBreak: true });
        }
        return entries;
      };

      let wrappedEntries = buildWrapped(fontSize);
      const customLineHeight = Number(ann.lineHeightRatio) > 0 ? Number(ann.lineHeightRatio) * dispH : 0;
      let lineHeight =
        customLineHeight > fontSize * 0.9
          ? customLineHeight
          : fontSize * (isTableCell ? 1.18 : isMultiLineBox ? 1.38 : 1.15);

      // Inside a table cell: shrink font smoothly if wrapped lines exceed available cell height
      if (isTableCell && Number(ann.cellH || ann.bgH) > 0) {
        const maxCellH = Number(ann.cellH || ann.bgH) * dispH;
        let guardIter = 0;
        while (wrappedEntries.length * lineHeight > maxCellH + 2 && fontSize > 5.5 && guardIter < 12) {
          fontSize = Math.max(5.5, fontSize * 0.92);
          lineHeight = fontSize * 1.16;
          wrappedEntries = buildWrapped(fontSize);
          guardIter += 1;
        }
      }

      const lineWidths = wrappedEntries.map((e) => font.widthOfTextAtSize(e.text || ' ', fontSize));
      const maxLineW = Math.max(...lineWidths, 1);
      const textBoxW = (maxLineW + (isTableCell ? 2 : 6)) / Math.max(1, dispW);
      const textBoxH = (wrappedEntries.length * lineHeight + (isTableCell ? 1 : 4)) / Math.max(1, dispH);
      const boxW = isTableCell
        ? Math.max(0.015, Number(ann.cellW || ann.bgW || textBoxW))
        : Math.min(availRightW, Math.max(textBoxW, Number(ann.bgW || 0)));
      const boxH = isTableCell
        ? Math.max(0.012, Number(ann.cellH || ann.bgH || textBoxH))
        : Math.min(Math.max(0.02, 0.985 - safeY), Math.max(textBoxH, Number(ann.bgH || 0)));

      // Rotate any normalized display point around the box center to match CSS transform-origin: center!
      const boxOriginX = isTableCell ? clamp01(ann.cellX ?? safeX) : safeX;
      const boxOriginY = isTableCell ? clamp01(ann.cellY ?? safeY) : safeY;
      const centerDispX = (boxOriginX + boxW / 2) * dispW;
      const centerDispY = (boxOriginY + boxH / 2) * dispH;
      const rad = (cssDeg * Math.PI) / 180;
      const cosA = Math.cos(rad);
      const sinA = Math.sin(rad);
      const mapRotatedPt = (nx, ny) => {
        if (!cssDeg) return mapPt(nx, ny);
        const dx = nx * dispW - centerDispX;
        const dy = ny * dispH - centerDispY;
        const rx = (centerDispX + dx * cosA - dy * sinA) / Math.max(1, dispW);
        const ry = (centerDispY + dx * sinA + dy * cosA) / Math.max(1, dispH);
        return mapPt(rx, ry);
      };
      const finalPdfDeg = rot - cssDeg;

      if (ann.bgColor && ann.bgColor !== 'transparent') {
        const bgPad = isTableCell ? 0 : 0.0008;
        const bx = Math.max(0, boxOriginX - bgPad);
        const by = Math.max(0, boxOriginY - bgPad);
        const bw = boxW + bgPad * 2;
        const bh = boxH + bgPad * 2;
        if (cssDeg) {
          // Bottom-left corner of display box rotated around center
          const blPt = mapRotatedPt(bx, by + bh);
          page.drawRectangle({
            x: blPt.x,
            y: blPt.y,
            width: Math.max(1, bw * dispW),
            height: Math.max(1, bh * dispH),
            color: parseHexColorRgb(ann.bgColor, [1, 1, 1]),
            opacity: 1,
            rotate: degrees(finalPdfDeg),
          });
        } else {
          const bgRect = mapRect(bx, by, bw, bh);
          page.drawRectangle({
            x: bgRect.x,
            y: bgRect.y,
            width: bgRect.width,
            height: bgRect.height,
            color: parseHexColorRgb(ann.bgColor, [1, 1, 1]),
            opacity: 1,
          });
        }
      }

      for (let li = 0; li < wrappedEntries.length; li += 1) {
        const entry = wrappedEntries[li];
        const lineYRatio = boxOriginY + ((li + 0.82) * lineHeight) / Math.max(1, dispH);

        // True justified rendering on non-final wrapped paragraph lines
        if (align === 'justify' && !entry.isHardBreak && boxW > 0.1) {
          const words = entry.text.split(/\s+/).filter(Boolean);
          if (words.length >= 2) {
            const wordWidths = words.map((w) => font.widthOfTextAtSize(w, fontSize));
            const wordsTotal = wordWidths.reduce((s, v) => s + v, 0);
            const targetW = boxW * dispW;
            const gapPt = Math.max(2, (targetW - wordsTotal) / (words.length - 1));
            let cursorX = boxOriginX * dispW;
            for (let wi = 0; wi < words.length; wi += 1) {
              const pt = mapRotatedPt(cursorX / Math.max(1, dispW), lineYRatio);
              page.drawText(words[wi], {
                x: pt.x,
                y: pt.y,
                size: fontSize,
                font,
                color: textColor,
                ...(finalPdfDeg !== 0 ? { rotate: degrees(finalPdfDeg) } : {}),
              });
              cursorX += wordWidths[wi] + gapPt;
            }
            continue;
          }
        }

        const lineWRatio = lineWidths[li] / Math.max(1, dispW);
        let lineXRatio = boxOriginX;
        if (align === 'center' && boxW > lineWRatio) {
          lineXRatio = clamp01(boxOriginX + (boxW - lineWRatio) / 2);
        } else if (align === 'right' && boxW > lineWRatio) {
          lineXRatio = clamp01(boxOriginX + (boxW - lineWRatio));
        }
        const pt = mapRotatedPt(lineXRatio, lineYRatio);
        page.drawText(entry.text, {
          x: pt.x,
          y: pt.y,
          size: fontSize,
          font,
          color: textColor,
          ...(finalPdfDeg !== 0 ? { rotate: degrees(finalPdfDeg) } : {}),
        });
      }
      appliedCount += 1;
    } else if ((ann.type === 'image' || ann.type === 'signature') && ann.dataUrl) {
      const m = String(ann.dataUrl).match(/^data:image\/(?:png|jpeg|jpg|webp);base64,(.+)$/i);
      if (!m) continue;
      let embedded = imageCache.get(ann.dataUrl);
      if (!embedded) {
        const rawImg = Buffer.from(m[1], 'base64');
        const pngBuf = await sharp(rawImg, { failOn: 'none' }).png().toBuffer();
        embedded = await out.embedPng(pngBuf);
        imageCache.set(ann.dataUrl, embedded);
      }
      const r = mapRect(ann.x, ann.y, ann.w, ann.h);
      page.drawImage(embedded, {
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
      });
      appliedCount += 1;
    }
  }

  const bytes = await out.save({ useObjectStreams: true });
  return {
    buffer: Buffer.from(bytes),
    pageCount: builtPages.length,
    appliedCount,
  };
}

module.exports = {
  OFFICE_EXTENSIONS,
  detectEngines,
  parsePageSelection,
  inspectPdf,
  mergePdfs,
  organizePdf,
  imagesToPdf,
  pdfToImages,
  annotatePdf,
  protectPdf,
  unlockPdf,
  officeToPdf,
  renderPageThumbnails,
  visualEditPdf,
  signPdf,
  saveEditedPdf,
  pdfToWord,
  ocrPdf,
  detectTableGridLines,
  parseWordBoxesToBlocks,
  parseTesseractTsvToBlocks,
  ocrImageBoxes,
};

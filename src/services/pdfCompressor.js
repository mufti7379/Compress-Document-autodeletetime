const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { PDFDocument } = require('pdf-lib');

const execFileAsync = promisify(execFile);

let cachedGsBin = undefined;

async function detectGhostscript() {
  if (cachedGsBin !== undefined) return cachedGsBin;

  const candidates = process.platform === 'win32'
    ? ['gswin64c', 'gswin32c', 'gs']
    : ['gs'];

  for (const bin of candidates) {
    try {
      await execFileAsync(bin, ['--version'], { timeout: 5000 });
      cachedGsBin = bin;
      return bin;
    } catch {
      // Try next candidate
    }
  }

  cachedGsBin = null;
  return null;
}

function getProfileFromOptions(options) {
  const preset = options.preset || 'balanced';
  if (preset === 'extreme') {
    return { pdfSettings: '/screen', dpi: 72, jpegQ: 42 };
  }
  if (preset === 'high') {
    return { pdfSettings: '/printer', dpi: 220, jpegQ: 82 };
  }
  if (preset === 'custom' && options.quality) {
    const q = Math.max(10, Math.min(100, Number(options.quality)));
    const dpi = Math.round(65 + ((q - 10) / 90) * 205); // 65..270 DPI
    const pdfSettings = q < 45 ? '/screen' : q < 80 ? '/ebook' : '/printer';
    return { pdfSettings, dpi, jpegQ: q };
  }
  return { pdfSettings: '/ebook', dpi: 144, jpegQ: 65 };
}

const MIN_SUPPORTED_PDF_VERSION = '1.7';

function normalizePdfVersion(ver) {
  return String(ver || '').trim() === '2.0' ? '2.0' : '1.7';
}

function readPdfVersion(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return null;
  const head = buffer.subarray(0, 32).toString('latin1');
  const m = head.match(/%PDF-(\d+\.\d+)/);
  return m ? m[1] : null;
}

/**
 * Guarantee output PDF header is at least minVersion ("1.7" or "2.0").
 * Replacing "1.4"/"1.5"/"1.6" with "1.7" or "2.0" keeps exact 3-byte length so xref offsets stay 100% intact.
 */
function ensureMinPdfVersion(buffer, minVersion = MIN_SUPPORTED_PDF_VERSION) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 8) return buffer;
  const target = normalizePdfVersion(minVersion);
  const head = buffer.subarray(0, 32).toString('latin1');
  const m = head.match(/%PDF-(\d+\.\d+)/);
  if (!m) return buffer;

  const currentNum = Number.parseFloat(m[1]);
  const targetNum = Number.parseFloat(target);
  if (!Number.isFinite(currentNum) || currentNum >= targetNum) return buffer;

  // Same length (e.g. "1.5" -> "1.7" or "1.7" -> "2.0") preserves all PDF byte offsets & xref tables!
  if (m[1].length === target.length) {
    const out = Buffer.from(buffer);
    const offset = head.indexOf('%PDF-') + 5;
    out.write(target, offset, 'latin1');
    return out;
  }
  return buffer;
}

async function runGhostscript(gsBin, inputPath, outputPath, profile, pdfVersion = '1.7') {
  const compat = normalizePdfVersion(pdfVersion);
  const buildArgs = (level) => [
    '-sDEVICE=pdfwrite',
    `-dCompatibilityLevel=${level}`,
    `-dPDFSETTINGS=${profile.pdfSettings}`,
    '-dNOPAUSE',
    '-dQUIET',
    '-dBATCH',
    '-dSAFER',
    '-dDetectDuplicateImages=true',
    '-dCompressFonts=true',
    '-dSubsetFonts=true',
    '-dDownsampleColorImages=true',
    '-dDownsampleGrayImages=true',
    '-dDownsampleMonoImages=true',
    '-dColorImageDownsampleType=/Bicubic',
    '-dGrayImageDownsampleType=/Bicubic',
    '-dMonoImageDownsampleType=/Subsample',
    `-dColorImageResolution=${profile.dpi}`,
    `-dGrayImageResolution=${profile.dpi}`,
    `-dMonoImageResolution=${Math.max(profile.dpi * 2, 150)}`,
    '-dAutoFilterColorImages=false',
    '-dColorImageFilter=/DCTEncode',
    '-dAutoFilterGrayImages=false',
    '-dGrayImageFilter=/DCTEncode',
    `-dJPEGQ=${Math.max(15, Math.min(95, Math.round(profile.jpegQ)))}`,
    `-sOutputFile=${outputPath}`,
    inputPath,
  ];

  try {
    await execFileAsync(gsBin, buildArgs(compat), {
      timeout: 120000,
      maxBuffer: 10 * 1024 * 1024,
    });
  } catch (err) {
    if (compat === '2.0') {
      await execFileAsync(gsBin, buildArgs('1.7'), {
        timeout: 120000,
        maxBuffer: 10 * 1024 * 1024,
      });
    } else {
      throw err;
    }
  }

  const raw = await fsp.readFile(outputPath);
  return ensureMinPdfVersion(raw, compat);
}

async function compressWithPdfLib(inputBuffer) {
  const doc = await PDFDocument.load(inputBuffer, {
    ignoreEncryption: true,
    updateMetadata: false,
  });
  const pageCount = doc.getPageCount();
  doc.setTitle('');
  doc.setAuthor('');
  doc.setSubject('');
  doc.setKeywords([]);
  doc.setProducer('');
  doc.setCreator('');

  const bytes = await doc.save({
    useObjectStreams: true,
    addDefaultPage: false,
    objectsPerTick: 50,
  });

  return { buffer: Buffer.from(bytes), pageCount };
}

async function getPageCountSafe(buffer) {
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    return doc.getPageCount();
  } catch {
    return null;
  }
}

async function compressPdf(inputBuffer, options = {}) {
  const targetSizeBytes = options.targetSizeKB ? Math.round(Number(options.targetSizeKB) * 1024) : null;
  const pdfVersion = normalizePdfVersion(options.pdfVersion);
  const gsBin = await detectGhostscript();
  const pageCount = await getPageCountSafe(inputBuffer);

  if (!gsBin) {
    // Fallback mode when Ghostscript isn't installed on local dev machine
    const fallback = await compressWithPdfLib(inputBuffer);
    const useOriginal = fallback.buffer.length >= inputBuffer.length;
    const finalBuffer = ensureMinPdfVersion(useOriginal ? inputBuffer : fallback.buffer, pdfVersion);
    return {
      buffer: finalBuffer,
      extension: '.pdf',
      mimeType: 'application/pdf',
      pageCount: fallback.pageCount || pageCount,
      pdfVersion: readPdfVersion(finalBuffer) || pdfVersion,
      targetMet: targetSizeBytes ? finalBuffer.length <= targetSizeBytes : null,
      keptOriginal: useOriginal,
      engine: 'pdf-lib (fallback)',
      note: 'Ghostscript tidak terdeteksi di lokal. Jalankan lewat Docker untuk kompresi PDF maksimal.',
    };
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-pdf-'));
  const inputPath = path.join(workDir, 'input.pdf');
  await fsp.writeFile(inputPath, inputBuffer);

  try {
    const primaryProfile = getProfileFromOptions(options);
    const attemptPath = (idx) => path.join(workDir, `out-${idx}-${crypto.randomBytes(4).toString('hex')}.pdf`);

    let bestBuffer = await runGhostscript(gsBin, inputPath, attemptPath(0), primaryProfile, pdfVersion);
    let targetMet = targetSizeBytes ? bestBuffer.length <= targetSizeBytes : null;

    if (targetSizeBytes && bestBuffer.length > targetSizeBytes) {
      const progressiveProfiles = [
        { pdfSettings: '/ebook', dpi: 130, jpegQ: 58 },
        { pdfSettings: '/screen', dpi: 100, jpegQ: 45 },
        { pdfSettings: '/screen', dpi: 72, jpegQ: 35 },
        { pdfSettings: '/screen', dpi: 55, jpegQ: 25 },
      ].filter((p) => p.dpi < primaryProfile.dpi || p.jpegQ < primaryProfile.jpegQ);

      for (let i = 0; i < progressiveProfiles.length; i += 1) {
        const candidate = await runGhostscript(
          gsBin,
          inputPath,
          attemptPath(i + 1),
          progressiveProfiles[i],
          pdfVersion
        );
        if (candidate.length < bestBuffer.length) {
          bestBuffer = candidate;
        }
        if (candidate.length <= targetSizeBytes) {
          targetMet = true;
          break;
        }
      }
    }

    let keptOriginal = false;
    const origVer = Number.parseFloat(readPdfVersion(inputBuffer) || '0');
    const reqVer = Number.parseFloat(pdfVersion);
    if (bestBuffer.length >= inputBuffer.length && origVer >= reqVer) {
      keptOriginal = true;
      bestBuffer = inputBuffer;
      if (targetSizeBytes) {
        targetMet = inputBuffer.length <= targetSizeBytes;
      }
    }
    bestBuffer = ensureMinPdfVersion(bestBuffer, pdfVersion);

    return {
      buffer: bestBuffer,
      extension: '.pdf',
      mimeType: 'application/pdf',
      pageCount,
      pdfVersion: readPdfVersion(bestBuffer) || pdfVersion,
      targetMet,
      keptOriginal,
      engine: 'ghostscript',
    };
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  detectGhostscript,
  readPdfVersion,
  ensureMinPdfVersion,
  compressPdf,
};

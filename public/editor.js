import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';

const TOOL_HINTS = {
  'edit-text': 'Mode Edit Teks PDF: Klik langsung tulisan mana pun pada PDF untuk mengedit & menggantinya (atau klik area kosong untuk menambah teks baru).',
  hand: 'Mode Hand: Seret layar untuk menggeser halaman PDF.',
  select: 'Mode Select: Klik elemen untuk memindah, klik 2× teks untuk mengedit ulang, atau tekan Delete untuk menghapus.',
  text: 'Mode Type Text: Klik di mana saja pada halaman untuk mengetik teks baru.',
  whiteout: 'Mode Erase / Whiteout: Seret kotak untuk menutupi tulisan/bagian lama pada PDF.',
  highlight: 'Mode Highlight: Seret area pada teks untuk menyorot (stabilo).',
  draw: 'Mode Draw: Tahan & geser mouse untuk menggambar coretan bebas.',
  rect: 'Mode Kotak: Seret pada halaman untuk membuat bingkai kotak.',
  line: 'Mode Garis: Seret dari titik awal ke titik akhir untuk menggambar garis lurus.',
};

const FONT_CSS_MAP = {
  helvetica: 'Helvetica, Arial, sans-serif',
  times: '"Times New Roman", Times, Georgia, serif',
  courier: '"Courier New", Courier, monospace',
  'bookman old style': '"Bookman Old Style", "URW Bookman", "Libre Baskerville", Georgia, serif',
};

const loadedGoogleFonts = new Set();

function isBuiltinFontKey(family) {
  return ['helvetica', 'times', 'courier'].includes(String(family || '').toLowerCase());
}

function getFontCss(family) {
  if (!family) return FONT_CSS_MAP.helvetica;
  const lower = String(family).toLowerCase();
  if (FONT_CSS_MAP[lower]) return FONT_CSS_MAP[lower];
  const safe = String(family).replace(/["\\]/g, '');
  const fallback = /bookman|serif|garamond|lora|merriweather|playfair|baskerville|crimson|cinzel|domine|bitter/i.test(safe)
    ? 'Georgia, serif'
    : /mono|code/i.test(safe)
    ? 'monospace'
    : /script|pacifico|caveat|vibes|satisfy/i.test(safe)
    ? 'cursive'
    : 'Helvetica, Arial, sans-serif';
  return `"${safe}", ${fallback}`;
}

async function ensureGoogleFontLoaded(family) {
  const clean = String(family || '').trim().replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, ' ');
  if (!clean || isBuiltinFontKey(clean)) return true;
  if (loadedGoogleFonts.has(clean)) return true;

  // Bookman Old Style uses system TrueType Bookman if available, else TrueType Libre Baskerville (matches PDF export 1:1)
  if (clean.toLowerCase() === 'bookman old style') {
    try {
      await Promise.allSettled([
        document.fonts.load('400 16px "Bookman Old Style"'),
        document.fonts.load('700 16px "Bookman Old Style"'),
        ensureGoogleFontLoaded('Libre Baskerville'),
      ]);
      loadedGoogleFonts.add(clean);
      return true;
    } catch {
      return false;
    }
  }

  const encoded = encodeURIComponent(clean).replace(/%20/g, '+');
  const linkId = `gfont-${clean.toLowerCase().replace(/\s+/g, '-')}`;
  if (!document.getElementById(linkId)) {
    const link = document.createElement('link');
    link.id = linkId;
    link.rel = 'stylesheet';
    link.href = `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@0,400;0,700;1,400;1,700&display=swap`;
    document.head.appendChild(link);
  }
  try {
    await document.fonts.load(`400 16px "${clean}"`);
    loadedGoogleFonts.add(clean);
    return true;
  } catch {
    return false;
  }
}

function addCustomFontOption(family) {
  const clean = String(family || '').trim().replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, ' ');
  if (!clean || !els.fontFamilySelect) return clean;
  const exists = Array.from(els.fontFamilySelect.options).some(
    (opt) => opt.value.toLowerCase() === clean.toLowerCase()
  );
  if (!exists) {
    const grp = document.getElementById('edCustomFontGroup') || els.fontFamilySelect;
    const opt = document.createElement('option');
    opt.value = clean;
    opt.textContent = clean;
    const customTrigger = grp.querySelector('option[value="__custom__"]');
    if (customTrigger) grp.insertBefore(opt, customTrigger);
    else grp.appendChild(opt);
  }
  return clean;
}

async function promptCustomGoogleFont() {
  const raw = window.prompt(
    'Ketik nama Google Font persis dari fonts.google.com\n(Contoh: Space Grotesk, Barlow, Comfortaa, Syne, Bricolage Grotesque):'
  );
  if (!raw || !raw.trim()) return null;
  const clean = addCustomFontOption(raw.trim());
  showToast(`Memuat Google Font "${clean}"...`);
  await ensureGoogleFontLoaded(clean);
  showToast(`Google Font "${clean}" siap digunakan!`, 'success');
  return clean;
}

function detectPdfFontFamily(fontStyleName = '') {
  const s = String(fontStyleName || '').toLowerCase();
  if (s.includes('bookman') || s.includes('bookos') || s.includes('urwbookman')) return 'Bookman Old Style';
  if (s.includes('baskerville')) return 'Libre Baskerville';
  if (s.includes('garamond')) return 'EB Garamond';
  if (s.includes('merriweather')) return 'Merriweather';
  if (s.includes('lora')) return 'Lora';
  if (s.includes('playfair')) return 'Playfair Display';
  if (s.includes('noto serif')) return 'Noto Serif';
  if (s.includes('noto sans')) return 'Noto Sans';
  if (s.includes('roboto mono')) return 'Roboto Mono';
  if (s.includes('roboto')) return 'Roboto';
  if (s.includes('poppins')) return 'Poppins';
  if (s.includes('inter')) return 'Inter';
  if (s.includes('montserrat')) return 'Montserrat';
  if (s.includes('open sans') || s.includes('opensans')) return 'Open Sans';
  if (s.includes('lato')) return 'Lato';
  if (s.includes('courier') || s.includes('mono') || s.includes('consolas') || s.includes('menlo')) return 'courier';
  if (
    s.includes('calibri') ||
    s.includes('carlito') ||
    s.includes('arial') ||
    s.includes('helvetica') ||
    s.includes('tahoma') ||
    s.includes('verdana') ||
    s.includes('segoe') ||
    s.includes('liberation sans') ||
    s.includes('liberationsans') ||
    s.includes('nimbus sans') ||
    s.includes('dejavu sans') ||
    s.includes('sans-serif')
  ) {
    return 'helvetica';
  }
  if (
    s.includes('times') ||
    s.includes('serif') ||
    s.includes('georgia') ||
    s.includes('cambria') ||
    s.includes('caladea') ||
    s.includes('palatino') ||
    s.includes('century') ||
    s.includes('nimbusrom')
  ) {
    return 'times';
  }
  return 'helvetica';
}

/**
 * Inspect the real embedded PDF font object inside PDF.js (e.g. "ABCDEE+BookmanOldStyle-Bold")
 * instead of only generic CSS fallback names ("sans-serif"). Also flags invisible Tesseract/OCR fonts.
 */
function resolveRealPdfFontMeta(pdfPage, fontName, styleInfo) {
  let realName = '';
  try {
    if (pdfPage && pdfPage.commonObjs && fontName && pdfPage.commonObjs.has(fontName)) {
      const fObj = pdfPage.commonObjs.get(fontName);
      if (fObj && fObj.name) realName = String(fObj.name);
    }
  } catch {
    // Ignore if font object is not loaded in commonObjs
  }

  // Strip 6-letter PDF subset prefix like "BCDEEE+"
  const cleanName = realName.replace(/^[A-Z]{6}\+/, '');
  const lower = cleanName.toLowerCase();
  const isOcrFont =
    !cleanName ||
    lower.includes('glyphless') ||
    lower.includes('tesseract') ||
    lower.includes('invisible') ||
    lower.includes('ocrmypdf') ||
    lower.includes('hidden') ||
    /^g_d\d+_f\d+$/i.test(cleanName);

  const combined = `${cleanName} ${styleInfo?.fontFamily || ''}`;
  const family = detectPdfFontFamily(combined);
  const bold = /bold|demi|black|heavy|semibold|medi/i.test(cleanName);
  const italic = /italic|oblique|slant/i.test(cleanName);

  return { family, bold, italic, isOcrFont, rawName: cleanName };
}

function rgbToHex(r, g, b) {
  const c = (v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

/**
 * Sample pixels directly from the rendered PDF canvas around a text block
 * to preserve original paper background, ink color, boldness, tight ink bounds,
 * and Serif vs Sans-Serif visual characteristics.
 */
  // Sample pixels from either a custom offscreen high-DPI canvas OR the active displayed PDF canvas
function analyzeCanvasBoxStyle(nx, ny, nw, nh, text = '', targetCanvas = null) {
  const fallback = {
    bgColor: '#ffffff',
    inkColor: '#141414',
    isBold: false,
    strokeRatio: 0.11,
    inkDensity: 0.22,
    serifRatio: 1.0,
    charAspect: 0.52,
    tightTopPx: null,
    tightBottomPx: null,
    tightLeftPx: null,
    tightRightPx: null,
    valid: false,
  };
  const srcCanvas = targetCanvas || els.pdfCanvas;
  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return fallback;

  const cw = srcCanvas.width;
  const ch = srcCanvas.height;
  const x0 = Math.max(0, Math.floor(nx * cw) - 2);
  const y0 = Math.max(0, Math.floor(ny * ch) - 2);
  const x1 = Math.min(cw, Math.ceil((nx + nw) * cw) + 2);
  const y1 = Math.min(ch, Math.ceil((ny + nh) * ch) + 2);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 6 || h < 6) return fallback;

  let imgData;
  try {
    const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    imgData = ctx.getImageData(x0, y0, w, h).data;
  } catch {
    return fallback;
  }

  // 1. Estimate true paper/header background color using Perimeter Median (NOT brightest 30%!),
  //    so slightly gray scanned pages, halftone gray table headers, and colored banners blend 100% invisibly!
  const edgePixels = [];
  const allLumas = [];
  let minLuma = 255;
  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      const idx = (py * w + px) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      if (luma < minLuma) minLuma = luma;
      const isEdge = py <= 2 || py >= h - 3 || px <= 2 || px >= w - 3;
      if (isEdge) {
        edgePixels.push({ r, g, b, luma });
      }
      if (((py + px) & 1) === 0) allLumas.push(luma);
    }
  }

  let avgBgR = 255; let avgBgG = 255; let avgBgB = 255;
  const edgeLumas = edgePixels.map((p) => p.luma).sort((a, b) => a - b);
  const refPool = edgeLumas.length >= 16 ? edgeLumas : allLumas.sort((a, b) => a - b);
  if (refPool.length > 0) {
    // 75th percentile represents clean paper/shading (immune to dark text & table border strokes)
    const p75Luma = refPool[Math.min(refPool.length - 1, Math.floor(refPool.length * 0.75))];
    const bgCutoff = Math.max(105, p75Luma - 42);
    let bgCandidates = edgePixels.filter((p) => p.luma >= bgCutoff);
    if (bgCandidates.length < 12) {
      bgCandidates = [];
      for (let py = 0; py < h; py += 2) {
        for (let px = 0; px < w; px += 2) {
          const idx = (py * w + px) * 4;
          const r = imgData[idx];
          const g = imgData[idx + 1];
          const b = imgData[idx + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          if (luma >= bgCutoff) bgCandidates.push({ r, g, b, luma });
        }
      }
    }
    if (bgCandidates.length > 0) {
      // Median RGB of background pixels reproduces exact perceived gray/tinted halftone shade!
      const rs = bgCandidates.map((p) => p.r).sort((a, b) => a - b);
      const gs = bgCandidates.map((p) => p.g).sort((a, b) => a - b);
      const bs = bgCandidates.map((p) => p.b).sort((a, b) => a - b);
      const mid = Math.floor(bgCandidates.length / 2);
      avgBgR = rs[mid];
      avgBgG = gs[mid];
      avgBgB = bs[mid];
    }
  }
  const bgLuma = 0.299 * avgBgR + 0.587 * avgBgG + 0.114 * avgBgB;
  const bgChroma = Math.max(avgBgR, avgBgG, avgBgB) - Math.min(avgBgR, avgBgG, avgBgB);
  // Only snap truly pure white digital paper (>= 250) to #ffffff; preserve gray/cream/shaded headers exactly!
  const finalBgColor =
    bgLuma >= 250 && bgChroma <= 6 ? '#ffffff' : rgbToHex(avgBgR, avgBgG, avgBgB);

  if (bgLuma - minLuma < 28) return fallback;
  // Inclusive threshold preserves top/bottom anti-aliased cap edges so detected font size isn't shrunk
  const inkThreshold = bgLuma - Math.max(24, (bgLuma - minLuma) * 0.28);
  const coreInkThreshold = minLuma + (bgLuma - minLuma) * 0.14;

  // 2. Find tight ink bounding box, sample true ink color & detect colored stamps/signatures!
  let tightTop = h; let tightBottom = -1;
  let tightLeft = w; let tightRight = -1;
  let inkR = 0; let inkG = 0; let inkB = 0; let inkColorCnt = 0;
  let totalInkPx = 0;
  let coloredStampPx = 0;

  for (let py = 0; py < h; py += 1) {
    for (let px = 0; px < w; px += 1) {
      const idx = (py * w + px) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const luma = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (chroma > 44 && luma < 220) {
        coloredStampPx += 1;
      }
      if (luma < inkThreshold) {
        totalInkPx += 1;
        if (py < tightTop) tightTop = py;
        if (py > tightBottom) tightBottom = py;
        if (px < tightLeft) tightLeft = px;
        if (px > tightRight) tightRight = px;
        if (luma <= coreInkThreshold) {
          inkR += r; inkG += g; inkB += b; inkColorCnt += 1;
        }
      }
    }
  }
  const hasColoredStamp = coloredStampPx / Math.max(1, w * h) > 0.035;

  if (tightBottom <= tightTop || tightRight <= tightLeft) return fallback;

  const tightW = tightRight - tightLeft + 1;
  const tightH = tightBottom - tightTop + 1;

  // 3. Measure horizontal stroke runs in middle vs baseline/top to detect Bold & Serif feet!
  const midY0 = tightTop + Math.floor(tightH * 0.38);
  const midY1 = tightTop + Math.ceil(tightH * 0.62);
  const footY0 = tightTop + Math.floor(tightH * 0.78);
  const footY1 = tightBottom;

  let midRunSum = 0; let midRunCnt = 0;
  let footRunSum = 0; let footRunCnt = 0;

  for (let py = tightTop; py <= tightBottom; py += 1) {
    const inMid = py >= midY0 && py <= midY1;
    const inFoot = py >= footY0 && py <= footY1;
    if (!inMid && !inFoot) continue;
    let run = 0;
    for (let px = tightLeft; px <= tightRight + 1; px += 1) {
      let dark = false;
      if (px <= tightRight) {
        const idx = (py * w + px) * 4;
        const luma = 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
        dark = luma < inkThreshold;
      }
      if (dark) {
        run += 1;
      } else if (run > 0) {
        // Ignore very wide horizontal bars (underline/table lines)
        if (run < tightH * 1.4) {
          if (inMid) { midRunSum += run; midRunCnt += 1; }
          if (inFoot) { footRunSum += run; footRunCnt += 1; }
        }
        run = 0;
      }
    }
  }

  const avgMidStroke = midRunCnt > 0 ? midRunSum / midRunCnt : tightH * 0.11;
  const avgFootStroke = footRunCnt > 0 ? footRunSum / footRunCnt : avgMidStroke;
  const serifRatio = avgMidStroke > 0.5 ? avgFootStroke / avgMidStroke : 1.0;

  const inkDensity = totalInkPx / Math.max(1, tightW * tightH);
  const strokeRatio = avgMidStroke / Math.max(6, tightH);
  // Strict bold threshold so normal slightly-blurred scanned print text is NEVER falsely bolded
  const isBold = strokeRatio > 0.215 && inkDensity > 0.38;

  const nonSpaceChars = Math.max(1, String(text || '').replace(/\s+/g, '').length);
  const charAspect = (tightW / nonSpaceChars) / Math.max(6, tightH);

  // Convert tight bounds back to display CSS pixels (pageWidthPx / pageHeightPx)
  const dispW = state.pageWidthPx || cw;
  const dispH = state.pageHeightPx || ch;
  const scaleXDisp = dispW / Math.max(1, cw);
  const scaleYDisp = dispH / Math.max(1, ch);

  let finalInkColor = '#141414';
  if (inkColorCnt > 0) {
    const ir = inkR / inkColorCnt;
    const ig = inkG / inkColorCnt;
    const ib = inkB / inkColorCnt;
    const iLuma = 0.299 * ir + 0.587 * ig + 0.114 * ib;
    const iChroma = Math.max(ir, ig, ib) - Math.min(ir, ig, ib);
    // Keep neutral black/dark-gray print ink sharp (tolerant of JPEG / subpixel color fringing!)
    finalInkColor = iLuma <= 92 && iChroma <= 36 ? '#141414' : rgbToHex(ir, ig, ib);
  }

  return {
    bgColor: finalBgColor,
    inkColor: finalInkColor,
    isBold,
    hasColoredStamp,
    strokeRatio,
    inkDensity,
    serifRatio,
    charAspect,
    tightTopPx: (y0 + tightTop) * scaleYDisp,
    tightBottomPx: (y0 + tightBottom + 1) * scaleYDisp,
    tightLeftPx: (x0 + tightLeft) * scaleXDisp,
    tightRightPx: (x0 + tightRight + 1) * scaleXDisp,
    valid: true,
  };
}

const VISUAL_FONT_CANDIDATES = [
  { family: 'Bookman Old Style', css: FONT_CSS_MAP['bookman old style'] },
  { family: 'times', css: FONT_CSS_MAP.times },
  { family: 'helvetica', css: FONT_CSS_MAP.helvetica },
  { family: 'Libre Baskerville', css: '"Libre Baskerville", Georgia, serif' },
  { family: 'courier', css: FONT_CSS_MAP.courier },
];

let fontMatchCanvasEl = null;

/**
 * Convert an ImageData patch into a tight-trimmed, L2-normalized ink mask (gridW × gridH)
 * plus its exact tight aspect ratio (tightW / tightH) for 2D visual template matching.
 */
function buildNormalizedInkMaskFromRgba(data, w, h, gridW = 48, gridH = 20) {
  let maxLuma = 0;
  let minLuma = 255;
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    if (luma > maxLuma) maxLuma = luma;
    if (luma < minLuma) minLuma = luma;
  }
  const span = maxLuma - minLuma;
  if (span < 30) return null;

  let tTop = h; let tBot = -1; let tLeft = w; let tRight = -1;
  const inkMap = new Float32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      const luma = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      const v = Math.max(0, Math.min(1, (maxLuma - luma) / span));
      const clean = v > 0.24 ? v : 0;
      inkMap[y * w + x] = clean;
      if (clean > 0.28) {
        if (y < tTop) tTop = y;
        if (y > tBot) tBot = y;
        if (x < tLeft) tLeft = x;
        if (x > tRight) tRight = x;
      }
    }
  }

  if (tBot <= tTop + 2 || tRight <= tLeft + 4) return null;
  const tightW = tRight - tLeft + 1;
  const tightH = tBot - tTop + 1;

  const vec = new Float32Array(gridW * gridH);
  let normSq = 0;
  let midInk = 0; let midCells = 0;
  let footInk = 0; let footCells = 0;
  for (let gy = 0; gy < gridH; gy += 1) {
    const sy = tTop + ((gy + 0.5) / gridH) * tightH;
    const sy0 = Math.min(h - 1, Math.max(0, Math.floor(sy)));
    const inMid = gy >= Math.floor(gridH * 0.36) && gy <= Math.ceil(gridH * 0.62);
    const inFoot = gy >= Math.floor(gridH * 0.82);
    for (let gx = 0; gx < gridW; gx += 1) {
      const sx = tLeft + ((gx + 0.5) / gridW) * tightW;
      const sx0 = Math.min(w - 1, Math.max(0, Math.floor(sx)));
      const val = inkMap[sy0 * w + sx0];
      vec[gy * gridW + gx] = val;
      normSq += val * val;
      if (inMid) { midInk += val; midCells += 1; }
      if (inFoot) { footInk += val; footCells += 1; }
    }
  }

  const norm = Math.sqrt(normSq);
  if (norm < 1e-4) return null;
  for (let i = 0; i < vec.length; i += 1) vec[i] /= norm;

  const midDensity = midCells > 0 ? midInk / midCells : 0.1;
  const footDensity = footCells > 0 ? footInk / footCells : midDensity;
  const footMidRatio = footDensity / Math.max(0.05, midDensity);

  return { vec, aspect: tightW / tightH, footMidRatio };
}

function extractScanWordMask(word, targetCanvas = null) {
  const srcCanvas = targetCanvas || els.pdfCanvas;
  if (!srcCanvas || !srcCanvas.width || !srcCanvas.height) return null;
  const cw = srcCanvas.width;
  const ch = srcCanvas.height;
  const x0 = Math.max(0, Math.floor(clamp01(word.x) * cw) - 2);
  const y0 = Math.max(0, Math.floor(clamp01(word.y) * ch) - 2);
  const x1 = Math.min(cw, Math.ceil((clamp01(word.x) + Number(word.w || 0)) * cw) + 2);
  const y1 = Math.min(ch, Math.ceil((clamp01(word.y) + Number(word.h || 0)) * ch) + 2);
  const w = x1 - x0;
  const h = y1 - y0;
  if (w < 10 || h < 6) return null;
  try {
    const ctx = srcCanvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(x0, y0, w, h);
    return buildNormalizedInkMaskFromRgba(img.data, w, h);
  } catch {
    return null;
  }
}

function renderCandidateWordMask(wordText, fontCss, bold = false) {
  if (!fontMatchCanvasEl) {
    fontMatchCanvasEl = document.createElement('canvas');
    fontMatchCanvasEl.width = 420;
    fontMatchCanvasEl.height = 90;
  }
  const c = fontMatchCanvasEl;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'alphabetic';
  ctx.font = `${bold ? '700 ' : '400 '}42px ${fontCss}`;
  ctx.fillText(wordText, 12, 62);
  const measuredW = Math.min(c.width, Math.ceil(ctx.measureText(wordText).width) + 28);
  const img = ctx.getImageData(0, 0, Math.max(24, measuredW), c.height);
  return buildNormalizedInkMaskFromRgba(img.data, Math.max(24, measuredW), c.height);
}

function compareInkMasks(scanMask, candMask, wordText = '') {
  if (!scanMask || !candMask) return 0;
  let dot = 0;
  for (let i = 0; i < scanMask.vec.length; i += 1) {
    dot += scanMask.vec[i] * candMask.vec[i];
  }
  const aspectDiff = Math.abs(scanMask.aspect - candMask.aspect) / Math.max(scanMask.aspect, candMask.aspect, 0.1);
  const aspectSim = Math.max(0, 1 - aspectDiff);

  // On descender-free words (e.g. "Indonesia", "Tahun", "Nomor", "Tambahan", "Republik"),
  // the bottom 18% of the tight mask is guaranteed to be the baseline where serif feet live!
  const hasDescender = /[gjpqy,;()]/.test(String(wordText || ''));
  if (!hasDescender && scanMask.footMidRatio && candMask.footMidRatio) {
    const fmDiff =
      Math.abs(scanMask.footMidRatio - candMask.footMidRatio) /
      Math.max(scanMask.footMidRatio, candMask.footMidRatio, 0.25);
    const serifSim = Math.max(0, 1 - fmDiff);
    return dot * 0.45 + aspectSim * 0.35 + serifSim * 0.20;
  }
  return dot * 0.58 + aspectSim * 0.42;
}

/**
 * Fast pixel probe over the rendered PDF canvas to detect real vertical & horizontal table border lines.
 * Prevents native/OCR text hitboxes from merging across table columns (e.g. JABATAN + KUALIFIKASI)
 * or table rows, and clamps origBox erasers strictly inside cell borders so black grid lines stay 100% intact!
 */
function createCanvasBorderProbe(canvas, cssW, cssH) {
  if (!canvas || !canvas.width || !canvas.height || !cssW || !cssH) return null;
  let data;
  const cw = canvas.width;
  const ch = canvas.height;
  try {
    data = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cw, ch).data;
  } catch {
    return null;
  }
  const sx = cw / cssW;
  const sy = ch / cssH;
  const lumaAt = (px, py) => {
    const idx = (py * cw + px) * 4;
    return 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
  };
  // Local-contrast thin-line check so dark-gray shaded table headers (#9e9e9e) NEVER fake borders!
  const stepX = Math.max(3, Math.round(4 * sx));
  const stepY = Math.max(3, Math.round(4 * sy));
  const isVBorderPx = (px, py) => {
    const v = lumaAt(px, py);
    if (v >= 135) return false;
    const lOk = px >= stepX && lumaAt(px - stepX, py) - v >= 24;
    const rOk = px + stepX < cw && lumaAt(px + stepX, py) - v >= 24;
    return lOk || rOk;
  };
  const isHBorderPx = (px, py) => {
    const v = lumaAt(px, py);
    if (v >= 135) return false;
    const uOk = py >= stepY && lumaAt(px, py - stepY) - v >= 24;
    const dOk = py + stepY < ch && lumaAt(px, py + stepY) - v >= 24;
    return uOk || dOk;
  };

  const hasVerticalBorder = (x1Css, x2Css, yTopCss, yBotCss) => {
    const xStart = Math.max(0, Math.floor(Math.min(x1Css, x2Css) * sx) - 1);
    const xEnd = Math.min(cw - 1, Math.ceil(Math.max(x1Css, x2Css) * sx) + 1);
    const lineH = Math.max(8, (yBotCss - yTopCss) * sy);
    const padY = Math.max(8, Math.round(lineH * 0.65));
    const yStart = Math.max(0, Math.floor(yTopCss * sy) - padY);
    const yEnd = Math.min(ch - 1, Math.ceil(yBotCss * sy) + padY);
    const spanY = yEnd - yStart + 1;
    if (spanY < 16 || xEnd < xStart) return { found: false, xCss: null };

    for (let x = xStart; x <= xEnd; x += 1) {
      let darkCnt = 0;
      let maxRun = 0;
      let curRun = 0;
      let gap = 0;
      for (let y = yStart; y <= yEnd; y += 1) {
        // Check x ± 1px to handle slight 1–2° scan tilt
        const d =
          isVBorderPx(x, y) ||
          (x > 0 && isVBorderPx(x - 1, y)) ||
          (x + 1 < cw && isVBorderPx(x + 1, y));
        if (d) {
          darkCnt += 1;
          curRun += 1;
          gap = 0;
          if (curRun > maxRun) maxRun = curRun;
        } else {
          gap += 1;
          if (gap > 2) curRun = 0;
        }
      }
      if (maxRun >= Math.max(18, spanY * 0.72) && darkCnt >= spanY * 0.68) {
        return { found: true, xCss: x / sx };
      }
    }
    return { found: false, xCss: null };
  };

  const hasHorizontalBorder = (y1Css, y2Css, xLeftCss, xRightCss) => {
    const yStart = Math.max(0, Math.floor(Math.min(y1Css, y2Css) * sy) - 1);
    const yEnd = Math.min(ch - 1, Math.ceil(Math.max(y1Css, y2Css) * sy) + 1);
    // Extend check slightly past the word so bold letters inside a narrow column NEVER look like a border!
    const xStart = Math.max(0, Math.floor((Math.min(xLeftCss, xRightCss) - 10) * sx));
    const xEnd = Math.min(cw - 1, Math.ceil((Math.max(xLeftCss, xRightCss) + 10) * sx));
    const spanX = xEnd - xStart + 1;
    if (spanX < 28 || yEnd < yStart) return { found: false, yCss: null };

    for (let y = yStart; y <= yEnd; y += 1) {
      let darkCnt = 0;
      let maxRun = 0;
      let curRun = 0;
      let gap = 0;
      for (let x = xStart; x <= xEnd; x += 1) {
        const d =
          isHBorderPx(x, y) ||
          (y > 0 && isHBorderPx(x, y - 1)) ||
          (y + 1 < ch && isHBorderPx(x, y + 1));
        if (d) {
          darkCnt += 1;
          curRun += 1;
          gap = 0;
          if (curRun > maxRun) maxRun = curRun;
        } else {
          gap += 1;
          if (gap > 1) curRun = 0;
        }
      }
      if (maxRun >= Math.max(32, spanX * 0.78) && darkCnt >= spanX * 0.76) {
        return { found: true, yCss: y / sy };
      }
    }
    return { found: false, yCss: null };
  };

  return { hasVerticalBorder, hasHorizontalBorder };
}

/**
 * Visually identify the exact font family of a scanned page by rendering real OCR sample words
 * in candidate fonts (Bookman Old Style, Times New Roman, Arial/Helvetica, Libre Baskerville, Courier)
 * and computing 2D pixel + aspect similarity directly against the scanned page canvas!
 */
async function detectPageDominantFont(blocks, sampleWords = [], targetCanvas = null, { strictSerifOverride = false } = {}) {
  // Ensure Bookman Old Style & Libre Baskerville web fonts are loaded BEFORE comparing pixels!
  await Promise.allSettled([
    ensureGoogleFontLoaded('Bookman Old Style'),
    ensureGoogleFontLoaded('Libre Baskerville'),
  ]);

  // Build list of crisp single words to match (prefer server Tesseract word boxes; fallback to 1-word blocks)
  const wordsToTest = [];
  if (Array.isArray(sampleWords) && sampleWords.length > 0) {
    for (const sw of sampleWords) {
      if (sw && sw.text && /^[A-Za-z]{4,24}$/.test(sw.text)) wordsToTest.push(sw);
      if (wordsToTest.length >= 9) break;
    }
  }
  if (wordsToTest.length < 3 && Array.isArray(blocks)) {
    for (const b of blocks) {
      const txt = String(b.text || '').trim();
      if (/^[A-Za-z]{4,24}$/.test(txt)) {
        wordsToTest.push({ text: txt, x: b.x ?? b.nx, y: b.y ?? b.ny, w: b.w ?? b.nw, h: b.h ?? b.nh });
      }
      if (wordsToTest.length >= 8) break;
    }
  }

  const scanMasks = [];
  for (const w of wordsToTest) {
    const mask = extractScanWordMask(w, targetCanvas);
    if (mask) scanMasks.push({ text: w.text, mask });
  }

  if (scanMasks.length >= 1) {
    const scores = new Map();
    let scanFootSum = 0; let scanFootCnt = 0;
    let helvFootSum = 0; let helvFootCnt = 0;

    for (const cand of VISUAL_FONT_CANDIDATES) {
      let totalScore = 0;
      for (const item of scanMasks) {
        const regMask = renderCandidateWordMask(item.text, cand.css, false);
        const boldMask = renderCandidateWordMask(item.text, cand.css, true);
        const sReg = compareInkMasks(item.mask, regMask, item.text);
        const sBold = compareInkMasks(item.mask, boldMask, item.text);
        totalScore += Math.max(sReg, sBold);

        if (cand.family === 'helvetica' && !/[gjpqy,;()]/.test(item.text)) {
          if (item.mask.footMidRatio) { scanFootSum += item.mask.footMidRatio; scanFootCnt += 1; }
          if (regMask && regMask.footMidRatio) { helvFootSum += regMask.footMidRatio; helvFootCnt += 1; }
        }
      }
      scores.set(cand.family, totalScore / scanMasks.length);
    }

    // Fair Serif vs Sans-Serif decision: require BOTH baseline-foot serif evidence AND competitive
    // 2D pixel match so Sans-Serif (Arial/Calibri/Helvetica) documents are NEVER forced into Bookman!
    const avgScanFoot = scanFootCnt > 0 ? scanFootSum / scanFootCnt : 1.0;
    const avgHelvFoot = helvFootCnt > 0 ? helvFootSum / helvFootCnt : 1.0;
    const serifFamilies = ['Bookman Old Style', 'Libre Baskerville', 'times'];
    const bestSerifScore = Math.max(...serifFamilies.map((f) => scores.get(f) ?? 0));
    const helvScore = scores.get('helvetica') ?? 0;

    const strongSerifFeet = scanFootCnt >= 2 && avgScanFoot > avgHelvFoot * 1.11;
    const pageHasSerifs = strictSerifOverride
      ? strongSerifFeet && bestSerifScore >= helvScore + 0.01
      : (strongSerifFeet && bestSerifScore >= helvScore - 0.012) ||
        (bestSerifScore > helvScore + 0.025 && avgScanFoot > avgHelvFoot * 1.03);

    const pool = pageHasSerifs ? serifFamilies : VISUAL_FONT_CANDIDATES.map((c) => c.family);
    let bestFamily = pool[0];
    let bestScore = -1;
    for (const fam of pool) {
      const sc = scores.get(fam) ?? -1;
      if (sc > bestScore) {
        bestScore = sc;
        bestFamily = fam;
      }
    }
    return bestFamily;
  }

  // Fallback to neutral whole-block pixel heuristic only if no clean alphabetic sample words exist
  if (!Array.isArray(blocks) || blocks.length === 0) return 'helvetica';
  const sampleSet = blocks.slice(0, 8);
  let serifVotes = 0;
  let validCnt = 0;
  const aspects = [];
  for (const b of sampleSet) {
    const st = analyzeCanvasBoxStyle(
      clamp01(b.x ?? b.nx),
      clamp01(b.y ?? b.ny),
      Math.max(0.02, Number(b.w ?? b.nw) || 0.05),
      Math.max(0.01, Number(b.h ?? b.nh) || 0.018),
      b.text
    );
    if (!st.valid) continue;
    validCnt += 1;
    aspects.push(st.charAspect);
    if (st.serifRatio >= 1.16) serifVotes += 1;
  }
  if (validCnt === 0) return 'helvetica';
  aspects.sort((a, b) => a - b);
  const medAspect = aspects[Math.floor(aspects.length / 2)] || 0.54;
  if (serifVotes / validCnt >= 0.55) return medAspect >= 0.58 ? 'Bookman Old Style' : 'times';
  return 'helvetica';
}

/**
 * Fast synchronous per-block visual font verification (handles mixed-font pages where e.g.
 * a table or heading uses Arial/Helvetica while body text uses Times/Bookman, or vice versa!).
 */
function detectBlockVisualFont(blk, fallbackFont = 'helvetica') {
  const txt = String(blk.firstLineText || blk.text || '').trim();
  const tokens = txt.split(/\s+/).filter((t) => /^[A-Za-z]{4,20}$/.test(t));
  if (tokens.length === 0 || !els.pdfCanvas || !els.pdfCanvas.width) return fallbackFont;

  const lineH = Math.min(blk.nh, Math.max(0.01, blk.firstLineH || blk.fontRatio * 1.35 || blk.nh));
  const totalChars = Math.max(1, txt.length);
  const masks = [];
  let searchFrom = 0;
  for (const tok of tokens.slice(0, 3)) {
    const idx = txt.indexOf(tok, searchFrom);
    if (idx < 0) continue;
    searchFrom = idx + tok.length;
    const wx = blk.nx + (idx / totalChars) * blk.nw;
    const ww = (tok.length / totalChars) * blk.nw;
    const m = extractScanWordMask({ text: tok, x: wx, y: blk.ny, w: ww, h: lineH });
    if (m) masks.push({ text: tok, mask: m });
  }
  if (masks.length === 0) return fallbackFont;

  let bestFam = fallbackFont;
  let bestSc = -1;
  let fallbackSc = -1;
  for (const cand of VISUAL_FONT_CANDIDATES) {
    let sum = 0;
    for (const item of masks) {
      const sReg = compareInkMasks(item.mask, renderCandidateWordMask(item.text, cand.css, false), item.text);
      const sBold = compareInkMasks(item.mask, renderCandidateWordMask(item.text, cand.css, true), item.text);
      sum += Math.max(sReg, sBold);
    }
    const avg = sum / masks.length;
    if (cand.family === fallbackFont) fallbackSc = avg;
    if (avg > bestSc) {
      bestSc = avg;
      bestFam = cand.family;
    }
  }
  // Override page dominant font only when this specific block clearly matches a different font!
  return fallbackSc >= 0 && bestSc >= fallbackSc + 0.03 ? bestFam : fallbackFont;
}

let measureCanvasEl = null;
function measureTextWidthPx(text, fontFamily, fontSizePx, bold = false, italic = false) {
  if (!measureCanvasEl) measureCanvasEl = document.createElement('canvas');
  const ctx = measureCanvasEl.getContext('2d');
  ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${fontSizePx}px ${getFontCss(fontFamily)}`;
  return ctx.measureText(String(text || '')).width;
}

/**
 * Group native/searchable PDF lines into unified paragraph blocks (matching Nitro PDF / Acrobat)
 * so editing a multi-line paragraph reflows naturally instead of forcing line-by-line edits.
 */
function groupNativeLinesIntoParagraphs(mergedLines, pageW, pageH, borderProbe = null) {
  const newPointPattern = /^(\d{1,3}[.)]|[a-z][.)]|[ivxlcdm]+[.)]|[•\-–—:]|Pasal\s|BAB\s|Menimbang|Mengingat|MEMUTUSKAN|MENETAPKAN|KESATU|KEDUA|KETIGA|KEEMPAT|KELIMA|KEENAM|KETUJUH)/i;
  const paragraphs = [];

  for (const ln of mergedLines) {
    const nx = clamp01(ln.x / pageW);
    const ny = clamp01(ln.y / pageH);
    const nw = Math.min(1 - nx, Math.max(0.02, ln.w / pageW));
    const nh = Math.min(1 - ny, Math.max(0.014, ln.h / pageH));
    const text = ln.text.trim();
    if (!text) continue;

    const item = {
      text,
      nx,
      ny,
      nw,
      nh,
      fontH: ln.fontH,
      fontFamily: ln.fontFamily,
      bold: Boolean(ln.bold),
      italic: Boolean(ln.italic),
      isOcrFont: Boolean(ln.isOcrFont),
      yPx: ln.y,
      bottomPx: ln.y + ln.h,
    };

    const isShortMarker = nw < 0.1 && text.length <= 6;
    const isNewPointStart = newPointPattern.test(text);
    const center = nx + nw / 2;
    const isCentered = Math.abs(center - 0.5) <= 0.045 && nx >= 0.11 && nx + nw <= 0.89;

    let bestPar = null;
    if (!isShortMarker && !isNewPointStart) {
      for (let pi = paragraphs.length - 1; pi >= 0; pi -= 1) {
        const cand = paragraphs[pi];
        if (cand._isShortMarker) continue;
        const lastLn = cand._lines[cand._lines.length - 1];
        const gapY = item.yPx - lastLn.bottomPx;
        const refH = Math.max(lastLn.fontH, item.fontH, 10);
        if (gapY > refH * 2.2 || gapY < -refH * 0.35) continue;

        // Never merge consecutive table rows across a horizontal black table border!
        if (borderProbe) {
          const ovLeft = Math.max(lastLn.nx, nx) * pageW;
          const ovRight = Math.min(lastLn.nx + lastLn.nw, nx + nw) * pageW;
          const checkLeft = ovRight - ovLeft >= 24 ? ovLeft : Math.min(lastLn.nx, nx) * pageW;
          const checkRight = ovRight - ovLeft >= 24 ? ovRight : Math.max(lastLn.nx + lastLn.nw, nx + nw) * pageW;
          if (borderProbe.hasHorizontalBorder(lastLn.bottomPx - 2, item.yPx + 2, checkLeft, checkRight).found) {
            continue;
          }
        }

        const hRatio = Math.min(lastLn.fontH, item.fontH) / Math.max(lastLn.fontH, item.fontH, 1);
        if (hRatio < 0.68) continue;

        if (cand._allCentered && isCentered && gapY <= refH * 1.15) {
          bestPar = cand;
          break;
        }

        const leftDiff = Math.abs(nx - cand._baseX);
        const firstLineIndent = cand._lines.length === 1 && cand.nx - nx > 0 && cand.nx - nx <= 0.055;
        const overlapX = Math.min(cand.nx + cand.nw, nx + nw) - Math.max(cand.nx, nx);
        const minW = Math.min(cand.nw, nw);
        const prevEndsShort =
          /;$/.test(lastLn.text) ||
          (cand._lines.length >= 2 && lastLn.nw < cand.nw * 0.72 && /[.;:!?]$/.test(lastLn.text));

        if (
          !cand._allCentered &&
          !prevEndsShort &&
          (leftDiff <= 0.032 || firstLineIndent) &&
          overlapX >= minW * 0.42 &&
          gapY <= refH * 1.95
        ) {
          bestPar = cand;
          break;
        }
      }
    }

    if (bestPar) {
      bestPar._lines.push(item);
      const right = Math.max(bestPar.nx + bestPar.nw, nx + nw);
      const bottom = Math.max(bestPar.ny + bestPar.nh, ny + nh);
      bestPar.nx = Math.min(bestPar.nx, nx);
      bestPar.ny = Math.min(bestPar.ny, ny);
      bestPar.nw = Math.min(1 - bestPar.nx, right - bestPar.nx);
      bestPar.nh = Math.min(1 - bestPar.ny, bottom - bestPar.ny);
      bestPar._baseX = Math.min(bestPar._baseX, nx);
      bestPar._allCentered = bestPar._allCentered && isCentered;
    } else {
      paragraphs.push({
        nx,
        ny,
        nw,
        nh,
        _baseX: nx,
        _isShortMarker: isShortMarker,
        _allCentered: isCentered,
        _lines: [item],
      });
    }
  }

  return paragraphs.map((p) => {
    const lineCount = p._lines.length;
    const sortedH = p._lines.map((l) => l.fontH).sort((a, b) => a - b);
    const medFontH = sortedH[Math.floor(sortedH.length / 2)] || 12;

    let lineStepRatio = null;
    if (lineCount >= 2) {
      let stepSum = 0;
      for (let i = 1; i < lineCount; i += 1) {
        stepSum += Math.max(medFontH * 1.05 / pageH, p._lines[i].ny - p._lines[i - 1].ny);
      }
      lineStepRatio = stepSum / (lineCount - 1);
    }

    let align = 'left';
    if (p._allCentered) {
      align = 'center';
    } else if (lineCount >= 2) {
      const nonLastRights = p._lines.slice(0, -1).map((l) => l.nx + l.nw);
      if (p.nw >= 0.32 && Math.max(...nonLastRights) - Math.min(...nonLastRights) <= 0.025) {
        align = 'justify';
      }
    }

    const joiner = p._allCentered ? '\n' : ' ';
    const text = p._lines.map((l) => l.text).join(joiner).replace(/-\s+/g, '-').trim();
    const first = p._lines[0];

    return {
      text,
      nx: p.nx,
      ny: p.ny,
      nw: p.nw,
      nh: p.nh,
      fontRatio: Math.max(0.0085, Math.min(0.08, (medFontH * 0.96) / pageH)),
      fontFamily: first.fontFamily,
      bold: first.bold,
      italic: first.italic,
      isOcrFont: first.isOcrFont,
      lineCount,
      lineStepRatio,
      align,
      firstLineH: first.nh,
      firstLineText: first.text,
      isOcr: false,
    };
  });
}

function estimateWrappedLinesPx(textStr, family, fontPx, bold, maxWpx) {
  if (!maxWpx || maxWpx < 12) return 1;
  const hardLines = String(textStr || '').split('\n');
  let total = 0;
  for (const hl of hardLines) {
    const words = hl.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      total += 1;
      continue;
    }
    let cur = '';
    for (const w of words) {
      const cand = cur ? `${cur} ${w}` : w;
      if (cur && measureTextWidthPx(cand, family, fontPx, bold, false) > maxWpx) {
        total += 1;
        cur = w;
      } else {
        cur = cand;
      }
    }
    total += 1;
  }
  return Math.max(1, total);
}

/**
 * Compute typography that seamlessly matches the original scanned/PDF text block (single line, paragraph, OR table cell):
 * - Uses true word-height metrics & Row-Height Guard so edited paragraphs/table cells NEVER inflate or overflow!
 * - Preserves true embedded PDF font OR per-page visually matched scan font, original line spacing, alignment, ink & paper color.
 */
function computeMatchedTypography(blk, pageDominantFont, pageMeta = null) {
  const inTable = Boolean(blk.inTable);
  const isParagraph = inTable || (blk.lineCount || 1) >= 2;
  const sampleH = isParagraph
    ? Math.min(blk.nh, Math.max(0.011, blk.firstLineH || blk.fontRatio * 1.4))
    : blk.nh;
  const sampleText = isParagraph
    ? String(blk.firstLineText || blk.text.split('\n')[0] || blk.text).trim()
    : String(blk.text || '').trim();

  const sample = analyzeCanvasBoxStyle(blk.nx, blk.ny, blk.nw, sampleH, sampleText);
  const useDominant = blk.isOcr || blk.isOcrFont;
  const baseFamily = useDominant
    ? (pageDominantFont || blk.fontFamily || 'helvetica')
    : (blk.fontFamily || pageDominantFont || state.fontFamily || 'helvetica');
  const chosenFamily = useDominant ? detectBlockVisualFont(blk, baseFamily) : baseFamily;

  const pageW = Math.max(1, state.pageWidthPx);
  const pageH = Math.max(1, state.pageHeightPx);

  const hasUpperOrTall = /[A-Z0-9bdfhklt()[\]\/]/.test(sampleText);
  const hasDescender = /[gjpqy,;]/.test(sampleText);
  const isAllCapsLine = sampleText.length >= 3 && !/[a-z]/.test(sampleText) && /[A-Z]/.test(sampleText);

  // Accurate em-size conversion: Tesseract word heights already span ascenders+descenders (~0.86-0.88x em)
  let fontPx;
  if (blk.isOcr && pageMeta) {
    const baseWordH = inTable
      ? (pageMeta.pageTableFontH || pageMeta.pageBodyFontH || 0.01)
      : (pageMeta.pageBodyFontH || 0.013);
    const blkWordH = Number(blk.medianWordH || blk.fontH || baseWordH);
    const rel = blkWordH / Math.max(0.004, baseWordH);
    const div = inTable ? 0.86 : isAllCapsLine ? 0.72 : 0.88;
    const targetWordH = rel >= 0.78 && rel <= 1.22 ? baseWordH : blkWordH;
    fontPx = Math.max(7.0, Math.min(pageH * 0.06, (targetWordH / div) * pageH));
  } else {
    const heightCoverage = isAllCapsLine
      ? 0.70
      : hasUpperOrTall && hasDescender
      ? 0.88
      : hasUpperOrTall
      ? 0.73
      : 0.54;
    fontPx = Math.max(8, blk.fontRatio * pageH);
    if (sample.valid && sample.tightBottomPx > sample.tightTopPx) {
      const tightH = sample.tightBottomPx - sample.tightTopPx;
      // Guard against sampling bleeding into line 2!
      if (tightH <= blk.fontRatio * pageH * 1.55) {
        fontPx = Math.max(8, Math.min(pageH * 0.065, tightH / heightCoverage));
      }
    }
  }

  let adjY = blk.ny;
  if (!inTable && sample.valid && sample.tightBottomPx > sample.tightTopPx) {
    const topPad = fontPx * (hasUpperOrTall ? 0.14 : 0.30);
    const candY = clamp01((sample.tightTopPx - topPad) / pageH);
    if (Math.abs(candY - blk.ny) <= 0.012) adjY = candY;
  }

  // Row-Height Guard: ensure wrapped text NEVER overflows more lines than the original paragraph/table cell!
  const isBold = useDominant ? sample.isBold : Boolean(blk.bold);
  if (isParagraph && blk.nw > 0.03) {
    const cellRight = inTable && blk.cellX != null && blk.cellW ? blk.cellX + blk.cellW : blk.nx + blk.nw;
    const availNormW = inTable ? Math.max(blk.nw, cellRight - blk.nx) : blk.nw;
    const maxWpx = Math.max(18, availNormW * pageW - (inTable ? 2 : 2));
    const maxLinesAllowed = Math.max(1, Number(blk.lineCount) || 1);
    const maxBoxHpx = Math.max(14, (inTable && blk.cellH ? blk.cellH : blk.nh) * pageH + 2);
    const lhMult = inTable ? 1.15 : 1.30;
    let guard = 0;
    while (guard < 14 && fontPx > Math.max(6.2, pageH * 0.0064)) {
      const estLines = estimateWrappedLinesPx(blk.text, chosenFamily, fontPx, isBold, maxWpx);
      if (estLines <= maxLinesAllowed && estLines * fontPx * lhMult <= maxBoxHpx + 3) break;
      fontPx *= 0.94;
      guard += 1;
    }
  }

  let align = blk.align || 'left';
  if (!blk.align) {
    const boxCenter = blk.nx + blk.nw / 2;
    const isCenteredBlock =
      Math.abs(boxCenter - 0.5) <= 0.042 && blk.nx >= 0.115 && blk.nx + blk.nw <= 0.885;
    align = isCenteredBlock ? 'center' : 'left';
  }

  const lineHeightRatio =
    !inTable && isParagraph && Number(blk.lineStepRatio) > 0
      ? Math.max((fontPx * 1.08) / pageH, Math.min((fontPx * 1.95) / pageH, Number(blk.lineStepRatio)))
      : inTable
      ? (fontPx * 1.16) / pageH
      : null;

  return {
    fontFamily: chosenFamily,
    fontSizeRatio: Math.max(0.0068, Math.min(0.08, fontPx / pageH)),
    bold: isBold,
    italic: useDominant ? false : Boolean(blk.italic),
    color: sample.valid ? sample.inkColor : '#141414',
    bgColor: sample.valid ? sample.bgColor : '#ffffff',
    y: adjY,
    bgH: inTable ? Math.max(blk.nh, (fontPx * 1.16) / pageH) : Math.max(blk.nh, (fontPx * 1.18) / pageH),
    tightTopNorm: sample.valid && sample.tightTopPx != null ? clamp01((sample.tightTopPx - 2) / pageH) : null,
    tightBottomNorm: sample.valid && sample.tightBottomPx != null ? clamp01((sample.tightBottomPx + 2) / pageH) : null,
    tightLeftNorm: sample.valid && sample.tightLeftPx != null ? clamp01((sample.tightLeftPx - 2) / pageW) : null,
    tightRightNorm: sample.valid && sample.tightRightPx != null ? clamp01((sample.tightRightPx + 2) / pageW) : null,
    align,
    inTable,
    isParagraph,
    lineHeightRatio,
  };
}

function syncToolbarFromAnnotation(ann) {
  if (!ann || ann.type !== 'text') return;
  if (ann.fontFamily) {
    state.fontFamily = ann.fontFamily;
    if (els.fontFamilySelect) {
      const exists = Array.from(els.fontFamilySelect.options).some(
        (o) => o.value.toLowerCase() === String(ann.fontFamily).toLowerCase()
      );
      if (!exists) addCustomFontOption(ann.fontFamily);
      els.fontFamilySelect.value = ann.fontFamily;
    }
  }
  state.bold = Boolean(ann.bold);
  state.italic = Boolean(ann.italic);
  if (ann.color) {
    state.color = ann.color;
    if (els.colorInput) els.colorInput.value = ann.color;
  }
  state.textBgWhite = Boolean(ann.bgColor && ann.bgColor !== 'transparent');
  if (els.boldBtn) els.boldBtn.classList.toggle('active', state.bold);
  if (els.italicBtn) els.italicBtn.classList.toggle('active', state.italic);
  if (els.textBgBtn) els.textBgBtn.classList.toggle('active', state.textBgWhite);
  if (els.textRotateInput) {
    els.textRotateInput.value = String(Number((Number(ann.rotate) || 0).toFixed(1)));
  }
}

/**
 * Automatically tidy & fit a text annotation cleanly inside the visible PDF paper bounds
 * (or strictly inside its table cell walls) right after editing so it never clips or overflows!
 */
function fitAnnotationToPageBounds(ann) {
  if (!ann || ann.type !== 'text') return;
  const pageW = Math.max(300, state.pageWidthPx || 800);
  const pageH = Math.max(400, state.pageHeightPx || 1100);
  const family = ann.fontFamily || 'helvetica';
  const bold = Boolean(ann.bold);

  if (ann.inTable && Number(ann.cellW) > 0 && Number(ann.cellH) > 0) {
    ann.x = clamp01(ann.cellX ?? ann.x);
    ann.y = clamp01(ann.cellY ?? ann.y);
    ann.bgW = Number(ann.cellW);
    ann.bgH = Number(ann.cellH);
    const maxWpx = Math.max(16, ann.bgW * pageW - 6);
    const maxHpx = Math.max(12, ann.bgH * pageH - 2);
    let curFontPx = Math.max(6.5, (ann.fontSizeRatio || 0.01) * pageH);
    let guard = 0;
    while (guard < 14 && curFontPx > Math.max(6, pageH * 0.0065)) {
      const lines = estimateWrappedLinesPx(ann.text || '', family, curFontPx, bold, maxWpx);
      if (lines * curFontPx * 1.16 <= maxHpx + 2) break;
      curFontPx *= 0.93;
      guard += 1;
    }
    ann.fontSizeRatio = Math.max(0.0065, curFontPx / pageH);
    ann.lineHeightRatio = (curFontPx * 1.16) / pageH;
    return;
  }

  // Standard PDF paper margin safety (keeps all edited text cleanly inside visible page!)
  const minMarginX = 0.022;
  const maxRightX = 0.975;
  const minMarginY = 0.015;
  const maxBottomY = 0.98;

  ann.x = Math.max(minMarginX, Math.min(0.92, clamp01(ann.x)));
  ann.y = Math.max(minMarginY, Math.min(0.95, clamp01(ann.y)));
  const availW = Math.max(0.12, maxRightX - ann.x);

  const fontPx = Math.max(7, (ann.fontSizeRatio || 0.016) * pageH);
  const rawLines = String(ann.text || '').split('\n');
  const widestLinePx = Math.max(
    16,
    ...rawLines.map((ln) => measureTextWidthPx(ln, family, fontPx, bold, Boolean(ann.italic)))
  );
  const naturalW = (widestLinePx + 8) / pageW;

  if (ann.isParagraph || naturalW > availW) {
    // Enable clean automatic word-wrap within paper bounds!
    ann.isParagraph = true;
    const desiredW = Number(ann.bgW) > 0.08 ? Math.min(availW, Number(ann.bgW)) : availW;
    ann.bgW = Math.max(0.12, Math.min(availW, desiredW));
  } else if (Number(ann.bgW) > availW) {
    ann.bgW = availW;
  }

  const boxWpx = Math.max(24, (Number(ann.bgW) || Math.min(availW, naturalW)) * pageW);
  const estLines = ann.isParagraph
    ? estimateWrappedLinesPx(ann.text || '', family, fontPx, bold, boxWpx - 4)
    : Math.max(1, rawLines.length);
  const lhPx = ann.lineHeightRatio
    ? ann.lineHeightRatio * pageH
    : fontPx * (ann.isParagraph ? 1.35 : 1.15);
  const estH = (estLines * lhPx + 4) / pageH;

  if (ann.bgH && estH > ann.bgH) {
    ann.bgH = Math.min(maxBottomY - ann.y, estH);
  }
  if (ann.y + Math.max(estH, Number(ann.bgH) || 0) > maxBottomY) {
    ann.y = Math.max(minMarginY, maxBottomY - Math.max(estH, Number(ann.bgH) || 0));
  }
}

function tidyActivePageAnnotations() {
  const curPageId = state.pages[state.currentPageIdx]?.id;
  if (!curPageId) return;
  commitActiveTextEditor();
  let count = 0;
  for (const ann of state.annotations) {
    if (ann.pageId === curPageId && ann.type === 'text') {
      fitAnnotationToPageBounds(ann);
      count += 1;
    }
  }
  if (count > 0) {
    pushHistory();
    renderAnnotations();
    showToast(`${count} blok teks dirapikan sesuai batas kertas PDF!`, 'success');
  }
}

const state = {
  pdfDoc: null,
  originalFile: null,
  filename: '',
  pages: [], // [{ id, sourcePage, extraRotate }]
  currentPageIdx: 0,
  zoom: 1.1,
  pageWidthPx: 0,
  pageHeightPx: 0,
  pageWidthCm: 21.0,
  pageHeightCm: 29.7,
  showRulers: true,

  activeTool: 'edit-text',
  editingAnnId: null,
  color: '#0f172a',
  fontFamily: 'helvetica',
  fontSize: 14,
  bold: false,
  italic: false,
  textBgWhite: false,

  annotations: [], // [{ id, pageId, type, ... }]
  selectedId: null,
  dirty: false,

  history: [],
  historyPos: -1,

  // Find across pages & Smart OCR / Editable Text state
  pageTextCache: new Map(),
  ocrBoxesCache: new Map(), // key: `${sourcePage}:${extraRotate}` -> [{ text, x, y, w, h, fontH, ... }]
  ocrMetaCache: new Map(), // key: `${sourcePage}:${extraRotate}` -> { pageBodyFontH, pageTableFontH, tableDetected }
  ocrSampleWordsCache: new Map(), // key: `${sourcePage}:${extraRotate}` -> [{ text, x, y, w, h }]
  pageFontCache: new Map(), // key: `${sourcePage}:${extraRotate}` -> detected dominant font family
  documentFont: null,
  convertedPages: new Set(), // pageId set for pages converted to full-page vector text
  ocrBusy: false,
  findMatches: [], // [{ pageIdx, count }]
  findCursor: 0,

  // Auth / Pro session
  authenticated: false,
  isPro: false,
  user: null,
  plans: [],
  midtransInfo: { configured: false, clientKey: '', snapBaseUrl: '' },
};

const els = {
  docTitle: document.getElementById('edDocTitle'),
  unsavedDot: document.getElementById('edUnsavedDot'),
  autosaveStatus: document.getElementById('edAutosaveStatus'),
  restoreBanner: document.getElementById('edRestoreBanner'),
  restoreBannerText: document.getElementById('edRestoreBannerText'),
  restoreDraftBtn: document.getElementById('edRestoreDraftBtn'),
  discardDraftBtn: document.getElementById('edDiscardDraftBtn'),
  pdfFileInput: document.getElementById('edPdfFileInput'),
  imageFileInput: document.getElementById('edImageFileInput'),
  openBtn: document.getElementById('edOpenBtn'),
  emptyOpenBtn: document.getElementById('edEmptyOpenBtn'),
  planBadge: document.getElementById('edPlanBadge'),
  upgradeTopBtn: document.getElementById('edUpgradeTopBtn'),
  saveBtn: document.getElementById('edSaveBtn'),
  freeBanner: document.getElementById('edFreeBanner'),
  bannerUpgradeBtn: document.getElementById('edBannerUpgradeBtn'),
  ocrPageBtn: document.getElementById('edOcrPageBtn'),
  ocrConvertPageBtn: document.getElementById('edOcrConvertPageBtn'),
  ocrAllRibbonBtn: document.getElementById('edOcrAllRibbonBtn'),
  ocrBanner: document.getElementById('edOcrBanner'),
  ocrBannerText: document.getElementById('edOcrBannerText'),
  ocrLangSelect: document.getElementById('edOcrLangSelect'),
  ocrBannerBtn: document.getElementById('edOcrBannerBtn'),
  ocrConvertPageBannerBtn: document.getElementById('edOcrConvertPageBannerBtn'),
  ocrAllBtn: document.getElementById('edOcrAllBtn'),
  applyFontAllBtn: document.getElementById('edApplyFontAllBtn'),
  tidyPageBtn: document.getElementById('edTidyPageBtn'),
  rulerToggleBtn: document.getElementById('edRulerToggleBtn'),
  textRotateInput: document.getElementById('edTextRotateInput'),

  toolBtns: document.querySelectorAll('[data-ed-tool]'),
  quickSignBtn: document.getElementById('edQuickSignBtn'),
  insertImgBtn: document.getElementById('edInsertImgBtn'),
  colorInput: document.getElementById('edColorInput'),
  fontFamilySelect: document.getElementById('edFontFamilySelect'),
  fontSizeSelect: document.getElementById('edFontSizeSelect'),
  boldBtn: document.getElementById('edBoldBtn'),
  italicBtn: document.getElementById('edItalicBtn'),
  textBgBtn: document.getElementById('edTextBgBtn'),
  undoBtn: document.getElementById('edUndoBtn'),
  redoBtn: document.getElementById('edRedoBtn'),
  deleteObjBtn: document.getElementById('edDeleteObjBtn'),
  rotatePageBtn: document.getElementById('edRotatePageBtn'),
  deletePageBtn: document.getElementById('edDeletePageBtn'),
  findToggleBtn: document.getElementById('edFindToggleBtn'),

  thumbCount: document.getElementById('edThumbCount'),
  thumbList: document.getElementById('edThumbList'),
  viewport: document.getElementById('edViewport'),
  emptyState: document.getElementById('edEmptyState'),
  stageWrap: document.getElementById('edStageWrap'),
  rulerH: document.getElementById('edRulerH'),
  rulerV: document.getElementById('edRulerV'),
  snapGuides: document.getElementById('edSnapGuides'),
  pageContainer: document.getElementById('edPageContainer'),
  pdfCanvas: document.getElementById('edPdfCanvas'),
  pdfTextLayer: document.getElementById('edPdfTextLayer'),
  vectorLayer: document.getElementById('edVectorLayer'),
  overlayLayer: document.getElementById('edOverlayLayer'),

  findBar: document.getElementById('edFindBar'),
  findInput: document.getElementById('edFindInput'),
  findResult: document.getElementById('edFindResult'),
  findPrev: document.getElementById('edFindPrev'),
  findNext: document.getElementById('edFindNext'),
  findClose: document.getElementById('edFindClose'),
  toast: document.getElementById('edToast'),

  toolHint: document.getElementById('edToolHint'),
  editCount: document.getElementById('edEditCount'),
  firstPage: document.getElementById('edFirstPage'),
  prevPage: document.getElementById('edPrevPage'),
  pageInput: document.getElementById('edPageInput'),
  pageTotal: document.getElementById('edPageTotal'),
  nextPage: document.getElementById('edNextPage'),
  lastPage: document.getElementById('edLastPage'),
  zoomOut: document.getElementById('edZoomOut'),
  zoomSlider: document.getElementById('edZoomSlider'),
  zoomIn: document.getElementById('edZoomIn'),
  zoomLabel: document.getElementById('edZoomLabel'),
  zoomFit: document.getElementById('edZoomFit'),

  // QuickSign modal
  signModal: document.getElementById('edSignModal'),
  qsTabs: document.querySelectorAll('[data-qs-tab]'),
  qsDrawPane: document.getElementById('qsDrawPane'),
  qsTypePane: document.getElementById('qsTypePane'),
  qsUploadPane: document.getElementById('qsUploadPane'),
  qsCanvas: document.getElementById('qsCanvas'),
  qsDots: document.querySelectorAll('[data-qs-ink]'),
  qsClearBtn: document.getElementById('qsClearBtn'),
  qsTypeInput: document.getElementById('qsTypeInput'),
  qsUploadInput: document.getElementById('qsUploadInput'),
  qsPlaceBtn: document.getElementById('qsPlaceBtn'),

  // Upgrade Pro modal
  upgradeModal: document.getElementById('edUpgradeModal'),
  upgradeAlert: document.getElementById('edUpgradeAlert'),
  pricingGrid: document.getElementById('edPricingGrid'),
};

let toastTimer = null;
function showToast(msg, type = '') {
  els.toast.textContent = msg;
  els.toast.className = `ed-toast ${type}`;
  els.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3400);
}

function genId() {
  return `a_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function cloneSnapshot() {
  return JSON.stringify({
    pages: state.pages,
    annotations: state.annotations,
    currentPageIdx: state.currentPageIdx,
  });
}

function pushHistory() {
  const snap = cloneSnapshot();
  if (state.historyPos < state.history.length - 1) {
    state.history = state.history.slice(0, state.historyPos + 1);
  }
  state.history.push(snap);
  if (state.history.length > 60) state.history.shift();
  state.historyPos = state.history.length - 1;
  state.dirty = true;
  syncUiState();
  scheduleAutosave();
}

// ==================== PERSISTENT INDEXEDDB AUTOSAVE (SURVIVES CRASH / OFFLINE / REBOOT) ====================
const AUTOSAVE_DB_NAME = 'kompress-pro-editor-autosave';
const AUTOSAVE_DB_VER = 1;
const AUTOSAVE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
let autosaveDbPromise = null;
let autosaveTimer = null;
let currentDraftFileId = null;

function openAutosaveDb() {
  if (!('indexedDB' in window)) return Promise.resolve(null);
  if (autosaveDbPromise) return autosaveDbPromise;
  autosaveDbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUTOSAVE_DB_NAME, AUTOSAVE_DB_VER);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files');
        if (!db.objectStoreNames.contains('drafts')) db.createObjectStore('drafts');
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return autosaveDbPromise;
}

function idbPut(db, storeName, key, value) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function idbGet(db, storeName, key) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function idbClearAll(db) {
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(['files', 'drafts'], 'readwrite');
      tx.objectStore('files').clear();
      tx.objectStore('drafts').clear();
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

function setAutosavePill(text, isSaving = false) {
  if (!els.autosaveStatus) return;
  if (!text) {
    els.autosaveStatus.classList.add('hidden');
    return;
  }
  els.autosaveStatus.textContent = text;
  els.autosaveStatus.classList.toggle('saving', Boolean(isSaving));
  els.autosaveStatus.classList.remove('hidden');
}

function formatClockTime(ts) {
  try {
    const d = new Date(ts);
    return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

async function persistDraftFileToDb(file) {
  if (!file) return;
  const db = await openAutosaveDb();
  if (!db) return;
  const fileId = `f_${Date.now()}_${file.size}`;
  const ok = await idbPut(db, 'files', 'latest-pdf', {
    fileId,
    name: file.name,
    type: file.type || 'application/pdf',
    size: file.size,
    blob: file,
    savedAt: Date.now(),
  });
  if (ok) currentDraftFileId = fileId;
}

async function saveDraftMetaNow() {
  if (!state.pdfDoc || !state.originalFile || state.pages.length === 0) return;
  const db = await openAutosaveDb();
  if (!db) return;

  if (!currentDraftFileId) {
    await persistDraftFileToDb(state.originalFile);
  }

  const now = Date.now();
  const payload = {
    fileId: currentDraftFileId,
    filename: state.filename,
    savedAt: now,
    currentPageIdx: state.currentPageIdx,
    zoom: state.zoom,
    pages: state.pages,
    annotations: state.annotations,
    convertedPages: Array.from(state.convertedPages),
    ocrBoxes: Array.from(state.ocrBoxesCache.entries()),
    ocrMeta: Array.from(state.ocrMetaCache.entries()),
    pageFonts: Array.from(state.pageFontCache.entries()),
    documentFont: state.documentFont,
    dirty: state.dirty,
  };

  const ok = await idbPut(db, 'drafts', 'latest-meta', payload);
  if (ok) {
    setAutosavePill(`☁️ Tersimpan lokal ${formatClockTime(now)}`, false);
  }
}

function scheduleAutosave(delayMs = 700) {
  if (!state.pdfDoc || !state.originalFile) return;
  setAutosavePill('⏳ Menyimpan draft...', true);
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    saveDraftMetaNow().catch(() => {});
  }, delayMs);
}

async function clearSavedDraft() {
  clearTimeout(autosaveTimer);
  currentDraftFileId = null;
  const db = await openAutosaveDb();
  if (db) await idbClearAll(db);
  if (els.restoreBanner) els.restoreBanner.classList.add('hidden');
  setAutosavePill('');
}

let pendingRestoreDraft = null;

async function checkAndPromptSavedDraft() {
  // Don't prompt if user explicitly opened a PDF via ?open=... URL parameter
  const params = new URLSearchParams(window.location.search);
  if (params.get('open')) return;

  const db = await openAutosaveDb();
  if (!db) return;
  const [meta, fileRec] = await Promise.all([
    idbGet(db, 'drafts', 'latest-meta'),
    idbGet(db, 'files', 'latest-pdf'),
  ]);
  if (!meta || !fileRec || !fileRec.blob) return;
  if (Date.now() - (meta.savedAt || 0) > AUTOSAVE_TTL_MS) {
    await clearSavedDraft();
    return;
  }

  pendingRestoreDraft = { meta, fileRec };
  if (els.restoreBanner && els.restoreBannerText) {
    const annCount = Array.isArray(meta.annotations) ? meta.annotations.length : 0;
    const totalPages = Array.isArray(meta.pages) ? meta.pages.length : 1;
    const curPg = Math.min(totalPages, (meta.currentPageIdx || 0) + 1);
    const savedStr = formatClockTime(meta.savedAt);
    els.restoreBannerText.innerHTML =
      `<strong>Draft Terakhir Ditemukan:</strong> ${meta.filename || fileRec.name} ` +
      `(${annCount} elemen · Hal. ${curPg}/${totalPages} · tersimpan pukul ${savedStr}). Lanjutkan editan Anda?`;
    els.restoreBanner.classList.remove('hidden');
  }
}

async function restorePendingDraft() {
  if (!pendingRestoreDraft) return;
  const { meta, fileRec } = pendingRestoreDraft;
  pendingRestoreDraft = null;
  if (els.restoreBanner) els.restoreBanner.classList.add('hidden');

  try {
    const restoredFile = new File([fileRec.blob], meta.filename || fileRec.name || 'dokumen.pdf', {
      type: 'application/pdf',
    });
    currentDraftFileId = fileRec.fileId || meta.fileId || `f_${Date.now()}`;
    await openPdfFile(restoredFile, { skipSaveFileToDb: true });

    if (Array.isArray(meta.pages) && meta.pages.length > 0) {
      state.pages = meta.pages;
    }
    state.annotations = Array.isArray(meta.annotations) ? meta.annotations : [];
    state.currentPageIdx = Math.max(0, Math.min(state.pages.length - 1, meta.currentPageIdx || 0));
    if (Number.isFinite(meta.zoom) && meta.zoom >= 0.5 && meta.zoom <= 2.0) {
      state.zoom = meta.zoom;
    }
    state.convertedPages = new Set(Array.isArray(meta.convertedPages) ? meta.convertedPages : []);
    state.ocrBoxesCache = new Map(Array.isArray(meta.ocrBoxes) ? meta.ocrBoxes : []);
    state.ocrMetaCache = new Map(Array.isArray(meta.ocrMeta) ? meta.ocrMeta : []);
    state.pageFontCache = new Map(Array.isArray(meta.pageFonts) ? meta.pageFonts : []);
    state.documentFont = meta.documentFont || null;
    state.dirty = Boolean(meta.dirty ?? state.annotations.length > 0);
    state.history = [cloneSnapshot()];
    state.historyPos = 0;

    // Preload any Google Fonts used in restored annotations
    const usedFonts = new Set(state.annotations.filter((a) => a.type === 'text' && a.fontFamily).map((a) => a.fontFamily));
    await Promise.allSettled(Array.from(usedFonts).map((f) => ensureGoogleFontLoaded(f)));

    await renderThumbnails();
    await renderActivePage();
    setAutosavePill(`☁️ Dipulihkan (${formatClockTime(meta.savedAt)})`, false);
    showToast(`Berhasil memulihkan sesi "${restoredFile.name}" (${state.annotations.length} elemen)!`, 'success');
  } catch (err) {
    showToast(`Gagal memulihkan draft: ${err.message || 'Data draft tidak valid.'}`, 'error');
  }
}

async function restoreHistory(pos) {
  if (pos < 0 || pos >= state.history.length) return;
  state.historyPos = pos;
  const parsed = JSON.parse(state.history[pos]);
  state.pages = parsed.pages;
  state.annotations = parsed.annotations;
  state.currentPageIdx = Math.max(0, Math.min(state.pages.length - 1, parsed.currentPageIdx || 0));
  state.selectedId = null;
  await renderThumbnails();
  await renderActivePage();
  syncUiState();
  scheduleAutosave();
}

// ==================== SESSION & PRO STATUS ====================
async function refreshSession() {
  try {
    const [meRes, plansRes] = await Promise.all([
      fetch('/api/auth/me', { cache: 'no-store' }),
      fetch('/api/billing/plans', { cache: 'no-store' }),
    ]);
    if (meRes.ok) {
      const me = await meRes.json();
      state.authenticated = Boolean(me.authenticated);
      state.isPro = Boolean(me.isPro);
      state.user = me.user || null;
    }
    if (plansRes.ok) {
      const pData = await plansRes.json();
      state.plans = Array.isArray(pData.plans) ? pData.plans : [];
      state.midtransInfo = pData.midtrans || state.midtransInfo;
    }
  } catch {
    // Ignore transient errors
  }

  if (state.isPro) {
    els.planBadge.textContent = `★ ${state.user?.name ? `${state.user.name} · ` : ''}PRO`;
    els.planBadge.classList.add('is-pro');
    els.upgradeTopBtn.classList.add('hidden');
    els.freeBanner.classList.add('hidden');
  } else if (state.authenticated) {
    els.planBadge.textContent = `${state.user?.name || 'User'} · Gratis`;
    els.planBadge.classList.remove('is-pro');
    els.upgradeTopBtn.classList.remove('hidden');
    els.freeBanner.classList.remove('hidden');
  } else {
    els.planBadge.textContent = 'Tamu · Gratis';
    els.planBadge.classList.remove('is-pro');
    els.upgradeTopBtn.classList.remove('hidden');
    els.freeBanner.classList.remove('hidden');
  }
}

function syncUiState() {
  const hasDoc = Boolean(state.pdfDoc && state.pages.length > 0);
  els.saveBtn.disabled = !hasDoc;
  if (els.ocrPageBtn) {
    els.ocrPageBtn.disabled = !hasDoc || state.ocrBusy;
    const curSpec = hasDoc ? state.pages[state.currentPageIdx] : null;
    const hasConvertedHere = Boolean(curSpec && state.convertedPages.has(curSpec.id));
    els.ocrPageBtn.classList.toggle('ocr-ready', hasConvertedHere && !state.ocrBusy);
    els.ocrPageBtn.classList.toggle('ocr-busy', state.ocrBusy);
  }
  if (els.ocrConvertPageBtn) {
    els.ocrConvertPageBtn.disabled = !hasDoc || state.ocrBusy;
    els.ocrConvertPageBtn.classList.toggle('ocr-busy', state.ocrBusy);
  }
  if (els.ocrAllRibbonBtn) {
    els.ocrAllRibbonBtn.disabled = !hasDoc || state.ocrBusy;
    els.ocrAllRibbonBtn.classList.toggle('ocr-busy', state.ocrBusy);
  }
  if (els.applyFontAllBtn) {
    const hasAnyText = state.annotations.some((a) => a.type === 'text');
    els.applyFontAllBtn.disabled = !hasDoc || !hasAnyText;
  }
  if (els.tidyPageBtn) {
    const curId = hasDoc ? state.pages[state.currentPageIdx]?.id : null;
    const hasTextHere = Boolean(curId && state.annotations.some((a) => a.pageId === curId && a.type === 'text'));
    els.tidyPageBtn.disabled = !hasDoc || !hasTextHere;
  }
  els.rotatePageBtn.disabled = !hasDoc;
  els.deletePageBtn.disabled = !hasDoc || state.pages.length <= 1;
  els.findToggleBtn.disabled = !hasDoc;
  els.firstPage.disabled = !hasDoc || state.currentPageIdx <= 0;
  els.prevPage.disabled = !hasDoc || state.currentPageIdx <= 0;
  els.nextPage.disabled = !hasDoc || state.currentPageIdx >= state.pages.length - 1;
  els.lastPage.disabled = !hasDoc || state.currentPageIdx >= state.pages.length - 1;
  els.pageInput.disabled = !hasDoc;
  els.zoomOut.disabled = !hasDoc;
  els.zoomIn.disabled = !hasDoc;
  els.zoomSlider.disabled = !hasDoc;
  els.zoomFit.disabled = !hasDoc;

  els.undoBtn.disabled = state.historyPos <= 0;
  els.redoBtn.disabled = state.historyPos < 0 || state.historyPos >= state.history.length - 1;
  els.deleteObjBtn.disabled = !state.selectedId;
  els.unsavedDot.classList.toggle('hidden', !state.dirty || !hasDoc);

  if (hasDoc) {
    els.pageInput.value = String(state.currentPageIdx + 1);
    els.pageInput.max = String(state.pages.length);
    els.pageTotal.textContent = `OF ${state.pages.length}`;
    const pageId = state.pages[state.currentPageIdx]?.id;
    const countHere = state.annotations.filter((a) => a.pageId === pageId).length;
    els.editCount.textContent = `${state.annotations.length} total (${countHere} di hal. ini)`;
  } else {
    els.pageTotal.textContent = 'OF 0';
    els.editCount.textContent = '0 editan';
  }
  els.zoomLabel.textContent = `${Math.round(state.zoom * 100)}%`;
  els.zoomSlider.value = String(Math.round(state.zoom * 100));
}

function setActiveTool(tool) {
  commitActiveTextEditor();
  state.activeTool = tool;
  els.toolBtns.forEach((b) => b.classList.toggle('active', b.dataset.edTool === tool));
  els.toolHint.textContent = TOOL_HINTS[tool] || '';
  els.viewport.classList.toggle('tool-hand', tool === 'hand');
  els.overlayLayer.className = `ed-overlay-layer mode-${tool}`;
  if (els.pdfTextLayer) {
    els.pdfTextLayer.classList.toggle('active', tool === 'edit-text');
  }

  // Sensible default colors when switching to highlight or text
  if (tool === 'highlight' && els.colorInput.value === '#0f172a') {
    state.color = '#fde047';
    els.colorInput.value = '#fde047';
  } else if ((tool === 'text' || tool === 'edit-text') && els.colorInput.value === '#fde047') {
    state.color = '#0f172a';
    els.colorInput.value = '#0f172a';
  }

  if (tool !== 'select') {
    state.selectedId = null;
    renderAnnotations();
    syncUiState();
  }
}

// ==================== LOAD & RENDER PDF ====================
async function openPdfFile(file, { skipSaveFileToDb = false } = {}) {
  if (!file || !file.name.toLowerCase().endsWith('.pdf')) {
    showToast('Pilih file berformat PDF (.pdf).', 'error');
    return;
  }

  if (els.restoreBanner) els.restoreBanner.classList.add('hidden');
  pendingRestoreDraft = null;
  showToast('Membuka dokumen PDF...');
  try {
    const arrBuf = await file.arrayBuffer();
    const loadingTask = pdfjsLib.getDocument({ data: arrBuf });
    const doc = await loadingTask.promise;

    state.pdfDoc = doc;
    state.originalFile = file;
    state.filename = file.name;
    state.pages = Array.from({ length: doc.numPages }, (_, i) => ({
      id: `p_${i + 1}`,
      sourcePage: i + 1,
      extraRotate: 0,
    }));
    state.currentPageIdx = 0;
    state.annotations = [];
    state.selectedId = null;
    state.dirty = false;
    state.pageTextCache.clear();
    state.ocrBoxesCache.clear();
    state.ocrMetaCache.clear();
    state.ocrSampleWordsCache.clear();
    state.pageFontCache.clear();
    state.documentFont = null;
    state.convertedPages.clear();
    state.findMatches = [];
    if (els.ocrBanner) els.ocrBanner.classList.add('hidden');
    state.history = [cloneSnapshot()];
    state.historyPos = 0;

    els.docTitle.textContent = file.name;
    els.emptyState.classList.add('hidden');
    els.stageWrap.classList.remove('hidden');

    await fitToWidth();
    await renderThumbnails();
    if (!skipSaveFileToDb) {
      currentDraftFileId = null;
      persistDraftFileToDb(file).then(() => saveDraftMetaNow()).catch(() => {});
    }
    showToast(`Berhasil membuka ${file.name} (${doc.numPages} halaman).`, 'success');
  } catch (err) {
    console.error(err);
    showToast(`Gagal membaca PDF: ${err.message || 'Dokumen rusak atau terkunci password.'}`, 'error');
  }
}

let renderTaskActive = null;
async function renderActivePage() {
  if (!state.pdfDoc || state.pages.length === 0) return;
  const pageSpec = state.pages[state.currentPageIdx];
  if (!pageSpec) return;

  const pdfPage = await state.pdfDoc.getPage(pageSpec.sourcePage);
  const totalRot = ((pdfPage.rotate || 0) + (pageSpec.extraRotate || 0)) % 360;
  const baseVp = pdfPage.getViewport({ scale: 1, rotation: totalRot });
  // Convert PDF points (72 pt = 1 inch = 2.54 cm) to real paper cm (e.g. A4 = 21.0 × 29.7 cm)
  state.pageWidthCm = Math.max(5, (baseVp.width / 72) * 2.54);
  state.pageHeightCm = Math.max(5, (baseVp.height / 72) * 2.54);

  const viewport = pdfPage.getViewport({ scale: state.zoom, rotation: totalRot });
  const dpr = Math.min(2, window.devicePixelRatio || 1);

  state.pageWidthPx = Math.round(viewport.width);
  state.pageHeightPx = Math.round(viewport.height);

  els.pageContainer.style.width = `${state.pageWidthPx}px`;
  els.pageContainer.style.height = `${state.pageHeightPx}px`;
  renderRulers();

  els.pdfCanvas.width = Math.round(viewport.width * dpr);
  els.pdfCanvas.height = Math.round(viewport.height * dpr);
  els.pdfCanvas.style.width = `${state.pageWidthPx}px`;
  els.pdfCanvas.style.height = `${state.pageHeightPx}px`;

  const ctx = els.pdfCanvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  if (renderTaskActive) {
    try { renderTaskActive.cancel(); } catch { /* ignore */ }
  }
  renderTaskActive = pdfPage.render({ canvasContext: ctx, viewport });
  try {
    await renderTaskActive.promise;
  } catch (err) {
    if (err && err.name !== 'RenderingCancelledException') throw err;
  }

  await renderPdfTextHitboxes(pdfPage, viewport);
  renderAnnotations();
  highlightActiveThumb();
  syncUiState();
}

/**
 * Extract native PDF text lines (including Tesseract / OCR searchable text layers)
 * OR cached live-OCR bounding boxes so users can click ANY text on normal or scanned
 * PDFs to edit & replace it directly!
 */
async function renderPdfTextHitboxes(pdfPage, viewport) {
  if (!els.pdfTextLayer) return;
  els.pdfTextLayer.innerHTML = '';
  els.pdfTextLayer.classList.toggle('active', state.activeTool === 'edit-text');

  const pageSpec = state.pages[state.currentPageIdx];
  const ocrKey = pageSpec ? `${pageSpec.sourcePage}:${pageSpec.extraRotate || 0}` : '';
  const cachedOcrBlocks = ocrKey ? state.ocrBoxesCache.get(ocrKey) : null;

  // If this page was already fully converted into uniform editable vector text annotations,
  // hide OCR banner and skip redundant hitboxes (every text block is already directly clickable!)
  if (pageSpec && state.convertedPages.has(pageSpec.id)) {
    if (els.ocrBanner) els.ocrBanner.classList.add('hidden');
    els.pdfTextLayer.onclick = (e) => {
      if (state.activeTool !== 'edit-text' || e.target !== els.pdfTextLayer) return;
      if (state.editingAnnId) {
        commitActiveTextEditor();
        return;
      }
      const rect = els.pdfTextLayer.getBoundingClientRect();
      const nx = clamp01((e.clientX - rect.left) / rect.width);
      const ny = clamp01((e.clientY - rect.top) / rect.height);
      createAndEditNewText(nx, ny);
    };
    return;
  }

  try {
    const pageW = Math.max(1, viewport.width);
    const pageH = Math.max(1, viewport.height);
    let hitBlocks = [];

    if (Array.isArray(cachedOcrBlocks) && cachedOcrBlocks.length > 0) {
      let pageDomFont = state.pageFontCache.get(ocrKey);
      if (!pageDomFont) {
        const cachedSamples = state.ocrSampleWordsCache.get(ocrKey) || [];
        pageDomFont = await detectPageDominantFont(cachedOcrBlocks, cachedSamples);
        state.pageFontCache.set(ocrKey, pageDomFont);
        ensureGoogleFontLoaded(pageDomFont).catch(() => {});
      }
      hitBlocks = cachedOcrBlocks.map((b) => ({
        text: b.text,
        nx: clamp01(b.x),
        ny: clamp01(b.y),
        nw: Math.min(1 - clamp01(b.x), Math.max(0.014, Number(b.w) || 0.04)),
        nh: Math.min(1 - clamp01(b.y), Math.max(0.011, Number(b.h) || 0.018)),
        fontH: Number(b.fontH || b.h || 0.014),
        medianWordH: Number(b.medianWordH || b.fontH || 0.013),
        fontRatio: Math.max(0.0075, Math.min(0.07, Number(b.medianWordH || b.fontH || 0.013) / 0.85)),
        fontFamily: pageDomFont,
        lineCount: Number(b.lineCount) || 1,
        lineStepRatio: b.lineStepRatio || null,
        align: b.align || null,
        inTable: Boolean(b.inTable),
        cellX: b.cellX,
        cellY: b.cellY,
        cellW: b.cellW,
        cellH: b.cellH,
        firstLineH: b.firstLineH || null,
        firstLineText: b.firstLineText || null,
        isOcr: true,
      }));
      if (els.ocrBanner) els.ocrBanner.classList.add('hidden');
    } else {
      const tc = await pdfPage.getTextContent();
      const rawItems = [];
      const nativeSampleWords = [];
      for (const item of tc.items || []) {
        const str = String(item.str || '');
        if (!str.trim()) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const scaleY = Math.hypot(tx[2], tx[3]);
        const scaleX = Math.hypot(tx[0], tx[1]);
        let fontH =
          scaleY ||
          (item.height ? Math.abs(item.height) * viewport.scale : 0) ||
          scaleX ||
          12;
        fontH = Math.max(7, Math.min(pageH * 0.14, fontH));

        const rawW = Math.abs(item.width || 0) * viewport.scale;
        const estW = Math.max(8, str.trim().length * fontH * 0.52);
        const wPx = rawW > 2 ? rawW : estW;
        const xPx = tx[4];
        const yPx = tx[5] - fontH * 0.88;
        const styleInfo = tc.styles && item.fontName ? tc.styles[item.fontName] : null;
        const fontMeta = resolveRealPdfFontMeta(pdfPage, item.fontName, styleInfo);

        const trimmedWord = str.trim();
        if (wPx >= 16 && nativeSampleWords.length < 12) {
          if (/^[A-Za-z]{4,24}$/.test(trimmedWord)) {
            nativeSampleWords.push({
              text: trimmedWord,
              x: clamp01(xPx / pageW),
              y: clamp01(yPx / pageH),
              w: Math.min(1, wPx / pageW),
              h: Math.min(1, (fontH * 1.24) / pageH),
            });
          } else if (trimmedWord.includes(' ')) {
            // Split multi-word PDF.js text spans so 2D visual font matcher ALWAYS gets crisp single words!
            const totalChars = Math.max(1, trimmedWord.length);
            let charOffset = 0;
            for (const tok of trimmedWord.split(/\s+/)) {
              const idxInStr = trimmedWord.indexOf(tok, charOffset);
              charOffset = Math.max(charOffset, idxInStr) + tok.length;
              if (/^[A-Za-z]{5,20}$/.test(tok) && nativeSampleWords.length < 12) {
                const wx = xPx + (idxInStr / totalChars) * wPx;
                const ww = (tok.length / totalChars) * wPx;
                if (ww >= 18) {
                  nativeSampleWords.push({
                    text: tok,
                    x: clamp01(wx / pageW),
                    y: clamp01(yPx / pageH),
                    w: Math.min(1, ww / pageW),
                    h: Math.min(1, (fontH * 1.24) / pageH),
                  });
                }
              }
            }
          }
        }

        rawItems.push({
          text: str,
          x: xPx,
          y: yPx,
          w: wPx,
          h: fontH * 1.24,
          fontH,
          fontFamily: fontMeta.family,
          bold: fontMeta.bold,
          italic: fontMeta.italic,
          isOcrFont: fontMeta.isOcrFont,
          baseline: tx[5],
        });
      }

      // Build fast pixel probe over rendered canvas so table columns & rows NEVER merge across grid borders!
      const borderProbe = createCanvasBorderProbe(els.pdfCanvas, pageW, pageH);

      // Group horizontal spans on the same baseline (keep justified lines intact, NEVER cross vertical table borders!)
      rawItems.sort((a, b) => Math.round(a.baseline / 4) - Math.round(b.baseline / 4) || a.x - b.x);
      const merged = [];
      for (const it of rawItems) {
        const prev = merged[merged.length - 1];
        const sameLine = prev && Math.abs(prev.baseline - it.baseline) <= Math.max(4, prev.fontH * 0.36);
        const gap = prev ? it.x - (prev.x + prev.w) : 999;
        let crossesVerticalBorder = false;
        if (sameLine && borderProbe && gap >= -2 && gap <= Math.max(24, prev.fontH * 2.6)) {
          const yTop = Math.min(prev.y, it.y);
          const yBot = Math.max(prev.y + prev.h, it.y + it.h);
          crossesVerticalBorder = borderProbe.hasVerticalBorder(prev.x + prev.w - 2, it.x + 2, yTop, yBot).found;
        }
        if (
          sameLine &&
          !crossesVerticalBorder &&
          gap >= -Math.max(4, prev.fontH * 0.3) &&
          gap <= Math.max(18, prev.fontH * 2.4)
        ) {
          prev.text +=
            (gap > prev.fontH * 0.16 && !prev.text.endsWith(' ') && !it.text.startsWith(' ')
              ? ' '
              : '') + it.text;
          const right = Math.max(prev.x + prev.w, it.x + it.w);
          prev.x = Math.min(prev.x, it.x);
          prev.w = right - prev.x;
          prev.y = Math.min(prev.y, it.y);
          prev.h = Math.max(prev.h, it.h);
          prev.fontH = Math.max(prev.fontH, it.fontH);
        } else {
          merged.push({ ...it });
        }
      }

      // Group consecutive lines into unified PARAGRAPH blocks (respecting horizontal table borders!)
      hitBlocks = groupNativeLinesIntoParagraphs(merged, pageW, pageH, borderProbe);

      // Clamp hitbox edges strictly inside nearby table borders (scan ONLY outside box edges so
      // bold letters like "Disabilitas" are NEVER mistaken for a border and clipped at the top!)
      if (borderProbe) {
        for (const hb of hitBlocks) {
          const x0 = hb.nx * pageW;
          const x1 = (hb.nx + hb.nw) * pageW;
          const y0 = hb.ny * pageH;
          const y1 = (hb.ny + hb.nh) * pageH;
          const leftB = borderProbe.hasVerticalBorder(x0 - 4, x0 - 1, y0, y1);
          const rightB = borderProbe.hasVerticalBorder(x1 + 1, x1 + 4, y0, y1);
          const topB = borderProbe.hasHorizontalBorder(y0 - 4, y0 - 1, x0, x1);
          const botB = borderProbe.hasHorizontalBorder(y1 + 1, y1 + 4, x0, x1);
          let adjX0 = x0;
          let adjX1 = x1;
          let adjY0 = y0;
          let adjY1 = y1;
          if (leftB.found && leftB.xCss != null && leftB.xCss + 2 < adjX1 - 8) {
            adjX0 = Math.max(adjX0, leftB.xCss + 2);
          }
          if (rightB.found && rightB.xCss != null && rightB.xCss - 2 > adjX0 + 8) {
            adjX1 = Math.min(adjX1, rightB.xCss - 2);
          }
          if (topB.found && topB.yCss != null && topB.yCss + 2 < adjY1 - 6) {
            adjY0 = Math.max(adjY0, topB.yCss + 2);
          }
          if (botB.found && botB.yCss != null && botB.yCss - 2 > adjY0 + 6) {
            adjY1 = Math.min(adjY1, botB.yCss - 2);
          }
          hb.nx = clamp01(adjX0 / pageW);
          hb.nw = Math.min(1 - hb.nx, Math.max(0.012, (adjX1 - adjX0) / pageW));
          hb.ny = clamp01(adjY0 / pageH);
          hb.nh = Math.min(1 - hb.ny, Math.max(0.01, (adjY1 - adjY0) / pageH));
        }
      }

      // Only run visual font matcher on confirmed OCR layers (GlyphLessFont / invisible OCR)
      // — NEVER override genuine embedded native PDF fonts (Arial, Calibri, Times, Roboto, etc.)!
      const ocrFontCount = hitBlocks.filter((b) => b.isOcrFont).length;
      const likelyOcrLayer = hitBlocks.length >= 3 && ocrFontCount / hitBlocks.length >= 0.4;
      if (likelyOcrLayer && ocrKey) {
        let domFont = state.pageFontCache.get(ocrKey);
        if (!domFont) {
          domFont = await detectPageDominantFont(hitBlocks, nativeSampleWords, null, {
            strictSerifOverride: false,
          });
          state.pageFontCache.set(ocrKey, domFont);
          ensureGoogleFontLoaded(domFont).catch(() => {});
        }
        for (const hb of hitBlocks) {
          if (hb.isOcrFont) {
            hb.fontFamily = domFont;
          }
        }
      }

      // Auto-detect scanned image page (no or almost no embedded PDF text)
      const isScannedPage = hitBlocks.length < 3;
      if (els.ocrBanner) {
        els.ocrBanner.classList.toggle('hidden', !isScannedPage);
      }
    }

    for (const blk of hitBlocks) {
      const div = document.createElement('div');
      div.className = blk.isOcr ? 'ed-pdf-text-hit is-ocr' : 'ed-pdf-text-hit';
      div.style.left = `${blk.nx * 100}%`;
      div.style.top = `${blk.ny * 100}%`;
      div.style.width = `${blk.nw * 100}%`;
      div.style.height = `${blk.nh * 100}%`;
      div.title = `${blk.isOcr ? '[OCR] ' : ''}Klik untuk edit: "${blk.text.slice(0, 60)}"`;

      div.addEventListener('click', (e) => {
        if (state.activeTool !== 'edit-text') return;
        e.stopPropagation();
        commitActiveTextEditor();
        const pageId = state.pages[state.currentPageIdx]?.id;
        if (!pageId) return;

        // Reuse existing text annotation if user already edited this exact text block (even if moved!)
        const existing = state.annotations.find(
          (a) =>
            a.pageId === pageId &&
            a.type === 'text' &&
            ((Math.abs(a.x - blk.nx) < 0.015 && Math.abs(a.y - blk.ny) < 0.015) ||
              (a.origBox &&
                Math.abs(a.origBox.x - blk.nx) < 0.015 &&
                Math.abs(a.origBox.y - blk.ny) < 0.015))
        );
        if (existing) {
          openFloatingTextEditor(existing, { isNew: false });
          return;
        }

        // Match original document font, em-size, boldness, ink color & paper background seamlessly!
        const pageDomFont = ocrKey ? state.pageFontCache.get(ocrKey) : null;
        const pageMeta = ocrKey ? state.ocrMetaCache.get(ocrKey) : null;
        const matched = computeMatchedTypography(blk, pageDomFont, pageMeta);
        ensureGoogleFontLoaded(matched.fontFamily).catch(() => {});

        // Build origBox covering 100% of actual printed ink pixels (including ascenders/tops!)
        // while staying strictly inside table cell walls so zero top/bottom letter pixels peek out!
        const padXNorm = 2 / Math.max(300, state.pageWidthPx || 800);
        const padYNorm = 2 / Math.max(400, state.pageHeightPx || 1100);
        let obX0 = Math.max(0, Math.min(blk.nx - padXNorm, matched.tightLeftNorm ?? blk.nx));
        let obY0 = Math.max(0, Math.min(blk.ny - padYNorm, matched.y, matched.tightTopNorm ?? blk.ny));
        let obX1 = Math.min(1, Math.max(blk.nx + blk.nw + padXNorm, matched.tightRightNorm ?? (blk.nx + blk.nw)));
        let obY1 = Math.min(1, Math.max(blk.ny + blk.nh + padYNorm, matched.y + matched.bgH, matched.tightBottomNorm ?? (blk.ny + blk.nh)));
        if (matched.inTable) {
          const cX0 = Number(blk.cellX ?? blk.nx);
          const cY0 = Number(blk.cellY ?? blk.ny);
          const cX1 = cX0 + Number(blk.cellW ?? blk.nw);
          const cY1 = cY0 + Number(blk.cellH ?? blk.nh);
          obX0 = Math.max(cX0, obX0);
          obY0 = Math.max(cY0, obY0);
          obX1 = Math.min(cX1, obX1);
          obY1 = Math.min(cY1, obY1);
        }

        const ann = {
          id: genId(),
          pageId,
          type: 'text',
          x: blk.nx,
          y: matched.y,
          bgW: blk.nw,
          bgH: matched.bgH,
          // Pin eraser strictly to the ORIGINAL PDF text coordinates so moving/editing NEVER leaves
          // duplicate old text behind AND NEVER stamps an opaque white box over neighboring paragraphs!
          origBox: {
            x: obX0,
            y: obY0,
            w: Math.max(0.01, obX1 - obX0),
            h: Math.max(0.01, obY1 - obY0),
            bgColor: matched.bgColor || '#ffffff',
            rotate: 0,
          },
          ...(matched.inTable
            ? {
                inTable: true,
                cellX: Number(blk.cellX ?? blk.nx),
                cellY: Number(blk.cellY ?? matched.y),
                cellW: Number(blk.cellW ?? blk.nw),
                cellH: Number(blk.cellH ?? matched.bgH),
              }
            : {}),
          text: blk.text,
          fontFamily: matched.fontFamily,
          fontSizeRatio: matched.fontSizeRatio,
          color: matched.color,
          bold: matched.bold,
          italic: matched.italic,
          bgColor: 'transparent',
          align: matched.align,
          isParagraph: matched.isParagraph,
          lineHeightRatio: matched.lineHeightRatio,
        };
        state.annotations.push(ann);
        state.selectedId = ann.id;
        openFloatingTextEditor(ann, { isNew: true });
      });

      els.pdfTextLayer.appendChild(div);
    }

    // Clicking blank space in edit-text mode drops a brand-new text box cleanly!
    els.pdfTextLayer.onclick = (e) => {
      if (state.activeTool !== 'edit-text' || e.target !== els.pdfTextLayer) return;
      if (state.editingAnnId) {
        commitActiveTextEditor();
        return;
      }
      const rect = els.pdfTextLayer.getBoundingClientRect();
      const nx = clamp01((e.clientX - rect.left) / rect.width);
      const ny = clamp01((e.clientY - rect.top) / rect.height);
      createAndEditNewText(nx, ny);
    };
  } catch (err) {
    console.warn('Gagal membangun text hitbox PDF:', err);
  }
}

/**
 * Run high-DPI (~250–260 DPI) OCR + skew-tolerant table grid detection + per-page visual font identification.
 * Reusable by both "Scan OCR (Edit Langsung)" (preserves watermarks/stamps/tables untouched until clicked!)
 * and "Convert Full Hal." (uniformly converts all non-stamped blocks on the page into editable vector text).
 */
async function scanPageOcrData(pageSpec) {
  const pdfPage = await state.pdfDoc.getPage(pageSpec.sourcePage);
  const totalRot = ((pdfPage.rotate || 0) + (pageSpec.extraRotate || 0)) % 360;
  const baseVp = pdfPage.getViewport({ scale: 1, rotation: totalRot });
  // ~275–300 DPI for ultra-crisp LSTM recognition of small 8pt table text & digits!
  const ocrScale = Math.min(3.8, Math.max(2.6, 2280 / Math.max(1, baseVp.width)));
  const ocrVp = pdfPage.getViewport({ scale: ocrScale, rotation: totalRot });

  const offCanvas = document.createElement('canvas');
  offCanvas.width = Math.round(ocrVp.width);
  offCanvas.height = Math.round(ocrVp.height);
  const offCtx = offCanvas.getContext('2d');
  offCtx.fillStyle = '#ffffff';
  offCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
  await pdfPage.render({ canvasContext: offCtx, viewport: ocrVp }).promise;

  const pngBlob = await new Promise((resolve, reject) => {
    offCanvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Gagal membuat gambar halaman untuk OCR.'));
    }, 'image/png');
  });

  const fd = new FormData();
  fd.append('image', pngBlob, `page-${pageSpec.sourcePage}.png`);
  fd.append('lang', els.ocrLangSelect ? els.ocrLangSelect.value : 'ind+eng');

  const res = await fetch('/api/pdf/ocr-page-boxes', { method: 'POST', body: fd });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `OCR halaman gagal (HTTP ${res.status}).`);
  }

  const blocks = Array.isArray(data.blocks) ? data.blocks : [];
  const sampleWords = Array.isArray(data.sampleWords) ? data.sampleWords : [];
  const ocrKey = `${pageSpec.sourcePage}:${pageSpec.extraRotate || 0}`;

  state.ocrBoxesCache.set(ocrKey, blocks);
  state.ocrSampleWordsCache.set(ocrKey, sampleWords);
  state.ocrMetaCache.set(ocrKey, {
    pageBodyFontH: Number(data.pageBodyFontH) || 0.013,
    pageTableFontH: Number(data.pageTableFontH) || null,
    tableDetected: Boolean(data.tableDetected),
    skewDeg: Number(data.skewDeg) || 0,
  });
  if (data.fullText) {
    state.pageTextCache.set(pageSpec.id, data.fullText);
  }

  // Detect font PER PAGE so SK body pages (Bookman Old Style) and table appendices (Times New Roman) each match their true font!
  const detectedFont = await detectPageDominantFont(blocks, sampleWords, offCanvas);
  state.pageFontCache.set(ocrKey, detectedFont);
  await ensureGoogleFontLoaded(detectedFont);

  state.fontFamily = detectedFont;
  if (els.fontFamilySelect) {
    const hasOpt = Array.from(els.fontFamilySelect.options).some(
      (o) => o.value.toLowerCase() === String(detectedFont).toLowerCase()
    );
    if (!hasOpt) addCustomFontOption(detectedFont);
    els.fontFamilySelect.value = detectedFont;
  }

  return { data, blocks, detectedFont, offCanvas, ocrKey };
}

/**
 * Mode 1 (Recommended Default): High-DPI Scan OCR -> Click-to-Edit directly on the original page.
 * Leaves watermarks (Garuda/panrb), blue stamps, signatures, and untouched table rows 100% original!
 */
async function runOcrOnCurrentPage() {
  if (!state.pdfDoc || state.pages.length === 0 || state.ocrBusy) return;
  const pageSpec = state.pages[state.currentPageIdx];
  if (!pageSpec) return;

  commitActiveTextEditor();
  state.ocrBusy = true;
  syncUiState();

  const origBannerBtnText = els.ocrBannerBtn ? els.ocrBannerBtn.textContent : '';
  if (els.ocrBannerBtn) {
    els.ocrBannerBtn.disabled = true;
    els.ocrBannerBtn.textContent = '⏳ Memindai OCR 260 DPI...';
  }
  if (els.ocrAllBtn) els.ocrAllBtn.disabled = true;
  showToast(`Memindai OCR resolusi tinggi halaman ${state.currentPageIdx + 1}...`);

  try {
    // Clear previous full-page conversion on this page if user switched back to clean Click-to-Edit mode
    state.convertedPages.delete(pageSpec.id);
    state.annotations = state.annotations.filter(
      (a) => !(a.pageId === pageSpec.id && a.origin === 'ocr-converted')
    );

    const { blocks, detectedFont, data } = await scanPageOcrData(pageSpec);
    if (blocks.length === 0) {
      showToast('Tidak ada teks yang terbaca pada halaman ini. Coba ganti bahasa OCR.', 'error');
      return;
    }

    setActiveTool('edit-text');
    await renderActivePage();
    scheduleAutosave(300);
    const fontLabel =
      detectedFont === 'times'
        ? 'Times New Roman'
        : detectedFont === 'helvetica'
        ? 'Helvetica / Arial'
        : detectedFont;
    const tblNote = data.tableDetected ? ' · Tabel terdeteksi rapi' : '';
    const engNote = data.engine && String(data.engine).startsWith('rapidocr') ? 'RapidOCR' : 'OCR';
    showToast(
      `${engNote} siap! ${blocks.length} paragraf/sel terdeteksi (Font: ${fontLabel}${tblNote}) — klik teks mana saja untuk edit langsung.`,
      'success'
    );
  } catch (err) {
    showToast(err.message || 'Gagal menjalankan OCR pada halaman ini.', 'error');
  } finally {
    state.ocrBusy = false;
    if (els.ocrBannerBtn) {
      els.ocrBannerBtn.disabled = false;
      els.ocrBannerBtn.textContent = origBannerBtnText || '🔎 Scan OCR (Edit Langsung)';
    }
    if (els.ocrAllBtn) els.ocrAllBtn.disabled = false;
    syncUiState();
  }
}

/**
 * Reusable single-page full uniform vector conversion using high-DPI OCR,
 * skew-tolerant table grid, per-page font detection, Row-Height Guard, and colored stamp protection.
 */
async function convertPageSpecFullUniform(pageSpec) {
  const { data, blocks, detectedFont, offCanvas } = await scanPageOcrData(pageSpec);
  if (blocks.length === 0) {
    return { count: 0, skippedStamps: 0, detectedFont };
  }

  const pageBodyWordH = Number(data.pageBodyFontH) || 0.013;
  const pageTableWordH = Number(data.pageTableFontH) || pageBodyWordH;
  const unifiedBodyFontRatio = Math.max(0.0085, Math.min(0.022, pageBodyWordH / 0.88));
  const unifiedTableFontRatio = Math.max(0.0064, Math.min(0.0155, pageTableWordH / 0.86));

  state.annotations = state.annotations.filter(
    (a) => !(a.pageId === pageSpec.id && a.origin === 'ocr-converted')
  );

  const refPageW = Math.max(400, state.pageWidthPx || offCanvas.width);
  const refPageH = Math.max(500, state.pageHeightPx || offCanvas.height);
  let skippedStamps = 0;
  let skippedLowConf = 0;
  let added = 0;

  for (const b of blocks) {
    const inTable = Boolean(b.inTable);
    const nx = clamp01(b.x);
    const ny = clamp01(b.y);
    const nw = Math.min(1 - nx, Math.max(0.014, Number(b.w) || 0.04));
    const nh = Math.min(1 - ny, Math.max(0.011, Number(b.h) || 0.018));

    // Low-confidence OCR guard: never overwrite clean original print with garbled OCR
    // (such as "an", "pata", "vw", "to", "nw", "ey", "nN" on tiny table numbers/headers!)
    const conf = Number(b.conf ?? 85);
    const txtTrim = String(b.text || '').trim();
    const isValidShortMarker = /^(\d{1,4}[.)]?|[a-z][.)]|[A-Z]|NO|:)$/i.test(txtTrim);
    const isTableJunk = inTable && txtTrim.length <= 2 && !/^\d{1,2}$/.test(txtTrim) && conf < 68;
    if (conf < 56 || isTableJunk || (txtTrim.length <= 4 && !isValidShortMarker && conf < 78)) {
      skippedLowConf += 1;
      continue;
    }

    const isParagraph = inTable || (Number(b.lineCount) || 1) >= 2;
    const blkWordH = Number(b.medianWordH || b.fontH || (inTable ? pageTableWordH : pageBodyWordH));
    const baseWordH = inTable ? pageTableWordH : pageBodyWordH;
    const relToBody = blkWordH / Math.max(0.004, baseWordH);

    const sampleH = isParagraph
      ? Math.min(nh, Math.max(0.011, Number(b.firstLineH) || blkWordH * 1.4))
      : nh;
    const sample = analyzeCanvasBoxStyle(nx, ny, nw, sampleH, b.firstLineText || b.text, offCanvas);

    // Protect blue/red stamps & wet signatures (e.g. Minister stamp over name) from being covered!
    if (sample.hasColoredStamp) {
      skippedStamps += 1;
      continue;
    }

    const isAllCaps = txtTrim.length >= 4 && !/[a-z]/.test(txtTrim) && /[A-Z]/.test(txtTrim);
    let fontSizeRatio;
    if (inTable) {
      // Strictly lock ALL table cells to uniform table font size (prevents giant "HUKUM |" / "36" / "3 4"!)
      const tableMult = relToBody > 1.15 ? 1.08 : relToBody < 0.8 ? 0.92 : 1.0;
      fontSizeRatio = Math.max(0.0068, Math.min(0.0165, unifiedTableFontRatio * tableMult));
    } else if (relToBody >= 0.78 && relToBody <= 1.24) {
      fontSizeRatio = unifiedBodyFontRatio;
    } else {
      const div = isAllCaps ? 0.76 : 0.88;
      fontSizeRatio = Math.max(0.0085, Math.min(0.028, blkWordH / div));
    }

    const isBold = isAllCaps && relToBody > 1.05 ? sample.strokeRatio > 0.18 : sample.isBold;

    const realCellX = inTable && Number.isFinite(Number(b.cellX)) ? clamp01(Number(b.cellX)) : nx;
    const realCellY = inTable && Number.isFinite(Number(b.cellY)) ? clamp01(Number(b.cellY)) : ny;
    const realCellW = inTable && Number(b.cellW) > 0 ? Math.min(1 - realCellX, Number(b.cellW)) : nw;
    const realCellH = inTable && Number(b.cellH) > 0 ? Math.min(1 - realCellY, Number(b.cellH)) : nh;
    // Allow multi-line table cells to wrap across the full inner cell width (preventing premature wraps)
    const effectiveBgW =
      inTable && (Number(b.lineCount) || 1) >= 2
        ? Math.min(realCellW, Math.max(nw, realCellX + realCellW - nx))
        : nw;

    // Strict Row-Height Guard: ensure NO paragraph or table cell ever wraps beyond its original line count!
    if (isParagraph && effectiveBgW > 0.03) {
      const maxWpx = Math.max(16, effectiveBgW * refPageW - 2);
      const maxLines = Math.max(1, Number(b.lineCount) || 1);
      const maxBoxHpx = Math.max(12, (inTable ? Math.max(nh, realCellH) : nh) * refPageH + 2);
      const lhMult = inTable ? 1.15 : 1.30;
      let curFontPx = fontSizeRatio * refPageH;
      let guard = 0;
      while (guard < 14 && curFontPx > Math.max(6.2, refPageH * 0.0064)) {
        const estLines = estimateWrappedLinesPx(b.text, detectedFont, curFontPx, Boolean(isBold), maxWpx);
        if (estLines <= maxLines && estLines * curFontPx * lhMult <= maxBoxHpx + 3) break;
        curFontPx *= 0.94;
        guard += 1;
      }
      fontSizeRatio = Math.max(0.0064, curFontPx / refPageH);
    }

    const lineHeightRatio =
      !inTable && isParagraph && Number(b.lineStepRatio) > 0
        ? Math.max(fontSizeRatio * 1.08, Math.min(fontSizeRatio * 1.9, Number(b.lineStepRatio)))
        : inTable
        ? fontSizeRatio * 1.15
        : null;

    const pageSkewDeg = Number(data.skewDeg) || 0;
    const autoTableRotate =
      inTable && Math.abs(pageSkewDeg) >= 0.25 && Math.abs(pageSkewDeg) <= 3.5
        ? Number(pageSkewDeg.toFixed(1))
        : 0;

    const origPaperBg = sample.valid ? sample.bgColor : '#ffffff';
    const cvPadX = 2 / refPageW;
    const cvPadY = 2 / refPageH;
    let cvObX0 = Math.max(0, nx - cvPadX);
    let cvObY0 = Math.max(0, ny - cvPadY);
    let cvObX1 = Math.min(1, nx + nw + cvPadX);
    let cvObY1 = Math.min(1, ny + (inTable ? nh : Math.max(nh, fontSizeRatio * 1.08)) + cvPadY);
    if (inTable) {
      cvObX0 = Math.max(realCellX, cvObX0);
      cvObY0 = Math.max(realCellY, cvObY0);
      cvObX1 = Math.min(realCellX + realCellW, cvObX1);
      cvObY1 = Math.min(realCellY + realCellH, cvObY1);
    }
    state.annotations.push({
      id: genId(),
      pageId: pageSpec.id,
      origin: 'ocr-converted',
      type: 'text',
      x: nx,
      y: ny,
      bgW: effectiveBgW,
      // Tight bgH prevents clipping adjacent lines (such as "REPUBLIK INDONESIA," above the Minister stamp!)
      bgH: inTable ? nh : Math.max(nh, fontSizeRatio * 1.08),
      origBox: {
        x: cvObX0,
        y: cvObY0,
        w: Math.max(0.01, cvObX1 - cvObX0),
        h: Math.max(0.01, cvObY1 - cvObY0),
        bgColor: origPaperBg,
        rotate: autoTableRotate,
      },
      ...(inTable
        ? {
            inTable: true,
            cellX: realCellX,
            cellY: realCellY,
            cellW: realCellW,
            cellH: realCellH,
          }
        : {}),
      text: b.text,
      fontFamily: detectedFont,
      fontSizeRatio,
      color: sample.valid ? sample.inkColor : '#141414',
      bold: Boolean(isBold),
      italic: false,
      bgColor: 'transparent',
      align: b.align || 'left',
      rotate: autoTableRotate,
      isParagraph,
      lineHeightRatio,
    });
    added += 1;
  }

  state.convertedPages.add(pageSpec.id);
  return { count: added, skippedStamps, skippedLowConf, detectedFont };
}

/**
 * Mode 2: Convert all non-stamped text blocks on the active page into uniform editable vector text.
 */
async function convertCurrentPageFullUniform() {
  if (!state.pdfDoc || state.pages.length === 0 || state.ocrBusy) return;
  const pageSpec = state.pages[state.currentPageIdx];
  if (!pageSpec) return;

  commitActiveTextEditor();
  state.ocrBusy = true;
  syncUiState();

  const origBtnTxt = els.ocrConvertPageBannerBtn ? els.ocrConvertPageBannerBtn.textContent : '';
  if (els.ocrBannerBtn) els.ocrBannerBtn.disabled = true;
  if (els.ocrConvertPageBannerBtn) {
    els.ocrConvertPageBannerBtn.disabled = true;
    els.ocrConvertPageBannerBtn.textContent = '⏳ Mengonversi...';
  }
  if (els.ocrAllBtn) els.ocrAllBtn.disabled = true;
  showToast(`Mengonversi halaman ${state.currentPageIdx + 1} (260 DPI + anti-watermark + tabel miring)...`);

  try {
    const res = await convertPageSpecFullUniform(pageSpec);
    if (res.count === 0) {
      showToast('Tidak ada teks yang terbaca pada halaman ini.', 'error');
      return;
    }

    pushHistory();
    setActiveTool('edit-text');
    await renderThumbnails();
    await renderActivePage();
    const fontLabel =
      res.detectedFont === 'times'
        ? 'Times New Roman'
        : res.detectedFont === 'helvetica'
        ? 'Helvetica / Arial'
        : res.detectedFont;
    const stampMsg = res.skippedStamps > 0 ? ` (${res.skippedStamps} stempel/TTD dijaga utuh)` : '';
    showToast(
      `Halaman ${state.currentPageIdx + 1} dikonversi (${fontLabel})${stampMsg} — klik teks mana saja untuk edit.`,
      'success'
    );
  } catch (err) {
    showToast(err.message || 'Gagal mengonversi halaman ke teks editable.', 'error');
  } finally {
    state.ocrBusy = false;
    if (els.ocrBannerBtn) els.ocrBannerBtn.disabled = false;
    if (els.ocrConvertPageBannerBtn) {
      els.ocrConvertPageBannerBtn.disabled = false;
      els.ocrConvertPageBannerBtn.textContent = origBtnTxt || '✨ Convert Hal.';
    }
    if (els.ocrAllBtn) els.ocrAllBtn.disabled = false;
    syncUiState();
  }
}

/**
 * Mode 3: Convert ALL pages of the PDF (1 -> N) into uniform editable vector text sequentially!
 * Uses per-page font detection (e.g., Bookman on SK pages, Times on table appendices),
 * skew-tolerant table grid, Row-Height Guard, and colored stamp/signature protection.
 */
async function convertAllPagesFullUniform() {
  if (!state.pdfDoc || state.pages.length === 0 || state.ocrBusy) return;
  commitActiveTextEditor();
  state.ocrBusy = true;
  syncUiState();

  const origAllTxt = els.ocrAllBtn ? els.ocrAllBtn.textContent : '';
  if (els.ocrBannerBtn) els.ocrBannerBtn.disabled = true;
  if (els.ocrConvertPageBannerBtn) els.ocrConvertPageBannerBtn.disabled = true;
  if (els.ocrAllBtn) {
    els.ocrAllBtn.disabled = true;
    els.ocrAllBtn.textContent = `⏳ 0/${state.pages.length} hal...`;
  }

  let donePages = 0;
  let totalBlocks = 0;
  let totalStamps = 0;
  try {
    for (let i = 0; i < state.pages.length; i += 1) {
      const spec = state.pages[i];
      if (els.ocrAllBtn) els.ocrAllBtn.textContent = `⏳ Hal. ${i + 1}/${state.pages.length}...`;
      showToast(`Mengonversi halaman ${i + 1} dari ${state.pages.length} (260 DPI + anti-watermark + tabel)...`);
      const res = await convertPageSpecFullUniform(spec);
      if (res.count > 0) {
        donePages += 1;
        totalBlocks += res.count;
        totalStamps += res.skippedStamps;
      }
      if (i === state.currentPageIdx) {
        await renderActivePage();
      }
    }

    pushHistory();
    setActiveTool('edit-text');
    await renderThumbnails();
    await renderActivePage();
    const stampNote = totalStamps > 0 ? ` · ${totalStamps} area stempel/TTD dijaga utuh` : '';
    showToast(
      `Convert All selesai! ${donePages}/${state.pages.length} halaman (${totalBlocks} blok${stampNote}) siap diedit & disimpan ke PDF!`,
      'success'
    );
  } catch (err) {
    showToast(err.message || 'Proses Convert All terhenti.', 'error');
  } finally {
    state.ocrBusy = false;
    if (els.ocrBannerBtn) els.ocrBannerBtn.disabled = false;
    if (els.ocrConvertPageBannerBtn) els.ocrConvertPageBannerBtn.disabled = false;
    if (els.ocrAllBtn) {
      els.ocrAllBtn.disabled = false;
      els.ocrAllBtn.textContent = origAllTxt || '📚 Convert All';
    }
    syncUiState();
  }
}

async function applyCurrentFontToAllText() {
  const chosen = state.fontFamily || 'helvetica';
  await ensureGoogleFontLoaded(chosen);
  let changed = 0;
  const curPageId = state.pages[state.currentPageIdx]?.id;
  for (const ann of state.annotations) {
    if (ann.type === 'text' && (!curPageId || ann.pageId === curPageId)) {
      ann.fontFamily = chosen;
      changed += 1;
    }
  }
  if (changed > 0) {
    pushHistory();
    renderAnnotations();
    showToast(`Font "${chosen}" diterapkan ke seluruh ${changed} blok teks di halaman ini!`, 'success');
  }
}

/**
 * Open a server-generated PDF directly when launched from OCR Scan / PDF Tools
 * via /editor?open=/api/download/<jobId>/<fileId>&name=<filename>
 */
async function maybeOpenFromQueryParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    const openUrl = params.get('open') || '';
    const fileName = params.get('name') || 'dokumen.pdf';
    if (!openUrl || !openUrl.startsWith('/api/download/')) return;

    showToast(`Memuat ${fileName} ke Editor PDF...`);
    const streamUrl = `${openUrl}${openUrl.includes('?') ? '&' : '?'}stream=1`;
    const resp = await fetch(streamUrl, { credentials: 'include' });
    if (!resp.ok) {
      throw new Error(`File tidak ditemukan atau sudah kedaluwarsa (HTTP ${resp.status}).`);
    }
    const blob = await resp.blob();
    const safeName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
    const file = new File([blob], safeName, { type: 'application/pdf' });
    await openPdfFile(file);
  } catch (err) {
    showToast(err.message || 'Gagal memuat PDF ke Editor.', 'error');
  }
}

async function fitToWidth() {
  if (!state.pdfDoc || state.pages.length === 0) return;
  const pageSpec = state.pages[state.currentPageIdx];
  const pdfPage = await state.pdfDoc.getPage(pageSpec.sourcePage);
  const totalRot = ((pdfPage.rotate || 0) + (pageSpec.extraRotate || 0)) % 360;
  const baseVp = pdfPage.getViewport({ scale: 1, rotation: totalRot });
  const availW = Math.max(360, els.viewport.clientWidth - 72);
  const ideal = Math.max(0.6, Math.min(1.6, availW / baseVp.width));
  state.zoom = Math.round(ideal * 10) / 10;
  await renderActivePage();
}

async function renderThumbnails() {
  els.thumbList.innerHTML = '';
  els.thumbCount.textContent = String(state.pages.length);
  if (!state.pdfDoc || state.pages.length === 0) {
    els.thumbList.innerHTML = '<div class="ed-thumb-empty">Buka PDF untuk melihat daftar halaman</div>';
    return;
  }

  const maxThumbRender = Math.min(state.pages.length, 40);
  for (let i = 0; i < state.pages.length; i += 1) {
    const spec = state.pages[i];
    const card = document.createElement('div');
    card.className = `ed-thumb-item ${i === state.currentPageIdx ? 'active' : ''}`;
    card.dataset.idx = String(i);

    const canvas = document.createElement('canvas');
    const meta = document.createElement('div');
    meta.className = 'ed-thumb-meta';
    const annCnt = state.annotations.filter((a) => a.pageId === spec.id).length;
    meta.innerHTML = `<span>Hal. ${i + 1}</span><span>${annCnt > 0 ? `✎ ${annCnt}` : ''}</span>`;

    card.append(canvas, meta);
    card.addEventListener('click', () => {
      state.currentPageIdx = i;
      state.selectedId = null;
      renderActivePage();
    });
    els.thumbList.appendChild(card);

    if (i < maxThumbRender) {
      state.pdfDoc.getPage(spec.sourcePage).then((pdfPage) => {
        const totalRot = ((pdfPage.rotate || 0) + (spec.extraRotate || 0)) % 360;
        const vp = pdfPage.getViewport({ scale: 0.24, rotation: totalRot });
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d');
        pdfPage.render({ canvasContext: ctx, viewport: vp });
      }).catch(() => {});
    }
  }
}

function renderRulers(activeAnn = null) {
  if (!els.stageWrap) return;
  els.stageWrap.classList.toggle('show-rulers', Boolean(state.showRulers));
  if (!state.showRulers || !els.rulerH || !els.rulerV || !state.pageWidthPx || !state.pageHeightPx) {
    return;
  }

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const wPx = state.pageWidthPx;
  const hPx = state.pageHeightPx;
  const wCm = state.pageWidthCm || 21.0;
  const hCm = state.pageHeightCm || 29.7;
  const rulerThick = 24;

  // Determine selected annotation span to highlight on rulers (just like Microsoft Word!)
  const target =
    activeAnn ||
    (state.selectedId ? state.annotations.find((a) => a.id === state.selectedId) : null);
  let hlX0 = null; let hlX1 = null; let hlY0 = null; let hlY1 = null;
  if (target && target.type === 'text') {
    const domEl = els.overlayLayer.querySelector(`.ed-ann[data-ann-id="${target.id}"]`);
    const bw = target.bgW || (domEl ? domEl.offsetWidth / Math.max(1, wPx) : 0.2);
    const bh = target.bgH || (domEl ? domEl.offsetHeight / Math.max(1, hPx) : 0.03);
    hlX0 = clamp01(target.x) * wPx;
    hlX1 = clamp01(target.x + bw) * wPx;
    hlY0 = clamp01(target.y) * hPx;
    hlY1 = clamp01(target.y + bh) * hPx;
  }

  // 1. Horizontal Ruler (top)
  els.rulerH.width = Math.round(wPx * dpr);
  els.rulerH.height = Math.round(rulerThick * dpr);
  els.rulerH.style.width = `${wPx}px`;
  els.rulerH.style.height = `${rulerThick}px`;
  const hCtx = els.rulerH.getContext('2d');
  hCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  hCtx.fillStyle = '#f8fafc';
  hCtx.fillRect(0, 0, wPx, rulerThick);

  if (hlX0 !== null && hlX1 !== null) {
    hCtx.fillStyle = 'rgba(79, 70, 229, 0.16)';
    hCtx.fillRect(hlX0, 0, Math.max(2, hlX1 - hlX0), rulerThick);
    hCtx.fillStyle = '#4f46e5';
    hCtx.fillRect(hlX0, 0, 2, rulerThick);
    hCtx.fillRect(Math.max(hlX0, hlX1 - 2), 0, 2, rulerThick);
  }

  const pxPerCmX = wPx / wCm;
  const subStepsX = pxPerCmX >= 36 ? 4 : 2;
  hCtx.strokeStyle = '#94a3b8';
  hCtx.fillStyle = '#475569';
  hCtx.font = '600 9px system-ui, -apple-system, sans-serif';
  hCtx.textAlign = 'center';
  hCtx.textBaseline = 'top';
  hCtx.lineWidth = 1;

  for (let i = 0; i <= Math.floor(wCm * subStepsX); i += 1) {
    const cm = i / subStepsX;
    const x = Math.round(cm * pxPerCmX) + 0.5;
    const isWhole = i % subStepsX === 0;
    const isHalf = subStepsX === 4 && i % 2 === 0 && !isWhole;
    const tickH = isWhole ? 11 : isHalf ? 7 : 4;
    hCtx.beginPath();
    hCtx.moveTo(x, rulerThick);
    hCtx.lineTo(x, rulerThick - tickH);
    hCtx.stroke();
    if (isWhole && cm > 0 && cm < wCm - 0.35) {
      hCtx.fillText(String(Math.round(cm)), x, 2);
    }
  }

  // 2. Vertical Ruler (left)
  els.rulerV.width = Math.round(rulerThick * dpr);
  els.rulerV.height = Math.round(hPx * dpr);
  els.rulerV.style.width = `${rulerThick}px`;
  els.rulerV.style.height = `${hPx}px`;
  const vCtx = els.rulerV.getContext('2d');
  vCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  vCtx.fillStyle = '#f8fafc';
  vCtx.fillRect(0, 0, rulerThick, hPx);

  if (hlY0 !== null && hlY1 !== null) {
    vCtx.fillStyle = 'rgba(79, 70, 229, 0.16)';
    vCtx.fillRect(0, hlY0, rulerThick, Math.max(2, hlY1 - hlY0));
    vCtx.fillStyle = '#4f46e5';
    vCtx.fillRect(0, hlY0, rulerThick, 2);
  }

  const pxPerCmY = hPx / hCm;
  const subStepsY = pxPerCmY >= 36 ? 4 : 2;
  vCtx.strokeStyle = '#94a3b8';
  vCtx.fillStyle = '#475569';
  vCtx.font = '600 9px system-ui, -apple-system, sans-serif';
  vCtx.textAlign = 'center';
  vCtx.textBaseline = 'middle';
  vCtx.lineWidth = 1;

  for (let i = 0; i <= Math.floor(hCm * subStepsY); i += 1) {
    const cm = i / subStepsY;
    const y = Math.round(cm * pxPerCmY) + 0.5;
    const isWhole = i % subStepsY === 0;
    const isHalf = subStepsY === 4 && i % 2 === 0 && !isWhole;
    const tickW = isWhole ? 10 : isHalf ? 6 : 4;
    vCtx.beginPath();
    vCtx.moveTo(rulerThick, y);
    vCtx.lineTo(rulerThick - tickW, y);
    vCtx.stroke();
    if (isWhole && cm > 0 && cm < hCm - 0.35) {
      vCtx.save();
      vCtx.translate(8, y);
      vCtx.rotate(-Math.PI / 2);
      vCtx.fillText(String(Math.round(cm)), 0, 0);
      vCtx.restore();
    }
  }
}

function clearSnapGuides() {
  if (els.snapGuides) els.snapGuides.innerHTML = '';
}

function showSnapGuides({ vGuides = [], hGuides = [], pillText = '', pillX = 0.5, pillY = 0.05 }) {
  if (!els.snapGuides) return;
  els.snapGuides.innerHTML = '';
  for (const gx of vGuides) {
    const ln = document.createElement('div');
    ln.className = 'ed-guide-line-v';
    ln.style.left = `${gx * 100}%`;
    els.snapGuides.appendChild(ln);
  }
  for (const gy of hGuides) {
    const ln = document.createElement('div');
    ln.className = 'ed-guide-line-h';
    ln.style.top = `${gy * 100}%`;
    els.snapGuides.appendChild(ln);
  }
  if (pillText) {
    const pill = document.createElement('div');
    pill.className = 'ed-guide-pill';
    pill.textContent = pillText;
    pill.style.left = `${Math.max(12, Math.min(88, pillX * 100))}%`;
    pill.style.top = `${Math.max(4, Math.min(96, pillY * 100))}%`;
    els.snapGuides.appendChild(pill);
  }
}

function collectPageSnapTargets(excludeId) {
  const curPageId = state.pages[state.currentPageIdx]?.id;
  const vTargets = [{ x: 0.5, label: 'Tengah Kertas' }];
  const hTargets = [];
  if (!curPageId) return { vTargets, hTargets };

  for (const a of state.annotations) {
    if (a.pageId !== curPageId || a.id === excludeId || a.type !== 'text') continue;
    const dom = els.overlayLayer.querySelector(`.ed-ann[data-ann-id="${a.id}"]`);
    const aw = a.bgW || (dom ? dom.offsetWidth / Math.max(1, state.pageWidthPx) : 0);
    vTargets.push({ x: a.x, label: 'Lurus Kiri' });
    if (aw > 0.04) {
      vTargets.push({ x: a.x + aw, label: 'Lurus Kanan' });
      vTargets.push({ x: a.x + aw / 2, label: 'Tengah Paragraf' });
    }
    hTargets.push({ y: a.y, label: 'Sejajar Atas' });
  }
  return { vTargets, hTargets };
}

function alignAnnotationToNearestParagraph(ann) {
  if (!ann || ann.type !== 'text') return;
  const curPageId = state.pages[state.currentPageIdx]?.id;
  const peers = state.annotations.filter(
    (a) =>
      a.pageId === curPageId &&
      a.id !== ann.id &&
      a.type === 'text' &&
      !a.inTable &&
      (a.bgW || 0) >= 0.18
  );
  if (peers.length === 0) {
    showToast('Belum ada paragraf lain di halaman ini untuk diluruskan.', 'error');
    return;
  }
  // Pick closest vertical neighbor paragraph
  peers.sort((a, b) => Math.abs(a.y - ann.y) - Math.abs(b.y - ann.y));
  const ref = peers[0];
  ann.x = ref.x;
  if (ann.isParagraph && ref.bgW && ref.bgW >= 0.2) {
    ann.bgW = ref.bgW;
  }
  fitAnnotationToPageBounds(ann);
  pushHistory();
  renderAnnotations();
  renderRulers(ann);
  const cmX = (ann.x * state.pageWidthCm).toFixed(1);
  showToast(`Paragraf diluruskan di X = ${cmX} cm (sejajar paragraf terdekat)!`, 'success');
}

function highlightActiveThumb() {
  els.thumbList.querySelectorAll('.ed-thumb-item').forEach((el) => {
    el.classList.toggle('active', Number(el.dataset.idx) === state.currentPageIdx);
  });
}

// ==================== ANNOTATION OVERLAY RENDERER ====================
function renderAnnotations() {
  els.overlayLayer.innerHTML = '';
  els.vectorLayer.innerHTML = '';
  if (!state.pages[state.currentPageIdx]) return;
  const pageId = state.pages[state.currentPageIdx].id;
  const list = state.annotations.filter((a) => a.pageId === pageId);

  // PASS 1: Render pinned original-text erasers underneath ALL text boxes (z-index: 1, pointer-events: none)
  // Moving an edited text box keeps the original PDF text cleanly erased without carrying an opaque white sticker!
  for (const ann of list) {
    if (ann.type !== 'text' || !ann.origBox) continue;
    const ob = ann.origBox;
    if (!ob.bgColor || ob.bgColor === 'transparent') continue;
    const er = document.createElement('div');
    er.className = 'ed-orig-eraser';
    er.style.left = `${clamp01(ob.x) * 100}%`;
    er.style.top = `${clamp01(ob.y) * 100}%`;
    er.style.width = `${Math.max(0.005, ob.w) * 100}%`;
    er.style.height = `${Math.max(0.005, ob.h) * 100}%`;
    er.style.backgroundColor = ob.bgColor;
    if (ob.rotate) {
      er.style.transformOrigin = 'center center';
      er.style.transform = `rotate(${ob.rotate}deg)`;
    }
    els.overlayLayer.appendChild(er);
  }

  for (const ann of list) {
    if (ann.type === 'draw' && Array.isArray(ann.points) && ann.points.length >= 2) {
      const poly = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      poly.setAttribute(
        'points',
        ann.points.map((p) => `${(p.x * 1000).toFixed(1)},${(p.y * 1000).toFixed(1)}`).join(' ')
      );
      poly.setAttribute('fill', 'none');
      poly.setAttribute('stroke', ann.color || '#1e293b');
      poly.setAttribute('stroke-width', String(Math.max(1.5, (ann.lineWidth || 2.2) * 1.4)));
      poly.setAttribute('stroke-linecap', 'round');
      poly.setAttribute('stroke-linejoin', 'round');
      els.vectorLayer.appendChild(poly);

      // Transparent selectable bounding box for freehand stroke
      const xs = ann.points.map((p) => p.x);
      const ys = ann.points.map((p) => p.y);
      const bx = Math.min(...xs);
      const by = Math.min(...ys);
      const bw = Math.max(0.02, Math.max(...xs) - bx);
      const bh = Math.max(0.02, Math.max(...ys) - by);
      const hit = document.createElement('div');
      hit.className = `ed-ann ${state.selectedId === ann.id ? 'selected' : ''}`;
      hit.dataset.annId = ann.id;
      hit.style.left = `${bx * 100}%`;
      hit.style.top = `${by * 100}%`;
      hit.style.width = `${bw * 100}%`;
      hit.style.height = `${bh * 100}%`;
      hit.addEventListener('mousedown', (e) => onAnnMouseDown(e, ann, hit));
      if (state.selectedId === ann.id) attachSelectionChrome(hit, ann);
      els.overlayLayer.appendChild(hit);
      continue;
    }

    if (ann.type === 'line') {
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
      line.setAttribute('x1', String(ann.x1 * 1000));
      line.setAttribute('y1', String(ann.y1 * 1000));
      line.setAttribute('x2', String(ann.x2 * 1000));
      line.setAttribute('y2', String(ann.y2 * 1000));
      line.setAttribute('stroke', ann.color || '#dc2626');
      line.setAttribute('stroke-width', String(Math.max(1.5, (ann.lineWidth || 2.5) * 1.4)));
      line.setAttribute('stroke-linecap', 'round');
      els.vectorLayer.appendChild(line);

      const bx = Math.min(ann.x1, ann.x2);
      const by = Math.min(ann.y1, ann.y2);
      const bw = Math.max(0.02, Math.abs(ann.x2 - ann.x1));
      const bh = Math.max(0.02, Math.abs(ann.y2 - ann.y1));
      const hit = document.createElement('div');
      hit.className = `ed-ann ${state.selectedId === ann.id ? 'selected' : ''}`;
      hit.dataset.annId = ann.id;
      hit.style.left = `${bx * 100}%`;
      hit.style.top = `${by * 100}%`;
      hit.style.width = `${bw * 100}%`;
      hit.style.height = `${bh * 100}%`;
      hit.addEventListener('mousedown', (e) => onAnnMouseDown(e, ann, hit));
      if (state.selectedId === ann.id) attachSelectionChrome(hit, ann);
      els.overlayLayer.appendChild(hit);
      continue;
    }

    const el = document.createElement('div');
    el.className = `ed-ann ${state.selectedId === ann.id ? 'selected' : ''}`;
    el.style.left = `${ann.x * 100}%`;
    el.style.top = `${ann.y * 100}%`;

    if (ann.type === 'whiteout') {
      el.classList.add('ed-ann-whiteout');
      el.style.width = `${ann.w * 100}%`;
      el.style.height = `${ann.h * 100}%`;
      el.style.backgroundColor = ann.color || '#ffffff';
    } else if (ann.type === 'highlight') {
      el.classList.add('ed-ann-highlight');
      el.style.width = `${ann.w * 100}%`;
      el.style.height = `${ann.h * 100}%`;
      el.style.backgroundColor = ann.color || '#fde047';
      el.style.opacity = String(ann.opacity ?? 0.36);
    } else if (ann.type === 'rect') {
      el.style.width = `${ann.w * 100}%`;
      el.style.height = `${ann.h * 100}%`;
      el.style.border = `${ann.lineWidth || 2}px solid ${ann.color || '#4f46e5'}`;
      if (ann.fillColor && ann.fillColor !== 'transparent') {
        el.style.backgroundColor = ann.fillColor;
      }
    } else if (ann.type === 'image' || ann.type === 'signature') {
      el.classList.add('ed-ann-img');
      el.style.width = `${ann.w * 100}%`;
      el.style.height = `${ann.h * 100}%`;
      const img = document.createElement('img');
      img.src = ann.dataUrl;
      img.alt = ann.type;
      el.appendChild(img);
    } else if (ann.type === 'text') {
      if (state.editingAnnId === ann.id) {
        continue; // Rendered by the rock-solid floating textarea editor instead
      }
      el.classList.add('ed-ann-text');
      if (ann.origin === 'ocr-converted') el.classList.add('is-converted');
      if (ann.isParagraph) el.classList.add('is-paragraph');
      if (ann.inTable) el.classList.add('in-table');
      const pxSize = Math.max(7, (ann.fontSizeRatio || 0.017) * state.pageHeightPx);
      el.style.fontFamily = getFontCss(ann.fontFamily);
      el.style.fontSize = `${pxSize}px`;
      el.style.color = ann.color || '#141414';
      el.style.fontWeight = ann.bold ? '700' : '400';
      el.style.fontStyle = ann.italic ? 'italic' : 'normal';
      el.style.textAlign = ann.align || 'left';
      el.style.transformOrigin = 'center center';
      el.style.transform = ann.rotate ? `rotate(${ann.rotate}deg)` : '';
      if (ann.lineHeightRatio && ann.lineHeightRatio > 0) {
        el.style.lineHeight = `${ann.lineHeightRatio * state.pageHeightPx}px`;
      } else if (ann.inTable) {
        el.style.lineHeight = '1.16';
      } else if (ann.isParagraph) {
        el.style.lineHeight = '1.38';
      }
      if (ann.bgColor && ann.bgColor !== 'transparent') {
        el.style.backgroundColor = ann.bgColor;
      }
      if (ann.bgW) {
        if (ann.inTable || ann.isParagraph) {
          // Fixed column/cell width enables real word-wrap & keeps table borders 100% clean!
          el.style.width = `${ann.bgW * state.pageWidthPx}px`;
        } else {
          el.style.minWidth = `${ann.bgW * state.pageWidthPx}px`;
        }
      }
      if (ann.bgH) {
        if (ann.inTable) {
          el.style.height = `${ann.bgH * state.pageHeightPx}px`;
        } else {
          el.style.minHeight = `${ann.bgH * state.pageHeightPx}px`;
        }
      }
      el.textContent = ann.text || 'Teks baru';
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        openFloatingTextEditor(ann, { isNew: false });
      });
      el.addEventListener('click', (e) => {
        if (el.dataset.justDragged === '1') {
          delete el.dataset.justDragged;
          return;
        }
        if (state.activeTool === 'edit-text') {
          e.stopPropagation();
          openFloatingTextEditor(ann, { isNew: false });
        }
      });
    }

    el.dataset.annId = ann.id;
    el.addEventListener('mousedown', (e) => onAnnMouseDown(e, ann, el));

    if (state.selectedId === ann.id) {
      attachSelectionChrome(el, ann);
    }

    els.overlayLayer.appendChild(el);
  }

  // Keep active floating text editor mounted on top if currently editing
  if (state.editingAnnId) {
    const activeAnn = list.find((a) => a.id === state.editingAnnId);
    if (activeAnn) mountFloatingTextEditorDom(activeAnn);
  }
  renderRulers();
}

function attachSelectionChrome(el, ann) {
  // Quick action bar on top of selected element
  const actions = document.createElement('div');
  actions.className = 'ed-sel-actions';
  actions.addEventListener('mousedown', (e) => e.stopPropagation());

  if (ann.type === 'text') {
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.textContent = '✎ Edit';
    editBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openFloatingTextEditor(ann, { isNew: false });
    });
    actions.appendChild(editBtn);

    const alignParBtn = document.createElement('button');
    alignParBtn.type = 'button';
    alignParBtn.textContent = '⫯ Luruskan';
    alignParBtn.title = 'Luruskan tepi kiri kotak teks ini dengan paragraf terdekat di atas/bawahnya';
    alignParBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      alignAnnotationToNearestParagraph(ann);
    });
    actions.appendChild(alignParBtn);

    if (
      ann.origBox &&
      Math.hypot(ann.x - ann.origBox.x, ann.y - ann.origBox.y) > 0.004
    ) {
      const resetPosBtn = document.createElement('button');
      resetPosBtn.type = 'button';
      resetPosBtn.textContent = '↺ Posisi Asli';
      resetPosBtn.title = 'Kembalikan kotak teks tepat ke posisi tulisan aslinya di PDF';
      resetPosBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ann.x = ann.origBox.x;
        ann.y = ann.origBox.y;
        ann.bgW = ann.origBox.w;
        if (ann.inTable) {
          ann.cellX = ann.origBox.x;
          ann.cellY = ann.origBox.y;
        }
        pushHistory();
        renderAnnotations();
        renderRulers(ann);
        showToast('Kotak teks dikembalikan ke posisi aslinya di PDF.', 'success');
      });
      actions.appendChild(resetPosBtn);
    }
  }

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'sel-del';
  delBtn.textContent = '🗑';
  delBtn.title = 'Hapus elemen';
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    state.annotations = state.annotations.filter((a) => a.id !== ann.id);
    if (state.selectedId === ann.id) state.selectedId = null;
    pushHistory();
    renderAnnotations();
    syncUiState();
  });
  actions.appendChild(delBtn);
  el.appendChild(actions);

  // 4-corner resize handles for boxed elements
  if (['whiteout', 'highlight', 'rect', 'image', 'signature'].includes(ann.type)) {
    for (const corner of ['nw', 'ne', 'sw', 'se']) {
      const handle = document.createElement('div');
      handle.className = `ed-resize-handle h-${corner}`;
      handle.addEventListener('mousedown', (e) => startResizeAnn(e, ann, el, corner));
      el.appendChild(handle);
    }
  }

  // Interactive visual rotation handle + left/right width handles for text paragraphs!
  if (ann.type === 'text') {
    for (const side of ['w', 'e']) {
      const h = document.createElement('div');
      h.className = `ed-resize-handle h-${side}`;
      h.title = 'Tarik untuk mengubah lebar kolom paragraf (luruskan tepi kiri/kanan)';
      h.addEventListener('mousedown', (e) => startResizeTextWidth(e, ann, el, side));
      el.appendChild(h);
    }

    const rotHandle = document.createElement('div');
    rotHandle.className = 'ed-rotate-handle';
    rotHandle.textContent = '↻';
    rotHandle.title = 'Tarik untuk putar / miringkan tulisan (tahan Shift untuk kelipatan 15°)';
    rotHandle.addEventListener('mousedown', (e) => startRotateAnn(e, ann, el));
    el.appendChild(rotHandle);
  }
}

function startResizeTextWidth(e, ann, el, side = 'e') {
  e.preventDefault();
  e.stopPropagation();
  const startX = e.clientX;
  const origX = ann.x;
  const origW = ann.bgW || el.offsetWidth / Math.max(1, state.pageWidthPx);
  const { vTargets } = collectPageSnapTargets(ann.id);
  const tolX = 7 / Math.max(200, state.pageWidthPx);
  let resized = false;

  const onMove = (ev) => {
    const rect = els.overlayLayer.getBoundingClientRect();
    const dx = (ev.clientX - startX) / Math.max(1, rect.width);
    resized = true;

    let nx = origX;
    let nw = origW;
    const vGuides = [];
    let snapLabel = '';

    if (side === 'e') {
      let rightEdge = Math.max(origX + 0.05, Math.min(0.98, origX + origW + dx));
      if (!ev.altKey) {
        for (const t of vTargets) {
          if (Math.abs(rightEdge - t.x) <= tolX) {
            rightEdge = t.x;
            vGuides.push(t.x);
            snapLabel = t.label;
            break;
          }
        }
      }
      nw = Math.max(0.05, rightEdge - origX);
    } else {
      const rightEdge = origX + origW;
      let leftEdge = Math.max(0.015, Math.min(rightEdge - 0.05, origX + dx));
      if (!ev.altKey) {
        for (const t of vTargets) {
          if (Math.abs(leftEdge - t.x) <= tolX) {
            leftEdge = t.x;
            vGuides.push(t.x);
            snapLabel = t.label;
            break;
          }
        }
      }
      nx = leftEdge;
      nw = Math.max(0.05, rightEdge - leftEdge);
    }

    ann.x = nx;
    ann.bgW = nw;
    ann.isParagraph = true;
    el.classList.add('is-paragraph');
    el.style.left = `${nx * 100}%`;
    el.style.width = `${nw * state.pageWidthPx}px`;

    const cmL = (nx * state.pageWidthCm).toFixed(1);
    const cmW = (nw * state.pageWidthCm).toFixed(1);
    showSnapGuides({
      vGuides,
      pillText: `X: ${cmL} cm · L: ${cmW} cm${snapLabel ? ` · ${snapLabel}` : ''}`,
      pillX: nx + nw / 2,
      pillY: ann.y,
    });
    renderRulers(ann);
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    clearSnapGuides();
    if (resized) {
      pushHistory();
      renderAnnotations();
    }
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startRotateAnn(e, ann, el) {
  e.preventDefault();
  e.stopPropagation();
  const rect = el.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const startPointerAngle = Math.atan2(e.clientY - cy, e.clientX - cx);
  const startAnnDeg = Number(ann.rotate) || 0;

  let badge = el.querySelector('.ed-rotate-badge');
  if (!badge) {
    badge = document.createElement('div');
    badge.className = 'ed-rotate-badge';
    el.appendChild(badge);
  }
  badge.textContent = `${startAnnDeg.toFixed(1)}°`;

  const onMove = (ev) => {
    const curAngle = Math.atan2(ev.clientY - cy, ev.clientX - cx);
    let deg = startAnnDeg + ((curAngle - startPointerAngle) * 180) / Math.PI;
    // Normalize into [-180, 180]
    while (deg > 180) deg -= 360;
    while (deg < -180) deg += 360;
    if (ev.shiftKey) {
      deg = Math.round(deg / 15) * 15;
    } else {
      deg = Math.round(deg * 2) / 2; // 0.5° precision!
    }
    ann.rotate = deg;
    el.style.transformOrigin = 'center center';
    el.style.transform = deg ? `rotate(${deg}deg)` : '';
    badge.textContent = `${deg.toFixed(1)}°`;
    if (els.textRotateInput) els.textRotateInput.value = String(deg);
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    badge.remove();
    pushHistory();
    renderAnnotations();
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

let activeFloatCleanup = null;

function commitActiveTextEditor() {
  if (typeof activeFloatCleanup === 'function') {
    activeFloatCleanup(true);
  }
}

function createAndEditNewText(nx, ny) {
  const pageId = state.pages[state.currentPageIdx]?.id;
  if (!pageId) return;
  const ann = {
    id: genId(),
    pageId,
    type: 'text',
    x: nx,
    y: ny,
    text: '',
    fontFamily: state.fontFamily || 'helvetica',
    fontSizeRatio: Math.max(0.01, (state.fontSize * state.zoom) / Math.max(100, state.pageHeightPx)),
    color: state.color,
    bold: state.bold,
    italic: state.italic,
    bgColor: state.textBgWhite ? '#ffffff' : 'transparent',
  };
  state.annotations.push(ann);
  state.selectedId = ann.id;
  openFloatingTextEditor(ann, { isNew: true });
}

function openFloatingTextEditor(ann, { isNew = false } = {}) {
  commitActiveTextEditor();
  state.editingAnnId = ann.id;
  state.selectedId = ann.id;
  syncToolbarFromAnnotation(ann);
  if (ann.fontFamily) ensureGoogleFontLoaded(ann.fontFamily).catch(() => {});
  renderAnnotations();
  syncUiState();

  // Focus reliably AFTER any pending mouseup/click event completes so browser NEVER steals focus!
  setTimeout(() => {
    const ta = els.overlayLayer.querySelector('.ed-float-textarea');
    if (ta) {
      ta.focus();
      if (isNew && ta.value) ta.select();
      else ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }, 15);
}

function mountFloatingTextEditorDom(ann) {
  const wrap = document.createElement('div');
  wrap.className = 'ed-float-editor';
  wrap.style.left = `${Math.min(78, ann.x * 100)}%`;
  wrap.style.top = `${Math.max(0, ann.y * 100 - 4)}%`;
  if (ann.bgW) wrap.style.width = `${Math.max(180, ann.bgW * state.pageWidthPx + 24)}px`;

  // Block all pointer events from bubbling to canvas/pdfTextLayer
  ['mousedown', 'mouseup', 'click'].forEach((evName) => {
    wrap.addEventListener(evName, (e) => e.stopPropagation());
  });

  const bar = document.createElement('div');
  bar.className = 'ed-float-bar';
  bar.title = 'Tahan & geser bar ini untuk memindahkan kotak teks';

  const dragGrip = document.createElement('span');
  dragGrip.className = 'ed-float-drag-grip';
  dragGrip.textContent = '✥';
  dragGrip.title = 'Tahan & geser untuk memindahkan posisi kotak teks (lurus otomatis dengan paragraf lain)';

  const okBtn = document.createElement('button');
  okBtn.type = 'button';
  okBtn.className = 'ed-float-ok';
  okBtn.textContent = '✓ Selesai';

  const fontSel = document.createElement('select');
  fontSel.title = 'Pilih jenis font (Google Fonts & Standar PDF)';
  if (els.fontFamilySelect) {
    fontSel.innerHTML = els.fontFamilySelect.innerHTML;
  } else {
    fontSel.innerHTML =
      `<option value="helvetica">Helvetica</option>` +
      `<option value="times">Times New Roman</option>` +
      `<option value="courier">Courier New</option>`;
  }
  fontSel.value = ann.fontFamily || 'helvetica';

  const smallerBtn = document.createElement('button');
  smallerBtn.type = 'button';
  smallerBtn.textContent = 'A−';
  smallerBtn.title = 'Perkecil huruf';

  const biggerBtn = document.createElement('button');
  biggerBtn.type = 'button';
  biggerBtn.textContent = 'A+';
  biggerBtn.title = 'Perbesar huruf';

  const boldBtn = document.createElement('button');
  boldBtn.type = 'button';
  boldBtn.textContent = 'B';
  boldBtn.title = 'Tebal (Bold)';

  const alignBtn = document.createElement('button');
  alignBtn.type = 'button';
  const alignLabel = (al) =>
    al === 'justify' ? '☰ Justify' : al === 'center' ? '⬌ Tengah' : al === 'right' ? '⇥ Kanan' : '⇤ Kiri';
  alignBtn.textContent = alignLabel(ann.align || 'left');
  alignBtn.title = 'Ubah perataan teks (Kiri / Justify / Tengah / Kanan)';

  const rotLeftBtn = document.createElement('button');
  rotLeftBtn.type = 'button';
  rotLeftBtn.textContent = '↺';
  rotLeftBtn.title = 'Miringkan ke kiri (-1°, tahan Shift -5°)';

  const rotValBtn = document.createElement('button');
  rotValBtn.type = 'button';
  const fmtDeg = (d) => `${Number((Number(d) || 0).toFixed(1))}°`;
  rotValBtn.textContent = fmtDeg(ann.rotate);
  rotValBtn.title = 'Klik untuk meluruskan kembali ke 0°';

  const rotRightBtn = document.createElement('button');
  rotRightBtn.type = 'button';
  rotRightBtn.textContent = '↻';
  rotRightBtn.title = 'Miringkan ke kanan (+1°, tahan Shift +5°)';

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'ed-float-del';
  delBtn.textContent = '🗑';
  delBtn.title = 'Hapus teks';

  bar.append(dragGrip, okBtn, fontSel, smallerBtn, biggerBtn, boldBtn, alignBtn, rotLeftBtn, rotValBtn, rotRightBtn, delBtn);

  // Make the floating editor bar draggable (mouse + touch) with Smart Magnetic Snap & cm ruler highlight!
  const startFloatDrag = (startEvt) => {
    // Do not hijack clicks on buttons or select dropdown inside the bar
    if (startEvt.target && startEvt.target.closest('button, select, input')) return;
    startEvt.preventDefault();
    startEvt.stopPropagation();

    const pt0 = startEvt.touches ? startEvt.touches[0] : startEvt;
    const startX = pt0.clientX;
    const startY = pt0.clientY;
    const origX = ann.x;
    const origY = ann.y;
    const boxW = ann.bgW || wrap.offsetWidth / Math.max(1, state.pageWidthPx);
    const boxH = ann.bgH || wrap.offsetHeight / Math.max(1, state.pageHeightPx);
    const { vTargets, hTargets } = collectPageSnapTargets(ann.id);
    const tolX = 7 / Math.max(200, state.pageWidthPx);
    const tolY = 6 / Math.max(200, state.pageHeightPx);

    const onMove = (ev) => {
      const pt = ev.touches ? ev.touches[0] : ev;
      const rect = els.overlayLayer.getBoundingClientRect();
      const dx = (pt.clientX - startX) / Math.max(1, rect.width);
      const dy = (pt.clientY - startY) / Math.max(1, rect.height);

      const maxX = Math.max(0, 1 - Math.min(0.95, boxW));
      const maxY = Math.max(0, 1 - Math.min(0.95, boxH));
      let nx = Math.max(0, Math.min(maxX, origX + dx));
      let ny = Math.max(0, Math.min(maxY, origY + dy));

      const vGuides = [];
      const hGuides = [];
      let snapNote = '';
      if (!ev.altKey) {
        let bestDx = tolX + 1;
        let snapX = nx;
        let snapV = null;
        for (const t of vTargets) {
          const dLeft = Math.abs(nx - t.x);
          if (dLeft <= tolX && dLeft < bestDx) { bestDx = dLeft; snapX = t.x; snapV = t.x; snapNote = t.label; }
          const dRight = Math.abs(nx + boxW - t.x);
          if (dRight <= tolX && dRight < bestDx) { bestDx = dRight; snapX = t.x - boxW; snapV = t.x; snapNote = t.label; }
          const dMid = Math.abs(nx + boxW / 2 - t.x);
          if (dMid <= tolX && dMid < bestDx) { bestDx = dMid; snapX = t.x - boxW / 2; snapV = t.x; snapNote = t.label; }
        }
        if (snapV !== null) {
          nx = Math.max(0, Math.min(maxX, snapX));
          vGuides.push(snapV);
        }
        let bestDy = tolY + 1;
        let snapY = ny;
        let snapH = null;
        for (const t of hTargets) {
          const dTop = Math.abs(ny - t.y);
          if (dTop <= tolY && dTop < bestDy) { bestDy = dTop; snapY = t.y; snapH = t.y; }
        }
        if (snapH !== null) {
          ny = Math.max(0, Math.min(maxY, snapY));
          hGuides.push(snapH);
        }
      }

      ann.x = nx;
      ann.y = ny;
      if (ann.inTable) {
        ann.cellX = nx;
        ann.cellY = ny;
      }
      wrap.style.left = `${Math.min(78, ann.x * 100)}%`;
      wrap.style.top = `${Math.max(0, ann.y * 100 - 4)}%`;

      const cmX = (ann.x * state.pageWidthCm).toFixed(1);
      const cmY = (ann.y * state.pageHeightCm).toFixed(1);
      showSnapGuides({
        vGuides,
        hGuides,
        pillText: `X: ${cmX} cm · Y: ${cmY} cm${snapNote ? ` · ${snapNote}` : ''}`,
        pillX: ann.x + boxW / 2,
        pillY: ann.y,
      });
      renderRulers(ann);
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onUp);
      clearSnapGuides();
      scheduleAutosave(400);
      ta.focus();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('touchmove', onMove, { passive: false });
    window.addEventListener('touchend', onUp);
  };
  bar.addEventListener('mousedown', startFloatDrag);
  bar.addEventListener('touchstart', startFloatDrag, { passive: false });

  const ta = document.createElement('textarea');
  ta.className = 'ed-float-textarea';
  ta.placeholder = 'Ketik teks di sini...';
  ta.value = ann.text || '';
  const pxSize = Math.max(10, (ann.fontSizeRatio || 0.017) * state.pageHeightPx);
  ta.style.fontFamily = getFontCss(ann.fontFamily);
  ta.style.fontSize = `${pxSize}px`;
  ta.style.color = ann.color || '#141414';
  ta.style.fontWeight = ann.bold ? '700' : '400';
  ta.style.fontStyle = ann.italic ? 'italic' : 'normal';
  ta.style.textAlign = ann.align || 'left';
  if (ann.rotate) {
    ta.style.transformOrigin = 'center center';
    ta.style.transform = `rotate(${ann.rotate}deg)`;
  }
  if (ann.lineHeightRatio && ann.lineHeightRatio > 0) {
    ta.style.lineHeight = `${ann.lineHeightRatio * state.pageHeightPx}px`;
  } else if (ann.isParagraph) {
    ta.style.lineHeight = '1.38';
  }
  if (ann.bgColor && ann.bgColor !== 'transparent') {
    ta.style.backgroundColor = ann.bgColor;
  } else if (ann.origBox && ann.origBox.bgColor && ann.origBox.bgColor !== 'transparent') {
    ta.style.backgroundColor = ann.origBox.bgColor;
  }
  const estWrapRows =
    ann.isParagraph && ann.bgH
      ? Math.max(2, Math.ceil((ann.bgH * state.pageHeightPx) / Math.max(14, pxSize * 1.32)))
      : Math.max(1, (ann.text || '').split('\n').length);
  ta.rows = Math.min(18, estWrapRows);
  if (ann.isParagraph && ann.bgH) {
    ta.style.minHeight = `${Math.max(44, ann.bgH * state.pageHeightPx + 10)}px`;
  }

  const finalize = (saveChanges) => {
    activeFloatCleanup = null;
    state.editingAnnId = null;
    if (!saveChanges) {
      state.annotations = state.annotations.filter((a) => a.id !== ann.id);
      if (state.selectedId === ann.id) state.selectedId = null;
    } else {
      const val = ta.value.trimEnd();
      if (!val) {
        state.annotations = state.annotations.filter((a) => a.id !== ann.id);
        if (state.selectedId === ann.id) state.selectedId = null;
      } else {
        ann.text = val;
        // Automatically tidy & fit edited text neatly inside the visible PDF paper / table cell!
        fitAnnotationToPageBounds(ann);
      }
    }
    pushHistory();
    renderAnnotations();
    syncUiState();
  };

  activeFloatCleanup = finalize;

  okBtn.addEventListener('click', () => finalize(true));
  delBtn.addEventListener('click', () => finalize(false));
  fontSel.addEventListener('change', async () => {
    let chosen = fontSel.value;
    if (chosen === '__custom__') {
      const custom = await promptCustomGoogleFont();
      if (!custom) {
        fontSel.value = ann.fontFamily || 'helvetica';
        ta.focus();
        return;
      }
      chosen = custom;
      fontSel.innerHTML = els.fontFamilySelect.innerHTML;
      fontSel.value = chosen;
    } else {
      await ensureGoogleFontLoaded(chosen);
    }
    ann.fontFamily = chosen;
    state.fontFamily = chosen;
    if (els.fontFamilySelect) els.fontFamilySelect.value = chosen;
    ta.style.fontFamily = getFontCss(ann.fontFamily);
    ta.focus();
  });
  smallerBtn.addEventListener('click', () => {
    ann.fontSizeRatio = Math.max(0.008, (ann.fontSizeRatio || 0.017) * 0.96);
    ta.style.fontSize = `${Math.max(10, ann.fontSizeRatio * state.pageHeightPx)}px`;
    ta.focus();
  });
  biggerBtn.addEventListener('click', () => {
    ann.fontSizeRatio = Math.min(0.1, (ann.fontSizeRatio || 0.017) * 1.04);
    ta.style.fontSize = `${Math.max(10, ann.fontSizeRatio * state.pageHeightPx)}px`;
    ta.focus();
  });
  boldBtn.addEventListener('click', () => {
    ann.bold = !ann.bold;
    ta.style.fontWeight = ann.bold ? '700' : '400';
    ta.focus();
  });
  alignBtn.addEventListener('click', () => {
    const order = ['left', 'justify', 'center', 'right'];
    const next = order[(order.indexOf(ann.align || 'left') + 1) % order.length];
    ann.align = next;
    ta.style.textAlign = next;
    alignBtn.textContent = alignLabel(next);
    ta.focus();
  });
  const setFloatRotate = (deg) => {
    const clamped = Math.max(-180, Math.min(180, Math.round(deg * 2) / 2));
    ann.rotate = clamped;
    rotValBtn.textContent = fmtDeg(clamped);
    ta.style.transformOrigin = 'center center';
    ta.style.transform = clamped ? `rotate(${clamped}deg)` : '';
    if (els.textRotateInput) els.textRotateInput.value = String(clamped);
    ta.focus();
  };
  rotLeftBtn.addEventListener('click', (ev) => setFloatRotate((Number(ann.rotate) || 0) - (ev.shiftKey ? 5 : 1)));
  rotRightBtn.addEventListener('click', (ev) => setFloatRotate((Number(ann.rotate) || 0) + (ev.shiftKey ? 5 : 1)));
  rotValBtn.addEventListener('click', () => setFloatRotate(0));

  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
      e.preventDefault();
      finalize(true);
    }
  });

  wrap.append(bar, ta);
  els.overlayLayer.appendChild(wrap);
}

function selectAnnotationInPlace(ann, el) {
  if (state.selectedId === ann.id) return;
  state.selectedId = ann.id;
  syncStyleControlsFromSelection(ann);
  if (ann.type === 'text') syncToolbarFromAnnotation(ann);

  // Update selection class & chrome IN-PLACE without destroying DOM (preserves dblclick!)
  els.overlayLayer.querySelectorAll('.ed-ann.selected').forEach((node) => {
    node.classList.remove('selected');
    node.querySelectorAll('.ed-resize-handle, .ed-rotate-handle, .ed-rotate-badge, .ed-sel-actions').forEach((c) => c.remove());
  });
  el.classList.add('selected');
  attachSelectionChrome(el, ann);
  syncUiState();
  renderRulers(ann);
}

function onAnnMouseDown(e, ann, el) {
  // Allow dragging ALL boxes (text, rect, whiteout, highlight, signature, image) in Select, Edit-Text, and Text modes!
  const canDragHere =
    state.activeTool === 'select' ||
    state.activeTool === 'text' ||
    state.activeTool === 'edit-text';
  if (!canDragHere) return;
  if (e.button !== undefined && e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();

  if (state.editingAnnId && state.editingAnnId !== ann.id) {
    commitActiveTextEditor();
  }

  selectAnnotationInPlace(ann, el);

  const startX = e.clientX;
  const startY = e.clientY;
  const orig = JSON.parse(JSON.stringify(ann));
  const boxW = ann.w || ann.bgW || (el.offsetWidth / Math.max(1, els.overlayLayer.clientWidth));
  const boxH = ann.h || ann.bgH || (el.offsetHeight / Math.max(1, els.overlayLayer.clientHeight));
  const { vTargets, hTargets } = collectPageSnapTargets(ann.id);
  const tolX = 7 / Math.max(200, state.pageWidthPx);
  const tolY = 6 / Math.max(200, state.pageHeightPx);
  let moved = false;

  const onMove = (ev) => {
    const rect = els.overlayLayer.getBoundingClientRect();
    const dx = (ev.clientX - startX) / Math.max(1, rect.width);
    const dy = (ev.clientY - startY) / Math.max(1, rect.height);
    if (!moved && Math.hypot(ev.clientX - startX, ev.clientY - startY) < 5) return;
    moved = true;

    if (ann.type === 'draw') {
      const xs = orig.points.map((p) => p.x);
      const ys = orig.points.map((p) => p.y);
      const cdx = Math.max(-Math.min(...xs), Math.min(1 - Math.max(...xs), dx));
      const cdy = Math.max(-Math.min(...ys), Math.min(1 - Math.max(...ys), dy));
      ann.points = orig.points.map((p) => ({ x: clamp01(p.x + cdx), y: clamp01(p.y + cdy) }));
      renderAnnotations();
    } else if (ann.type === 'line') {
      const minX = Math.min(orig.x1, orig.x2);
      const maxX = Math.max(orig.x1, orig.x2);
      const minY = Math.min(orig.y1, orig.y2);
      const maxY = Math.max(orig.y1, orig.y2);
      const cdx = Math.max(-minX, Math.min(1 - maxX, dx));
      const cdy = Math.max(-minY, Math.min(1 - maxY, dy));
      ann.x1 = clamp01(orig.x1 + cdx);
      ann.y1 = clamp01(orig.y1 + cdy);
      ann.x2 = clamp01(orig.x2 + cdx);
      ann.y2 = clamp01(orig.y2 + cdy);
      renderAnnotations();
    } else {
      const maxX = Math.max(0, 1 - Math.min(0.98, boxW));
      const maxY = Math.max(0, 1 - Math.min(0.98, boxH));
      let nx = Math.max(0, Math.min(maxX, orig.x + dx));
      let ny = Math.max(0, Math.min(maxY, orig.y + dy));

      // Smart Magnetic Snap Alignment to neighboring paragraphs & page center (hold Alt to disable snap)
      const vGuides = [];
      const hGuides = [];
      let snapNote = '';

      if (!ev.altKey) {
        let bestDx = tolX + 1;
        let snapX = nx;
        let snapVGuide = null;
        let vLbl = '';
        for (const t of vTargets) {
          // Snap left edge
          const dLeft = Math.abs(nx - t.x);
          if (dLeft <= tolX && dLeft < bestDx) {
            bestDx = dLeft; snapX = t.x; snapVGuide = t.x; vLbl = t.label;
          }
          // Snap right edge
          const dRight = Math.abs(nx + boxW - t.x);
          if (dRight <= tolX && dRight < bestDx) {
            bestDx = dRight; snapX = t.x - boxW; snapVGuide = t.x; vLbl = t.label;
          }
          // Snap horizontal center
          const dMid = Math.abs(nx + boxW / 2 - t.x);
          if (dMid <= tolX && dMid < bestDx) {
            bestDx = dMid; snapX = t.x - boxW / 2; snapVGuide = t.x; vLbl = t.label;
          }
        }
        if (snapVGuide !== null) {
          nx = Math.max(0, Math.min(maxX, snapX));
          vGuides.push(snapVGuide);
          snapNote = vLbl;
        }

        let bestDy = tolY + 1;
        let snapY = ny;
        let snapHGuide = null;
        for (const t of hTargets) {
          const dTop = Math.abs(ny - t.y);
          if (dTop <= tolY && dTop < bestDy) {
            bestDy = dTop; snapY = t.y; snapHGuide = t.y;
          }
        }
        if (snapHGuide !== null) {
          ny = Math.max(0, Math.min(maxY, snapY));
          hGuides.push(snapHGuide);
        }
      }

      ann.x = nx;
      ann.y = ny;
      if (ann.inTable) {
        ann.cellX = nx;
        ann.cellY = ny;
      }
      // Smooth 60fps in-place DOM move without wiping innerHTML
      el.style.left = `${ann.x * 100}%`;
      el.style.top = `${ann.y * 100}%`;

      const cmX = (ann.x * state.pageWidthCm).toFixed(1);
      const cmY = (ann.y * state.pageHeightCm).toFixed(1);
      showSnapGuides({
        vGuides,
        hGuides,
        pillText: `X: ${cmX} cm · Y: ${cmY} cm${snapNote ? ` · ${snapNote}` : ''}`,
        pillX: ann.x + boxW / 2,
        pillY: ann.y,
      });
      renderRulers(ann);
    }
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    clearSnapGuides();
    if (moved) {
      el.dataset.justDragged = '1';
      pushHistory();
      renderAnnotations();
    }
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function startResizeAnn(e, ann, el, corner = 'se') {
  e.stopPropagation();
  e.preventDefault();
  const startX = e.clientX;
  const startY = e.clientY;
  const origX = ann.x;
  const origY = ann.y;
  const origW = ann.w;
  const origH = ann.h;
  const minW = 0.025;
  const minH = 0.015;
  let resized = false;

  const onMove = (ev) => {
    const rect = els.overlayLayer.getBoundingClientRect();
    const dx = (ev.clientX - startX) / Math.max(1, rect.width);
    const dy = (ev.clientY - startY) / Math.max(1, rect.height);
    resized = true;

    let nx = origX;
    let ny = origY;
    let nw = origW;
    let nh = origH;

    if (corner.includes('e')) {
      nw = Math.max(minW, Math.min(1 - origX, origW + dx));
    }
    if (corner.includes('s')) {
      nh = Math.max(minH, Math.min(1 - origY, origH + dy));
    }
    if (corner.includes('w')) {
      const rightEdge = origX + origW;
      nx = Math.max(0, Math.min(rightEdge - minW, origX + dx));
      nw = rightEdge - nx;
    }
    if (corner.includes('n')) {
      const bottomEdge = origY + origH;
      ny = Math.max(0, Math.min(bottomEdge - minH, origY + dy));
      nh = bottomEdge - ny;
    }

    // Preserve natural aspect ratio automatically for signatures & images (hold Shift for free stretch)
    if ((ann.type === 'signature' || ann.type === 'image') && !ev.shiftKey && origW > 0 && origH > 0) {
      const ratioHPerW = origH / origW;
      nh = Math.max(minH, Math.min(1 - ny, nw * ratioHPerW));
      if (corner.includes('n')) {
        const bottomEdge = origY + origH;
        ny = Math.max(0, bottomEdge - nh);
        nh = bottomEdge - ny;
      }
      nw = Math.max(minW, Math.min(1 - nx, nh / ratioHPerW));
      if (corner.includes('w')) {
        const rightEdge = origX + origW;
        nx = Math.max(0, rightEdge - nw);
        nw = rightEdge - nx;
      }
    }

    ann.x = nx;
    ann.y = ny;
    ann.w = nw;
    ann.h = nh;

    // Smooth in-place resize without destroying handles!
    el.style.left = `${nx * 100}%`;
    el.style.top = `${ny * 100}%`;
    el.style.width = `${nw * 100}%`;
    el.style.height = `${nh * 100}%`;
  };

  const onUp = () => {
    window.removeEventListener('mousemove', onMove);
    window.removeEventListener('mouseup', onUp);
    if (resized) {
      pushHistory();
      renderAnnotations();
    }
  };

  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
}

function syncStyleControlsFromSelection(ann) {
  if (!ann) return;
  if (ann.color) {
    state.color = ann.color;
    els.colorInput.value = ann.color;
  }
  if (ann.type === 'text') {
    state.fontFamily = ann.fontFamily || 'helvetica';
    if (els.fontFamilySelect) els.fontFamilySelect.value = state.fontFamily;
    state.bold = Boolean(ann.bold);
    state.italic = Boolean(ann.italic);
    state.textBgWhite = Boolean(ann.bgColor && ann.bgColor !== 'transparent');
    els.boldBtn.classList.toggle('active', state.bold);
    els.italicBtn.classList.toggle('active', state.italic);
    els.textBgBtn.classList.toggle('active', state.textBgWhite);
  }
}

// ==================== DRAWING & CREATING ANNOTATIONS ====================
let dragState = null;

els.overlayLayer.addEventListener('mousedown', (e) => {
  if (!state.pdfDoc || !state.pages[state.currentPageIdx]) return;
  const tool = state.activeTool;

  // Panning in Hand mode
  if (tool === 'hand') {
    const sx = e.clientX;
    const sy = e.clientY;
    const sl = els.viewport.scrollLeft;
    const st = els.viewport.scrollTop;
    const onMove = (ev) => {
      els.viewport.scrollLeft = sl - (ev.clientX - sx);
      els.viewport.scrollTop = st - (ev.clientY - sy);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return;
  }

  if (tool === 'select') {
    if (state.editingAnnId) commitActiveTextEditor();
    state.selectedId = null;
    renderAnnotations();
    syncUiState();

    // Drag on empty canvas in Select mode -> draw marquee selection box cleanly!
    const rect0 = els.overlayLayer.getBoundingClientRect();
    const sx = clamp01((e.clientX - rect0.left) / Math.max(1, rect0.width));
    const sy = clamp01((e.clientY - rect0.top) / Math.max(1, rect0.height));
    let marqueeEl = null;
    let mx = sx;
    let my = sy;
    let mw = 0;
    let mh = 0;

    const onMove = (ev) => {
      const r = els.overlayLayer.getBoundingClientRect();
      const cx = clamp01((ev.clientX - r.left) / Math.max(1, r.width));
      const cy = clamp01((ev.clientY - r.top) / Math.max(1, r.height));
      mx = Math.min(sx, cx);
      my = Math.min(sy, cy);
      mw = Math.abs(cx - sx);
      mh = Math.abs(cy - sy);
      if (mw < 0.01 && mh < 0.01) return;
      if (!marqueeEl) {
        marqueeEl = document.createElement('div');
        marqueeEl.className = 'ed-marquee-box';
        els.overlayLayer.appendChild(marqueeEl);
      }
      marqueeEl.style.left = `${mx * 100}%`;
      marqueeEl.style.top = `${my * 100}%`;
      marqueeEl.style.width = `${mw * 100}%`;
      marqueeEl.style.height = `${mh * 100}%`;
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      if (marqueeEl) marqueeEl.remove();
      if (mw >= 0.01 || mh >= 0.01) {
        const pageId = state.pages[state.currentPageIdx]?.id;
        const pageAnns = state.annotations.filter((a) => a.pageId === pageId);
        // Select topmost annotation intersecting the marquee box
        for (let idx = pageAnns.length - 1; idx >= 0; idx -= 1) {
          const a = pageAnns[idx];
          let ax = a.x ?? 0;
          let ay = a.y ?? 0;
          let aw = a.w ?? 0.08;
          let ah = a.h ?? 0.03;
          if (a.type === 'line') {
            ax = Math.min(a.x1, a.x2);
            ay = Math.min(a.y1, a.y2);
            aw = Math.max(0.02, Math.abs(a.x2 - a.x1));
            ah = Math.max(0.02, Math.abs(a.y2 - a.y1));
          } else if (a.type === 'draw' && Array.isArray(a.points) && a.points.length) {
            const xs = a.points.map((p) => p.x);
            const ys = a.points.map((p) => p.y);
            ax = Math.min(...xs);
            ay = Math.min(...ys);
            aw = Math.max(0.02, Math.max(...xs) - ax);
            ah = Math.max(0.02, Math.max(...ys) - ay);
          }
          const overlaps = ax < mx + mw && ax + aw > mx && ay < my + mh && ay + ah > my;
          if (overlaps) {
            state.selectedId = a.id;
            syncStyleControlsFromSelection(a);
            renderAnnotations();
            syncUiState();
            break;
          }
        }
      }
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return;
  }

  const rect = els.overlayLayer.getBoundingClientRect();
  const nx = clamp01((e.clientX - rect.left) / rect.width);
  const ny = clamp01((e.clientY - rect.top) / rect.height);
  const pageId = state.pages[state.currentPageIdx].id;

  // Type Text — rock-solid floating textarea right where clicked (never loses focus on mouseup!)
  if (tool === 'text') {
    if (state.editingAnnId) {
      commitActiveTextEditor();
      return;
    }
    createAndEditNewText(nx, ny);
    return;
  }

  // Drag-to-create shapes, whiteout, highlight, line, freehand draw
  if (['whiteout', 'highlight', 'rect', 'line', 'draw'].includes(tool)) {
    let ann;
    if (tool === 'draw') {
      ann = {
        id: genId(),
        pageId,
        type: 'draw',
        points: [{ x: nx, y: ny }],
        color: state.color,
        lineWidth: Math.max(1.5, Math.round(state.fontSize / 6)),
      };
    } else if (tool === 'line') {
      ann = {
        id: genId(),
        pageId,
        type: 'line',
        x1: nx,
        y1: ny,
        x2: nx,
        y2: ny,
        color: state.color,
        lineWidth: Math.max(2, Math.round(state.fontSize / 6)),
      };
    } else {
      ann = {
        id: genId(),
        pageId,
        type: tool,
        x: nx,
        y: ny,
        w: 0.01,
        h: 0.01,
        color: tool === 'whiteout' ? '#ffffff' : tool === 'highlight' ? (state.color === '#0f172a' ? '#fde047' : state.color) : state.color,
        opacity: tool === 'highlight' ? 0.36 : 1,
        lineWidth: 2,
      };
    }
    state.annotations.push(ann);
    state.selectedId = ann.id;
    dragState = { ann, startX: nx, startY: ny, dragged: false };

    const onMove = (ev) => {
      if (!dragState) return;
      const curRect = els.overlayLayer.getBoundingClientRect();
      const cx = clamp01((ev.clientX - curRect.left) / Math.max(1, curRect.width));
      const cy = clamp01((ev.clientY - curRect.top) / Math.max(1, curRect.height));
      if (Math.hypot(cx - dragState.startX, cy - dragState.startY) > 0.008) {
        dragState.dragged = true;
      }
      const a = dragState.ann;
      if (a.type === 'draw') {
        const last = a.points[a.points.length - 1];
        if (Math.hypot(cx - last.x, cy - last.y) > 0.003) {
          a.points.push({ x: cx, y: cy });
        }
      } else if (a.type === 'line') {
        a.x2 = cx;
        a.y2 = cy;
      } else {
        a.x = Math.min(dragState.startX, cx);
        a.y = Math.min(dragState.startY, cy);
        a.w = Math.max(0.015, Math.abs(cx - dragState.startX));
        a.h = Math.max(0.012, Math.abs(cy - dragState.startY));
      }
      renderAnnotations();
    };

    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const st = dragState;
      const a = st?.ann;
      dragState = null;
      const tooSmall =
        !a ||
        !st?.dragged ||
        (a.type === 'draw' && a.points.length < 2) ||
        (a.type === 'line' && Math.hypot(a.x2 - a.x1, a.y2 - a.y1) < 0.012);
      if (tooSmall) {
        state.annotations = state.annotations.filter((x) => x.id !== a?.id);
        if (state.selectedId === a?.id) state.selectedId = null;
      } else {
        pushHistory();
      }
      renderAnnotations();
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  }
});

// ==================== QUICKSIGN MODAL ====================
let qsMode = 'draw';
let qsInk = '#0f172a';
let qsDrawing = false;
let qsHasStroke = false;
let qsUploadedDataUrl = null;
const qsCtx = els.qsCanvas.getContext('2d');
qsCtx.lineCap = 'round';
qsCtx.lineJoin = 'round';
qsCtx.lineWidth = 7.5;

function qsPos(e) {
  const r = els.qsCanvas.getBoundingClientRect();
  const cx = e.touches ? e.touches[0].clientX : e.clientX;
  const cy = e.touches ? e.touches[0].clientY : e.clientY;
  return {
    x: ((cx - r.left) / r.width) * els.qsCanvas.width,
    y: ((cy - r.top) / r.height) * els.qsCanvas.height,
  };
}

els.qsCanvas.addEventListener('mousedown', (e) => {
  qsDrawing = true;
  qsHasStroke = true;
  const p = qsPos(e);
  qsCtx.strokeStyle = qsInk;
  qsCtx.beginPath();
  qsCtx.moveTo(p.x, p.y);
});
els.qsCanvas.addEventListener('mousemove', (e) => {
  if (!qsDrawing) return;
  const p = qsPos(e);
  qsCtx.lineTo(p.x, p.y);
  qsCtx.stroke();
});
window.addEventListener('mouseup', () => { qsDrawing = false; });

els.qsClearBtn.addEventListener('click', () => {
  qsCtx.clearRect(0, 0, els.qsCanvas.width, els.qsCanvas.height);
  qsHasStroke = false;
});

els.qsDots.forEach((dot) => {
  dot.addEventListener('click', () => {
    els.qsDots.forEach((d) => d.classList.remove('active'));
    dot.classList.add('active');
    qsInk = dot.dataset.qsInk;
  });
});

els.qsTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    els.qsTabs.forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    qsMode = tab.dataset.qsTab;
    els.qsDrawPane.classList.toggle('hidden', qsMode !== 'draw');
    els.qsTypePane.classList.toggle('hidden', qsMode !== 'type');
    els.qsUploadPane.classList.toggle('hidden', qsMode !== 'upload');
  });
});

els.qsUploadInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  if (!f) return;
  const reader = new FileReader();
  reader.onload = () => { qsUploadedDataUrl = reader.result; };
  reader.readAsDataURL(f);
});

els.qsPlaceBtn.addEventListener('click', () => {
  if (!state.pdfDoc) {
    showToast('Buka dokumen PDF terlebih dahulu.', 'error');
    return;
  }
  let dataUrl = null;
  if (qsMode === 'draw') {
    if (!qsHasStroke) {
      showToast('Gambar tanda tangan Anda terlebih dahulu.', 'error');
      return;
    }
    dataUrl = els.qsCanvas.toDataURL('image/png');
  } else if (qsMode === 'type') {
    const txt = els.qsTypeInput.value.trim();
    if (!txt) {
      showToast('Ketik nama tanda tangan terlebih dahulu.', 'error');
      return;
    }
    const c = document.createElement('canvas');
    c.width = 1380;
    c.height = 390;
    const ctx = c.getContext('2d');
    ctx.font = 'italic 156px Georgia, "Times New Roman", serif';
    ctx.fillStyle = qsInk;
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, 48, 200);
    dataUrl = c.toDataURL('image/png');
  } else if (qsMode === 'upload') {
    if (!qsUploadedDataUrl) {
      showToast('Pilih gambar tanda tangan terlebih dahulu.', 'error');
      return;
    }
    dataUrl = qsUploadedDataUrl;
  }

  const placeSigWithRatio = (imgW, imgH) => {
    const pageId = state.pages[state.currentPageIdx].id;
    const aspect = imgH / Math.max(1, imgW);
    const w = 0.24;
    const h = Math.min(
      0.38,
      Math.max(0.04, (w * state.pageWidthPx * aspect) / Math.max(1, state.pageHeightPx))
    );
    const ann = {
      id: genId(),
      pageId,
      type: 'signature',
      x: 0.62,
      y: Math.min(0.88 - h, 0.74),
      w,
      h,
      dataUrl,
    };
    els.signModal.classList.add('hidden');
    setActiveTool('select');
    state.annotations.push(ann);
    state.selectedId = ann.id;
    pushHistory();
    renderAnnotations();
    syncUiState();
    showToast('Tanda tangan ditempel! Geser posisi atau tarik 4 sudutnya untuk ubah ukuran.', 'success');
  };

  const probe = new Image();
  probe.onload = () => placeSigWithRatio(probe.naturalWidth || 420, probe.naturalHeight || 150);
  probe.onerror = () => placeSigWithRatio(420, 150);
  probe.src = dataUrl;
});

// ==================== INSERT IMAGE ====================
els.insertImgBtn.addEventListener('click', () => {
  if (!state.pdfDoc) {
    showToast('Buka dokumen PDF terlebih dahulu.', 'error');
    return;
  }
  els.imageFileInput.click();
});

els.imageFileInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (!f || !state.pdfDoc) return;
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const aspect = img.height / Math.max(1, img.width);
      const w = 0.25;
      const h = Math.min(0.45, Math.max(0.05, (w * state.pageWidthPx * aspect) / Math.max(1, state.pageHeightPx)));
      const pageId = state.pages[state.currentPageIdx].id;
      const ann = {
        id: genId(),
        pageId,
        type: 'image',
        x: 0.35,
        y: 0.35,
        w,
        h,
        dataUrl: reader.result,
      };
      state.annotations.push(ann);
      state.selectedId = ann.id;
      setActiveTool('select');
      pushHistory();
      renderAnnotations();
      showToast('Gambar ditambahkan! Geser & atur ukurannya.', 'success');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(f);
});

// ==================== FIND TEXT ACROSS PAGES ====================
async function runFind() {
  const q = els.findInput.value.trim().toLowerCase();
  state.findMatches = [];
  state.findCursor = 0;
  if (!q || !state.pdfDoc) {
    els.findResult.textContent = '0/0';
    return;
  }

  for (let i = 0; i < state.pages.length; i += 1) {
    const srcNum = state.pages[i].sourcePage;
    let text = state.pageTextCache.get(srcNum);
    if (text === undefined) {
      const page = await state.pdfDoc.getPage(srcNum);
      const tc = await page.getTextContent();
      text = tc.items.map((it) => it.str || '').join(' ').toLowerCase();
      state.pageTextCache.set(srcNum, text);
    }
    if (text.includes(q)) {
      state.findMatches.push({ pageIdx: i });
    }
  }

  if (state.findMatches.length === 0) {
    els.findResult.textContent = '0/0';
    showToast(`"${q}" tidak ditemukan di dokumen.`);
    return;
  }
  jumpToFindMatch(0);
}

function jumpToFindMatch(idx) {
  if (state.findMatches.length === 0) return;
  state.findCursor = (idx + state.findMatches.length) % state.findMatches.length;
  els.findResult.textContent = `${state.findCursor + 1}/${state.findMatches.length}`;
  state.currentPageIdx = state.findMatches[state.findCursor].pageIdx;
  renderActivePage();
}

// ==================== PRO-GATED SAVE & INLINE UPGRADE ====================
function loadSnapScript() {
  return new Promise((resolve, reject) => {
    if (window.snap) return resolve();
    if (!state.midtransInfo.clientKey) return reject(new Error('Midtrans belum dikonfigurasi di server.'));
    const s = document.createElement('script');
    s.src = `${state.midtransInfo.snapBaseUrl}/snap/snap.js`;
    s.setAttribute('data-client-key', state.midtransInfo.clientKey);
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Gagal memuat Midtrans Snap.'));
    document.head.appendChild(s);
  });
}

function openUpgradeModal(reasonMsg = '') {
  els.upgradeAlert.classList.add('hidden');
  if (reasonMsg) {
    els.upgradeAlert.textContent = reasonMsg;
    els.upgradeAlert.classList.remove('hidden');
  }
  const proPlans = state.plans.filter((p) => Number(p.price_idr) > 0);
  els.pricingGrid.innerHTML = proPlans
    .map((p, idx) => {
      const price = Number(p.price_idr).toLocaleString('id-ID');
      const period = p.duration_days >= 85 ? '/ 3 bulan' : '/ bulan';
      const feats = Array.isArray(p.features) ? p.features : [];
      return `
        <div class="ed-plan-card ${idx === 1 ? 'featured' : ''}">
          <h4>${p.name}</h4>
          <div class="ed-plan-price">Rp ${price} <span>${period}</span></div>
          <ul>
            <li>Simpan &amp; Unduh PDF dari Editor Online</li>
            ${feats.slice(0, 4).map((f) => `<li>${f}</li>`).join('')}
          </ul>
          <button type="button" class="ed-primary-btn" data-ed-buy="${p.code}">
            ${state.authenticated ? 'Bayar & Aktifkan Pro' : 'Masuk / Daftar untuk Pro'}
          </button>
        </div>
      `;
    })
    .join('');

  els.pricingGrid.querySelectorAll('[data-ed-buy]').forEach((btn) => {
    btn.addEventListener('click', () => startInlineCheckout(btn.dataset.edBuy, btn));
  });

  els.upgradeModal.classList.remove('hidden');
}

async function startInlineCheckout(planCode, btn) {
  if (!state.authenticated) {
    window.location.href = `/login?next=${encodeURIComponent('/editor')}`;
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Memproses...';
  els.upgradeAlert.classList.add('hidden');

  try {
    await loadSnapScript();
    const res = await fetch('/api/billing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Gagal memulai pembayaran Midtrans.');

    window.snap.pay(data.snapToken, {
      onSuccess: async () => {
        await syncOrderAndAutoSave(data.orderId);
      },
      onPending: async () => {
        showToast('Menunggu konfirmasi pembayaran... Sistem akan cek otomatis.');
        await syncOrderAndAutoSave(data.orderId);
      },
      onError: () => {
        els.upgradeAlert.textContent = 'Pembayaran gagal. Silakan coba metode lain.';
        els.upgradeAlert.classList.remove('hidden');
      },
      onClose: () => {
        btn.disabled = false;
        btn.textContent = 'Bayar & Aktifkan Pro';
      },
    });
  } catch (err) {
    els.upgradeAlert.textContent = err.message;
    els.upgradeAlert.classList.remove('hidden');
    btn.disabled = false;
    btn.textContent = 'Bayar & Aktifkan Pro';
  }
}

async function syncOrderAndAutoSave(orderId) {
  for (let i = 0; i < 20; i += 1) {
    const r = await fetch(`/api/billing/sync/${encodeURIComponent(orderId)}`, { method: 'POST' });
    const d = await r.json().catch(() => ({}));
    if (d.status === 'paid' || d.isPro) {
      await refreshSession();
      els.upgradeModal.classList.add('hidden');
      showToast('Kompress Pro aktif! Menyimpan PDF hasil editan Anda...', 'success');
      await saveEditedPdf();
      return;
    }
    await new Promise((res) => setTimeout(res, 2000));
  }
}

async function saveEditedPdf() {
  commitActiveTextEditor();
  if (!state.originalFile || !state.pdfDoc) return;

  if (!state.isPro) {
    openUpgradeModal();
    return;
  }

  els.saveBtn.disabled = true;
  els.saveBtn.innerHTML = '<span>⏳ Menyimpan PDF...</span>';

  try {
    const pageIndexById = new Map(state.pages.map((p, idx) => [p.id, idx]));
    const payload = {
      pages: state.pages.map((p) => ({ sourcePage: p.sourcePage, extraRotate: p.extraRotate || 0 })),
      annotations: state.annotations
        .filter((a) => pageIndexById.has(a.pageId))
        .map((a) => ({ ...a, pageIndex: pageIndexById.get(a.pageId) })),
    };

    const fd = new FormData();
    fd.append('file', state.originalFile);
    fd.append('outputName', state.filename.replace(/\.pdf$/i, ''));
    fd.append('payload', JSON.stringify(payload));

    const res = await fetch('/api/pdf/editor-save', { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));

    if (res.status === 403 && data.upgradeRequired) {
      await refreshSession();
      openUpgradeModal(data.error || 'Simpan PDF khusus pelanggan Kompress Pro.');
      return;
    }

    if (!res.ok) {
      throw new Error(data.error || `Gagal menyimpan PDF (HTTP ${res.status}).`);
    }

    const saved = data.files && data.files[0];
    if (saved && saved.downloadUrl) {
      const streamUrl = `${saved.downloadUrl}${saved.downloadUrl.includes('?') ? '&' : '?'}stream=1`;
      const dlResp = await fetch(streamUrl, { credentials: 'include' });
      if (!dlResp.ok) {
        throw new Error(`PDF tersimpan, tetapi gagal mengunduh (HTTP ${dlResp.status}).`);
      }
      const pdfBlob = await dlResp.blob();
      const blobUrl = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = saved.outputName || 'dokumen-edited.pdf';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    }

    state.dirty = false;
    syncUiState();
    saveDraftMetaNow().catch(() => {});
    showToast(`Berhasil disimpan & diunduh (${saved?.detail || 'PDF siap'})!`, 'success');
  } catch (err) {
    showToast(err.message || 'Gagal menyimpan PDF.', 'error');
  } finally {
    els.saveBtn.disabled = false;
    els.saveBtn.innerHTML = '<span>💾 Simpan &amp; Unduh PDF</span><span class="ed-pro-chip">PRO</span>';
  }
}

// ==================== EVENT BINDINGS ====================
els.openBtn.addEventListener('click', () => els.pdfFileInput.click());
els.emptyOpenBtn.addEventListener('click', (e) => { e.stopPropagation(); els.pdfFileInput.click(); });
els.emptyState.addEventListener('click', () => els.pdfFileInput.click());
els.pdfFileInput.addEventListener('change', (e) => {
  const f = e.target.files?.[0];
  e.target.value = '';
  if (f) openPdfFile(f);
});

['dragenter', 'dragover'].forEach((evt) => {
  els.viewport.addEventListener(evt, (e) => {
    e.preventDefault();
    els.emptyState.querySelector('.ed-empty-card')?.classList.add('drag-over');
  });
});
['dragleave', 'drop'].forEach((evt) => {
  els.viewport.addEventListener(evt, (e) => {
    e.preventDefault();
    els.emptyState.querySelector('.ed-empty-card')?.classList.remove('drag-over');
  });
});
els.viewport.addEventListener('drop', (e) => {
  const f = e.dataTransfer?.files?.[0];
  if (f) openPdfFile(f);
});

els.toolBtns.forEach((btn) => btn.addEventListener('click', () => setActiveTool(btn.dataset.edTool)));
if (els.ocrPageBtn) {
  els.ocrPageBtn.addEventListener('click', runOcrOnCurrentPage);
}
if (els.ocrBannerBtn) {
  els.ocrBannerBtn.addEventListener('click', runOcrOnCurrentPage);
}
if (els.ocrConvertPageBtn) {
  els.ocrConvertPageBtn.addEventListener('click', convertCurrentPageFullUniform);
}
if (els.ocrConvertPageBannerBtn) {
  els.ocrConvertPageBannerBtn.addEventListener('click', convertCurrentPageFullUniform);
}
if (els.ocrAllBtn) {
  els.ocrAllBtn.addEventListener('click', convertAllPagesFullUniform);
}
if (els.ocrAllRibbonBtn) {
  els.ocrAllRibbonBtn.addEventListener('click', convertAllPagesFullUniform);
}
if (els.applyFontAllBtn) {
  els.applyFontAllBtn.addEventListener('click', applyCurrentFontToAllText);
}
if (els.tidyPageBtn) {
  els.tidyPageBtn.addEventListener('click', tidyActivePageAnnotations);
}
if (els.rulerToggleBtn) {
  els.rulerToggleBtn.addEventListener('click', () => {
    state.showRulers = !state.showRulers;
    els.rulerToggleBtn.classList.toggle('active', state.showRulers);
    renderRulers();
  });
}
if (els.textRotateInput) {
  els.textRotateInput.addEventListener('input', () => {
    const deg = Math.max(-180, Math.min(180, Number(els.textRotateInput.value) || 0));
    if (!state.selectedId) return;
    const ann = state.annotations.find((a) => a.id === state.selectedId && a.type === 'text');
    if (!ann) return;
    ann.rotate = deg;
    renderAnnotations();
  });
  els.textRotateInput.addEventListener('change', () => {
    if (!state.selectedId) return;
    pushHistory();
  });
}
els.quickSignBtn.addEventListener('click', () => {
  if (!state.pdfDoc) { showToast('Buka dokumen PDF terlebih dahulu.', 'error'); return; }
  els.signModal.classList.remove('hidden');
});

els.saveBtn.addEventListener('click', saveEditedPdf);
els.upgradeTopBtn.addEventListener('click', () => openUpgradeModal());
els.bannerUpgradeBtn.addEventListener('click', () => openUpgradeModal());

document.querySelectorAll('[data-close-ed-modal]').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.getElementById(btn.dataset.closeEdModal)?.classList.add('hidden');
  });
});

// Style bar updates (only mutate the specific property changed so fontSizeRatio is never clobbered!)
function applyStyleToSelected(changedProp = 'all') {
  if (!state.selectedId) return;
  const ann = state.annotations.find((a) => a.id === state.selectedId);
  if (!ann) return;
  if ((changedProp === 'all' || changedProp === 'color') && ann.type !== 'image' && ann.type !== 'signature') {
    ann.color = state.color;
  }
  if (ann.type === 'text') {
    if (changedProp === 'all' || changedProp === 'fontFamily') ann.fontFamily = state.fontFamily;
    if (changedProp === 'all' || changedProp === 'fontSize') {
      ann.fontSizeRatio = (state.fontSize * state.zoom) / Math.max(100, state.pageHeightPx);
    }
    if (changedProp === 'all' || changedProp === 'bold') ann.bold = state.bold;
    if (changedProp === 'all' || changedProp === 'italic') ann.italic = state.italic;
    if (changedProp === 'all' || changedProp === 'bgColor') {
      ann.bgColor = state.textBgWhite ? '#ffffff' : 'transparent';
    }
  }
  pushHistory();
  renderAnnotations();
}

els.colorInput.addEventListener('input', () => { state.color = els.colorInput.value; applyStyleToSelected('color'); });
if (els.fontFamilySelect) {
  els.fontFamilySelect.addEventListener('change', async () => {
    let chosen = els.fontFamilySelect.value;
    if (chosen === '__custom__') {
      const custom = await promptCustomGoogleFont();
      if (!custom) {
        els.fontFamilySelect.value = state.fontFamily;
        return;
      }
      chosen = custom;
      els.fontFamilySelect.value = chosen;
    } else {
      await ensureGoogleFontLoaded(chosen);
    }
    state.fontFamily = chosen;
    applyStyleToSelected('fontFamily');
  });
}
els.fontSizeSelect.addEventListener('change', () => { state.fontSize = Number(els.fontSizeSelect.value); applyStyleToSelected('fontSize'); });
els.boldBtn.addEventListener('click', () => { state.bold = !state.bold; els.boldBtn.classList.toggle('active', state.bold); applyStyleToSelected('bold'); });
els.italicBtn.addEventListener('click', () => { state.italic = !state.italic; els.italicBtn.classList.toggle('active', state.italic); applyStyleToSelected('italic'); });
els.textBgBtn.addEventListener('click', () => { state.textBgWhite = !state.textBgWhite; els.textBgBtn.classList.toggle('active', state.textBgWhite); applyStyleToSelected('bgColor'); });

els.undoBtn.addEventListener('click', () => restoreHistory(state.historyPos - 1));
els.redoBtn.addEventListener('click', () => restoreHistory(state.historyPos + 1));
els.deleteObjBtn.addEventListener('click', () => {
  if (!state.selectedId) return;
  state.annotations = state.annotations.filter((a) => a.id !== state.selectedId);
  state.selectedId = null;
  pushHistory();
  renderAnnotations();
});

// Page actions
els.rotatePageBtn.addEventListener('click', async () => {
  if (!state.pages[state.currentPageIdx]) return;
  state.pages[state.currentPageIdx].extraRotate = (state.pages[state.currentPageIdx].extraRotate + 90) % 360;
  pushHistory();
  await renderThumbnails();
  await renderActivePage();
});

els.deletePageBtn.addEventListener('click', async () => {
  if (state.pages.length <= 1) return;
  const removed = state.pages.splice(state.currentPageIdx, 1)[0];
  state.annotations = state.annotations.filter((a) => a.pageId !== removed.id);
  state.currentPageIdx = Math.min(state.currentPageIdx, state.pages.length - 1);
  state.selectedId = null;
  pushHistory();
  await renderThumbnails();
  await renderActivePage();
  showToast('Halaman dihapus (bisa dibatalkan dengan Undo).');
});

// Page navigation & Zoom
els.firstPage.addEventListener('click', () => { commitActiveTextEditor(); state.currentPageIdx = 0; renderActivePage(); scheduleAutosave(600); });
els.prevPage.addEventListener('click', () => { commitActiveTextEditor(); if (state.currentPageIdx > 0) { state.currentPageIdx -= 1; renderActivePage(); scheduleAutosave(600); } });
els.nextPage.addEventListener('click', () => { commitActiveTextEditor(); if (state.currentPageIdx < state.pages.length - 1) { state.currentPageIdx += 1; renderActivePage(); scheduleAutosave(600); } });
els.lastPage.addEventListener('click', () => { commitActiveTextEditor(); state.currentPageIdx = state.pages.length - 1; renderActivePage(); scheduleAutosave(600); });
els.pageInput.addEventListener('change', () => {
  commitActiveTextEditor();
  const n = Number.parseInt(els.pageInput.value, 10);
  if (Number.isFinite(n) && n >= 1 && n <= state.pages.length) {
    state.currentPageIdx = n - 1;
    renderActivePage();
    scheduleAutosave(600);
  }
});

els.zoomOut.addEventListener('click', () => { state.zoom = Math.max(0.5, Math.round((state.zoom - 0.15) * 100) / 100); renderActivePage(); });
els.zoomIn.addEventListener('click', () => { state.zoom = Math.min(2.0, Math.round((state.zoom + 0.15) * 100) / 100); renderActivePage(); });
els.zoomSlider.addEventListener('input', () => { state.zoom = Number(els.zoomSlider.value) / 100; renderActivePage(); });
els.zoomFit.addEventListener('click', fitToWidth);

// Find bar
els.findToggleBtn.addEventListener('click', () => {
  els.findBar.classList.toggle('hidden');
  if (!els.findBar.classList.contains('hidden')) els.findInput.focus();
});
els.findClose.addEventListener('click', () => els.findBar.classList.add('hidden'));
els.findInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') runFind(); });
els.findNext.addEventListener('click', () => jumpToFindMatch(state.findCursor + 1));
els.findPrev.addEventListener('click', () => jumpToFindMatch(state.findCursor - 1));

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  const editingText = document.activeElement && (document.activeElement.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName));
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !editingText) {
    e.preventDefault();
    if (e.shiftKey) restoreHistory(state.historyPos + 1);
    else restoreHistory(state.historyPos - 1);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !editingText) {
    e.preventDefault();
    restoreHistory(state.historyPos + 1);
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && state.pdfDoc) {
    e.preventDefault();
    els.findBar.classList.remove('hidden');
    els.findInput.focus();
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && !editingText && state.selectedId) {
    e.preventDefault();
    state.annotations = state.annotations.filter((a) => a.id !== state.selectedId);
    state.selectedId = null;
    pushHistory();
    renderAnnotations();
  } else if (
    ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
    !editingText &&
    state.selectedId
  ) {
    const ann = state.annotations.find((a) => a.id === state.selectedId);
    if (ann && typeof ann.x === 'number' && typeof ann.y === 'number') {
      e.preventDefault();
      const stepPx = e.shiftKey ? 10 : 1;
      const dx = (e.key === 'ArrowRight' ? stepPx : e.key === 'ArrowLeft' ? -stepPx : 0) / Math.max(100, state.pageWidthPx);
      const dy = (e.key === 'ArrowDown' ? stepPx : e.key === 'ArrowUp' ? -stepPx : 0) / Math.max(100, state.pageHeightPx);
      ann.x = clamp01(ann.x + dx);
      ann.y = clamp01(ann.y + dy);
      if (ann.inTable) {
        ann.cellX = ann.x;
        ann.cellY = ann.y;
      }
      renderAnnotations();
      renderRulers(ann);
    }
  }
});

if (els.restoreDraftBtn) {
  els.restoreDraftBtn.addEventListener('click', restorePendingDraft);
}
if (els.discardDraftBtn) {
  els.discardDraftBtn.addEventListener('click', async () => {
    pendingRestoreDraft = null;
    await clearSavedDraft();
    showToast('Draft sementara telah dibuang.');
  });
}

// Immediately flush autosave draft if tab goes hidden, page unloads, or network drops
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && state.pdfDoc) {
    commitActiveTextEditor();
    saveDraftMetaNow().catch(() => {});
  }
});
window.addEventListener('pagehide', () => {
  if (state.pdfDoc) {
    saveDraftMetaNow().catch(() => {});
  }
});
window.addEventListener('offline', () => {
  if (state.pdfDoc) {
    saveDraftMetaNow().catch(() => {});
    showToast('Koneksi internet terputus — tenang, draft editan Anda sudah tersimpan aman di perangkat!', 'success');
  }
});
window.addEventListener('online', () => {
  if (state.pdfDoc) {
    showToast('Koneksi internet tersambung kembali! Anda bisa melanjutkan edit atau Simpan PDF.', 'success');
  }
});

// Init
els.textBgBtn.classList.toggle('active', state.textBgWhite);
setActiveTool('edit-text');
refreshSession();
syncUiState();
maybeOpenFromQueryParam();
checkAndPromptSavedDraft();

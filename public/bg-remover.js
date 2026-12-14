const state = {
  file: null,
  originalUrl: null,
  originalImg: null,
  cutoutCanvas: null, // Full-resolution transparent cutout
  backdropImg: null,
  engine: 'ai', // 'ai' | 'signature' | 'fast'
  tolerance: 32,
  sigThreshold: 54,
  sigInkColor: 'original',
  sigAutoCrop: true,
  bgFill: 'transparent', // 'transparent' | '#hex' | 'image'
  compareActive: true,
  comparePct: 50,
  busy: false,
  bgRemovalModule: null,
};

const els = {
  dropzone: document.getElementById('bgDropzone'),
  fileInput: document.getElementById('bgFileInput'),
  alert: document.getElementById('bgAlert'),
  previewWrap: document.getElementById('bgPreviewWrap'),
  fileTitle: document.getElementById('bgFileTitle'),
  fileMeta: document.getElementById('bgFileMeta'),
  originalPreview: document.getElementById('bgOriginalPreview'),
  changePhotoBtn: document.getElementById('bgChangePhotoBtn'),

  progress: document.getElementById('bgProgress'),
  progressTitle: document.getElementById('bgProgressTitle'),
  progressSub: document.getElementById('bgProgressSub'),
  progressBar: document.getElementById('bgProgressBar'),

  resultWrap: document.getElementById('bgResultWrap'),
  dimBadge: document.getElementById('bgDimBadge'),
  toggleCompareBtn: document.getElementById('bgToggleCompareBtn'),
  resetBtn: document.getElementById('bgResetBtn'),
  compareStage: document.getElementById('bgCompareStage'),
  resultCanvas: document.getElementById('bgResultCanvas'),
  beforeClip: document.getElementById('bgBeforeClip'),
  beforeImg: document.getElementById('bgBeforeImg'),
  compareDivider: document.getElementById('bgCompareDivider'),
  labelBefore: document.getElementById('bgLabelBefore'),
  labelAfter: document.getElementById('bgLabelAfter'),
  downloadStdBtn: document.getElementById('bgDownloadStdBtn'),
  downloadHdBtn: document.getElementById('bgDownloadHdBtn'),
  saveNote: document.getElementById('bgSaveNote'),

  engineBtns: document.querySelectorAll('.bg-engine-btn'),
  signatureOpts: document.getElementById('bgSignatureOpts'),
  sigThresholdSlider: document.getElementById('bgSigThresholdSlider'),
  sigThresholdVal: document.getElementById('bgSigThresholdVal'),
  sigInkSelect: document.getElementById('bgSigInkSelect'),
  sigAutoCrop: document.getElementById('bgSigAutoCrop'),
  toleranceWrap: document.getElementById('bgToleranceWrap'),
  toleranceSlider: document.getElementById('bgToleranceSlider'),
  toleranceVal: document.getElementById('bgToleranceVal'),
  swatches: document.querySelectorAll('.bg-swatch[data-bg-fill]'),
  customColor: document.getElementById('bgCustomColor'),
  backdropInput: document.getElementById('bgBackdropInput'),
  clearBackdropBtn: document.getElementById('bgClearBackdropBtn'),
  formatSelect: document.getElementById('bgFormatSelect'),
  runBtn: document.getElementById('bgRunBtn'),
};

if (els.dropzone) {
  initBgRemover();
}

function showAlert(msg) {
  els.alert.textContent = msg;
  els.alert.classList.remove('hidden');
}

function clearAlert() {
  els.alert.textContent = '';
  els.alert.classList.add('hidden');
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function loadImageFromUrl(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar.'));
    img.src = url;
  });
}

function getRunButtonLabel(reprocess = false) {
  if (state.engine === 'signature') {
    return reprocess ? '✒️ Proses Ulang TTD / Stempel' : '✒️ Bersihkan TTD / Stempel';
  }
  if (state.engine === 'fast') {
    return reprocess ? '⚡ Proses Ulang (Logo Polos)' : '⚡ Hapus Background Polos';
  }
  return reprocess ? '✂️ Proses Ulang (AI Canva)' : '✂️ Hapus Background (AI Canva)';
}

function parseHexToRgb(hex) {
  const clean = String(hex || '').replace(/^#/, '');
  if (/^[0-9a-f]{6}$/i.test(clean)) {
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }
  return [15, 23, 42];
}

/**
 * Dedicated Signature & Stamp Paper Cleaner (Pro Vector-Sharp Scanner Grade):
 * 1) Auto-upscales small/cropped signature photos (2x-3x up to ~1100px) so curves are smooth & razor-sharp
 * 2) Estimates local paper RGB & white-balances every pixel (bluish/yellowish/shadowed paper -> 255,255,255)
 * 3) Applies a 3x3 unsharp-mask pass on luminance + tight crisp edge curve (eliminates blurry/soft stroke edges!)
 * 4) Removes isolated dust speckles (connected-component despeckle) & auto-crops empty margins
 */
function removeSignaturePaperBackground(img, { threshold = 54, inkColor = 'original', autoCrop = true } = {}) {
  const origW = img.naturalWidth;
  const origH = img.naturalHeight;
  const maxDim = Math.max(origW, origH);
  const upscale = maxDim < 1000 ? Math.min(3, Math.max(1, Math.ceil(1100 / Math.max(1, maxDim)))) : 1;
  const w = origW * upscale;
  const h = origH * upscale;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  srcCtx.imageSmoothingEnabled = true;
  srcCtx.imageSmoothingQuality = 'high';
  srcCtx.drawImage(img, 0, 0, w, h);
  const imgData = srcCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Step 1: Estimate local paper RGB using a coarse morphological max-filter (radius 2)
  const gridW = Math.max(12, Math.min(36, Math.round(origW / 24)));
  const gridH = Math.max(12, Math.min(36, Math.round(origH / 24)));
  const small = document.createElement('canvas');
  small.width = gridW;
  small.height = gridH;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(img, 0, 0, gridW, gridH);

  const sData = sCtx.getImageData(0, 0, gridW, gridH);
  const sd = sData.data;
  const dilated = new Uint8ClampedArray(sd.length);
  for (let y = 0; y < gridH; y += 1) {
    for (let x = 0; x < gridW; x += 1) {
      let bestLum = -1;
      let bestR = 235;
      let bestG = 235;
      let bestB = 235;
      for (let dy = -2; dy <= 2; dy += 1) {
        const ny = Math.max(0, Math.min(gridH - 1, y + dy));
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = Math.max(0, Math.min(gridW - 1, x + dx));
          const idx = (ny * gridW + nx) * 4;
          const lum = 0.299 * sd[idx] + 0.587 * sd[idx + 1] + 0.114 * sd[idx + 2];
          if (lum > bestLum) {
            bestLum = lum;
            bestR = sd[idx];
            bestG = sd[idx + 1];
            bestB = sd[idx + 2];
          }
        }
      }
      const oIdx = (y * gridW + x) * 4;
      dilated[oIdx] = Math.max(115, bestR);
      dilated[oIdx + 1] = Math.max(115, bestG);
      dilated[oIdx + 2] = Math.max(115, bestB);
      dilated[oIdx + 3] = 255;
    }
  }
  sData.data.set(dilated);
  sCtx.putImageData(sData, 0, 0);

  const bgMapCanvas = document.createElement('canvas');
  bgMapCanvas.width = w;
  bgMapCanvas.height = h;
  const bgCtx = bgMapCanvas.getContext('2d', { willReadFrequently: true });
  bgCtx.imageSmoothingEnabled = true;
  bgCtx.imageSmoothingQuality = 'high';
  bgCtx.drawImage(small, 0, 0, w, h);
  const bgD = bgCtx.getImageData(0, 0, w, h).data;

  // Step 2: White-balance every pixel & compute raw ink score buffer
  const totalPx = w * h;
  const normR = new Uint8ClampedArray(totalPx);
  const normG = new Uint8ClampedArray(totalPx);
  const normB = new Uint8ClampedArray(totalPx);
  const rawScore = new Float32Array(totalPx);

  for (let p = 0; p < totalPx; p += 1) {
    const i = p * 4;
    if (d[i + 3] < 10) continue;
    const pr = Math.max(100, bgD[i]);
    const pg = Math.max(100, bgD[i + 1]);
    const pb = Math.max(100, bgD[i + 2]);

    const nr = Math.min(255, (d[i] / pr) * 255);
    const ng = Math.min(255, (d[i + 1] / pg) * 255);
    const nb = Math.min(255, (d[i + 2] / pb) * 255);
    normR[p] = nr;
    normG[p] = ng;
    normB[p] = nb;

    const nLum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
    const darkness = Math.max(0, 255 - nLum);
    const relChroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
    rawScore[p] = Math.max(darkness, relChroma * 0.92);
  }

  // Step 3: 3x3 Unsharp Mask on inkScore -> turns blurry camera edges into crisp razor-sharp strokes!
  const sharpAmount = 1.25;
  const solidInkRgb = inkColor !== 'original' ? parseHexToRgb(inkColor) : null;
  const softSpan = 10; // Ultra-tight anti-alias edge (zero blurry/foggy gray fringe!)

  for (let y = 0; y < h; y += 1) {
    const yPrev = y > 0 ? y - 1 : 0;
    const yNext = y < h - 1 ? y + 1 : h - 1;
    for (let x = 0; x < w; x += 1) {
      const p = y * w + x;
      const i = p * 4;
      const origA = d[i + 3];
      if (origA < 10) {
        d[i + 3] = 0;
        continue;
      }

      const xPrev = x > 0 ? x - 1 : 0;
      const xNext = x < w - 1 ? x + 1 : w - 1;
      const center = rawScore[p];
      const avgNeighbor =
        (rawScore[yPrev * w + x] +
          rawScore[yNext * w + x] +
          rawScore[y * w + xPrev] +
          rawScore[y * w + xNext]) *
        0.25;
      const inkScore = center + (center - avgNeighbor) * sharpAmount;

      if (inkScore <= threshold) {
        d[i + 3] = 0;
        continue;
      }

      let alphaF = (inkScore - threshold) / softSpan;
      if (alphaF > 1) alphaF = 1;
      // Snappy S-curve: pushes stroke core straight to 100% solid opaque ink (255)
      alphaF = alphaF * alphaF * (3 - 2 * alphaF);
      const newA = Math.round(alphaF * (origA / 255) * 255);

      if (newA < 28) {
        d[i + 3] = 0;
        continue;
      }

      if (solidInkRgb) {
        d[i] = solidInkRgb[0];
        d[i + 1] = solidInkRgb[1];
        d[i + 2] = solidInkRgb[2];
      } else {
        // De-fringe + deepen ink core contrast so strokes look crisp and dark instead of pale gray
        const denom = Math.max(0.4, alphaF);
        const cr = Math.max(0, Math.min(255, (normR[p] - (1 - alphaF) * 255) / denom));
        const cg = Math.max(0, Math.min(255, (normG[p] - (1 - alphaF) * 255) / denom));
        const cb = Math.max(0, Math.min(255, (normB[p] - (1 - alphaF) * 255) / denom));
        d[i] = Math.round(cr * 0.68);
        d[i + 1] = Math.round(cg * 0.68);
        d[i + 2] = Math.round(cb * 0.68);
      }
      d[i + 3] = newA;
    }
  }

  // Step 4: Connected-component despeckle (wipe tiny isolated paper/JPEG dust islands!)
  const minIslandPx = Math.max(10, Math.min(180, Math.round(totalPx * 0.00022)));
  const visited = new Uint8Array(totalPx);
  const stack = new Int32Array(totalPx);
  const compPixels = [];

  for (let start = 0; start < totalPx; start += 1) {
    if (visited[start] || d[start * 4 + 3] === 0) continue;
    let sp = 0;
    stack[sp++] = start;
    visited[start] = 1;
    compPixels.length = 0;
    let maxAlphaInComp = 0;

    while (sp > 0) {
      const pos = stack[--sp];
      compPixels.push(pos);
      const a = d[pos * 4 + 3];
      if (a > maxAlphaInComp) maxAlphaInComp = a;

      const x = pos % w;
      const y = (pos - x) / w;
      if (x > 0 && !visited[pos - 1] && d[(pos - 1) * 4 + 3] > 0) {
        visited[pos - 1] = 1;
        stack[sp++] = pos - 1;
      }
      if (x < w - 1 && !visited[pos + 1] && d[(pos + 1) * 4 + 3] > 0) {
        visited[pos + 1] = 1;
        stack[sp++] = pos + 1;
      }
      if (y > 0 && !visited[pos - w] && d[(pos - w) * 4 + 3] > 0) {
        visited[pos - w] = 1;
        stack[sp++] = pos - w;
      }
      if (y < h - 1 && !visited[pos + w] && d[(pos + w) * 4 + 3] > 0) {
        visited[pos + w] = 1;
        stack[sp++] = pos + w;
      }
    }

    if (compPixels.length < minIslandPx || (compPixels.length < minIslandPx * 5 && maxAlphaInComp < 170)) {
      for (let k = 0; k < compPixels.length; k += 1) {
        d[compPixels[k] * 4 + 3] = 0;
      }
    }
  }

  srcCtx.putImageData(imgData, 0, 0);

  // Step 5: Clean Auto-Crop around surviving crisp signature ink
  if (autoCrop) {
    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (d[(y * w + x) * 4 + 3] >= 40) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX > minX && maxY > minY) {
      const pad = Math.max(16, Math.round(Math.min(w, h) * 0.03));
      const cx = Math.max(0, minX - pad);
      const cy = Math.max(0, minY - pad);
      const cw = Math.min(w - cx, maxX - minX + 1 + pad * 2);
      const ch = Math.min(h - cy, maxY - minY + 1 + pad * 2);
      const cropped = document.createElement('canvas');
      cropped.width = cw;
      cropped.height = ch;
      cropped.getContext('2d').drawImage(srcCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
      return cropped;
    }
  }

  return srcCanvas;
}

async function handleSelectPhoto(file) {
  clearAlert();
  if (!file || !file.type.startsWith('image/')) {
    showAlert('Pilih file gambar berformat JPG, PNG, atau WebP.');
    return;
  }
  if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);

  state.file = file;
  state.originalUrl = URL.createObjectURL(file);
  state.cutoutCanvas = null;

  try {
    const img = await loadImageFromUrl(state.originalUrl);
    state.originalImg = img;
    els.fileTitle.textContent = file.name;
    els.fileMeta.textContent = `${img.naturalWidth} × ${img.naturalHeight} px · ${formatBytes(file.size)}`;
    els.originalPreview.src = state.originalUrl;
    els.beforeImg.src = state.originalUrl;

    els.dropzone.classList.add('hidden');
    els.previewWrap.classList.remove('hidden');
    els.resultWrap.classList.add('hidden');
    els.runBtn.disabled = false;
    els.runBtn.textContent = getRunButtonLabel(false);
  } catch (err) {
    showAlert(err.message || 'Gagal membaca gambar.');
  }
}

function resetAll() {
  if (state.originalUrl) URL.revokeObjectURL(state.originalUrl);
  state.file = null;
  state.originalUrl = null;
  state.originalImg = null;
  state.cutoutCanvas = null;
  els.dropzone.classList.remove('hidden');
  els.previewWrap.classList.add('hidden');
  els.resultWrap.classList.add('hidden');
  els.progress.classList.add('hidden');
  els.runBtn.disabled = true;
  els.runBtn.textContent = 'Pilih Foto untuk Mulai';
  clearAlert();
}

/**
 * Fast edge-aware BFS flood-fill + anti-aliased alpha feathering for solid/logo backgrounds (<50ms)
 */
function removeSolidBackgroundFast(img, tolerance = 32) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  const imgData = ctx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Sample 4 corners to determine dominant background color
  const corners = [
    0,
    (w - 1) * 4,
    (h - 1) * w * 4,
    ((h - 1) * w + (w - 1)) * 4,
  ];
  let br = 0;
  let bg = 0;
  let bb = 0;
  for (const idx of corners) {
    br += d[idx];
    bg += d[idx + 1];
    bb += d[idx + 2];
  }
  br /= 4;
  bg /= 4;
  bb /= 4;

  const tolSq = tolerance * tolerance * 3;
  const softSq = (tolerance + 18) * (tolerance + 18) * 3;
  const visited = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;

  const trySeed = (x, y) => {
    const pos = y * w + x;
    if (visited[pos]) return;
    const p4 = pos * 4;
    const dr = d[p4] - br;
    const dg = d[p4 + 1] - bg;
    const db = d[p4 + 2] - bb;
    if (dr * dr + dg * dg + db * db <= softSq) {
      visited[pos] = 1;
      queue[tail++] = pos;
    }
  };

  for (let x = 0; x < w; x += 1) {
    trySeed(x, 0);
    trySeed(x, h - 1);
  }
  for (let y = 0; y < h; y += 1) {
    trySeed(0, y);
    trySeed(w - 1, y);
  }

  while (head < tail) {
    const pos = queue[head++];
    const p4 = pos * 4;
    const dr = d[p4] - br;
    const dg = d[p4 + 1] - bg;
    const db = d[p4 + 2] - bb;
    const distSq = dr * dr + dg * dg + db * db;

    if (distSq <= tolSq) {
      d[p4 + 3] = 0;
    } else {
      const ratio = (distSq - tolSq) / Math.max(1, softSq - tolSq);
      d[p4 + 3] = Math.round(d[p4 + 3] * Math.max(0, Math.min(1, ratio)));
    }

    const x = pos % w;
    const y = (pos - x) / w;
    if (x > 0) trySeed(x - 1, y);
    if (x < w - 1) trySeed(x + 1, y);
    if (y > 0) trySeed(x, y - 1);
    if (y < h - 1) trySeed(x, y + 1);
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/**
 * Canva-grade neural segmentation powered by @imgly/background-removal (ONNX in browser)
 */
async function removeBackgroundWithAi(file, onProgress) {
  if (!state.bgRemovalModule) {
    onProgress('Memuat engine AI Hapus Background...', 12);
    state.bgRemovalModule = await import('/vendor/bg-removal/index.mjs');
  }
  const { removeBackground } = state.bgRemovalModule;

  const outBlob = await removeBackground(file, {
    model: 'isnet_fp16',
    output: { format: 'image/png', quality: 1 },
    progress: (key, current, total) => {
      if (!total) return;
      const pct = Math.min(96, Math.max(15, Math.round((current / total) * 100)));
      if (String(key).includes('fetch')) {
        onProgress(`Mengunduh model AI ke cache browser (${pct}%)...`, pct);
      } else {
        onProgress(`AI sedang memisahkan objek & merapikan tepi (${pct}%)...`, pct);
      }
    },
  });

  const url = URL.createObjectURL(outBlob);
  try {
    const img = await loadImageFromUrl(url);
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    canvas.getContext('2d').drawImage(img, 0, 0);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function renderComposite() {
  if (!state.cutoutCanvas) return;
  const w = state.cutoutCanvas.width;
  const h = state.cutoutCanvas.height;
  const out = els.resultCanvas;
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  if (state.bgFill === 'image' && state.backdropImg) {
    const bg = state.backdropImg;
    const scale = Math.max(w / bg.naturalWidth, h / bg.naturalHeight);
    const dw = bg.naturalWidth * scale;
    const dh = bg.naturalHeight * scale;
    ctx.drawImage(bg, (w - dw) / 2, (h - dh) / 2, dw, dh);
  } else if (state.bgFill && state.bgFill !== 'transparent') {
    ctx.fillStyle = state.bgFill;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.drawImage(state.cutoutCanvas, 0, 0);
}

function updateCompareSlider(pct) {
  state.comparePct = Math.max(0, Math.min(100, pct));
  if (!state.compareActive) {
    els.beforeClip.classList.add('hidden');
    els.compareDivider.classList.add('hidden');
    els.labelBefore.classList.add('hidden');
    els.labelAfter.classList.add('hidden');
    return;
  }
  els.beforeClip.classList.remove('hidden');
  els.compareDivider.classList.remove('hidden');
  els.labelBefore.classList.remove('hidden');
  els.labelAfter.classList.remove('hidden');
  els.beforeClip.style.clipPath = `inset(0 ${100 - state.comparePct}% 0 0)`;
  els.compareDivider.style.left = `${state.comparePct}%`;
}

async function runRemoval() {
  if (state.busy || !state.file || !state.originalImg) return;
  clearAlert();
  state.busy = true;
  els.runBtn.disabled = true;
  els.runBtn.textContent = 'Memproses...';
  els.progress.classList.remove('hidden');
  els.progressBar.style.width = '10%';

  try {
    if (state.engine === 'signature') {
      els.progressTitle.textContent = 'Membersihkan kertas & bayangan pada TTD / Stempel...';
      els.progressSub.textContent = 'Menghilangkan buram putih & menjaga ketajaman tinta secara instan.';
      els.progressBar.style.width = '75%';
      await new Promise((r) => setTimeout(r, 25));
      state.cutoutCanvas = removeSignaturePaperBackground(state.originalImg, {
        threshold: state.sigThreshold,
        inkColor: state.sigInkColor,
        autoCrop: state.sigAutoCrop,
      });
    } else if (state.engine === 'fast') {
      els.progressTitle.textContent = 'Menghapus latar belakang polos...';
      els.progressSub.textContent = 'Mode cepat tanpa unduh model.';
      els.progressBar.style.width = '65%';
      await new Promise((r) => setTimeout(r, 30));
      state.cutoutCanvas = removeSolidBackgroundFast(state.originalImg, state.tolerance);
    } else {
      els.progressTitle.textContent = 'AI sedang memisahkan objek...';
      els.progressSub.textContent = 'Berjalan langsung di browser Anda — 100% privat, tanpa beban server.';
      state.cutoutCanvas = await removeBackgroundWithAi(state.file, (msg, pct) => {
        els.progressTitle.textContent = msg;
        els.progressBar.style.width = `${pct}%`;
      });
    }

    els.progressBar.style.width = '100%';
    renderComposite();
    els.dimBadge.textContent = `${state.cutoutCanvas.width}×${state.cutoutCanvas.height} px`;
    els.previewWrap.classList.add('hidden');
    els.resultWrap.classList.remove('hidden');
    els.saveNote.textContent = '';
    // Disable split compare when auto-cropped signature has different dimensions than original
    if (state.engine === 'signature' && state.sigAutoCrop) {
      state.compareActive = false;
      els.toggleCompareBtn.textContent = 'Mode Perbandingan: Mati';
    }
    updateCompareSlider(50);
  } catch (err) {
    console.error(err);
    showAlert(
      `Gagal menghapus background: ${err.message || 'Pastikan koneksi internet stabil saat pertama kali memuat model AI, atau coba Mode Cepat Polos.'}`
    );
  } finally {
    state.busy = false;
    els.progress.classList.add('hidden');
    els.progressBar.style.width = '0%';
    els.runBtn.disabled = false;
    els.runBtn.textContent = getRunButtonLabel(true);
  }
}

async function saveAndDownload(qualityMode) {
  if (!state.cutoutCanvas || state.busy) return;
  clearAlert();

  const btn = qualityMode === 'hd' ? els.downloadHdBtn : els.downloadStdBtn;
  const origLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = '⏳ Menyiapkan file...';

  try {
    renderComposite();
    const blob = await new Promise((resolve) => els.resultCanvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error('Gagal membuat file gambar.');

    const fd = new FormData();
    fd.append('file', blob, `${(state.file?.name || 'foto').replace(/\.[^.]+$/, '')}.png`);
    fd.append('originalName', (state.file?.name || 'foto').replace(/\.[^.]+$/, ''));
    fd.append('quality', qualityMode);
    fd.append('format', els.formatSelect.value || 'png');

    const res = await fetch('/api/bg/save', { method: 'POST', body: fd });
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      showAlert(data.error || `Gagal menyimpan gambar (HTTP ${res.status}).`);
      if (window.KompressSaas && data) window.KompressSaas.handleApiUpgrade(data);
      return;
    }

    if (data.file && data.file.downloadUrl) {
      const streamUrl = `${data.file.downloadUrl}${data.file.downloadUrl.includes('?') ? '&' : '?'}stream=1`;
      const dlResp = await fetch(streamUrl, { credentials: 'include' });
      if (!dlResp.ok) {
        throw new Error(`Gambar tersimpan, tetapi gagal mengunduh (HTTP ${dlResp.status}).`);
      }
      const imgBlob = await dlResp.blob();
      const blobUrl = URL.createObjectURL(imgBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = data.file.outputName || 'hasil-nobg.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      els.saveNote.innerHTML =
        `✓ Berhasil diunduh: <strong>${data.file.outputName}</strong> · ${data.file.detail} (${formatBytes(data.file.size)}) — ` +
        `<a href="${streamUrl}" download="${data.file.outputName}">Unduh ulang jika belum otomatis</a>`;
    }
    if (window.KompressSaas) window.KompressSaas.refreshSession();
  } catch (err) {
    showAlert(err.message || 'Gagal mengunduh gambar.');
  } finally {
    btn.disabled = false;
    btn.textContent = origLabel;
  }
}

function initBgRemover() {
  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });
  ['dragenter', 'dragover'].forEach((ev) => {
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropzone.classList.add('drag-over');
    });
  });
  ['dragleave', 'drop'].forEach((ev) => {
    els.dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('drag-over');
    });
  });
  els.dropzone.addEventListener('drop', (e) => {
    const f = e.dataTransfer?.files?.[0];
    if (f) handleSelectPhoto(f);
  });
  els.fileInput.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) handleSelectPhoto(f);
  });

  els.changePhotoBtn.addEventListener('click', () => els.fileInput.click());
  els.resetBtn.addEventListener('click', resetAll);
  els.runBtn.addEventListener('click', runRemoval);
  els.downloadStdBtn.addEventListener('click', () => saveAndDownload('standard'));
  els.downloadHdBtn.addEventListener('click', () => saveAndDownload('hd'));

  // Engine toggle
  els.engineBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.engineBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.engine = btn.dataset.bgEngine;
      els.toleranceWrap.classList.toggle('hidden', state.engine !== 'fast');
      if (els.signatureOpts) {
        els.signatureOpts.classList.toggle('hidden', state.engine !== 'signature');
      }
      if (state.file && !state.busy) {
        els.runBtn.textContent = getRunButtonLabel(Boolean(state.cutoutCanvas));
      }
    });
  });

  const liveRefreshSignature = () => {
    if (state.engine === 'signature' && state.originalImg && state.cutoutCanvas) {
      state.cutoutCanvas = removeSignaturePaperBackground(state.originalImg, {
        threshold: state.sigThreshold,
        inkColor: state.sigInkColor,
        autoCrop: state.sigAutoCrop,
      });
      renderComposite();
      els.dimBadge.textContent = `${state.cutoutCanvas.width}×${state.cutoutCanvas.height} px`;
    }
  };

  if (els.sigThresholdSlider) {
    els.sigThresholdSlider.addEventListener('input', () => {
      state.sigThreshold = Number(els.sigThresholdSlider.value);
      els.sigThresholdVal.textContent = String(state.sigThreshold);
      liveRefreshSignature();
    });
  }
  if (els.sigInkSelect) {
    els.sigInkSelect.addEventListener('change', () => {
      state.sigInkColor = els.sigInkSelect.value;
      liveRefreshSignature();
    });
  }
  if (els.sigAutoCrop) {
    els.sigAutoCrop.addEventListener('change', () => {
      state.sigAutoCrop = Boolean(els.sigAutoCrop.checked);
      liveRefreshSignature();
    });
  }

  els.toleranceSlider.addEventListener('input', () => {
    state.tolerance = Number(els.toleranceSlider.value);
    els.toleranceVal.textContent = String(state.tolerance);
    if (state.engine === 'fast' && state.originalImg && state.cutoutCanvas) {
      state.cutoutCanvas = removeSolidBackgroundFast(state.originalImg, state.tolerance);
      renderComposite();
    }
  });

  // Background color swatches (live update!)
  els.swatches.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.swatches.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.bgFill = btn.dataset.bgFill;
      if (state.bgFill !== 'transparent' && els.formatSelect.value === 'png') {
        // Keep PNG default or let user choose freely
      }
      renderComposite();
    });
  });

  els.customColor.addEventListener('input', () => {
    els.swatches.forEach((b) => b.classList.remove('active'));
    state.bgFill = els.customColor.value;
    renderComposite();
  });

  els.backdropInput.addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const url = URL.createObjectURL(f);
    loadImageFromUrl(url)
      .then((img) => {
        state.backdropImg = img;
        state.bgFill = 'image';
        els.swatches.forEach((b) => b.classList.remove('active'));
        els.clearBackdropBtn.classList.remove('hidden');
        renderComposite();
      })
      .catch(() => showAlert('Gagal memuat foto latar belakang.'));
  });

  els.clearBackdropBtn.addEventListener('click', () => {
    state.backdropImg = null;
    state.bgFill = 'transparent';
    els.backdropInput.value = '';
    els.clearBackdropBtn.classList.add('hidden');
    els.swatches[0]?.classList.add('active');
    renderComposite();
  });

  // Before/After drag slider (mouse + touch)
  els.toggleCompareBtn.addEventListener('click', () => {
    state.compareActive = !state.compareActive;
    els.toggleCompareBtn.textContent = `Mode Perbandingan: ${state.compareActive ? 'Aktif' : 'Mati'}`;
    updateCompareSlider(state.comparePct);
  });

  let draggingSlider = false;
  const moveSlider = (e) => {
    if (!state.compareActive) return;
    const rect = els.compareStage.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const pct = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    updateCompareSlider(pct);
  };

  els.compareStage.addEventListener('mousedown', (e) => { draggingSlider = true; moveSlider(e); });
  els.compareStage.addEventListener('touchstart', (e) => { draggingSlider = true; moveSlider(e); }, { passive: true });
  window.addEventListener('mousemove', (e) => { if (draggingSlider) moveSlider(e); });
  window.addEventListener('touchmove', (e) => { if (draggingSlider) moveSlider(e); }, { passive: true });
  window.addEventListener('mouseup', () => { draggingSlider = false; });
  window.addEventListener('touchend', () => { draggingSlider = false; });
}

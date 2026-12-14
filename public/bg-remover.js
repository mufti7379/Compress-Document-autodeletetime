const state = {
  file: null,
  originalUrl: null,
  originalImg: null,
  cutoutCanvas: null, // Full-resolution transparent cutout
  backdropImg: null,
  engine: 'ai', // 'ai' | 'signature' | 'fast'
  tolerance: 32,
  sigThreshold: 36,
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
 * Dedicated Signature & Stamp Paper Cleaner:
 * 1) Estimates local paper brightness (removes uneven phone shadows & gray gradients)
 * 2) Extracts ink strokes cleanly including inside closed loops (a, o, e, g)
 * 3) Decontaminates white paper halo ("buram putih") on anti-aliased edge pixels
 * 4) Optionally boosts ink to crisp jet-black / blue / red & auto-crops empty margins
 */
function removeSignaturePaperBackground(img, { threshold = 36, inkColor = 'original', autoCrop = true } = {}) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = w;
  srcCanvas.height = h;
  const srcCtx = srcCanvas.getContext('2d', { willReadFrequently: true });
  srcCtx.drawImage(img, 0, 0);
  const imgData = srcCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  // Step 1: Build smooth local paper-brightness map (downscale -> upscale) to neutralize shadows
  const gridW = Math.max(16, Math.min(48, Math.round(w / 24)));
  const gridH = Math.max(16, Math.min(48, Math.round(h / 24)));
  const small = document.createElement('canvas');
  small.width = gridW;
  small.height = gridH;
  const sCtx = small.getContext('2d', { willReadFrequently: true });
  sCtx.drawImage(img, 0, 0, gridW, gridH);

  // Dilate local max brightness (3x3 max filter on small grid) so ink strokes don't darken the paper estimate
  const sData = sCtx.getImageData(0, 0, gridW, gridH);
  const sd = sData.data;
  const dilated = new Uint8ClampedArray(sd.length);
  for (let y = 0; y < gridH; y += 1) {
    for (let x = 0; x < gridW; x += 1) {
      let maxR = 0;
      let maxG = 0;
      let maxB = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = Math.max(0, Math.min(gridH - 1, y + dy));
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = Math.max(0, Math.min(gridW - 1, x + dx));
          const idx = (ny * gridW + nx) * 4;
          if (sd[idx] > maxR) maxR = sd[idx];
          if (sd[idx + 1] > maxG) maxG = sd[idx + 1];
          if (sd[idx + 2] > maxB) maxB = sd[idx + 2];
        }
      }
      const oIdx = (y * gridW + x) * 4;
      dilated[oIdx] = Math.max(125, maxR);
      dilated[oIdx + 1] = Math.max(125, maxG);
      dilated[oIdx + 2] = Math.max(125, maxB);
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

  // Step 2: Threshold + anti-aliased alpha + white-fringe color decontamination
  const softSpan = 34;
  const solidInkRgb = inkColor !== 'original' ? parseHexToRgb(inkColor) : null;

  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const r = d[i];
      const g = d[i + 1];
      const b = d[i + 2];
      const origA = d[i + 3];

      if (origA < 10) {
        d[i + 3] = 0;
        continue;
      }

      const pr = bgD[i];
      const pg = bgD[i + 1];
      const pb = bgD[i + 2];

      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const paperLum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
      const darkness = Math.max(0, paperLum - lum);
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const inkScore = Math.max(darkness, chroma * 0.88);

      if (inkScore <= threshold) {
        d[i + 3] = 0;
        continue;
      }

      let alphaF = (inkScore - threshold) / softSpan;
      if (alphaF > 1) alphaF = 1;
      // Slightly crisp curve to eliminate foggy gray fringes
      alphaF = Math.pow(alphaF, 0.85);
      const newA = Math.round(alphaF * (origA / 255) * 255);

      if (newA < 8) {
        d[i + 3] = 0;
        continue;
      }

      if (solidInkRgb) {
        d[i] = solidInkRgb[0];
        d[i + 1] = solidInkRgb[1];
        d[i + 2] = solidInkRgb[2];
      } else {
        // Color decontamination: unmix white/gray paper out of anti-aliased edge pixels!
        const denom = Math.max(0.28, alphaF);
        d[i] = Math.max(0, Math.min(255, Math.round((r - (1 - alphaF) * pr) / denom)));
        d[i + 1] = Math.max(0, Math.min(255, Math.round((g - (1 - alphaF) * pg) / denom)));
        d[i + 2] = Math.max(0, Math.min(255, Math.round((b - (1 - alphaF) * pb) / denom)));
      }
      d[i + 3] = newA;

      if (newA >= 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  srcCtx.putImageData(imgData, 0, 0);

  if (autoCrop && maxX > minX && maxY > minY) {
    const pad = Math.max(12, Math.round(Math.min(w, h) * 0.025));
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
      const a = document.createElement('a');
      a.href = data.file.downloadUrl;
      a.download = data.file.outputName || 'hasil-nobg.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      els.saveNote.textContent = `✓ Berhasil diunduh: ${data.file.outputName} · ${data.file.detail} (${formatBytes(data.file.size)})`;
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

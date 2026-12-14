(() => {
  const state = {
    files: [],
    preset: 'balanced',
    limits: { maxFileSizeMB: 50, maxBatchFiles: 20, cleanupTtlMinutes: 30 },
    storageDriver: 'local',
    engines: { ghostscript: false, pdftoppm: false, qpdf: false, libreoffice: false, tesseract: false },
    ai: { configured: false, provider: 'none', model: null, freeDailyQuota: 1, freeMaxPages: 5 },
    busy: false,
    currentJobId: null,
  };

  window.KompressContext = state;

  const els = {
    storageBadge: document.getElementById('storageBadge'),
    engineBadge: document.getElementById('engineBadge'),
    limitsBadge: document.getElementById('limitsBadge'),
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    alertBox: document.getElementById('alertBox'),
    queueSection: document.getElementById('queueSection'),
    queueCount: document.getElementById('queueCount'),
    queueTotalSize: document.getElementById('queueTotalSize'),
    queueList: document.getElementById('queueList'),
    addMoreBtn: document.getElementById('addMoreBtn'),
    clearQueueBtn: document.getElementById('clearQueueBtn'),
    progressSection: document.getElementById('progressSection'),
    progressTitle: document.getElementById('progressTitle'),
    progressSub: document.getElementById('progressSub'),
    progressBar: document.getElementById('progressBar'),
    resultsSection: document.getElementById('resultsSection'),
    sumOriginal: document.getElementById('sumOriginal'),
    sumCompressed: document.getElementById('sumCompressed'),
    sumSavedBadge: document.getElementById('sumSavedBadge'),
    downloadZipBtn: document.getElementById('downloadZipBtn'),
    resetBtn: document.getElementById('resetBtn'),
    resultsList: document.getElementById('resultsList'),
    expiryNote: document.getElementById('expiryNote'),
    presetBtns: document.querySelectorAll('.preset-btn'),
    customQualityWrap: document.getElementById('customQualityWrap'),
    qualitySlider: document.getElementById('qualitySlider'),
    qualityValue: document.getElementById('qualityValue'),
    enableTargetSize: document.getElementById('enableTargetSize'),
    targetSizeWrap: document.getElementById('targetSizeWrap'),
    targetSizeInput: document.getElementById('targetSizeInput'),
    targetSizeUnit: document.getElementById('targetSizeUnit'),
    imageFormat: document.getElementById('imageFormat'),
    maxWidth: document.getElementById('maxWidth'),
    maxHeight: document.getElementById('maxHeight'),
    stripMetadata: document.getElementById('stripMetadata'),
    pdfVersionSelect: document.getElementById('pdfVersionSelect'),
    compressBtn: document.getElementById('compressBtn'),
  };

  function formatBytes(bytes) {
    if (bytes === 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(i === 1 ? 1 : 2)} ${units[i]}`;
  }

  function showAlert(message, type = 'error') {
    els.alertBox.textContent = message;
    els.alertBox.className = `alert ${type === 'info' ? 'info' : ''}`;
    els.alertBox.classList.remove('hidden');
  }

  function clearAlert() {
    els.alertBox.classList.add('hidden');
    els.alertBox.textContent = '';
  }

  function isSupportedFile(file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return ['jpg', 'jpeg', 'png', 'webp', 'avif', 'pdf'].includes(ext) ||
      file.type.startsWith('image/') ||
      file.type === 'application/pdf';
  }

  function addFiles(fileList) {
    clearAlert();
    const maxBytes = state.limits.maxFileSizeMB * 1024 * 1024;
    const warnings = [];

    for (const file of Array.from(fileList)) {
      if (state.files.length >= state.limits.maxBatchFiles) {
        warnings.push(`Maksimal ${state.limits.maxBatchFiles} file per batch.`);
        break;
      }
      if (!isSupportedFile(file)) {
        warnings.push(`"${file.name}" dilewati (format tidak didukung).`);
        continue;
      }
      if (file.size > maxBytes) {
        warnings.push(`"${file.name}" melebihi batas ${state.limits.maxFileSizeMB} MB.`);
        continue;
      }

      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
      const previewUrl = !isPdf ? URL.createObjectURL(file) : null;

      state.files.push({ id, file, isPdf, previewUrl });
    }

    if (warnings.length > 0) {
      showAlert(warnings.join(' '));
    }

    renderQueue();
  }

  function removeFile(id) {
    const idx = state.files.findIndex((item) => item.id === id);
    if (idx !== -1) {
      if (state.files[idx].previewUrl) {
        URL.revokeObjectURL(state.files[idx].previewUrl);
      }
      state.files.splice(idx, 1);
      renderQueue();
    }
  }

  function clearQueue() {
    for (const item of state.files) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    state.files = [];
    renderQueue();
  }

  function renderQueue() {
    els.queueList.innerHTML = '';

    if (state.files.length === 0) {
      els.queueSection.classList.add('hidden');
      els.compressBtn.disabled = true;
      els.compressBtn.textContent = 'Pilih File untuk Mulai';
      return;
    }

    els.queueSection.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.queueCount.textContent = String(state.files.length);

    const totalSize = state.files.reduce((sum, item) => sum + item.file.size, 0);
    els.queueTotalSize.textContent = `Total: ${formatBytes(totalSize)}`;

    for (const item of state.files) {
      const li = document.createElement('li');
      li.className = 'file-item';

      const thumb = document.createElement('div');
      if (item.isPdf) {
        thumb.className = 'file-thumb pdf';
        thumb.textContent = 'PDF';
      } else if (item.previewUrl) {
        thumb.className = 'file-thumb';
        const img = document.createElement('img');
        img.src = item.previewUrl;
        img.alt = item.file.name;
        thumb.appendChild(img);
      } else {
        thumb.className = 'file-thumb img-fallback';
        thumb.textContent = 'IMG';
      }

      const info = document.createElement('div');
      info.className = 'file-info';

      const name = document.createElement('div');
      name.className = 'file-name';
      name.textContent = item.file.name;

      const meta = document.createElement('div');
      meta.className = 'file-meta';

      const typeTag = document.createElement('span');
      typeTag.className = `tag ${item.isPdf ? 'tag-pdf' : 'tag-img'}`;
      typeTag.textContent = item.isPdf ? 'PDF' : (item.file.name.split('.').pop() || 'IMG').toUpperCase();

      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(item.file.size);

      meta.append(typeTag, sizeSpan);
      info.append(name, meta);

      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'icon-btn';
      removeBtn.title = 'Hapus dari antrean';
      removeBtn.innerHTML = '✕';
      removeBtn.addEventListener('click', () => removeFile(item.id));

      li.append(thumb, info, removeBtn);
      els.queueList.appendChild(li);
    }

    els.compressBtn.disabled = state.busy;
    els.compressBtn.textContent = `Kompres Sekarang (${state.files.length} file)`;
  }

  function getTargetSizeKB() {
    if (!els.enableTargetSize.checked) return null;
    const val = Number(els.targetSizeInput.value);
    if (!Number.isFinite(val) || val <= 0) return null;
    return els.targetSizeUnit.value === 'MB' ? Math.round(val * 1024) : Math.round(val);
  }

  function startCompression() {
    if (state.busy || state.files.length === 0) return;

    clearAlert();
    state.busy = true;
    els.compressBtn.disabled = true;
    els.compressBtn.textContent = 'Memproses...';
    els.progressSection.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.progressBar.style.width = '8%';
    els.progressTitle.textContent = `Mengunggah ${state.files.length} file...`;
    els.progressSub.textContent = 'File sedang dikirim ke server untuk dikompresi.';

    const formData = new FormData();
    for (const item of state.files) {
      formData.append('files', item.file);
    }

    formData.append('preset', state.preset);
    if (state.preset === 'custom') {
      formData.append('quality', els.qualitySlider.value);
    }
    const targetKB = getTargetSizeKB();
    if (targetKB) {
      formData.append('targetSizeKB', String(targetKB));
    }
    formData.append('imageFormat', els.imageFormat.value);
    if (els.maxWidth.value) formData.append('maxWidth', els.maxWidth.value);
    if (els.maxHeight.value) formData.append('maxHeight', els.maxHeight.value);
    formData.append('stripMetadata', els.stripMetadata.checked ? 'true' : 'false');
    if (els.pdfVersionSelect) {
      formData.append('pdfVersion', els.pdfVersionSelect.value || '1.7');
    }

    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/compress');

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.min(60, Math.round((e.loaded / e.total) * 60));
        els.progressBar.style.width = `${pct}%`;
        if (pct >= 60) {
          els.progressTitle.textContent = 'Mengompresi gambar & dokumen PDF...';
          els.progressSub.textContent = 'Menyesuaikan kualitas dan ukuran target di server.';
          els.progressBar.style.width = '85%';
        }
      }
    };

    xhr.onload = () => {
      state.busy = false;
      els.progressSection.classList.add('hidden');
      els.progressBar.style.width = '0%';

      let payload = null;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && payload) {
        state.currentJobId = payload.jobId;
        renderResults(payload);
        if (window.KompressSaas) window.KompressSaas.refreshSession();
      } else {
        showAlert((payload && payload.error) || `Kompresi gagal (HTTP ${xhr.status}).`);
        if (window.KompressSaas && payload) window.KompressSaas.handleApiUpgrade(payload);
        renderQueue();
      }
    };

    xhr.onerror = () => {
      state.busy = false;
      els.progressSection.classList.add('hidden');
      showAlert('Koneksi ke server terputus. Pastikan server berjalan dan ukuran total tidak melebihi batas proxy.');
      renderQueue();
    };

    xhr.send(formData);
  }

  function renderResults(data) {
    els.queueSection.classList.add('hidden');
    els.resultsSection.classList.remove('hidden');

    const { summary } = data;
    els.sumOriginal.textContent = formatBytes(summary.totalOriginalBytes);
    els.sumCompressed.textContent = formatBytes(summary.totalCompressedBytes);

    if (summary.savedPercent >= 0) {
      els.sumSavedBadge.textContent = `Hemat ${summary.savedPercent}% (${formatBytes(summary.savedBytes)})`;
    } else {
      els.sumSavedBadge.textContent = `Selesai`;
    }

    if (data.zipDownloadUrl && summary.succeeded > 0) {
      els.downloadZipBtn.href = data.zipDownloadUrl;
      els.downloadZipBtn.classList.remove('hidden');
    } else {
      els.downloadZipBtn.classList.add('hidden');
    }

    els.resultsList.innerHTML = '';

    for (const file of data.files) {
      const li = document.createElement('li');
      li.className = 'file-item';

      const thumb = document.createElement('div');
      thumb.className = `file-thumb ${file.type === 'pdf' ? 'pdf' : 'img-fallback'}`;
      thumb.textContent = file.type === 'pdf' ? 'PDF' : 'IMG';

      const info = document.createElement('div');
      info.className = 'file-info';

      const name = document.createElement('div');
      name.className = 'file-name';
      name.textContent = file.outputName || file.originalName;

      const meta = document.createElement('div');
      meta.className = 'file-meta';

      if (file.error) {
        const errTag = document.createElement('span');
        errTag.className = 'tag tag-error';
        errTag.textContent = 'Gagal';
        const errMsg = document.createElement('span');
        errMsg.textContent = file.error;
        meta.append(errTag, errMsg);
      } else {
        const sizeText = document.createElement('span');
        sizeText.textContent = `${formatBytes(file.originalSize)} → ${formatBytes(file.compressedSize)}`;
        meta.append(sizeText);

        const savedTag = document.createElement('span');
        savedTag.className = `tag ${file.savedPercent > 0 ? 'tag-saved' : ''}`;
        savedTag.textContent = file.keptOriginal
          ? 'Sudah Optimal'
          : file.savedPercent >= 0
          ? `-${file.savedPercent}%`
          : `+${Math.abs(file.savedPercent)}%`;
        meta.append(savedTag);

        if (file.dimensions && file.dimensions.width && file.dimensions.height) {
          const dimSpan = document.createElement('span');
          dimSpan.textContent = `${file.dimensions.width}×${file.dimensions.height}px`;
          meta.append(dimSpan);
        }

        if (file.pageCount) {
          const pgSpan = document.createElement('span');
          pgSpan.textContent = `${file.pageCount} hal.${file.pdfVersion ? ` · PDF ${file.pdfVersion}` : ''}`;
          meta.append(pgSpan);
        }

        if (file.targetMet === true) {
          const tTag = document.createElement('span');
          tTag.className = 'tag tag-saved';
          tTag.textContent = 'Sesuai Target';
          meta.append(tTag);
        } else if (file.targetMet === false) {
          const tTag = document.createElement('span');
          tTag.className = 'tag tag-warn';
          tTag.textContent = 'Maksimal Terkompres';
          meta.append(tTag);
        }

        if (file.note) {
          const noteSpan = document.createElement('span');
          noteSpan.textContent = file.note;
          meta.append(noteSpan);
        }
      }

      info.append(name, meta);
      li.append(thumb, info);

      if (!file.error && file.downloadUrl) {
        const dlBtn = document.createElement('a');
        dlBtn.href = `${file.downloadUrl}${file.downloadUrl.includes('?') ? '&' : '?'}stream=1`;
        dlBtn.className = 'btn btn-secondary btn-sm';
        dlBtn.setAttribute('download', file.outputName || '');
        dlBtn.textContent = 'Unduh';
        li.append(dlBtn);
      }

      els.resultsList.appendChild(li);
    }

    const storageText =
      state.storageDriver === 'r2'
        ? 'disimpan privat di Cloudflare R2'
        : 'disimpan sementara di server';
    els.expiryNote.textContent = `Hasil ${storageText} dan otomatis terhapus setelah ${state.limits.cleanupTtlMinutes} menit.`;
    els.compressBtn.disabled = false;
    els.compressBtn.textContent = `Kompres Ulang (${state.files.length} file)`;
  }

  async function loadHealth() {
    try {
      const res = await fetch('/api/health');
      const data = await res.json();
      if (data.limits) {
        state.limits = data.limits;
        els.limitsBadge.textContent = `Maks ${data.limits.maxFileSizeMB} MB/file · ${data.limits.maxBatchFiles} file/batch`;
      }
      if (data.storage) {
        state.storageDriver = data.storage.driver || 'local';
        if (data.storage.driver === 'r2') {
          if (data.storage.ok) {
            els.storageBadge.textContent = 'Storage: Cloudflare R2 (Privat)';
            els.storageBadge.className = 'pill pill-success';
          } else {
            els.storageBadge.textContent = 'Storage: R2 Error (Cek .env)';
            els.storageBadge.className = 'pill pill-warning';
            showAlert(`Koneksi Cloudflare R2 gagal: ${data.storage.error || 'Periksa kredensial di .env'}`);
          }
        } else {
          els.storageBadge.textContent = 'Storage: Lokal';
          els.storageBadge.className = 'pill pill-muted';
        }
      }
      if (data.engines) {
        state.engines = data.engines;
      }
      if (data.ai) {
        state.ai = data.ai;
      }
      if (data.ghostscript) {
        els.engineBadge.textContent =
          data.engines && data.engines.qpdf && data.engines.libreoffice && data.engines.tesseract
            ? 'Engine: Penuh (GS + QPDF + LO + OCR)'
            : 'Engine: Ghostscript Aktif';
        els.engineBadge.className = 'pill pill-success';
      } else {
        els.engineBadge.textContent = 'Engine: Mode Lokal';
        els.engineBadge.className = 'pill pill-warning';
      }
      window.dispatchEvent(new CustomEvent('kompress:health', { detail: data }));
    } catch {
      els.engineBadge.textContent = 'Server tidak terhubung';
      els.engineBadge.className = 'pill pill-warning';
    }
  }

  // Event Bindings
  els.dropzone.addEventListener('click', () => els.fileInput.click());
  els.dropzone.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      els.fileInput.click();
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.add('drag-over');
    });
  });

  ['dragleave', 'drop'].forEach((evt) => {
    els.dropzone.addEventListener(evt, (e) => {
      e.preventDefault();
      els.dropzone.classList.remove('drag-over');
    });
  });

  els.dropzone.addEventListener('drop', (e) => {
    if (e.dataTransfer && e.dataTransfer.files.length > 0) {
      addFiles(e.dataTransfer.files);
    }
  });

  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      addFiles(e.target.files);
      e.target.value = '';
    }
  });

  els.addMoreBtn.addEventListener('click', () => els.fileInput.click());
  els.clearQueueBtn.addEventListener('click', clearQueue);
  els.compressBtn.addEventListener('click', startCompression);

  els.resetBtn.addEventListener('click', () => {
    clearQueue();
    els.resultsSection.classList.add('hidden');
    clearAlert();
  });

  els.presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.presetBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      state.preset = btn.dataset.preset;
      els.customQualityWrap.classList.toggle('hidden', state.preset !== 'custom');
    });
  });

  els.qualitySlider.addEventListener('input', () => {
    els.qualityValue.textContent = `${els.qualitySlider.value}%`;
  });

  els.enableTargetSize.addEventListener('change', () => {
    els.targetSizeWrap.classList.toggle('hidden', !els.enableTargetSize.checked);
  });

  document.querySelectorAll('[data-target-val]').forEach((chip) => {
    chip.addEventListener('click', () => {
      els.targetSizeInput.value = chip.dataset.targetVal;
      els.targetSizeUnit.value = chip.dataset.targetUnit;
    });
  });

  document.querySelectorAll('[data-resize]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const val = chip.dataset.resize;
      els.maxWidth.value = val;
      els.maxHeight.value = val;
    });
  });

  loadHealth();
})();

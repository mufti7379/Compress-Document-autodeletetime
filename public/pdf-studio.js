(() => {
  const TOOL_META = {
    merge: {
      title: 'Gabung PDF (Merge)',
      desc: 'Gabungkan banyak file PDF menjadi satu dokumen. Atur urutannya dengan tombol ↑ / ↓.',
      settingsTitle: 'Pengaturan Gabung PDF',
      accept: '.pdf,application/pdf',
      multiple: true,
      reorderable: true,
      dropHeading: 'Tarik & Lepas Minimal 2 File PDF',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> — bisa atur urutan sebelum digabung',
      runLabel: (n) => `Gabungkan ${n} PDF`,
      minFiles: 2,
      engineKey: null,
    },
    organize: {
      title: 'Kelola Halaman PDF (Split / Ekstrak / Hapus / Putar)',
      desc: 'Ekstrak rentang halaman, pisah tiap halaman menjadi ZIP, hapus halaman, atau putar orientasi.',
      settingsTitle: 'Aksi Halaman PDF',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 Dokumen PDF',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> — jumlah halaman otomatis terdeteksi',
      runLabel: () => 'Proses Halaman PDF',
      minFiles: 1,
      engineKey: null,
    },
    imgpdf: {
      title: 'Konversi Gambar ↔ PDF',
      desc: 'Ubah banyak gambar (JPG/PNG/WebP) menjadi satu PDF, atau konversi halaman PDF menjadi gambar JPG/PNG.',
      settingsTitle: 'Pengaturan Konversi',
      accept: '.jpg,.jpeg,.png,.webp,.avif,image/jpeg,image/png,image/webp,image/avif',
      multiple: true,
      reorderable: true,
      dropHeading: 'Tarik & Lepas Gambar (JPG / PNG / WebP)',
      dropHint: 'atau <span class="link-text">pilih beberapa gambar</span> untuk dijadikan 1 PDF',
      runLabel: (n) => `Buat PDF dari ${n} Gambar`,
      minFiles: 1,
      engineKey: null,
    },
    annotate: {
      title: 'Watermark & Nomor Halaman PDF',
      desc: 'Tambahkan cap watermark teks transparan dan/atau penomoran halaman otomatis pada PDF.',
      settingsTitle: 'Pengaturan Watermark & Nomor',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 Dokumen PDF',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> untuk diberi watermark / nomor halaman',
      runLabel: () => 'Terapkan ke PDF',
      minFiles: 1,
      engineKey: null,
    },
    security: {
      title: 'Kunci & Buka Password PDF',
      desc: 'Enkripsi PDF dengan password AES-256 atau hapus proteksi password dari PDF yang Anda miliki.',
      settingsTitle: 'Pengaturan Keamanan PDF',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 Dokumen PDF',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> untuk dikunci atau dibuka passwordnya',
      runLabel: () => 'Kunci PDF dengan Password',
      minFiles: 1,
      engineKey: 'qpdf',
    },
    office: {
      title: 'Konversi Dokumen Office ke PDF',
      desc: 'Ubah file Word (DOCX), Excel (XLSX), PowerPoint (PPTX), ODT, RTF, atau CSV menjadi PDF siap cetak.',
      settingsTitle: 'Konversi Office → PDF',
      accept: '.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.csv,.txt',
      multiple: true,
      reorderable: false,
      dropHeading: 'Tarik & Lepas Dokumen Office (DOCX, XLSX, PPTX)',
      dropHint: 'atau <span class="link-text">pilih satu atau banyak dokumen</span> sekaligus',
      runLabel: (n) => `Konversi ${n} Dokumen ke PDF`,
      minFiles: 1,
      engineKey: 'libreoffice',
    },
  };

  const studio = {
    activeTool: 'compress',
    files: [],
    orgMode: 'extract',
    imgpdfDir: 'img2pdf',
    secDir: 'protect',
    inspectedInfo: null,
    busy: false,
  };

  const els = {
    tabs: document.querySelectorAll('.tool-tab'),
    compressWorkspace: document.getElementById('compressWorkspace'),
    pdfStudioWorkspace: document.getElementById('pdfStudioWorkspace'),
    title: document.getElementById('studioTitle'),
    desc: document.getElementById('studioDesc'),
    engineTag: document.getElementById('studioEngineTag'),
    dropzone: document.getElementById('studioDropzone'),
    fileInput: document.getElementById('studioFileInput'),
    dropHeading: document.getElementById('studioDropHeading'),
    dropHint: document.getElementById('studioDropHint'),
    alert: document.getElementById('studioAlert'),
    queueSection: document.getElementById('studioQueueSection'),
    queueCount: document.getElementById('studioQueueCount'),
    queueMeta: document.getElementById('studioQueueMeta'),
    queueList: document.getElementById('studioQueueList'),
    addMoreBtn: document.getElementById('studioAddMoreBtn'),
    clearBtn: document.getElementById('studioClearBtn'),
    progress: document.getElementById('studioProgress'),
    progressTitle: document.getElementById('studioProgressTitle'),
    progressBar: document.getElementById('studioProgressBar'),
    resultsSection: document.getElementById('studioResultsSection'),
    resultHeadline: document.getElementById('studioResultHeadline'),
    zipBtn: document.getElementById('studioZipBtn'),
    resetBtn: document.getElementById('studioResetBtn'),
    resultsList: document.getElementById('studioResultsList'),
    expiryNote: document.getElementById('studioExpiryNote'),
    settingsTitle: document.getElementById('studioSettingsTitle'),
    optPanels: document.querySelectorAll('.studio-opt'),
    runBtn: document.getElementById('studioRunBtn'),

    // Tool inputs
    mergeOutputName: document.getElementById('mergeOutputName'),
    orgModeBtns: document.querySelectorAll('.org-mode-btn'),
    orgPagesInput: document.getElementById('orgPagesInput'),
    orgRotateWrap: document.getElementById('orgRotateWrap'),
    orgAngleSelect: document.getElementById('orgAngleSelect'),

    imgpdfDirBtns: document.querySelectorAll('[data-imgpdf-dir]'),
    img2pdfOpts: document.getElementById('img2pdfOpts'),
    pdf2imgOpts: document.getElementById('pdf2imgOpts'),
    i2pPageSize: document.getElementById('i2pPageSize'),
    i2pOrientation: document.getElementById('i2pOrientation'),
    i2pMargin: document.getElementById('i2pMargin'),
    i2pOutputName: document.getElementById('i2pOutputName'),
    p2iFormat: document.getElementById('p2iFormat'),
    p2iDpi: document.getElementById('p2iDpi'),
    p2iPages: document.getElementById('p2iPages'),

    wmText: document.getElementById('wmText'),
    wmPosition: document.getElementById('wmPosition'),
    wmColor: document.getElementById('wmColor'),
    wmSize: document.getElementById('wmSize'),
    wmOpacity: document.getElementById('wmOpacity'),
    enablePageNumbers: document.getElementById('enablePageNumbers'),
    pageNumWrap: document.getElementById('pageNumWrap'),
    pnFormat: document.getElementById('pnFormat'),
    pnPosition: document.getElementById('pnPosition'),
    pnStart: document.getElementById('pnStart'),
    annPages: document.getElementById('annPages'),

    secDirBtns: document.querySelectorAll('[data-sec-dir]'),
    protectOpts: document.getElementById('protectOpts'),
    unlockOpts: document.getElementById('unlockOpts'),
    secUserPass: document.getElementById('secUserPass'),
    secOwnerPass: document.getElementById('secOwnerPass'),
    secAllowPrint: document.getElementById('secAllowPrint'),
    secAllowCopy: document.getElementById('secAllowCopy'),
    secUnlockPass: document.getElementById('secUnlockPass'),
  };

  function getContext() {
    return (
      window.KompressContext || {
        limits: { maxFileSizeMB: 50, maxBatchFiles: 20, cleanupTtlMinutes: 30 },
        storageDriver: 'local',
        engines: {},
      }
    );
  }

  function formatBytes(bytes) {
    if (!bytes) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return `${val >= 100 || i === 0 ? val.toFixed(0) : val.toFixed(i === 1 ? 1 : 2)} ${units[i]}`;
  }

  function showAlert(msg) {
    els.alert.textContent = msg;
    els.alert.classList.remove('hidden');
  }

  function clearAlert() {
    els.alert.classList.add('hidden');
    els.alert.textContent = '';
  }

  function getEffectiveMeta() {
    const base = { ...TOOL_META[studio.activeTool] };
    if (studio.activeTool === 'imgpdf' && studio.imgpdfDir === 'pdf2img') {
      base.accept = '.pdf,application/pdf';
      base.multiple = false;
      base.reorderable = false;
      base.dropHeading = 'Tarik & Lepas 1 File PDF';
      base.dropHint = 'atau <span class="link-text">pilih file PDF</span> untuk diubah menjadi gambar JPG/PNG';
      base.runLabel = () => 'Konversi PDF ke Gambar';
      base.engineKey = 'pdftoppm';
    }
    if (studio.activeTool === 'security' && studio.secDir === 'unlock') {
      base.runLabel = () => 'Buka Password PDF';
    }
    return base;
  }

  function updateEngineTag() {
    if (studio.activeTool === 'compress') return;
    const meta = getEffectiveMeta();
    const engines = getContext().engines || {};

    if (!meta.engineKey) {
      els.engineTag.classList.add('hidden');
      return;
    }

    let ok = Boolean(engines[meta.engineKey]);
    if (meta.engineKey === 'pdftoppm') {
      ok = Boolean(engines.pdftoppm || engines.ghostscript);
    }

    const names = {
      pdftoppm: 'Engine: Poppler / GS',
      qpdf: 'Engine: QPDF AES-256',
      libreoffice: 'Engine: LibreOffice Headless',
    };
    els.engineTag.textContent = ok
      ? `${names[meta.engineKey]} Aktif`
      : `${names[meta.engineKey]} (Aktif di Docker)`;
    els.engineTag.className = `pill ${ok ? 'pill-success' : 'pill-warning'}`;
    els.engineTag.classList.remove('hidden');
  }

  function clearFiles() {
    for (const item of studio.files) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    studio.files = [];
    studio.inspectedInfo = null;
    renderQueue();
  }

  function switchTool(tool) {
    studio.activeTool = tool;
    els.tabs.forEach((btn) => btn.classList.toggle('active', btn.dataset.tool === tool));

    if (tool === 'compress') {
      els.compressWorkspace.classList.remove('hidden');
      els.pdfStudioWorkspace.classList.add('hidden');
      return;
    }

    els.compressWorkspace.classList.add('hidden');
    els.pdfStudioWorkspace.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    clearAlert();
    clearFiles();

    els.optPanels.forEach((p) => p.classList.toggle('hidden', p.dataset.opt !== tool));
    syncToolUI();
  }

  function syncToolUI() {
    const meta = getEffectiveMeta();
    els.title.textContent = meta.title;
    els.desc.textContent = meta.desc;
    els.settingsTitle.textContent = meta.settingsTitle;
    els.dropHeading.textContent = meta.dropHeading;
    els.dropHint.innerHTML = meta.dropHint;
    els.fileInput.accept = meta.accept;
    els.fileInput.multiple = meta.multiple;
    els.addMoreBtn.classList.toggle('hidden', !meta.multiple);
    updateEngineTag();
    renderQueue();
  }

  async function inspectSinglePdf(file) {
    studio.inspectedInfo = null;
    const fd = new FormData();
    fd.append('file', file);
    try {
      const res = await fetch('/api/pdf/inspect', { method: 'POST', body: fd });
      if (res.ok) {
        studio.inspectedInfo = await res.json();
        renderQueue();
      }
    } catch {
      // Ignore inspection errors
    }
  }

  function addFiles(fileList) {
    clearAlert();
    const meta = getEffectiveMeta();
    const { limits } = getContext();
    const maxBytes = limits.maxFileSizeMB * 1024 * 1024;
    const incoming = Array.from(fileList);
    const warnings = [];

    if (!meta.multiple) {
      clearFiles();
    }

    for (const file of incoming) {
      if (studio.files.length >= limits.maxBatchFiles) {
        warnings.push(`Maksimal ${limits.maxBatchFiles} file per proses.`);
        break;
      }
      if (file.size > maxBytes) {
        warnings.push(`"${file.name}" melebihi batas ${limits.maxFileSizeMB} MB.`);
        continue;
      }
      const isImage = file.type.startsWith('image/');
      const previewUrl = isImage ? URL.createObjectURL(file) : null;
      studio.files.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        previewUrl,
      });
      if (!meta.multiple) break;
    }

    if (warnings.length > 0) showAlert(warnings.join(' '));
    renderQueue();

    // Auto-inspect page count for single-PDF tools
    if (
      studio.files.length === 1 &&
      !meta.multiple &&
      studio.files[0].file.name.toLowerCase().endsWith('.pdf')
    ) {
      inspectSinglePdf(studio.files[0].file);
    }
  }

  function moveFile(index, delta) {
    const target = index + delta;
    if (target < 0 || target >= studio.files.length) return;
    const temp = studio.files[index];
    studio.files[index] = studio.files[target];
    studio.files[target] = temp;
    renderQueue();
  }

  function removeFile(id) {
    const idx = studio.files.findIndex((f) => f.id === id);
    if (idx !== -1) {
      if (studio.files[idx].previewUrl) URL.revokeObjectURL(studio.files[idx].previewUrl);
      studio.files.splice(idx, 1);
      studio.inspectedInfo = null;
      renderQueue();
    }
  }

  function renderQueue() {
    if (studio.activeTool === 'compress') return;
    const meta = getEffectiveMeta();
    els.queueList.innerHTML = '';

    if (studio.files.length === 0) {
      els.queueSection.classList.add('hidden');
      els.runBtn.disabled = true;
      els.runBtn.textContent = 'Pilih File untuk Mulai';
      return;
    }

    els.queueSection.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.queueCount.textContent = String(studio.files.length);

    const totalSize = studio.files.reduce((sum, x) => sum + x.file.size, 0);
    let metaLine = `Total: ${formatBytes(totalSize)}`;
    if (studio.inspectedInfo) {
      if (studio.inspectedInfo.encrypted) {
        metaLine += ' · Dokumen terkunci password';
      } else if (studio.inspectedInfo.pageCount) {
        metaLine += ` · ${studio.inspectedInfo.pageCount} halaman terdeteksi`;
      }
    }
    els.queueMeta.textContent = metaLine;

    studio.files.forEach((item, index) => {
      const li = document.createElement('li');
      li.className = 'file-item';

      const ext = (item.file.name.split('.').pop() || '').toLowerCase();
      const thumb = document.createElement('div');
      if (item.previewUrl) {
        thumb.className = 'file-thumb';
        const img = document.createElement('img');
        img.src = item.previewUrl;
        img.alt = item.file.name;
        thumb.appendChild(img);
      } else if (ext === 'pdf') {
        thumb.className = 'file-thumb pdf';
        thumb.textContent = 'PDF';
      } else {
        thumb.className = 'file-thumb office';
        thumb.textContent = ext.toUpperCase().slice(0, 4) || 'DOC';
      }

      const info = document.createElement('div');
      info.className = 'file-info';
      const name = document.createElement('div');
      name.className = 'file-name';
      name.textContent = meta.reorderable ? `${index + 1}. ${item.file.name}` : item.file.name;

      const fmeta = document.createElement('div');
      fmeta.className = 'file-meta';
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(item.file.size);
      fmeta.appendChild(sizeSpan);

      if (studio.inspectedInfo && studio.files.length === 1) {
        const badge = document.createElement('span');
        badge.className = `tag ${studio.inspectedInfo.encrypted ? 'tag-warn' : 'tag-saved'}`;
        badge.textContent = studio.inspectedInfo.encrypted
          ? 'Terkunci Password'
          : `${studio.inspectedInfo.pageCount} halaman`;
        fmeta.appendChild(badge);
      }

      info.append(name, fmeta);

      const controls = document.createElement('div');
      controls.className = 'reorder-group';

      if (meta.reorderable && studio.files.length > 1) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'icon-btn';
        upBtn.title = 'Naikkan urutan';
        upBtn.textContent = '↑';
        upBtn.disabled = index === 0;
        upBtn.addEventListener('click', () => moveFile(index, -1));

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'icon-btn';
        downBtn.title = 'Turunkan urutan';
        downBtn.textContent = '↓';
        downBtn.disabled = index === studio.files.length - 1;
        downBtn.addEventListener('click', () => moveFile(index, 1));

        controls.append(upBtn, downBtn);
      }

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'icon-btn';
      rmBtn.title = 'Hapus';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => removeFile(item.id));
      controls.appendChild(rmBtn);

      li.append(thumb, info, controls);
      els.queueList.appendChild(li);
    });

    const ready = studio.files.length >= meta.minFiles && !studio.busy;
    els.runBtn.disabled = !ready;
    els.runBtn.textContent =
      studio.files.length < meta.minFiles
        ? `Minimal ${meta.minFiles} file diperlukan`
        : meta.runLabel(studio.files.length);
  }

  function buildRequest() {
    const fd = new FormData();
    const t = studio.activeTool;

    if (t === 'merge') {
      studio.files.forEach((x) => fd.append('files', x.file));
      if (els.mergeOutputName.value.trim()) fd.append('outputName', els.mergeOutputName.value.trim());
      return { url: '/api/pdf/merge', fd, label: 'Menggabungkan file PDF...' };
    }

    if (t === 'organize') {
      fd.append('file', studio.files[0].file);
      fd.append('mode', studio.orgMode);
      fd.append('pages', els.orgPagesInput.value.trim());
      fd.append('angle', els.orgAngleSelect.value);
      return { url: '/api/pdf/organize', fd, label: 'Mengelola halaman PDF...' };
    }

    if (t === 'imgpdf') {
      if (studio.imgpdfDir === 'img2pdf') {
        studio.files.forEach((x) => fd.append('files', x.file));
        fd.append('pageSize', els.i2pPageSize.value);
        fd.append('orientation', els.i2pOrientation.value);
        fd.append('margin', els.i2pMargin.value || '24');
        if (els.i2pOutputName.value.trim()) fd.append('outputName', els.i2pOutputName.value.trim());
        return { url: '/api/pdf/images-to-pdf', fd, label: 'Menggabungkan gambar menjadi PDF...' };
      }
      fd.append('file', studio.files[0].file);
      fd.append('format', els.p2iFormat.value);
      fd.append('dpi', els.p2iDpi.value);
      if (els.p2iPages.value.trim()) fd.append('pages', els.p2iPages.value.trim());
      return { url: '/api/pdf/pdf-to-images', fd, label: 'Merender halaman PDF menjadi gambar...' };
    }

    if (t === 'annotate') {
      fd.append('file', studio.files[0].file);
      fd.append('watermarkText', els.wmText.value.trim());
      fd.append('watermarkPosition', els.wmPosition.value);
      fd.append('watermarkColor', els.wmColor.value);
      fd.append('watermarkSize', els.wmSize.value);
      fd.append('watermarkOpacity', els.wmOpacity.value);
      fd.append('addPageNumbers', els.enablePageNumbers.checked ? 'true' : 'false');
      fd.append('pageNumberFormat', els.pnFormat.value);
      fd.append('pageNumberPosition', els.pnPosition.value);
      fd.append('pageNumberStart', els.pnStart.value || '1');
      if (els.annPages.value.trim()) fd.append('pages', els.annPages.value.trim());
      return { url: '/api/pdf/annotate', fd, label: 'Menerapkan watermark & nomor halaman...' };
    }

    if (t === 'security') {
      fd.append('file', studio.files[0].file);
      if (studio.secDir === 'protect') {
        fd.append('userPassword', els.secUserPass.value);
        fd.append('ownerPassword', els.secOwnerPass.value);
        fd.append('allowPrint', els.secAllowPrint.checked ? 'true' : 'false');
        fd.append('allowCopy', els.secAllowCopy.checked ? 'true' : 'false');
        return { url: '/api/pdf/protect', fd, label: 'Mengenkripsi PDF (AES-256)...' };
      }
      fd.append('password', els.secUnlockPass.value);
      return { url: '/api/pdf/unlock', fd, label: 'Membuka proteksi password PDF...' };
    }

    if (t === 'office') {
      studio.files.forEach((x) => fd.append('files', x.file));
      return { url: '/api/pdf/office-to-pdf', fd, label: 'Mengonversi dokumen Office ke PDF (LibreOffice)...' };
    }

    return null;
  }

  function runTool() {
    if (studio.busy || studio.files.length === 0) return;
    const reqInfo = buildRequest();
    if (!reqInfo) return;

    clearAlert();
    studio.busy = true;
    els.runBtn.disabled = true;
    els.runBtn.textContent = 'Memproses...';
    els.progress.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.progressTitle.textContent = reqInfo.label;
    els.progressBar.style.width = '15%';

    const xhr = new XMLHttpRequest();
    xhr.open('POST', reqInfo.url);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) {
        const pct = Math.min(60, Math.round((e.loaded / e.total) * 60));
        els.progressBar.style.width = `${pct}%`;
        if (pct >= 60) els.progressBar.style.width = '85%';
      }
    };

    xhr.onload = () => {
      studio.busy = false;
      els.progress.classList.add('hidden');
      els.progressBar.style.width = '0%';

      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }

      if (xhr.status >= 200 && xhr.status < 300 && data) {
        renderResults(data);
      } else {
        showAlert((data && data.error) || `Proses gagal (HTTP ${xhr.status}).`);
        renderQueue();
      }
    };

    xhr.onerror = () => {
      studio.busy = false;
      els.progress.classList.add('hidden');
      showAlert('Koneksi ke server terputus saat memproses dokumen.');
      renderQueue();
    };

    xhr.send(reqInfo.fd);
  }

  function renderResults(data) {
    els.queueSection.classList.add('hidden');
    els.resultsSection.classList.remove('hidden');

    const count = (data.files || []).length;
    els.resultHeadline.textContent = `${count} file berhasil dibuat`;

    if (data.zipDownloadUrl && count > 1) {
      els.zipBtn.href = data.zipDownloadUrl;
      els.zipBtn.classList.remove('hidden');
    } else {
      els.zipBtn.classList.add('hidden');
    }

    els.resultsList.innerHTML = '';
    for (const file of data.files || []) {
      const li = document.createElement('li');
      li.className = 'file-item';

      const isPdf = (file.mimeType || '').includes('pdf');
      const thumb = document.createElement('div');
      thumb.className = `file-thumb ${isPdf ? 'pdf' : 'img-fallback'}`;
      thumb.textContent = isPdf ? 'PDF' : 'IMG';

      const info = document.createElement('div');
      info.className = 'file-info';

      const name = document.createElement('div');
      name.className = 'file-name';
      name.textContent = file.outputName;

      const meta = document.createElement('div');
      meta.className = 'file-meta';
      const sizeSpan = document.createElement('span');
      sizeSpan.textContent = formatBytes(file.size);
      meta.appendChild(sizeSpan);

      if (file.detail) {
        const tag = document.createElement('span');
        tag.className = 'tag tag-saved';
        tag.textContent = file.detail;
        meta.appendChild(tag);
      }

      info.append(name, meta);

      const dlBtn = document.createElement('a');
      dlBtn.href = file.downloadUrl;
      dlBtn.className = 'btn btn-primary btn-sm';
      dlBtn.setAttribute('download', file.outputName || '');
      dlBtn.textContent = 'Unduh';

      li.append(thumb, info, dlBtn);
      els.resultsList.appendChild(li);
    }

    const ctx = getContext();
    const storageText =
      ctx.storageDriver === 'r2'
        ? 'disimpan privat di Cloudflare R2'
        : 'disimpan sementara di server';
    els.expiryNote.textContent = `Hasil ${storageText} dan otomatis terhapus setelah ${ctx.limits.cleanupTtlMinutes} menit.`;
    els.runBtn.disabled = false;
    els.runBtn.textContent = 'Proses Ulang';
  }

  // Event bindings
  els.tabs.forEach((btn) => {
    btn.addEventListener('click', () => switchTool(btn.dataset.tool));
  });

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
    if (e.dataTransfer && e.dataTransfer.files.length > 0) addFiles(e.dataTransfer.files);
  });
  els.fileInput.addEventListener('change', (e) => {
    if (e.target.files.length > 0) {
      addFiles(e.target.files);
      e.target.value = '';
    }
  });

  els.addMoreBtn.addEventListener('click', () => els.fileInput.click());
  els.clearBtn.addEventListener('click', clearFiles);
  els.runBtn.addEventListener('click', runTool);
  els.resetBtn.addEventListener('click', () => {
    clearFiles();
    els.resultsSection.classList.add('hidden');
    clearAlert();
  });

  // Organize mode buttons
  els.orgModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.orgModeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.orgMode = btn.dataset.orgMode;
      els.orgRotateWrap.classList.toggle('hidden', studio.orgMode !== 'rotate');
    });
  });

  // Img <-> PDF direction switch
  els.imgpdfDirBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.imgpdfDirBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.imgpdfDir = btn.dataset.imgpdfDir;
      els.img2pdfOpts.classList.toggle('hidden', studio.imgpdfDir !== 'img2pdf');
      els.pdf2imgOpts.classList.toggle('hidden', studio.imgpdfDir !== 'pdf2img');
      clearFiles();
      syncToolUI();
    });
  });

  // Watermark page numbers toggle
  els.enablePageNumbers.addEventListener('change', () => {
    els.pageNumWrap.classList.toggle('hidden', !els.enablePageNumbers.checked);
  });

  // Security protect / unlock switch
  els.secDirBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.secDirBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.secDir = btn.dataset.secDir;
      els.protectOpts.classList.toggle('hidden', studio.secDir !== 'protect');
      els.unlockOpts.classList.toggle('hidden', studio.secDir !== 'unlock');
      syncToolUI();
    });
  });

  window.addEventListener('kompress:health', updateEngineTag);
})();

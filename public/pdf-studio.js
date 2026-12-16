(() => {
  const TOOL_META = {
    ai: {
      title: 'AI Dokumen — Tanya, Jabarkan & Bedah Isi PDF',
      desc: 'Unggah PDF lalu tanyakan apa pun secara mendalam. Lanjutkan diskusi di thread tanya jawab tanpa upload ulang.',
      settingsTitle: 'Pengaturan AI Dokumen',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas Dokumen PDF untuk Dibedah AI',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> — coba gratis 1 dokumen/hari + 2 pertanyaan lanjutan',
      runLabel: (n) => (n > 1 ? `Analisis ${n} PDF dengan AI` : 'Jabarkan & Analisis PDF'),
      minFiles: 1,
      proOnly: false,
      engineKey: 'ai',
    },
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
      proOnly: false,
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
      proOnly: false,
      engineKey: null,
    },
    visual: {
      title: 'Editor Visual Halaman PDF',
      desc: 'Lihat preview tiap halaman, drag & drop untuk ubah urutan, putar 90°, atau hapus halaman langsung.',
      settingsTitle: 'Editor Visual',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 File PDF untuk Diedit Secara Visual',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> — thumbnail halaman akan dimuat otomatis',
      runLabel: () => 'Simpan PDF Baru',
      minFiles: 1,
      proOnly: true,
      engineKey: null,
    },
    sign: {
      title: 'Tanda Tangan Digital (E-Signature)',
      desc: 'Buat tanda tangan (gambar / ketik / upload), posisikan langsung di halaman PDF, lalu simpan.',
      settingsTitle: 'Buat & Atur Tanda Tangan',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 Dokumen PDF untuk Ditandatangani',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> — lalu klik/seret posisi tanda tangan',
      runLabel: () => 'Stempel Tanda Tangan ke PDF',
      minFiles: 1,
      proOnly: true,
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
      proOnly: false,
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
      proOnly: false,
      engineKey: null,
    },
    pdf2word: {
      title: 'Konversi PDF ke Word (DOCX)',
      desc: 'Ubah file PDF menjadi dokumen Microsoft Word (.docx) yang dapat diedit ulang.',
      settingsTitle: 'PDF → Word (.docx)',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 Dokumen PDF',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> untuk dikonversi ke DOCX',
      runLabel: () => 'Konversi ke Word (.docx)',
      minFiles: 1,
      proOnly: true,
      engineKey: 'libreoffice',
    },
    ocr: {
      title: 'OCR Scan PDF (Indonesia & Inggris)',
      desc: 'Kenali teks dari PDF hasil scan gambar menjadi Searchable PDF + file teks (.txt).',
      settingsTitle: 'Pengaturan OCR',
      accept: '.pdf,application/pdf',
      multiple: false,
      reorderable: false,
      dropHeading: 'Tarik & Lepas 1 PDF Hasil Scan',
      dropHint: 'atau <span class="link-text">pilih file PDF</span> untuk dipindai teksnya (OCR)',
      runLabel: () => 'Jalankan OCR Sekarang',
      minFiles: 1,
      proOnly: true,
      engineKey: 'tesseract',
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
      proOnly: true,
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
      proOnly: true,
      engineKey: 'libreoffice',
    },
  };

  const studio = {
    activeTool: 'compress',
    files: [],
    aiMode: 'qa',
    aiSessionId: null,
    aiChatBusy: false,
    lastAiMarkdown: '',
    orgMode: 'extract',
    imgpdfDir: 'img2pdf',
    secDir: 'protect',
    inspectedInfo: null,
    busy: false,

    // Visual page editor state
    visualOriginalPages: [],
    visualPages: [],
    dragIndex: null,

    // E-Signature state
    sigMode: 'draw',
    sigInk: '#0f172a',
    sigDataUrl: null,
    sigPages: [],
    sigCurrentPageIdx: 0,
    sigXRatio: 0.58,
    sigYRatio: 0.76,
    sigWidthRatio: 0.24,
  };

  const els = {
    tabs: document.querySelectorAll('.tool-tab'),
    compressWorkspace: document.getElementById('compressWorkspace'),
    pdfStudioWorkspace: document.getElementById('pdfStudioWorkspace'),
    bgRemoverWorkspace: document.getElementById('bgRemoverWorkspace'),
    title: document.getElementById('studioTitle'),
    desc: document.getElementById('studioDesc'),
    proTag: document.getElementById('studioProTag'),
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

    visualEditorSection: document.getElementById('visualEditorSection'),
    visualPageCount: document.getElementById('visualPageCount'),
    visualGrid: document.getElementById('visualGrid'),
    visualRestoreBtn: document.getElementById('visualRestoreBtn'),

    signStageSection: document.getElementById('signStageSection'),
    signPrevPage: document.getElementById('signPrevPage'),
    signNextPage: document.getElementById('signNextPage'),
    signPageLabel: document.getElementById('signPageLabel'),
    signPageStage: document.getElementById('signPageStage'),
    signPageImg: document.getElementById('signPageImg'),
    signPageFallback: document.getElementById('signPageFallback'),
    signOverlayBox: document.getElementById('signOverlayBox'),
    signOverlayImg: document.getElementById('signOverlayImg'),
    signOverlayCaption: document.getElementById('signOverlayCaption'),

    sigModeBtns: document.querySelectorAll('[data-sig-mode]'),
    sigDrawWrap: document.getElementById('sigDrawWrap'),
    sigTypeWrap: document.getElementById('sigTypeWrap'),
    sigUploadWrap: document.getElementById('sigUploadWrap'),
    sigCanvas: document.getElementById('sigCanvas'),
    sigColorDots: document.querySelectorAll('.color-dot'),
    sigClearBtn: document.getElementById('sigClearBtn'),
    sigTypeInput: document.getElementById('sigTypeInput'),
    sigUploadInput: document.getElementById('sigUploadInput'),
    sigWidthSlider: document.getElementById('sigWidthSlider'),
    sigWidthVal: document.getElementById('sigWidthVal'),
    sigCaptionInput: document.getElementById('sigCaptionInput'),
    sigAllPages: document.getElementById('sigAllPages'),

    progress: document.getElementById('studioProgress'),
    progressTitle: document.getElementById('studioProgressTitle'),
    progressBar: document.getElementById('studioProgressBar'),
    resultsSection: document.getElementById('studioResultsSection'),
    resultHeadline: document.getElementById('studioResultHeadline'),
    zipBtn: document.getElementById('studioZipBtn'),
    resetBtn: document.getElementById('studioResetBtn'),
    resultsList: document.getElementById('studioResultsList'),
    aiResultBox: document.getElementById('aiResultBox'),
    aiMetaPills: document.getElementById('aiMetaPills'),
    exportAiMdBtn: document.getElementById('exportAiMdBtn'),
    aiFreeLimitBanner: document.getElementById('aiFreeLimitBanner'),
    aiFreeLimitText: document.getElementById('aiFreeLimitText'),
    aiUpgradeBtn: document.getElementById('aiUpgradeBtn'),
    aiInvoiceTableWrap: document.getElementById('aiInvoiceTableWrap'),
    aiChatThread: document.getElementById('aiChatThread'),
    aiFollowupWrap: document.getElementById('aiFollowupWrap'),
    aiFollowupBadge: document.getElementById('aiFollowupBadge'),
    aiFollowupInput: document.getElementById('aiFollowupInput'),
    aiFollowupSendBtn: document.getElementById('aiFollowupSendBtn'),
    aiFollowupWebSearch: document.getElementById('aiFollowupWebSearch'),
    aiFollowupAlert: document.getElementById('aiFollowupAlert'),
    copyAiBtn: document.getElementById('copyAiBtn'),
    ocrPreviewBox: document.getElementById('ocrPreviewBox'),
    ocrPreviewText: document.getElementById('ocrPreviewText'),
    copyOcrBtn: document.getElementById('copyOcrBtn'),
    expiryNote: document.getElementById('studioExpiryNote'),
    settingsTitle: document.getElementById('studioSettingsTitle'),
    optPanels: document.querySelectorAll('.studio-opt'),
    runBtn: document.getElementById('studioRunBtn'),

    mergeOutputName: document.getElementById('mergeOutputName'),
    aiModeBtns: document.querySelectorAll('.ai-mode-btn'),
    aiWebSearchToggle: document.getElementById('aiWebSearchToggle'),
    aiDepthSelect: document.getElementById('aiDepthSelect'),
    aiLangSelect: document.getElementById('aiLangSelect'),
    aiQuestionInput: document.getElementById('aiQuestionInput'),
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

    ocrLang: document.getElementById('ocrLang'),
    ocrDpi: document.getElementById('ocrDpi'),
    ocrPages: document.getElementById('ocrPages'),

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
        limits: { maxFileSizeMB: 100, maxBatchFiles: 20, cleanupTtlMinutes: 30 },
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
    if (studio.activeTool === 'ai' && studio.aiMode === 'invoice') {
      base.multiple = true;
      base.dropHeading = 'Tarik & Lepas 1 atau Banyak PDF Invoice / Kwitansi';
      base.dropHint =
        'atau <span class="link-text">pilih file PDF</span> — Pro mendukung ekstrak banyak invoice sekaligus ke 1 Excel (.csv)';
      base.runLabel = (n) => (n > 1 ? `Ekstrak ${n} Invoice ke Excel` : 'Ekstrak Invoice ke Excel');
    }
    if (studio.activeTool === 'imgpdf' && studio.imgpdfDir === 'pdf2img') {
      base.accept = '.pdf,application/pdf';
      base.multiple = false;
      base.reorderable = false;
      base.dropHeading = 'Tarik & Lepas 1 File PDF';
      base.dropHint = 'atau <span class="link-text">pilih file PDF</span> untuk diubah menjadi gambar JPG/PNG';
      base.runLabel = () => 'Konversi PDF ke Gambar';
      base.proOnly = true;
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

    els.proTag.classList.toggle('hidden', !meta.proOnly);

    if (!meta.engineKey) {
      els.engineTag.classList.add('hidden');
      return;
    }

    if (meta.engineKey === 'ai') {
      const ai = getContext().ai || {};
      els.engineTag.textContent = ai.configured
        ? `AI Aktif: ${ai.provider === 'gemini' ? 'Gemini' : 'OpenAI'} (${ai.model || 'auto'})`
        : 'AI Belum Diset (Isi GEMINI_API_KEY di .env)';
      els.engineTag.className = `pill ${ai.configured ? 'pill-success' : 'pill-warning'}`;
      els.engineTag.classList.remove('hidden');
      return;
    }

    let ok = Boolean(engines[meta.engineKey]);
    if (meta.engineKey === 'pdftoppm') {
      ok = Boolean(engines.pdftoppm || engines.ghostscript);
    } else if (meta.engineKey === 'tesseract') {
      ok = Boolean(engines.rapidocr || engines.tesseract);
    }

    const ocrLabel = engines.rapidocr ? 'RapidOCR (PP-OCRv5/v4)' : 'Tesseract OCR';
    const names = {
      pdftoppm: 'Poppler / GS',
      qpdf: 'QPDF AES-256',
      libreoffice: engines.rapidocr ? 'LibreOffice + RapidOCR' : 'LibreOffice',
      tesseract: ocrLabel,
    };
    els.engineTag.textContent = ok
      ? `Engine: ${names[meta.engineKey]} Aktif`
      : `Engine: ${names[meta.engineKey]} (Aktif di Docker)`;
    els.engineTag.className = `pill ${ok ? 'pill-success' : 'pill-warning'}`;
    els.engineTag.classList.remove('hidden');
  }

  function clearFiles() {
    for (const item of studio.files) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
    studio.files = [];
    studio.inspectedInfo = null;
    studio.visualOriginalPages = [];
    studio.visualPages = [];
    studio.sigPages = [];
    studio.sigCurrentPageIdx = 0;
    els.visualEditorSection.classList.add('hidden');
    els.signStageSection.classList.add('hidden');
    renderQueue();
  }

  function switchTool(tool) {
    studio.activeTool = tool;
    els.tabs.forEach((btn) => btn.classList.toggle('active', btn.dataset.tool === tool));

    if (tool === 'compress') {
      els.compressWorkspace.classList.remove('hidden');
      els.pdfStudioWorkspace.classList.add('hidden');
      if (els.bgRemoverWorkspace) els.bgRemoverWorkspace.classList.add('hidden');
      return;
    }

    if (tool === 'removebg') {
      els.compressWorkspace.classList.add('hidden');
      els.pdfStudioWorkspace.classList.add('hidden');
      if (els.bgRemoverWorkspace) els.bgRemoverWorkspace.classList.remove('hidden');
      return;
    }

    els.compressWorkspace.classList.add('hidden');
    if (els.bgRemoverWorkspace) els.bgRemoverWorkspace.classList.add('hidden');
    els.pdfStudioWorkspace.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.ocrPreviewBox.classList.add('hidden');
    if (els.aiResultBox) els.aiResultBox.classList.add('hidden');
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
      // Ignore
    }
  }

  async function loadThumbnailsForTool(file, mode) {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('dpi', mode === 'sign' ? '120' : '60');
    fd.append('maxPages', '30');
    try {
      const res = await fetch('/api/pdf/thumbnails', { method: 'POST', body: fd });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.error || 'Gagal memuat preview halaman PDF.');
        return;
      }
      if (mode === 'visual') {
        studio.visualOriginalPages = data.pages.map((p) => ({ ...p, extraRotate: 0 }));
        studio.visualPages = data.pages.map((p) => ({ ...p, extraRotate: 0 }));
        renderVisualGrid();
      } else if (mode === 'sign') {
        studio.sigPages = data.pages || [];
        studio.sigCurrentPageIdx = 0;
        renderSignStage();
      }
    } catch {
      showAlert('Gagal memuat thumbnail halaman PDF.');
    }
  }

  function renderVisualGrid() {
    els.visualEditorSection.classList.toggle('hidden', studio.visualPages.length === 0);
    els.visualPageCount.textContent = String(studio.visualPages.length);
    els.visualGrid.innerHTML = '';

    studio.visualPages.forEach((p, idx) => {
      const card = document.createElement('div');
      card.className = 'visual-card';
      card.draggable = true;

      card.addEventListener('dragstart', () => {
        studio.dragIndex = idx;
        card.classList.add('dragging');
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
      });
      card.addEventListener('dragover', (e) => e.preventDefault());
      card.addEventListener('drop', (e) => {
        e.preventDefault();
        if (studio.dragIndex === null || studio.dragIndex === idx) return;
        const [moved] = studio.visualPages.splice(studio.dragIndex, 1);
        studio.visualPages.splice(idx, 0, moved);
        studio.dragIndex = null;
        renderVisualGrid();
      });

      const thumbWrap = document.createElement('div');
      thumbWrap.className = 'visual-thumb-wrap';
      if (p.thumbnailDataUrl) {
        const img = document.createElement('img');
        img.src = p.thumbnailDataUrl;
        img.alt = `Halaman ${p.pageNumber}`;
        img.style.transform = `rotate(${p.extraRotate}deg)`;
        thumbWrap.appendChild(img);
      } else {
        const ph = document.createElement('div');
        ph.className = 'visual-thumb-placeholder';
        ph.style.transform = `rotate(${p.extraRotate}deg)`;
        ph.innerHTML = `Hal. ${p.pageNumber}<br/><span class="muted-sm">${p.width}×${p.height}</span>`;
        thumbWrap.appendChild(ph);
      }

      const footer = document.createElement('div');
      footer.className = 'visual-card-footer';
      const label = document.createElement('span');
      label.textContent = `#${idx + 1} (Asli ${p.pageNumber})`;

      const actions = document.createElement('div');
      actions.className = 'visual-actions';

      const leftBtn = document.createElement('button');
      leftBtn.type = 'button';
      leftBtn.textContent = '←';
      leftBtn.title = 'Geser kiri';
      leftBtn.disabled = idx === 0;
      leftBtn.addEventListener('click', () => {
        const [m] = studio.visualPages.splice(idx, 1);
        studio.visualPages.splice(idx - 1, 0, m);
        renderVisualGrid();
      });

      const rotBtn = document.createElement('button');
      rotBtn.type = 'button';
      rotBtn.textContent = '↻';
      rotBtn.title = 'Putar 90°';
      rotBtn.addEventListener('click', () => {
        p.extraRotate = (p.extraRotate + 90) % 360;
        renderVisualGrid();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.textContent = '✕';
      delBtn.title = 'Hapus halaman';
      delBtn.addEventListener('click', () => {
        if (studio.visualPages.length <= 1) {
          showAlert('Minimal 1 halaman harus dipertahankan.');
          return;
        }
        studio.visualPages.splice(idx, 1);
        renderVisualGrid();
      });

      actions.append(leftBtn, rotBtn, delBtn);
      footer.append(label, actions);
      card.append(thumbWrap, footer);
      els.visualGrid.appendChild(card);
    });
  }

  // ==================== E-SIGNATURE CANVAS & PLACEMENT ====================
  const sigCtx = els.sigCanvas.getContext('2d');
  let drawing = false;

  function initSigCanvas() {
    sigCtx.lineWidth = 9.5;
    sigCtx.lineCap = 'round';
    sigCtx.lineJoin = 'round';
    sigCtx.strokeStyle = studio.sigInk;
  }
  initSigCanvas();

  function getCanvasCoords(e) {
    const rect = els.sigCanvas.getBoundingClientRect();
    const clientX = e.touches ? e.touches[0].clientX : e.clientX;
    const clientY = e.touches ? e.touches[0].clientY : e.clientY;
    return {
      x: ((clientX - rect.left) / rect.width) * els.sigCanvas.width,
      y: ((clientY - rect.top) / rect.height) * els.sigCanvas.height,
    };
  }

  function startDraw(e) {
    drawing = true;
    sigCtx.strokeStyle = studio.sigInk;
    const pos = getCanvasCoords(e);
    sigCtx.beginPath();
    sigCtx.moveTo(pos.x, pos.y);
  }
  function moveDraw(e) {
    if (!drawing) return;
    e.preventDefault();
    const pos = getCanvasCoords(e);
    sigCtx.lineTo(pos.x, pos.y);
    sigCtx.stroke();
  }
  function endDraw() {
    if (!drawing) return;
    drawing = false;
    studio.sigDataUrl = els.sigCanvas.toDataURL('image/png');
    updateSignOverlay();
  }

  els.sigCanvas.addEventListener('mousedown', startDraw);
  els.sigCanvas.addEventListener('mousemove', moveDraw);
  window.addEventListener('mouseup', endDraw);
  els.sigCanvas.addEventListener('touchstart', startDraw, { passive: false });
  els.sigCanvas.addEventListener('touchmove', moveDraw, { passive: false });
  window.addEventListener('touchend', endDraw);

  els.sigClearBtn.addEventListener('click', () => {
    sigCtx.clearRect(0, 0, els.sigCanvas.width, els.sigCanvas.height);
    studio.sigDataUrl = null;
    updateSignOverlay();
  });

  els.sigColorDots.forEach((dot) => {
    dot.addEventListener('click', () => {
      els.sigColorDots.forEach((d) => d.classList.remove('active'));
      dot.classList.add('active');
      studio.sigInk = dot.dataset.ink;
      if (studio.sigMode === 'type') renderTypedSignature();
    });
  });

  function renderTypedSignature() {
    const text = els.sigTypeInput.value.trim();
    if (!text) {
      studio.sigDataUrl = null;
      updateSignOverlay();
      return;
    }
    const c = document.createElement('canvas');
    c.width = 1440;
    c.height = 420;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.fillStyle = studio.sigInk;
    ctx.font = 'italic 160px "Brush Script MT", "Segoe Script", Georgia, cursive';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, c.width / 2, c.height / 2);
    studio.sigDataUrl = c.toDataURL('image/png');
    updateSignOverlay();
  }

  els.sigTypeInput.addEventListener('input', renderTypedSignature);

  els.sigUploadInput.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      studio.sigDataUrl = reader.result;
      updateSignOverlay();
    };
    reader.readAsDataURL(file);
  });

  els.sigModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.sigModeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.sigMode = btn.dataset.sigMode;
      els.sigDrawWrap.classList.toggle('hidden', studio.sigMode !== 'draw');
      els.sigTypeWrap.classList.toggle('hidden', studio.sigMode !== 'type');
      els.sigUploadWrap.classList.toggle('hidden', studio.sigMode !== 'upload');
      if (studio.sigMode === 'type') renderTypedSignature();
    });
  });

  els.sigWidthSlider.addEventListener('input', () => {
    const pct = Number(els.sigWidthSlider.value);
    els.sigWidthVal.textContent = `${pct}%`;
    studio.sigWidthRatio = pct / 100;
    updateSignOverlay();
  });

  els.sigCaptionInput.addEventListener('input', updateSignOverlay);

  function renderSignStage() {
    if (studio.sigPages.length === 0) {
      els.signStageSection.classList.add('hidden');
      return;
    }
    els.signStageSection.classList.remove('hidden');
    const page = studio.sigPages[studio.sigCurrentPageIdx];
    els.signPageLabel.textContent = `Hal ${page.pageNumber} / ${studio.sigPages.length}`;
    els.signPageStage.style.aspectRatio = `${page.width || 595} / ${page.height || 842}`;

    if (page.thumbnailDataUrl) {
      els.signPageImg.src = page.thumbnailDataUrl;
      els.signPageImg.classList.remove('hidden');
      els.signPageFallback.classList.add('hidden');
    } else {
      els.signPageImg.classList.add('hidden');
      els.signPageFallback.classList.remove('hidden');
      els.signPageFallback.textContent = `Halaman ${page.pageNumber} (${page.width}×${page.height} pt)`;
    }
    updateSignOverlay();
  }

  function syncSigWidthControls() {
    const pct = Math.round(studio.sigWidthRatio * 100);
    if (els.sigWidthSlider) els.sigWidthSlider.value = String(pct);
    if (els.sigWidthVal) els.sigWidthVal.textContent = `${pct}%`;
  }

  function updateSignOverlay() {
    if (!studio.sigDataUrl || studio.sigPages.length === 0) {
      els.signOverlayBox.classList.add('hidden');
      return;
    }
    els.signOverlayBox.classList.remove('hidden');
    els.signOverlayImg.src = studio.sigDataUrl;
    els.signOverlayCaption.textContent = els.sigCaptionInput.value.trim();
    studio.sigXRatio = Math.max(0.01, Math.min(0.98 - studio.sigWidthRatio, studio.sigXRatio));
    studio.sigYRatio = Math.max(0.01, Math.min(0.92, studio.sigYRatio));
    els.signOverlayBox.style.left = `${studio.sigXRatio * 100}%`;
    els.signOverlayBox.style.top = `${studio.sigYRatio * 100}%`;
    els.signOverlayBox.style.width = `${studio.sigWidthRatio * 100}%`;
  }

  function getPointerXY(e) {
    if (e.touches && e.touches[0]) {
      return { x: e.touches[0].clientX, y: e.touches[0].clientY };
    }
    return { x: e.clientX, y: e.clientY };
  }

  let signInteract = null; // { mode: 'move' | 'resize', corner, startX, startY, origX, origY, origW }

  function beginSignMove(e, snapToPointer = false) {
    if (!studio.sigDataUrl || studio.sigPages.length === 0) return;
    const rect = els.signPageStage.getBoundingClientRect();
    const pt = getPointerXY(e);
    if (snapToPointer) {
      const relX = (pt.x - rect.left) / Math.max(1, rect.width) - studio.sigWidthRatio / 2;
      const relY = (pt.y - rect.top) / Math.max(1, rect.height) - 0.04;
      studio.sigXRatio = Math.max(0.01, Math.min(0.98 - studio.sigWidthRatio, relX));
      studio.sigYRatio = Math.max(0.01, Math.min(0.92, relY));
      updateSignOverlay();
    }
    signInteract = {
      mode: 'move',
      startX: pt.x,
      startY: pt.y,
      origX: studio.sigXRatio,
      origY: studio.sigYRatio,
      origW: studio.sigWidthRatio,
    };
  }

  function beginSignResize(e, corner) {
    e.stopPropagation();
    e.preventDefault();
    const pt = getPointerXY(e);
    signInteract = {
      mode: 'resize',
      corner,
      startX: pt.x,
      startY: pt.y,
      origX: studio.sigXRatio,
      origY: studio.sigYRatio,
      origW: studio.sigWidthRatio,
    };
  }

  function handleSignPointerMove(e) {
    if (!signInteract) return;
    const rect = els.signPageStage.getBoundingClientRect();
    const pt = getPointerXY(e);
    const dx = (pt.x - signInteract.startX) / Math.max(1, rect.width);
    const dy = (pt.y - signInteract.startY) / Math.max(1, rect.height);

    if (signInteract.mode === 'move') {
      studio.sigXRatio = Math.max(0.01, Math.min(0.98 - studio.sigWidthRatio, signInteract.origX + dx));
      studio.sigYRatio = Math.max(0.01, Math.min(0.92, signInteract.origY + dy));
      updateSignOverlay();
      return;
    }

    // Direct corner drag-to-resize (keeps natural signature aspect ratio & syncs slider)
    const c = signInteract.corner || 'se';
    const minW = 0.05;
    const maxW = 0.85;
    if (c.includes('e')) {
      const nextW = Math.max(minW, Math.min(Math.min(maxW, 0.98 - signInteract.origX), signInteract.origW + dx));
      studio.sigWidthRatio = nextW;
    } else if (c.includes('w')) {
      const rightEdge = signInteract.origX + signInteract.origW;
      const nextX = Math.max(0.01, Math.min(rightEdge - minW, signInteract.origX + dx));
      const nextW = Math.min(maxW, rightEdge - nextX);
      studio.sigXRatio = rightEdge - nextW;
      studio.sigWidthRatio = nextW;
    }
    if (c.includes('n')) {
      studio.sigYRatio = Math.max(0.01, Math.min(0.9, signInteract.origY + dy));
    }
    syncSigWidthControls();
    updateSignOverlay();
  }

  els.signOverlayBox.querySelectorAll('[data-sign-resize]').forEach((handle) => {
    const corner = handle.dataset.signResize;
    handle.addEventListener('mousedown', (e) => beginSignResize(e, corner));
    handle.addEventListener('touchstart', (e) => beginSignResize(e, corner), { passive: false });
  });

  els.signOverlayBox.addEventListener('mousedown', (e) => {
    if (e.target.dataset && e.target.dataset.signResize) return;
    e.stopPropagation();
    beginSignMove(e, false);
  });
  els.signOverlayBox.addEventListener('touchstart', (e) => {
    if (e.target.dataset && e.target.dataset.signResize) return;
    e.stopPropagation();
    beginSignMove(e, false);
  }, { passive: true });

  els.signPageStage.addEventListener('mousedown', (e) => {
    if (els.signOverlayBox.contains(e.target)) return;
    beginSignMove(e, true);
  });
  els.signPageStage.addEventListener('touchstart', (e) => {
    if (els.signOverlayBox.contains(e.target)) return;
    beginSignMove(e, true);
  }, { passive: true });

  window.addEventListener('mousemove', handleSignPointerMove);
  window.addEventListener('touchmove', (e) => {
    if (signInteract) {
      e.preventDefault();
      handleSignPointerMove(e);
    }
  }, { passive: false });
  window.addEventListener('mouseup', () => { signInteract = null; });
  window.addEventListener('touchend', () => { signInteract = null; });

  els.signPrevPage.addEventListener('click', () => {
    if (studio.sigCurrentPageIdx > 0) {
      studio.sigCurrentPageIdx -= 1;
      renderSignStage();
    }
  });
  els.signNextPage.addEventListener('click', () => {
    if (studio.sigCurrentPageIdx < studio.sigPages.length - 1) {
      studio.sigCurrentPageIdx += 1;
      renderSignStage();
    }
  });

  // ==================== FILE QUEUE ====================
  function addFiles(fileList) {
    clearAlert();
    const meta = getEffectiveMeta();
    const { limits } = getContext();
    const maxBytes = limits.maxFileSizeMB * 1024 * 1024;
    const incoming = Array.from(fileList);
    const warnings = [];

    if (!meta.multiple) clearFiles();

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

    if (studio.files.length === 1 && !meta.multiple && studio.files[0].file.name.toLowerCase().endsWith('.pdf')) {
      inspectSinglePdf(studio.files[0].file);
      if (studio.activeTool === 'visual' || studio.activeTool === 'sign') {
        loadThumbnailsForTool(studio.files[0].file, studio.activeTool);
      }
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
      if (studio.files.length === 0) clearFiles();
      else renderQueue();
    }
  }

  function canRunAiWebOnly() {
    return (
      studio.activeTool === 'ai' &&
      studio.files.length === 0 &&
      Boolean(els.aiWebSearchToggle && els.aiWebSearchToggle.checked) &&
      Boolean(els.aiQuestionInput && els.aiQuestionInput.value.trim().length > 0)
    );
  }

  function updateRunButtonState() {
    if (studio.activeTool === 'compress') return;
    const meta = getEffectiveMeta();
    const webOnly = canRunAiWebOnly();
    const webOn = Boolean(els.aiWebSearchToggle && els.aiWebSearchToggle.checked);

    if (studio.files.length === 0) {
      if (webOnly && !studio.busy) {
        els.runBtn.disabled = false;
        els.runBtn.textContent = '🌐 Cari & Jabarkan dari Web';
      } else {
        els.runBtn.disabled = true;
        els.runBtn.textContent =
          studio.activeTool === 'ai' && webOn
            ? 'Ketik Pertanyaan untuk Cari di Web'
            : 'Pilih File untuk Mulai';
      }
      return;
    }

    const ready = studio.files.length >= meta.minFiles && !studio.busy;
    els.runBtn.disabled = !ready;
    if (studio.files.length < meta.minFiles) {
      els.runBtn.textContent = `Minimal ${meta.minFiles} file diperlukan`;
    } else if (studio.activeTool === 'ai' && webOn && studio.aiMode !== 'invoice') {
      els.runBtn.textContent = '🌐 Analisis PDF + Pencarian Web';
    } else {
      els.runBtn.textContent = meta.runLabel(studio.files.length);
    }
  }

  function renderQueue() {
    if (studio.activeTool === 'compress') return;
    const meta = getEffectiveMeta();
    els.queueList.innerHTML = '';

    if (studio.files.length === 0) {
      els.queueSection.classList.add('hidden');
      updateRunButtonState();
      return;
    }

    els.queueSection.classList.remove('hidden');
    els.resultsSection.classList.add('hidden');
    els.queueCount.textContent = String(studio.files.length);

    const totalSize = studio.files.reduce((sum, x) => sum + x.file.size, 0);
    let metaLine = `Total: ${formatBytes(totalSize)}`;
    if (studio.inspectedInfo) {
      if (studio.inspectedInfo.encrypted) metaLine += ' · Dokumen terkunci password';
      else if (studio.inspectedInfo.pageCount) metaLine += ` · ${studio.inspectedInfo.pageCount} halaman terdeteksi`;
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
        upBtn.textContent = '↑';
        upBtn.disabled = index === 0;
        upBtn.addEventListener('click', () => moveFile(index, -1));

        const downBtn = document.createElement('button');
        downBtn.type = 'button';
        downBtn.className = 'icon-btn';
        downBtn.textContent = '↓';
        downBtn.disabled = index === studio.files.length - 1;
        downBtn.addEventListener('click', () => moveFile(index, 1));
        controls.append(upBtn, downBtn);
      }

      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'icon-btn';
      rmBtn.textContent = '✕';
      rmBtn.addEventListener('click', () => removeFile(item.id));
      controls.appendChild(rmBtn);

      li.append(thumb, info, controls);
      els.queueList.appendChild(li);
    });

    updateRunButtonState();
  }

  function buildRequest() {
    const fd = new FormData();
    const t = studio.activeTool;

    if (t === 'ai') {
      const webOn = Boolean(els.aiWebSearchToggle && els.aiWebSearchToggle.checked);
      studio.files.forEach((x) => fd.append('files', x.file));
      fd.append('mode', studio.files.length === 0 && webOn ? 'web' : studio.aiMode);
      fd.append('detailLevel', els.aiDepthSelect ? els.aiDepthSelect.value : 'detailed');
      fd.append('language', els.aiLangSelect.value);
      fd.append('webSearch', webOn ? 'true' : 'false');
      fd.append('async', 'true');
      if (els.aiQuestionInput.value.trim()) {
        fd.append('customQuestion', els.aiQuestionInput.value.trim());
      }
      if (studio.files.length === 0 && webOn) {
        return { url: '/api/ai/analyze', fd, label: 'Mencari referensi Web terbaru & menjabarkan jawaban...' };
      }
      const modeNames = {
        qa: webOn
          ? 'Membaca PDF + mencari referensi Web eksternal...'
          : 'Membaca PDF & menjabarkan jawaban Anda secara rinci...',
        summary: webOn
          ? 'Membedah isi dokumen + pengayaan referensi Web...'
          : 'Membedah isi dokumen secara menyeluruh...',
        invoice: 'Mengekstrak data invoice ke tabel Excel...',
        contract: 'Menganalisis risiko & pasal kontrak secara rinci...',
        study: 'Menyusun catatan belajar & kisi-kisi lengkap...',
      };
      return { url: '/api/ai/analyze', fd, label: modeNames[studio.aiMode] || 'Menganalisis PDF dengan AI...' };
    }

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

    if (t === 'visual') {
      fd.append('file', studio.files[0].file);
      const ops = studio.visualPages.map((p) => ({ pageNumber: p.pageNumber, rotate: p.extraRotate || 0 }));
      fd.append('operations', JSON.stringify(ops));
      return { url: '/api/pdf/visual-edit', fd, label: 'Menyimpan urutan & rotasi halaman PDF...' };
    }

    if (t === 'sign') {
      if (!studio.sigDataUrl) {
        showAlert('Buat atau unggah tanda tangan terlebih dahulu.');
        return null;
      }
      fd.append('file', studio.files[0].file);
      fd.append('signatureDataUrl', studio.sigDataUrl);
      const pageNum = studio.sigPages[studio.sigCurrentPageIdx]
        ? studio.sigPages[studio.sigCurrentPageIdx].pageNumber
        : 1;
      fd.append('pageNumber', String(pageNum));
      fd.append('applyAllPages', els.sigAllPages.checked ? 'true' : 'false');
      fd.append('xRatio', String(studio.sigXRatio));
      fd.append('yRatio', String(studio.sigYRatio));
      fd.append('widthRatio', String(studio.sigWidthRatio));
      if (els.sigCaptionInput.value.trim()) fd.append('caption', els.sigCaptionInput.value.trim());
      return { url: '/api/pdf/sign', fd, label: 'Menempelkan tanda tangan digital ke PDF...' };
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

    if (t === 'pdf2word') {
      fd.append('file', studio.files[0].file);
      return { url: '/api/pdf/pdf-to-word', fd, label: 'Mengonversi PDF menjadi Microsoft Word (.docx)...' };
    }

    if (t === 'ocr') {
      fd.append('file', studio.files[0].file);
      fd.append('lang', els.ocrLang.value);
      fd.append('dpi', els.ocrDpi.value);
      if (els.ocrPages.value.trim()) fd.append('pages', els.ocrPages.value.trim());
      return { url: '/api/pdf/ocr', fd, label: 'Menjalankan OCR (mengenali teks dari scan)...' };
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

  function pollAiJob(pollUrl, onTick) {
    return new Promise((resolve, reject) => {
      const tick = async () => {
        try {
          const res = await fetch(pollUrl, { cache: 'no-store' });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            reject(new Error(data.error || `Gagal mengecek proses AI (HTTP ${res.status}).`));
            return;
          }
          if (data.status === 'done' && data.result) {
            resolve(data.result);
            return;
          }
          if (data.status === 'error') {
            reject(new Error(data.error || 'AI gagal memproses dokumen.'));
            return;
          }
          if (onTick) onTick(data);
          setTimeout(tick, 1200);
        } catch (err) {
          reject(err);
        }
      };
      setTimeout(tick, 800);
    });
  }

  function createStreamingBubble(titleText) {
    const box = document.createElement('div');
    box.className = 'ai-msg-assistant';

    const head = document.createElement('div');
    head.className = 'ai-msg-assistant-head';
    head.innerHTML = `<span>✨ ${escapeHtml(titleText || 'AI sedang menulis...')}</span><span class="pill pill-pro">Live</span>`;

    const body = document.createElement('div');
    body.className = 'ai-markdown';

    box.append(head, body);
    return { box, body, head };
  }

  function runTool() {
    if (studio.busy || (studio.files.length === 0 && !canRunAiWebOnly())) return;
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
        const pct = Math.min(55, Math.round((e.loaded / e.total) * 55));
        els.progressBar.style.width = `${pct}%`;
        if (pct >= 55) els.progressBar.style.width = '75%';
      }
    };

    xhr.onload = async () => {
      let data = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        data = null;
      }

      // Async AI job accepted (HTTP 202) -> poll safely without hitting Cloudflare 100s 524 timeout!
      if (xhr.status === 202 && data && data.pollUrl) {
        let streamBubble = null;
        try {
          const finalResult = await pollAiJob(data.pollUrl, (info) => {
            els.progressTitle.textContent = `${info.stage || reqInfo.label} (${info.elapsedSec || 0} dtk)`;
            const prog = Math.min(95, 75 + Math.floor((info.elapsedSec || 0) / 3));
            els.progressBar.style.width = `${prog}%`;

            // Show live Markdown tokens as soon as the first chunk arrives (fast perceived latency!)
            if (info.partialText && els.aiResultBox && els.aiChatThread && studio.activeTool === 'ai') {
              if (!streamBubble) {
                els.resultsSection.classList.remove('hidden');
                els.aiResultBox.classList.remove('hidden');
                els.resultsList.innerHTML = '';
                els.resultHeadline.textContent = 'AI sedang menyusun hasil...';
                els.zipBtn.classList.add('hidden');
                if (els.aiInvoiceTableWrap) els.aiInvoiceTableWrap.classList.add('hidden');
                if (els.aiFreeLimitBanner) els.aiFreeLimitBanner.classList.add('hidden');
                if (els.aiFollowupWrap) els.aiFollowupWrap.classList.add('hidden');
                els.aiChatThread.innerHTML = '';
                const userPrompt = els.aiQuestionInput ? els.aiQuestionInput.value.trim() : '';
                if (userPrompt) appendChatMessage('user', userPrompt);
                streamBubble = createStreamingBubble('AI sedang menulis penjabaran...');
                els.aiChatThread.appendChild(streamBubble.box);
              }
              streamBubble.body.innerHTML = renderSafeMarkdown(info.partialText);
            }
          });
          studio.busy = false;
          els.progress.classList.add('hidden');
          els.progressBar.style.width = '0%';
          renderResults(finalResult);
          if (window.KompressSaas) window.KompressSaas.refreshSession();
        } catch (err) {
          studio.busy = false;
          els.progress.classList.add('hidden');
          els.progressBar.style.width = '0%';
          if (streamBubble && streamBubble.box) streamBubble.box.remove();
          showAlert(err.message || 'Gagal memproses AI.');
          renderQueue();
        }
        return;
      }

      studio.busy = false;
      els.progress.classList.add('hidden');
      els.progressBar.style.width = '0%';

      if (xhr.status >= 200 && xhr.status < 300 && data) {
        renderResults(data);
        if (window.KompressSaas) window.KompressSaas.refreshSession();
      } else {
        showAlert((data && data.error) || `Proses gagal (HTTP ${xhr.status}).`);
        if (window.KompressSaas && data) window.KompressSaas.handleApiUpgrade(data);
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

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInlineMd(line) {
    return escapeHtml(line)
      .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  function renderSafeMarkdown(mdText) {
    const lines = String(mdText || '').split(/\r?\n/);
    const html = [];
    let inList = false;
    let i = 0;

    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line) {
        if (inList) { html.push('</ul>'); inList = false; }
        i += 1;
        continue;
      }

      // Detect Markdown Table (| col | col | followed by | --- | --- |)
      if (
        line.includes('|') &&
        i + 1 < lines.length &&
        /^\|?[\s:-]+\|[\s|:-]+$/.test(lines[i + 1].trim())
      ) {
        if (inList) { html.push('</ul>'); inList = false; }
        const parseRow = (r) =>
          r
            .trim()
            .replace(/^\||\|$/g, '')
            .split('|')
            .map((c) => formatInlineMd(c.trim()));

        const headers = parseRow(line);
        i += 2; // skip header & separator
        const rows = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          rows.push(parseRow(lines[i]));
          i += 1;
        }
        html.push(
          `<div class="table-wrap"><table class="data-table"><thead><tr>${headers
            .map((h) => `<th>${h}</th>`)
            .join('')}</tr></thead><tbody>${rows
            .map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
            .join('')}</tbody></table></div>`
        );
        continue;
      }

      if (line.startsWith('### ')) {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push(`<h3>${formatInlineMd(line.slice(4))}</h3>`);
      } else if (line.startsWith('## ')) {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push(`<h2>${formatInlineMd(line.slice(3))}</h2>`);
      } else if (line.startsWith('# ')) {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push(`<h2>${formatInlineMd(line.slice(2))}</h2>`);
      } else if (/^[-*•]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        if (!inList) { html.push('<ul>'); inList = true; }
        const item = line.replace(/^([-*•]|\d+\.)\s+/, '');
        html.push(`<li>${formatInlineMd(item)}</li>`);
      } else {
        if (inList) { html.push('</ul>'); inList = false; }
        html.push(`<p>${formatInlineMd(line)}</p>`);
      }
      i += 1;
    }
    if (inList) html.push('</ul>');
    return html.join('');
  }

  function appendChatMessage(role, content, webSources = []) {
    if (!els.aiChatThread) return;
    if (role === 'user') {
      const div = document.createElement('div');
      div.className = 'ai-msg-user';
      div.textContent = content;
      els.aiChatThread.appendChild(div);
      return;
    }

    const box = document.createElement('div');
    box.className = 'ai-msg-assistant';

    const head = document.createElement('div');
    head.className = 'ai-msg-assistant-head';
    const hasWeb = Array.isArray(webSources) && webSources.length > 0;
    head.innerHTML = `<span>✨ ${hasWeb ? 'Penjabaran AI + Referensi Web' : 'Penjabaran AI Dokumen'}</span>`;
    const cpBtn = document.createElement('button');
    cpBtn.type = 'button';
    cpBtn.className = 'btn btn-ghost btn-sm';
    cpBtn.textContent = 'Salin';
    cpBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(content);
      cpBtn.textContent = 'Tersalin ✓';
      setTimeout(() => { cpBtn.textContent = 'Salin'; }, 1400);
    });
    head.appendChild(cpBtn);

    const body = document.createElement('div');
    body.className = 'ai-markdown';
    body.innerHTML = renderSafeMarkdown(content);

    box.append(head, body);

    if (hasWeb) {
      const srcWrap = document.createElement('div');
      srcWrap.className = 'ai-sources-wrap';
      srcWrap.innerHTML = `<div class="ai-sources-title">🌐 Referensi Web Eksternal (${webSources.length})</div>`;
      const list = document.createElement('div');
      list.className = 'ai-sources-list';
      for (const src of webSources) {
        if (!src || !src.url || !/^https?:\/\//i.test(src.url)) continue;
        const a = document.createElement('a');
        a.className = 'ai-source-chip';
        a.href = src.url;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.title = src.snippet || src.title || src.url;
        const shortTitle = String(src.title || src.domain || src.url).slice(0, 52);
        a.innerHTML =
          `<span class="ai-source-badge">Web ${escapeHtml(src.index || '')}</span>` +
          `<span>${escapeHtml(shortTitle)}</span>` +
          (src.domain ? `<span class="ai-source-domain">· ${escapeHtml(src.domain)}</span>` : '');
        list.appendChild(a);
      }
      if (list.children.length > 0) {
        srcWrap.appendChild(list);
        box.appendChild(srcWrap);
      }
    }

    els.aiChatThread.appendChild(box);
  }

  function updateFollowupBadge(remaining) {
    if (!els.aiFollowupBadge) return;
    if (remaining === null || remaining === undefined) {
      els.aiFollowupBadge.textContent = 'Pro: Tanya lanjutan tanpa batas';
    } else {
      els.aiFollowupBadge.textContent = `Sisa pertanyaan lanjutan gratis: ${remaining}×`;
    }
  }

  async function sendAiFollowup(questionText) {
    const q = String(questionText ?? els.aiFollowupInput.value).trim();
    if (!q || !studio.aiSessionId || studio.aiChatBusy) return;

    els.aiFollowupAlert.classList.add('hidden');
    studio.aiChatBusy = true;
    els.aiFollowupInput.value = '';
    els.aiFollowupSendBtn.disabled = true;
    els.aiFollowupSendBtn.textContent = '...';

    appendChatMessage('user', q);
    const loader = document.createElement('div');
    loader.className = 'ai-msg-loading';
    loader.innerHTML = `<div class="spinner" aria-hidden="true"></div><span>AI sedang membaca dokumen &amp; menyusun penjabaran...</span>`;
    els.aiChatThread.appendChild(loader);
    loader.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    const wantWeb = Boolean(els.aiFollowupWebSearch && els.aiFollowupWebSearch.checked);
    let streamBubble = null;
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: studio.aiSessionId,
          question: q,
          webSearch: wantWeb,
          async: true,
        }),
      });
      let data = await res.json().catch(() => ({}));

      if (res.status === 202 && data && data.pollUrl) {
        const labelSpan = loader.querySelector('span');
        data = await pollAiJob(data.pollUrl, (info) => {
          if (info.partialText) {
            if (!streamBubble) {
              loader.remove();
              streamBubble = createStreamingBubble('AI sedang menulis jawaban...');
              els.aiChatThread.appendChild(streamBubble.box);
            }
            streamBubble.body.innerHTML = renderSafeMarkdown(info.partialText);
          } else if (labelSpan) {
            labelSpan.textContent = `${info.stage || 'AI sedang menyusun penjabaran...'} (${info.elapsedSec || 0} dtk)`;
          }
        });
      } else if (!res.ok) {
        loader.remove();
        els.aiFollowupAlert.textContent = data.error || 'Gagal menjawab pertanyaan lanjutan.';
        els.aiFollowupAlert.classList.remove('hidden');
        if (window.KompressSaas && data) window.KompressSaas.handleApiUpgrade(data);
        return;
      }

      loader.remove();
      if (streamBubble && streamBubble.box) streamBubble.box.remove();
      studio.lastAiMarkdown = data.answer || '';
      appendChatMessage('assistant', data.answer || '', data.webSources || []);
      updateFollowupBadge(data.remainingFollowups);
      if (data.exportTranscriptUrl && els.exportAiMdBtn) {
        els.exportAiMdBtn.href = data.exportTranscriptUrl;
        els.exportAiMdBtn.classList.remove('hidden');
      }
    } catch (err) {
      loader.remove();
      if (streamBubble && streamBubble.box) streamBubble.box.remove();
      els.aiFollowupAlert.textContent = err.message || 'Koneksi terputus saat menghubungi AI.';
      els.aiFollowupAlert.classList.remove('hidden');
    } finally {
      studio.aiChatBusy = false;
      els.aiFollowupSendBtn.disabled = false;
      els.aiFollowupSendBtn.textContent = 'Kirim';
    }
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

      const ext = (file.outputName.split('.').pop() || 'DOC').toUpperCase().slice(0, 4);
      const isPdf = (file.mimeType || '').includes('pdf');
      const thumb = document.createElement('div');
      thumb.className = `file-thumb ${isPdf ? 'pdf' : 'office'}`;
      thumb.textContent = ext;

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
      const streamUrl = file.downloadUrl
        ? `${file.downloadUrl}${file.downloadUrl.includes('?') ? '&' : '?'}stream=1`
        : '#';
      dlBtn.href = streamUrl;
      dlBtn.className = 'btn btn-primary btn-sm';
      dlBtn.setAttribute('download', file.outputName || '');
      dlBtn.textContent = 'Unduh';
      dlBtn.addEventListener('click', async (ev) => {
        if (!file.downloadUrl) return;
        ev.preventDefault();
        const origTxt = dlBtn.textContent;
        dlBtn.textContent = 'Mengunduh...';
        try {
          const resp = await fetch(streamUrl, { credentials: 'include' });
          if (!resp.ok) {
            const errJson = await resp.json().catch(() => ({}));
            throw new Error(errJson.error || `Gagal mengunduh file (HTTP ${resp.status}).`);
          }
          const blob = await resp.blob();
          const blobUrl = URL.createObjectURL(blob);
          const tmp = document.createElement('a');
          tmp.href = blobUrl;
          tmp.download = file.outputName || 'hasil.pdf';
          document.body.appendChild(tmp);
          tmp.click();
          tmp.remove();
          setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
        } catch (err) {
          showAlert(err.message || 'Gagal mengunduh file.');
        } finally {
          dlBtn.textContent = origTxt;
        }
      });

      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'file-actions';
      actionsWrap.style.display = 'flex';
      actionsWrap.style.gap = '6px';
      actionsWrap.style.flexShrink = '0';
      actionsWrap.style.alignItems = 'center';

      if (isPdf && file.downloadUrl) {
        const editBtn = document.createElement('a');
        editBtn.href = `/editor?open=${encodeURIComponent(file.downloadUrl)}&name=${encodeURIComponent(file.outputName || 'dokumen.pdf')}`;
        editBtn.className = 'btn btn-ghost btn-sm';
        editBtn.textContent = '✏️ Edit Teks';
        editBtn.title = 'Buka langsung di Editor PDF Online untuk klik & edit tulisan';
        actionsWrap.appendChild(editBtn);
      }

      actionsWrap.appendChild(dlBtn);
      li.append(thumb, info, actionsWrap);
      els.resultsList.appendChild(li);
    }

    if (data.aiResult && els.aiResultBox) {
      const ai = data.aiResult;
      studio.aiSessionId = ai.sessionId || null;
      studio.lastAiMarkdown = ai.markdown || '';
      els.aiResultBox.classList.remove('hidden');

      const pills = [
        `<span class="pill pill-pro">${escapeHtml(ai.modeLabel)}</span>`,
        ai.isWebOnly
          ? `<span class="pill">Riset Web Mandiri</span>`
          : `<span class="pill">${ai.totalAnalyzedPages}/${ai.totalSourcePages} halaman</span>`,
      ];
      if (ai.usedOcr) pills.push(`<span class="pill pill-success">OCR Scan Otomatis</span>`);
      if (Array.isArray(ai.webSources) && ai.webSources.length > 0) {
        pills.push(`<span class="pill pill-pro">🌐 Web Search (${ai.webSources.length} sumber)</span>`);
      }
      if (ai.ragStats) {
        const stratMap = {
          'rag-top-k': `RAG Top-${ai.ragStats.chunksUsed}/${ai.ragStats.chunksTotal} chunk`,
          'rag-top-k+web': `RAG Top-${ai.ragStats.chunksUsed}/${ai.ragStats.chunksTotal} + Web`,
          'prompt-cache': 'Prompt Cache',
          'prompt-cache+web': 'Prompt Cache + Web',
          'map-reduce': 'Map-Reduce',
          'web-search': 'AI Web Search',
          'invoice-extract': 'Ekstrak Cepat',
        };
        const stratLabel = stratMap[ai.ragStats.strategy] || ai.ragStats.strategy;
        const savedInfo = ai.ragStats.savedPct > 0 ? ` · Bersih -${ai.ragStats.savedPct}%` : '';
        pills.push(`<span class="pill pill-success">${escapeHtml(stratLabel + savedInfo)}</span>`);
      }
      if (ai.model) pills.push(`<span class="pill">${escapeHtml(ai.model)}</span>`);
      els.aiMetaPills.innerHTML = pills.join('');

      if (ai.exportTranscriptUrl && els.exportAiMdBtn) {
        els.exportAiMdBtn.href = ai.exportTranscriptUrl;
        els.exportAiMdBtn.classList.remove('hidden');
      } else if (els.exportAiMdBtn) {
        els.exportAiMdBtn.classList.add('hidden');
      }

      if (ai.truncatedForFree) {
        els.aiFreeLimitText.textContent = `Mode Gratis menganalisis ${ai.totalAnalyzedPages} dari ${ai.totalSourcePages} halaman. Upgrade Kompress Pro (Rp 30rb/bln) untuk membaca seluruh dokumen!`;
        els.aiFreeLimitBanner.classList.remove('hidden');
      } else {
        els.aiFreeLimitBanner.classList.add('hidden');
      }

      if (Array.isArray(ai.invoiceRows) && ai.invoiceRows.length > 0) {
        els.aiInvoiceTableWrap.classList.remove('hidden');
        els.aiInvoiceTableWrap.innerHTML = `
          <table class="data-table">
            <thead>
              <tr>
                <th>No. Dokumen</th>
                <th>Tanggal</th>
                <th>Vendor</th>
                <th>Deskripsi</th>
                <th>Subtotal</th>
                <th>PPN</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              ${ai.invoiceRows
                .map(
                  (r) => `<tr>
                    <td><strong>${escapeHtml(r.nomor_dokumen || '-')}</strong><br/><span class="muted-sm">${escapeHtml(r.file || '')}</span></td>
                    <td>${escapeHtml(r.tanggal || '-')}</td>
                    <td>${escapeHtml(r.vendor || '-')}</td>
                    <td>${escapeHtml(r.deskripsi_ringkas || '-')}</td>
                    <td>${escapeHtml(r.mata_uang || 'IDR')} ${Number(r.subtotal || 0).toLocaleString('id-ID')}</td>
                    <td>${Number(r.ppn || 0).toLocaleString('id-ID')}</td>
                    <td><strong>${escapeHtml(r.mata_uang || 'IDR')} ${Number(r.total || 0).toLocaleString('id-ID')}</strong></td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>`;
      } else {
        els.aiInvoiceTableWrap.classList.add('hidden');
      }

      els.aiChatThread.innerHTML = '';
      if (ai.initialPrompt) {
        appendChatMessage('user', ai.initialPrompt);
      }
      appendChatMessage('assistant', ai.markdown || '', ai.webSources || []);

      if (els.aiFollowupWebSearch) {
        els.aiFollowupWebSearch.checked = Boolean(ai.webSearchEnabled || ai.isWebOnly);
      }
      if (ai.sessionId && els.aiFollowupWrap) {
        els.aiFollowupWrap.classList.remove('hidden');
        els.aiFollowupAlert.classList.add('hidden');
        updateFollowupBadge(ai.remainingFollowups);
      }
    } else if (els.aiResultBox) {
      studio.aiSessionId = null;
      els.aiResultBox.classList.add('hidden');
    }

    if (data.textPreview) {
      els.ocrPreviewText.textContent = data.textPreview;
      els.ocrPreviewBox.classList.remove('hidden');
    } else {
      els.ocrPreviewBox.classList.add('hidden');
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
  els.tabs.forEach((btn) => btn.addEventListener('click', () => switchTool(btn.dataset.tool)));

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
    els.ocrPreviewBox.classList.add('hidden');
    if (els.aiResultBox) els.aiResultBox.classList.add('hidden');
    clearAlert();
  });

  els.aiModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.aiModeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.aiMode = btn.dataset.aiMode;
      syncToolUI();
    });
  });

  if (els.copyAiBtn) {
    els.copyAiBtn.addEventListener('click', () => {
      navigator.clipboard.writeText(studio.lastAiMarkdown || '');
      els.copyAiBtn.textContent = 'Tersalin ✓';
      setTimeout(() => { els.copyAiBtn.textContent = 'Salin Hasil'; }, 1500);
    });
  }

  if (els.aiUpgradeBtn) {
    els.aiUpgradeBtn.addEventListener('click', () => {
      if (window.KompressSaas) window.KompressSaas.openPricing();
    });
  }

  document.querySelectorAll('[data-ai-starter]').forEach((chip) => {
    chip.addEventListener('click', () => {
      els.aiQuestionInput.value = chip.dataset.aiStarter;
      els.aiQuestionInput.focus();
      updateRunButtonState();
    });
  });

  if (els.aiWebSearchToggle) {
    els.aiWebSearchToggle.addEventListener('change', updateRunButtonState);
  }
  if (els.aiQuestionInput) {
    els.aiQuestionInput.addEventListener('input', updateRunButtonState);
  }

  document.querySelectorAll('[data-followup]').forEach((chip) => {
    chip.addEventListener('click', () => sendAiFollowup(chip.dataset.followup));
  });

  if (els.aiFollowupSendBtn) {
    els.aiFollowupSendBtn.addEventListener('click', () => sendAiFollowup());
  }
  if (els.aiFollowupInput) {
    els.aiFollowupInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        sendAiFollowup();
      }
    });
  }

  els.visualRestoreBtn.addEventListener('click', () => {
    studio.visualPages = studio.visualOriginalPages.map((p) => ({ ...p, extraRotate: 0 }));
    renderVisualGrid();
  });

  els.copyOcrBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(els.ocrPreviewText.textContent || '');
    els.copyOcrBtn.textContent = 'Tersalin ✓';
    setTimeout(() => { els.copyOcrBtn.textContent = 'Salin Teks'; }, 1500);
  });

  els.orgModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.orgModeBtns.forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      studio.orgMode = btn.dataset.orgMode;
      els.orgRotateWrap.classList.toggle('hidden', studio.orgMode !== 'rotate');
    });
  });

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

  els.enablePageNumbers.addEventListener('change', () => {
    els.pageNumWrap.classList.toggle('hidden', !els.enablePageNumbers.checked);
  });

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

  // Support direct link /?tool=removebg or /?tool=ai etc.
  const initialTool = new URLSearchParams(window.location.search).get('tool');
  if (initialTool && (initialTool === 'removebg' || TOOL_META[initialTool])) {
    switchTool(initialTool);
  }
})();

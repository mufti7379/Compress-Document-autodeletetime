const assert = require('assert');
const crypto = require('crypto');
const path = require('path');
const { Readable } = require('stream');
const sharp = require('sharp');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const s3Sdk = require('@aws-sdk/client-s3');
const { createApp } = require('../src/server');
const { createStorage } = require('../src/services/storage');
const { createMemoryDb } = require('../src/db');
const authService = require('../src/services/auth');
const { createMidtransService } = require('../src/services/midtrans');
const { readPdfVersion, ensureMinPdfVersion } = require('../src/services/pdfCompressor');
const {
  createAiDocumentService,
  cleanAndPreprocessPages,
  buildRagChunks,
  retrieveTopKChunks,
  selectRelevantContext,
} = require('../src/services/aiDocument');
const {
  createWebSearchService,
  buildSearchQuery,
  formatWebResultsForPrompt,
} = require('../src/services/webSearch');
const baseConfig = require('../src/config');

async function generateTestImage(width = 1600, height = 1200) {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 255) / width;
      raw[idx + 1] = (y * 255) / height;
      raw[idx + 2] = ((x + y) * 127) / (width + height) + ((x * 13 + y * 7) % 40);
    }
  }
  return sharp(raw, { raw: { width, height, channels } }).png({ compressionLevel: 1 }).toBuffer();
}

async function generateTestPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Dokumen Uji Kompress — Halaman ${i}`, {
      x: 50,
      y: 760,
      size: 20,
      font,
      color: rgb(0.1, 0.2, 0.5),
    });
    page.drawRectangle({
      x: 50,
      y: 600,
      width: 495,
      height: 120,
      color: rgb(0.92, 0.94, 0.98),
    });
  }
  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

function createMockR2Env() {
  const objects = new Map();

  const mockS3Client = {
    async send(command) {
      if (command instanceof s3Sdk.HeadBucketCommand) return {};
      if (command instanceof s3Sdk.PutObjectCommand) {
        const body = Buffer.isBuffer(command.input.Body)
          ? command.input.Body
          : Buffer.from(command.input.Body);
        objects.set(command.input.Key, {
          body,
          contentType: command.input.ContentType,
          lastModified: new Date(),
        });
        return {};
      }
      if (command instanceof s3Sdk.HeadObjectCommand) {
        if (!objects.has(command.input.Key)) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        return {};
      }
      if (command instanceof s3Sdk.GetObjectCommand) {
        const item = objects.get(command.input.Key);
        if (!item) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return { Body: Readable.from([item.body]), ContentType: item.contentType };
      }
      if (command instanceof s3Sdk.ListObjectsV2Command) {
        const prefix = command.input.Prefix || '';
        const Contents = [];
        for (const [Key, val] of objects.entries()) {
          if (Key.startsWith(prefix)) Contents.push({ Key, LastModified: val.lastModified });
        }
        return { Contents, IsTruncated: false };
      }
      if (command instanceof s3Sdk.DeleteObjectsCommand) {
        for (const obj of command.input.Delete.Objects || []) objects.delete(obj.Key);
        return {};
      }
      throw new Error(`Unsupported mock S3 command: ${command.constructor.name}`);
    },
  };

  const mockGetSignedUrl = async (_client, command, opts) => {
    const key = encodeURIComponent(command.input.Key);
    const disp = encodeURIComponent(command.input.ResponseContentDisposition || '');
    return `https://mock-account.r2.cloudflarestorage.com/${command.input.Bucket}/${key}?X-Amz-Expires=${opts.expiresIn}&disp=${disp}`;
  };

  const r2Config = {
    cleanupTtlMs: 30 * 60 * 1000,
    storageDriver: 'r2',
    r2: {
      configured: true,
      endpoint: 'https://mock-account.r2.cloudflarestorage.com',
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      bucketName: 'my-r2-bucket',
      prefix: 'kompress',
      downloadMode: 'presigned',
    },
  };

  const storage = createStorage(r2Config, {
    s3Client: mockS3Client,
    sdkCommands: s3Sdk,
    getSignedUrl: mockGetSignedUrl,
  });

  return { storage, objects };
}

function makeTestConfig(overrides = {}) {
  return {
    ...baseConfig,
    auth: {
      ...baseConfig.auth,
      jwtSecret: 'test-jwt-secret-1234567890abcdef',
      adminEmail: 'admin@test.local',
      adminPassword: 'AdminPassword123!',
      adminName: 'Admin Uji',
    },
    saas: {
      enforcePlans: true,
      guestDailyQuota: 10,
      guestMaxFileMB: 25,
    },
    midtrans: {
      configured: true,
      serverKey: 'SB-Mid-server-TESTKEY123',
      clientKey: 'SB-Mid-client-TESTKEY123',
      isProduction: false,
      snapBaseUrl: 'https://app.sandbox.midtrans.com',
      apiBaseUrl: 'https://api.sandbox.midtrans.com',
    },
    ...overrides,
  };
}

function extractCookie(res) {
  const raw = res.headers.get('set-cookie') || '';
  return raw.split(';')[0];
}

async function testLocalMode(imgBuf, pdfBuf) {
  const localStorage = createStorage({
    storageDriver: 'local',
    storageDir: path.resolve(__dirname, '..', 'tmp'),
    cleanupTtlMs: 30 * 60 * 1000,
  });
  const db = createMemoryDb();
  const cfg = makeTestConfig({ saas: { enforcePlans: false, guestDailyQuota: 50, guestMaxFileMB: 50 } });
  const app = createApp({ storage: localStorage, db, config: cfg });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(homeRes.status, 200);
    const html = await homeRes.text();
    assert.ok(html.includes('Kompress Studio'));

    const loginRes = await fetch(`${baseUrl}/login`);
    assert.strictEqual(loginRes.status, 200);
    const loginHtml = await loginRes.text();
    assert.ok(loginHtml.includes('am-card') && loginHtml.includes('/login.css'));

    const regPageRes = await fetch(`${baseUrl}/register`);
    assert.strictEqual(regPageRes.status, 200);

    const adminPageRes = await fetch(`${baseUrl}/admin`);
    assert.strictEqual(adminPageRes.status, 200);
    const adminHtml = await adminPageRes.text();
    assert.ok(adminHtml.includes('admin-shell') && adminHtml.includes('/admin.css'));

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.status, 'ok');
    assert.strictEqual(health.storage.driver, 'local');
    console.log('✓ [Lokal] Health & homepage OK');

    const oldPdf14 = Buffer.from(pdfBuf.toString('latin1').replace('%PDF-1.7', '%PDF-1.4'), 'latin1');
    assert.strictEqual(readPdfVersion(ensureMinPdfVersion(oldPdf14, '1.7')), '1.7');
    assert.strictEqual(readPdfVersion(ensureMinPdfVersion(oldPdf14, '2.0')), '2.0');

    const form1 = new FormData();
    form1.append('files', new Blob([imgBuf], { type: 'image/png' }), 'foto-uji.png');
    form1.append('files', new Blob([oldPdf14], { type: 'application/pdf' }), 'dokumen-uji.pdf');
    form1.append('preset', 'balanced');
    form1.append('imageFormat', 'webp');
    form1.append('maxWidth', '800');
    form1.append('maxHeight', '800');
    form1.append('pdfVersion', '2.0');

    const comp1Res = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form1 });
    assert.strictEqual(comp1Res.status, 200);
    const comp1 = await comp1Res.json();
    assert.strictEqual(comp1.summary.succeeded, 2);
    const imgItem = comp1.files.find((f) => f.type === 'image');
    const pdfItem = comp1.files.find((f) => f.type === 'pdf');
    assert.ok(imgItem && imgItem.outputName.endsWith('.webp'));
    assert.ok(imgItem.dimensions.width <= 800);
    assert.strictEqual(pdfItem.pdfVersion, '2.0', 'Output PDF harus mendukung PDF 2.0 (>= 1.7)');
    const dlPdf1Res = await fetch(`${baseUrl}${pdfItem.downloadUrl}?stream=1`);
    assert.strictEqual(dlPdf1Res.status, 200);
    assert.strictEqual(readPdfVersion(Buffer.from(await dlPdf1Res.arrayBuffer())), '2.0');

    const dlZipRes = await fetch(`${baseUrl}${comp1.zipDownloadUrl}`);
    assert.strictEqual(dlZipRes.status, 200);
    const zipBytes = Buffer.from(await dlZipRes.arrayBuffer());
    assert.strictEqual(zipBytes[0], 0x50);
    assert.strictEqual(zipBytes[1], 0x4b);
    console.log(`✓ [Lokal] Batch compress & ZIP OK (${zipBytes.length} bytes)`);

    const form2 = new FormData();
    form2.append('files', new Blob([imgBuf], { type: 'image/png' }), 'target-test.png');
    form2.append('preset', 'high');
    form2.append('imageFormat', 'jpeg');
    form2.append('targetSizeKB', '30');
    const comp2Res = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form2 });
    assert.strictEqual(comp2Res.status, 200);
    const comp2 = await comp2Res.json();
    assert.strictEqual(comp2.files[0].targetMet, true);
    assert.ok(comp2.files[0].compressedSize <= 30 * 1024);
    console.log(`✓ [Lokal] Target size <= 30 KB OK: ${(comp2.files[0].compressedSize / 1024).toFixed(1)} KB`);

    await fetch(`${baseUrl}/api/jobs/${comp1.jobId}`, { method: 'DELETE' });
    await fetch(`${baseUrl}/api/jobs/${comp2.jobId}`, { method: 'DELETE' });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testSaasR2AndKompressPro(imgBuf, pdfBuf) {
  const { storage, objects } = createMockR2Env();
  const db = createMemoryDb();
  const cfg = makeTestConfig();
  await authService.ensureSeedAdmin(db, cfg);

  const realMidtrans = createMidtransService(cfg);
  const remoteStatuses = new Map();
  const mockMidtrans = {
    ...realMidtrans,
    async createSnapTransaction({ orderId }) {
      return {
        token: `snap-token-${orderId}`,
        redirectUrl: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${orderId}`,
      };
    },
    async fetchTransactionStatus(orderId) {
      return remoteStatuses.get(orderId) || null;
    },
  };

  // 0. Unit checks for all 4 PDF Research / RAG Token-Efficiency Pillars
  // 0a. Pillar 1: Pre-processing (strip repeating header/footer, page numbers, References, compact wide tables)
  const noisyPages = [
    {
      pageNumber: 1,
      text: 'JURNAL RISET AI INDONESIA VOL 12\n1\nPendahuluan: Riset efisiensi token pada sistem RAG.\nModel          Token Input     Latensi\nFull Context   45000           28 dtk\nRAG Top-5      3200            2.4 dtk\n© 2026 Penerbit Jurnal Nasional',
    },
    {
      pageNumber: 2,
      text: 'JURNAL RISET AI INDONESIA VOL 12\nPage 2 of 5\nMetodologi: Chunking 600 token dengan BM25 dan reranker.\n© 2026 Penerbit Jurnal Nasional',
    },
    {
      pageNumber: 3,
      text: 'JURNAL RISET AI INDONESIA VOL 12\n- 3 -\nHasil Eksperimen: Penghematan biaya mencapai 85% dibanding full context.\n© 2026 Penerbit Jurnal Nasional',
    },
    {
      pageNumber: 4,
      text: 'JURNAL RISET AI INDONESIA VOL 12\n4\nDaftar Pustaka\n[1] Vaswani et al. 2017 Attention is All You Need.\n[2] Lewis et al. 2020 Retrieval-Augmented Generation.\n© 2026 Penerbit Jurnal Nasional',
    },
    {
      pageNumber: 5,
      text: 'JURNAL RISET AI INDONESIA VOL 12\n5\n[3] Robertson & Zaragoza 2009 BM25 Probabilistic Relevance Framework.\n© 2026 Penerbit Jurnal Nasional',
    },
  ];
  const cleanedRes = cleanAndPreprocessPages(noisyPages, { stripReferences: true });
  assert.strictEqual(cleanedRes.pages.length, 3, 'Halaman Daftar Pustaka harus otomatis dipangkas');
  assert.ok(!cleanedRes.pages[0].text.includes('JURNAL RISET AI INDONESIA'), 'Header berulang harus dibuang');
  assert.ok(!cleanedRes.pages[0].text.includes('© 2026 Penerbit'), 'Footer copyright berulang harus dibuang');
  assert.ok(cleanedRes.pages[0].text.includes('| Model | Token Input | Latensi |'), 'Tabel lebar harus dipadatkan jadi Markdown');
  assert.ok(cleanedRes.stats.savedPct >= 35, 'Pre-processing harus menghemat karakter/token signifikan');

  // 0b. Pillar 2: Smart Chunking + BM25 Top-K Retrieval
  const samplePages = [
    { pageNumber: 1, text: 'Pengumuman Resmi Rekrutmen Calon Pegawai Negeri Sipil Tahun 2026.' },
    { pageNumber: 2, text: 'Ketentuan umum pendaftaran akun SSCASN dan jadwal seleksi administrasi.' },
    { pageNumber: 3, text: 'Daftar jabatan tenaga kesehatan perawat dan dokter umum di klinik.' },
    { pageNumber: 4, text: 'Formasi Jaksa Ahli Pertama membutuhkan kualifikasi S1 Ilmu Hukum IPK minimal 3.00.' },
    { pageNumber: 5, text: 'Tata cara sanggah hasil seleksi administrasi dan jadwal ujian SKD.' },
  ];
  const sampleChunks = buildRagChunks(samplePages, { targetChars: 300 });
  const topKRes = retrieveTopKChunks(sampleChunks, 'kualifikasi formasi jaksa ahli pertama s1 hukum', { topK: 2, maxChars: 600 });
  assert.strictEqual(topKRes.selectedChunks.length, 2, 'RAG harus membatasi output ke Top-K chunk');
  assert.ok(topKRes.context.includes('[Halaman 4]') && topKRes.context.includes('S1 Ilmu Hukum'));
  const ragPicked = selectRelevantContext(samplePages, 'kualifikasi formasi jaksa ahli pertama s1 hukum', 220);
  assert.ok(ragPicked.includes('[Halaman 4]'), 'Mini-RAG harus memilih halaman yang paling relevan dengan pertanyaan');

  // 0c. Pillar 3 & 4: Map-Reduce hierarchical summary using AI_FAST_MODEL (map) + AI_PRO_MODEL (reduce)
  const mapReduceCalls = [];
  const mapReduceService = createAiDocumentService(
    {
      ...cfg,
      ai: {
        configured: true,
        provider: 'openai',
        openaiModel: 'gpt-4o-mini',
        proModel: 'gpt-4o-pro',
        fastModel: 'gpt-4o-nano',
        promptCacheMaxChars: 400,
        mapReduceThresholdChars: 800,
        chunkChars: 300,
        ragTopK: 3,
      },
    },
    {
      async extractText() {
        const longPages = [];
        for (let p = 1; p <= 6; p += 1) {
          longPages.push({
            pageNumber: p,
            text: `Bab ${p}: Pembahasan riset bagian ${p}. ` + 'Fakta penting eksperimen ke-' + p + ' '.repeat(2) + 'x'.repeat(220),
          });
        }
        return {
          text: longPages.map((x) => x.text).join('\n\n'),
          pages: longPages,
          totalPages: 6,
          analyzedPages: 6,
          truncated: false,
          usedOcr: false,
        };
      },
      async callAi({ taskType, isPro }) {
        const model = taskType === 'fast' ? 'gpt-4o-nano' : isPro ? 'gpt-4o-pro' : 'gpt-4o-mini';
        mapReduceCalls.push({ taskType, model });
        return { provider: 'openai', model, text: `Ringkasan (${taskType}) [Hal. 1]` };
      },
    }
  );
  const mrResult = await mapReduceService.analyzeDocuments(
    [{ originalname: 'jurnal-panjang.pdf', buffer: pdfBuf }],
    { mode: 'summary', isPro: true }
  );
  assert.strictEqual(mrResult.ragStats.strategy, 'map-reduce', 'Dokumen panjang harus memicu strategi Map-Reduce');
  assert.ok(mapReduceCalls.some((c) => c.taskType === 'fast' && c.model === 'gpt-4o-nano'), 'Fase Map harus memakai AI_FAST_MODEL');
  assert.ok(mapReduceCalls.some((c) => c.taskType === 'main' && c.model === 'gpt-4o-pro'), 'Fase Reduce harus memakai AI_PRO_MODEL');
  console.log('✓ [AI RAG 4-Pillar] Pre-processing + BM25 Top-K + Map-Reduce + Fast/Main Model Split OK');

  const capturedChatSystems = [];
  const mockWebSearch = createWebSearchService(cfg, {
    async search(query) {
      return {
        provider: 'mock-web',
        query,
        results: [
          {
            index: 1,
            title: 'Portal Resmi SSCASN & Aturan CPNS 2026',
            url: 'https://sscasn.bkn.go.id/info',
            snippet: 'Syarat batas usia maksimal pelamar CPNS umumnya 35 tahun dan verifikasi ijazah melalui PDDIKTI.',
            domain: 'sscasn.bkn.go.id',
          },
          {
            index: 2,
            title: 'Panduan Perpajakan PPN 11% Terbaru',
            url: 'https://pajak.go.id/ppn',
            snippet: 'Tarif PPN berlaku 11% atas jasa kena pajak sesuai UU HPP.',
            domain: 'pajak.go.id',
          },
        ],
      };
    },
  });

  // 0d. Unit check: Web Search query builder & prompt formatter
  const builtQ = buildSearchQuery('Tolong jabarkan syarat usia dan verifikasi ijazah', 'Formasi_CPNS_2026.pdf');
  assert.ok(builtQ.includes('syarat usia') && builtQ.includes('Formasi'), 'Query web search harus ringkas dan membawa konteks judul PDF');
  const formattedWeb = formatWebResultsForPrompt((await mockWebSearch.search(builtQ)).results);
  assert.ok(formattedWeb.includes('[Web 1]') && formattedWeb.includes('sscasn.bkn.go.id'));

  const mockAiService = createAiDocumentService(
    {
      ...cfg,
      ai: {
        configured: true,
        provider: 'gemini',
        geminiModel: 'gemini-2.5-flash',
        proModel: 'gemini-2.5-pro-fast',
        fastModel: 'gemini-2.5-flash-lite',
        freeDailyQuota: 1,
        freeMaxPages: 2,
        proMaxPages: 100,
        maxChars: 30000,
        qaMaxChars: 14000,
        ragTopK: 5,
        chunkChars: 2200,
        promptCacheMaxChars: 12000,
        mapReduceThresholdChars: 24000,
      },
    },
    {
      webSearch: mockWebSearch,
      async extractText(_buf, { maxPages }) {
        const analyzed = Math.min(6, maxPages);
        const pages = [];
        for (let p = 1; p <= analyzed; p += 1) {
          pages.push({
            pageNumber: p,
            text:
              p === 1
                ? 'Invoice INV-2026-001 PT Maju Jaya total Rp 1.500.000 PPN 165.000 tanggal 2026-12-10.'
                : `Lampiran halaman ${p} rincian pengiriman logistik dan syarat pembayaran jatuh tempo 24 Des 2026.`,
          });
        }
        return {
          text: pages.map((p) => p.text).join('\n\n'),
          pages,
          totalPages: 6,
          analyzedPages: analyzed,
          truncated: 6 > maxPages,
          usedOcr: false,
        };
      },
      async callAi({ system, expectJson, isPro, taskType, onChunk }) {
        const chosenModel =
          taskType === 'fast'
            ? 'gemini-2.5-flash-lite'
            : isPro
            ? 'gemini-2.5-pro-fast'
            : 'gemini-2.5-flash';
        if (!expectJson) capturedChatSystems.push(system);
        if (expectJson) {
          return {
            provider: 'gemini',
            model: chosenModel,
            text: JSON.stringify({
              ringkasan: 'Berhasil mengekstrak 1 invoice PT Maju Jaya.',
              rows: [
                {
                  file: 'invoice.pdf',
                  nomor_dokumen: 'INV-2026-001',
                  tanggal: '2026-12-10',
                  vendor: 'PT Maju Jaya',
                  pelanggan: 'CV Sejahtera',
                  deskripsi_ringkas: 'Jasa Pengiriman Logistik',
                  mata_uang: 'IDR',
                  subtotal: 1335000,
                  ppn: 165000,
                  total: 1500000,
                  jatuh_tempo: '2026-12-24',
                  catatan: 'Lunas',
                },
              ],
            }),
          };
        }
        if (onChunk) {
          onChunk('## Ringkasan Eksekutif\nDokumen tagihan PT Maju Jaya [Hal. 1]...');
          await new Promise((r) => setTimeout(r, 40));
        }
        return {
          provider: 'gemini',
          model: chosenModel,
          text: '## Ringkasan Eksekutif\nDokumen tagihan PT Maju Jaya sebesar Rp 1.500.000 [Hal. 1].\n## Poin-Poin Utama\n- Nomor INV-2026-001 [Hal. 1]\n- Jatuh tempo 24 Des 2026 [Hal. 2]',
        };
      },
    }
  );

  const app = createApp({ storage, db, config: cfg, midtrans: mockMidtrans, aiService: mockAiService });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Health with R2 + DB
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.storage.driver, 'r2');
    assert.strictEqual(health.storage.ok, true);
    assert.strictEqual(health.database.ok, true);
    console.log('✓ [SaaS + R2] Health OK');

    // 2. Register standard user (Free plan)
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Budi User', email: 'budi@example.com', password: 'password123' }),
    });
    assert.strictEqual(regRes.status, 201);
    const userCookie = extractCookie(regRes);
    const regData = await regRes.json();
    assert.strictEqual(regData.authenticated, true);
    assert.strictEqual(regData.isPro, false);

    // 3. Free user blocked on Pro-only Visual Page Editor (403 PRO_REQUIRED)
    const fBlocked = new FormData();
    fBlocked.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fBlocked.append('operations', JSON.stringify([{ pageNumber: 1, rotate: 90 }]));
    const blockedRes = await fetch(`${baseUrl}/api/pdf/visual-edit`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fBlocked,
    });
    assert.strictEqual(blockedRes.status, 403);
    const blockedJson = await blockedRes.json();
    assert.strictEqual(blockedJson.code, 'PRO_REQUIRED');
    assert.strictEqual(blockedJson.upgradeRequired, true);

    // 3a. Online PDF Editor page & PDF.js self-hosted bundle served OK; saving edited PDF blocked for Free (403 PRO_REQUIRED)
    const edPageRes = await fetch(`${baseUrl}/editor`);
    assert.strictEqual(edPageRes.status, 200);
    assert.ok((await edPageRes.text()).includes('Kompress Pro'));
    const pdfjsRes = await fetch(`${baseUrl}/vendor/pdfjs/pdf.min.mjs`);
    assert.strictEqual(pdfjsRes.status, 200);

    const fEdFree = new FormData();
    fEdFree.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fEdFree.append('payload', JSON.stringify({ annotations: [{ pageIndex: 0, type: 'text', x: 0.1, y: 0.1, text: 'Halo' }] }));
    const edFreeRes = await fetch(`${baseUrl}/api/pdf/editor-save`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fEdFree,
    });
    assert.strictEqual(edFreeRes.status, 403, 'Simpan dari Online PDF Editor harus khusus Kompress Pro');
    assert.strictEqual((await edFreeRes.json()).code, 'PRO_REQUIRED');

    // 3a2. Canva-style AI Background Remover vendor bundle + Free Standard OK vs Free HD blocked (403)
    const bgBundleRes = await fetch(`${baseUrl}/vendor/bg-removal/index.mjs`);
    assert.strictEqual(bgBundleRes.status, 200);
    const bgBundleTxt = await bgBundleRes.text();
    assert.ok(bgBundleTxt.includes('/vendor/ort/ort.bundle.min.mjs'), 'Bundle bg-removal harus sudah rewrite specifier onnxruntime-web');
    const ortRes = await fetch(`${baseUrl}/vendor/ort/ort.bundle.min.mjs`);
    assert.strictEqual(ortRes.status, 200);

    const fBgStd = new FormData();
    fBgStd.append('file', new Blob([imgBuf], { type: 'image/png' }), 'pasfoto.png');
    fBgStd.append('quality', 'standard');
    fBgStd.append('format', 'png');
    const bgStdRes = await fetch(`${baseUrl}/api/bg/save`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fBgStd,
    });
    assert.strictEqual(bgStdRes.status, 200, 'Unduh Standar (<=900px) Hapus BG harus gratis');
    const bgStdData = await bgStdRes.json();
    assert.ok(bgStdData.file.width <= 900 && bgStdData.file.height <= 900);

    const fBgHdFree = new FormData();
    fBgHdFree.append('file', new Blob([imgBuf], { type: 'image/png' }), 'pasfoto.png');
    fBgHdFree.append('quality', 'hd');
    const bgHdFreeRes = await fetch(`${baseUrl}/api/bg/save`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fBgHdFree,
    });
    assert.strictEqual(bgHdFreeRes.status, 403, 'Unduh HD Asli Hapus BG harus khusus Kompress Pro');
    assert.strictEqual((await bgHdFreeRes.json()).code, 'PRO_REQUIRED');
    console.log('✓ [SaaS] Free user gated on Pro tools, Editor Save & Remove BG HD (403 PRO_REQUIRED) OK');

    // 3b. Freemium Hook AI Dokumen: Free user gets 1st Q&A trial + 2 follow-ups OK, 3rd follow-up -> 429, 2nd new doc -> 429!
    const fAiFree1 = new FormData();
    fAiFree1.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'laporan.pdf');
    fAiFree1.append('mode', 'qa');
    fAiFree1.append('detailLevel', 'detailed');
    fAiFree1.append('customQuestion', 'Jabarkan nomor invoice dan jatuh temponya secara rinci');
    const aiFree1Res = await fetch(`${baseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fAiFree1,
    });
    assert.strictEqual(aiFree1Res.status, 200, 'Coba gratis pertama AI Dokumen harus berhasil');
    const aiFree1 = await aiFree1Res.json();
    assert.strictEqual(aiFree1.aiResult.truncatedForFree, true, 'Free user harus dibatasi ke halaman awal');
    assert.ok(aiFree1.aiResult.sessionId, 'Harus mengembalikan sessionId untuk follow-up chat');

    // Follow-up 1 & 2 succeed for Free user (and verify Prompt Caching identical static prefix across turns!)
    for (let k = 1; k <= 2; k += 1) {
      const chatRes = await fetch(`${baseUrl}/api/ai/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: userCookie },
        body: JSON.stringify({ sessionId: aiFree1.aiResult.sessionId, question: `Pertanyaan lanjutan ${k}` }),
      });
      assert.strictEqual(chatRes.status, 200, `Follow-up #${k} harus berhasil`);
    }
    assert.ok(capturedChatSystems.length >= 3);
    assert.strictEqual(
      capturedChatSystems[0],
      capturedChatSystems[1],
      'Prompt Caching harus menjaga prefix system identik di setiap pertanyaan pada dokumen yang sama'
    );

    // Follow-up 3 blocked with AI_FOLLOWUP_LIMIT
    const chat3Res = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ sessionId: aiFree1.aiResult.sessionId, question: 'Pertanyaan ke-3' }),
    });
    assert.strictEqual(chat3Res.status, 429);
    assert.strictEqual((await chat3Res.json()).code, 'AI_FOLLOWUP_LIMIT');

    // Export full Q&A Markdown transcript
    const expRes = await fetch(`${baseUrl}${aiFree1.aiResult.exportTranscriptUrl}`);
    assert.strictEqual(expRes.status, 200);
    const expMd = await expRes.text();
    assert.ok(expMd.includes('Pertanyaan lanjutan 1') && expMd.includes('Pertanyaan lanjutan 2'));

    const fAiFree2 = new FormData();
    fAiFree2.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'laporan2.pdf');
    fAiFree2.append('mode', 'summary');
    const aiFree2Res = await fetch(`${baseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fAiFree2,
    });
    assert.strictEqual(aiFree2Res.status, 429, 'Percobaan ke-2 user Free harus kena AI_QUOTA_EXCEEDED');
    assert.strictEqual((await aiFree2Res.json()).code, 'AI_QUOTA_EXCEEDED');
    console.log('✓ [AI Dokumen] Mode Tanya + Follow-up Chat + Export MD + Freemium Hook OK');

    // 4. Midtrans Checkout + Invalid Webhook rejected + Valid SHA-512 Webhook upgrades user to Pro!
    const chkRes = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({ planCode: 'pro_monthly' }),
    });
    assert.strictEqual(chkRes.status, 200);
    const chkData = await chkRes.json();
    assert.ok(chkData.orderId && chkData.snapToken);

    const badWhRes = await fetch(`${baseUrl}/api/billing/midtrans-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: chkData.orderId,
        status_code: '200',
        gross_amount: '30000.00',
        transaction_status: 'settlement',
        signature_key: 'invalid-sig',
      }),
    });
    assert.strictEqual(badWhRes.status, 403, 'Invalid Midtrans signature harus ditolak');

    const grossAmount = '30000.00';
    const validSig = crypto
      .createHash('sha512')
      .update(`${chkData.orderId}200${grossAmount}${cfg.midtrans.serverKey}`)
      .digest('hex');

    const whRes = await fetch(`${baseUrl}/api/billing/midtrans-webhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        order_id: chkData.orderId,
        status_code: '200',
        gross_amount: grossAmount,
        transaction_status: 'settlement',
        payment_type: 'qris',
        signature_key: validSig,
      }),
    });
    assert.strictEqual(whRes.status, 200);

    const meAfterRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: userCookie } });
    const meAfter = await meAfterRes.json();
    assert.strictEqual(meAfter.isPro, true, 'User harus otomatis naik ke Pro setelah webhook Midtrans');
    assert.strictEqual(meAfter.user.planCode, 'pro_monthly');
    console.log('✓ [Midtrans] Checkout + SHA-512 Webhook + Auto-Upgrade Pro OK');

    // 4b. Auto-sync fallback test: second user pays via QRIS/VA WITHOUT webhook -> /api/auth/me auto-activates Pro!
    const reg2Res = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Siti User', email: 'siti@example.com', password: 'password123' }),
    });
    assert.strictEqual(reg2Res.status, 201);
    const sitiCookie = extractCookie(reg2Res);
    const chk2Res = await fetch(`${baseUrl}/api/billing/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sitiCookie },
      body: JSON.stringify({ planCode: 'pro_quarterly' }),
    });
    const chk2Data = await chk2Res.json();
    remoteStatuses.set(chk2Data.orderId, {
      order_id: chk2Data.orderId,
      transaction_status: 'settlement',
      payment_type: 'qris',
    });
    const sitiMeRes = await fetch(`${baseUrl}/api/auth/me`, { headers: { Cookie: sitiCookie } });
    const sitiMe = await sitiMeRes.json();
    assert.strictEqual(sitiMe.isPro, true, 'Auto-sync /api/auth/me harus aktifkan Pro walau webhook belum masuk');
    assert.strictEqual(sitiMe.user.planCode, 'pro_quarterly');
    console.log('✓ [Midtrans] Auto-Sync fallback tanpa webhook (QRIS/VA) OK');

    // 5. Pro User executes Visual Page Editor + E-Signature + Merge + Organize + Watermark on R2!
    const fThumb = new FormData();
    fThumb.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    const thumbRes = await fetch(`${baseUrl}/api/pdf/thumbnails`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fThumb,
    });
    assert.strictEqual(thumbRes.status, 200);
    const thumbData = await thumbRes.json();
    assert.strictEqual(thumbData.totalPages, 3);

    const fVisual = new FormData();
    fVisual.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fVisual.append(
      'operations',
      JSON.stringify([
        { pageNumber: 3, rotate: 90 },
        { pageNumber: 1, rotate: 0 },
      ])
    );
    const visualRes = await fetch(`${baseUrl}/api/pdf/visual-edit`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fVisual,
    });
    assert.strictEqual(visualRes.status, 200);
    const visualData = await visualRes.json();
    assert.strictEqual(visualData.files[0].pageCount, 2);

    // E-Signature test with transparent PNG signature
    const sigPng = await sharp({
      create: { width: 200, height: 80, channels: 4, background: { r: 29, g: 78, b: 216, alpha: 0.9 } },
    })
      .png()
      .toBuffer();
    const fSign = new FormData();
    fSign.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'kontrak.pdf');
    fSign.append('signatureDataUrl', `data:image/png;base64,${sigPng.toString('base64')}`);
    fSign.append('pageNumber', '1');
    fSign.append('xRatio', '0.6');
    fSign.append('yRatio', '0.75');
    fSign.append('widthRatio', '0.25');
    fSign.append('caption', 'Ditandatangani oleh Budi');
    const signRes = await fetch(`${baseUrl}/api/pdf/sign`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fSign,
    });
    assert.strictEqual(signRes.status, 200);
    const signData = await signRes.json();
    assert.strictEqual(signData.files[0].pageCount, 3);

    // Presigned R2 download redirect works for signed PDF
    const dlSigned = await fetch(`${baseUrl}${signData.files[0].downloadUrl}`, { redirect: 'manual' });
    assert.strictEqual(dlSigned.status, 302);
    assert.ok((dlSigned.headers.get('location') || '').includes('r2.cloudflarestorage.com'));

    // 5b. Pro User saves multi-annotation edited PDF from Online PDF Editor -> R2!
    const fEdPro = new FormData();
    fEdPro.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'pengumuman.pdf');
    fEdPro.append(
      'payload',
      JSON.stringify({
        pages: [
          { sourcePage: 1, extraRotate: 0 },
          { sourcePage: 2, extraRotate: 90 },
        ],
        annotations: [
          { pageIndex: 0, type: 'whiteout', x: 0.1, y: 0.1, w: 0.3, h: 0.05, color: '#ffffff' },
          { pageIndex: 0, type: 'text', x: 0.1, y: 0.1, text: 'Teks Pengganti Pro', fontFamily: 'Poppins', fontSizeRatio: 0.02, color: '#0f172a', bold: true, bgColor: '#ffffff', bgW: 0.3, bgH: 0.05, rotate: -1.5 },
          { pageIndex: 0, type: 'highlight', x: 0.1, y: 0.2, w: 0.4, h: 0.03, color: '#fde047', opacity: 0.36 },
          { pageIndex: 0, type: 'rect', x: 0.1, y: 0.3, w: 0.25, h: 0.1, color: '#4f46e5', lineWidth: 2 },
          { pageIndex: 0, type: 'line', x1: 0.1, y1: 0.45, x2: 0.6, y2: 0.45, color: '#dc2626', lineWidth: 2 },
          { pageIndex: 0, type: 'draw', points: [{ x: 0.1, y: 0.5 }, { x: 0.2, y: 0.55 }, { x: 0.3, y: 0.52 }], color: '#0f172a', lineWidth: 2 },
          { pageIndex: 0, type: 'signature', x: 0.6, y: 0.75, w: 0.24, h: 0.09, dataUrl: `data:image/png;base64,${sigPng.toString('base64')}` },
          { pageIndex: 1, type: 'text', x: 0.2, y: 0.2, text: 'Catatan Halaman Rotasi', fontFamily: 'courier', fontSizeRatio: 0.02, color: '#1d4ed8' },
        ],
      })
    );
    const edProRes = await fetch(`${baseUrl}/api/pdf/editor-save`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fEdPro,
    });
    assert.strictEqual(edProRes.status, 200, 'Pelanggan Pro harus bisa menyimpan hasil edit PDF');
    const edProData = await edProRes.json();
    assert.strictEqual(edProData.files[0].pageCount, 2, 'Halaman ke-3 dihapus jadi tersisa 2 halaman');
    assert.ok(edProData.files[0].detail.includes('8 elemen'));
    const dlEdited = await fetch(`${baseUrl}${edProData.files[0].downloadUrl}`, { redirect: 'manual' });
    assert.strictEqual(dlEdited.status, 302);
    assert.ok((dlEdited.headers.get('location') || '').includes('r2.cloudflarestorage.com'));

    // 5c. Pro User saves Full HD Remove BG cutout -> R2!
    const fBgHdPro = new FormData();
    fBgHdPro.append('file', new Blob([imgBuf], { type: 'image/png' }), 'pasfoto.png');
    fBgHdPro.append('quality', 'hd');
    fBgHdPro.append('format', 'png');
    const bgHdProRes = await fetch(`${baseUrl}/api/bg/save`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fBgHdPro,
    });
    assert.strictEqual(bgHdProRes.status, 200, 'Pelanggan Pro harus bisa unduh Hapus BG HD Asli');
    const bgHdProData = await bgHdProRes.json();
    assert.strictEqual(bgHdProData.file.width, 1600, 'Mode HD harus mempertahankan resolusi asli penuh');
    const dlBgHd = await fetch(`${baseUrl}${bgHdProData.file.downloadUrl}`, { redirect: 'manual' });
    assert.strictEqual(dlBgHd.status, 302);
    assert.ok((dlBgHd.headers.get('location') || '').includes('r2.cloudflarestorage.com'));
    console.log('✓ [Online PDF Editor & AI Remove BG] Pro Save (Google Fonts PDF + Full HD Cutout) -> R2 OK');

    // Pro User runs Async Batch Invoice -> Excel CSV extraction (202 Accepted + Polling, anti Cloudflare 524!)
    const fAiInv = new FormData();
    fAiInv.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'invoice1.pdf');
    fAiInv.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'invoice2.pdf');
    fAiInv.append('mode', 'invoice');
    fAiInv.append('async', 'true');
    const aiInvRes = await fetch(`${baseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fAiInv,
    });
    assert.strictEqual(aiInvRes.status, 202, 'Async AI request harus mengembalikan HTTP 202');
    const accepted = await aiInvRes.json();
    assert.ok(accepted.pollUrl);

    let aiInv = null;
    for (let tries = 0; tries < 20; tries += 1) {
      const pRes = await fetch(`${baseUrl}${accepted.pollUrl}`, { headers: { Cookie: userCookie } });
      assert.strictEqual(pRes.status, 200);
      const pData = await pRes.json();
      if (pData.status === 'done') {
        aiInv = pData.result;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(aiInv, 'Async AI job harus selesai');
    assert.strictEqual(aiInv.aiResult.truncatedForFree, false);
    assert.strictEqual(aiInv.aiResult.model, 'gemini-2.5-flash-lite', 'Ekstrak Invoice ringan harus memakai AI_FAST_MODEL');
    assert.strictEqual(aiInv.aiResult.invoiceRows.length, 1);
    assert.ok(aiInv.files.some((f) => f.outputName.endsWith('.csv')), 'Harus menghasilkan file Excel .csv');

    // Pro User async follow-up chat with Hybrid Web Search enrichment + live streaming
    const proChatRes = await fetch(`${baseUrl}/api/ai/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: userCookie },
      body: JSON.stringify({
        sessionId: aiInv.aiResult.sessionId,
        question: 'Kapan jatuh tempo pembayarannya dan berapa tarif PPN resmi di Indonesia?',
        webSearch: true,
        async: true,
      }),
    });
    assert.strictEqual(proChatRes.status, 202);
    const proChatAccepted = await proChatRes.json();
    let sawPartial = false;
    let proChatDone = null;
    for (let tries = 0; tries < 25; tries += 1) {
      const pr = await fetch(`${baseUrl}${proChatAccepted.pollUrl}`, { headers: { Cookie: userCookie } });
      const pd = await pr.json();
      if (pd.partialText) sawPartial = true;
      if (pd.status === 'done') {
        proChatDone = pd.result;
        break;
      }
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.ok(proChatDone && proChatDone.model === 'gemini-2.5-pro-fast', 'Pro chat harus memakai AI_PRO_MODEL');
    assert.strictEqual(sawPartial, true, 'Polling async AI harus meneruskan live partialText');
    assert.ok(Array.isArray(proChatDone.webSources) && proChatDone.webSources.length >= 2, 'Hybrid Web Search harus mengembalikan webSources');
    const lastSystemPrompt = capturedChatSystems[capturedChatSystems.length - 1] || '';
    assert.ok(
      lastSystemPrompt.includes('Pengayaan Eksternal') && !lastSystemPrompt.includes('HANYA pada isi dokumen'),
      'Hybrid Web Search pada PDF pendek (Prompt Cache) TIDAK boleh diblokir aturan HANYA isi dokumen'
    );

    // Pro User runs Standalone AI Web Search (0 PDF files!) + Export Markdown includes Web URLs
    const fWebOnly = new FormData();
    fWebOnly.append('mode', 'web');
    fWebOnly.append('webSearch', 'true');
    fWebOnly.append('customQuestion', 'Apa syarat terbaru batas usia CPNS 2026 di SSCASN?');
    const webOnlyRes = await fetch(`${baseUrl}/api/ai/analyze`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fWebOnly,
    });
    assert.strictEqual(webOnlyRes.status, 200, 'Standalone AI Web Search tanpa PDF harus berhasil');
    const webOnlyData = await webOnlyRes.json();
    assert.strictEqual(webOnlyData.aiResult.isWebOnly, true);
    assert.ok(webOnlyData.aiResult.webSources.length >= 2);
    const webMdRes = await fetch(`${baseUrl}${webOnlyData.aiResult.exportTranscriptUrl}`);
    const webMdText = await webMdRes.text();
    assert.ok(webMdText.includes('https://sscasn.bkn.go.id/info'), 'Transkrip .md harus mencantumkan tautan Referensi Web Eksternal');
    console.log('✓ [Kompress Pro] Visual Editor, E-Signature, Hybrid & Standalone AI Web Search + Live Streaming & R2 OK');

    // 6. Merge + Split + ZIP + Images->PDF + Watermark
    const fMerge = new FormData();
    fMerge.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'a.pdf');
    fMerge.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'b.pdf');
    const mergeRes = await fetch(`${baseUrl}/api/pdf/merge`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fMerge,
    });
    assert.strictEqual(mergeRes.status, 200);
    assert.strictEqual((await mergeRes.json()).files[0].pageCount, 6);

    const smallImg = await sharp(imgBuf).resize(320).jpeg({ quality: 80 }).toBuffer();
    const fI2P = new FormData();
    fI2P.append('files', new Blob([smallImg], { type: 'image/jpeg' }), 'img1.jpg');
    fI2P.append('files', new Blob([smallImg], { type: 'image/jpeg' }), 'img2.jpg');
    const i2pRes = await fetch(`${baseUrl}/api/pdf/images-to-pdf`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fI2P,
    });
    assert.strictEqual(i2pRes.status, 200);
    assert.strictEqual((await i2pRes.json()).files[0].pageCount, 2);

    const fAnn = new FormData();
    fAnn.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fAnn.append('watermarkText', 'CONFIDENTIAL');
    fAnn.append('addPageNumbers', 'true');
    const annRes = await fetch(`${baseUrl}/api/pdf/annotate`, {
      method: 'POST',
      headers: { Cookie: userCookie },
      body: fAnn,
    });
    assert.strictEqual(annRes.status, 200);
    console.log('✓ [PDF Suite] Merge, Images->PDF & Watermark+PageNumbers OK');

    // 6b. Unit + Endpoint check: Pixel Table Grid Detector + Cell-Aware OCR Parser + Bookman font helper
    const { detectTableGridLines, parseTesseractTsvToBlocks } = require('../src/services/pdfTools');
    const googleFontsSvc = require('../src/services/googleFonts');
    assert.strictEqual(googleFontsSvc.isBookmanFamily('Bookman Old Style'), true);

    // Build a real SKEWED (~1.1 deg) table PNG with a light-gray watermark (just like scanned SK lampiran!)
    const tableSvg = `<svg width="1000" height="800" xmlns="http://www.w3.org/2000/svg">
      <rect width="1000" height="800" fill="#ffffff"/>
      <text x="260" y="380" font-size="140" font-weight="bold" fill="#d8d8d8">panrb</text>
      <g transform="rotate(-1.0 500 300)">
        <rect x="100" y="100" width="800" height="400" fill="none" stroke="#111111" stroke-width="2"/>
        <line x1="300" y1="100" x2="300" y2="500" stroke="#111111" stroke-width="2"/>
        <line x1="650" y1="100" x2="650" y2="500" stroke="#111111" stroke-width="2"/>
        <line x1="100" y1="300" x2="900" y2="300" stroke="#111111" stroke-width="2"/>
      </g>
    </svg>`;
    const tablePng = await sharp(Buffer.from(tableSvg)).png().toBuffer();
    const detectedGrid = await detectTableGridLines(tablePng);
    assert.ok(detectedGrid.vLines.length >= 4, `Harus mendeteksi >=4 garis vertikal tabel miring (dapat ${detectedGrid.vLines.length})`);
    assert.ok(detectedGrid.hLines.length >= 3, `Harus mendeteksi >=3 garis horizontal tabel miring (dapat ${detectedGrid.hLines.length})`);

    // Test dense table TSV: two different Tesseract block_nums in SAME cell on SAME row MUST unify into 1 cell block!
    const tableTsv = [
      'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
      '1\t1\t0\t0\t0\t0\t0\t0\t1000\t800\t-1\t',
      // Row 1 Col 1 (x=100..300): "1" very close to border x=300
      '5\t1\t1\t1\t1\t1\t265\t155\t22\t20\t95\t1',
      // Border artifact "|" sitting right on sloped x≈303 -> must be discarded!
      '5\t1\t1\t1\t1\t2\t300\t155\t4\t24\t80\t|',
      // Row 1 Col 2 (x=300..650): intentionally split across block_num=1 & block_num=9 -> MUST unify into 1 single cell!
      '5\t1\t1\t1\t1\t3\t316\t155\t90\t20\t95\tHUKUM',
      '5\t1\t9\t1\t1\t1\t412\t155\t4\t20\t90\t|',
      '5\t1\t9\t1\t1\t2\t422\t155\t80\t20\t95\tJAKSA',
      '5\t1\t9\t1\t2\t1\t316\t185\t130\t20\t95\tPERTAMA',
      // Row 2 Col 2 (y=300..500): separated by sloped horizontal border y≈300 -> MUST NOT merge with Row 1 Col 2!
      '5\t1\t1\t1\t3\t1\t316\t330\t140\t20\t95\tANALIS',
    ].join('\n');
    const parsedTable = parseTesseractTsvToBlocks(tableTsv, 1000, 800, detectedGrid);
    assert.strictEqual(parsedTable.tableDetected, true, 'Halaman tabel miring harus terdeteksi tableDetected=true');
    assert.ok(parsedTable.skewDeg < -0.3 && parsedTable.skewDeg > -2.5, `Kemiringan tabel -1° harus terdeteksi skewDeg (dapat ${parsedTable.skewDeg}°)`);
    assert.strictEqual(parsedTable.blocks.length, 3, 'Harus menghasilkan tepat 3 sel tabel tanpa overlap & tanpa noise "|"');
    assert.strictEqual(parsedTable.blocks[0].text, '1');
    assert.strictEqual(parsedTable.blocks[0].align, 'center', 'Angka pendek dalam sel tabel harus otomatis rata tengah');
    assert.strictEqual(parsedTable.blocks[1].text, 'HUKUM | JAKSA PERTAMA', 'Pemisah "|" & kata lintas block_num di dalam sel sama harus menyatu utuh');
    assert.strictEqual(parsedTable.blocks[1].inTable, true);
    assert.ok(parsedTable.blocks[1].cellX > 0.295 && parsedTable.blocks[1].cellX + parsedTable.blocks[1].cellW < 0.66, 'Kotak sel harus ter-clamp ketat di dalam garis vertikal tabel');
    assert.strictEqual(parsedTable.blocks[2].text, 'ANALIS');

    // Test non-table numbered list (points 2. and 3. with left markers MUST stay separate paragraphs!)
    const sampleTsv = [
      'level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext',
      '1\t1\t0\t0\t0\t0\t0\t0\t1000\t1400\t-1\t',
      '5\t1\t1\t1\t1\t1\t100\t100\t25\t20\t95\t2.',
      '5\t1\t1\t1\t1\t2\t160\t100\t140\t20\t96\tIndonesia',
      '5\t1\t1\t1\t1\t3\t336\t100\t120\t20\t95\tTahun',
      '5\t1\t1\t1\t1\t4\t492\t100\t220\t20\t95\t2023',
      '5\t1\t1\t1\t2\t1\t160\t134\t220\t20\t96\tLembaran',
      '5\t1\t1\t1\t2\t2\t400\t134\t312\t20\t95\tNegara;',
      '5\t1\t1\t1\t3\t1\t100\t168\t25\t20\t95\t3.',
      '5\t1\t1\t1\t3\t2\t160\t168\t240\t20\t96\tPeraturan',
      '5\t1\t1\t1\t3\t3\t420\t168\t220\t20\t96\tPemerintah',
    ].join('\n');
    const parsedOcr = parseTesseractTsvToBlocks(sampleTsv, 1000, 1400);
    const bodyTexts = parsedOcr.blocks.map((b) => b.text);
    assert.ok(bodyTexts.includes('Indonesia Tahun 2023 Lembaran Negara;'), 'Paragraf poin 2 harus menyatu utuh');
    assert.ok(bodyTexts.includes('Peraturan Pemerintah'), 'Paragraf poin 3 harus terpisah dari poin 2 (tidak boleh digabung!)');
    assert.ok(parsedOcr.pageBodyFontH > 0);
    assert.ok(Array.isArray(parsedOcr.sampleWords) && parsedOcr.sampleWords.some((w) => w.text === 'Indonesia'));

    const ocrBoxEmptyRes = await fetch(`${baseUrl}/api/pdf/ocr-page-boxes`, { method: 'POST' });
    assert.strictEqual(ocrBoxEmptyRes.status, 400, 'POST /api/pdf/ocr-page-boxes tanpa gambar harus 400');
    console.log('✓ [Editor Live OCR] TSV table-aware block parser & /api/pdf/ocr-page-boxes validation OK');

    // 7. Admin Login + Overview + Update Plan Pricing
    const adminLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: cfg.auth.adminEmail, password: cfg.auth.adminPassword }),
    });
    assert.strictEqual(adminLoginRes.status, 200);
    const adminCookie = extractCookie(adminLoginRes);

    const ovRes = await fetch(`${baseUrl}/api/admin/overview`, { headers: { Cookie: adminCookie } });
    assert.strictEqual(ovRes.status, 200);
    const ov = await ovRes.json();
    assert.strictEqual(ov.totalUsers, 3);
    assert.strictEqual(ov.totalRevenueIdr, 105000);

    const patchPlanRes = await fetch(`${baseUrl}/api/admin/plans/pro_monthly`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Cookie: adminCookie },
      body: JSON.stringify({ price_idr: 35000, daily_quota: 750 }),
    });
    assert.strictEqual(patchPlanRes.status, 200);
    const patchedPlan = await patchPlanRes.json();
    assert.strictEqual(patchedPlan.plan.price_idr, 35000);

    // Verify Payment Logs recorded checkout, invalid webhook sig, webhook received, and subscription activation!
    const logsRes = await fetch(`${baseUrl}/api/admin/payment-logs`, {
      headers: { Cookie: adminCookie },
    });
    assert.strictEqual(logsRes.status, 200);
    const { logs } = await logsRes.json();
    const types = new Set(logs.map((l) => l.event_type));
    assert.ok(types.has('checkout_created'), 'Harus ada log checkout_created');
    assert.ok(types.has('webhook_invalid_sig'), 'Harus ada log webhook_invalid_sig');
    assert.ok(types.has('webhook_received'), 'Harus ada log webhook_received');
    assert.ok(types.has('subscription_activated'), 'Harus ada log subscription_activated');
    console.log(`✓ [Admin Panel] Overview, Revenue, Pricing & Payment Logs (${logs.length} events) OK`);

    // 8. R2 TTL cleanup
    for (const [k, v] of objects.entries()) {
      if (k.endsWith('/meta.json')) {
        const m = JSON.parse(v.body.toString('utf8'));
        m.expiresAt = Date.now() - 5000;
        v.body = Buffer.from(JSON.stringify(m), 'utf8');
      }
    }
    await storage.cleanupExpiredJobs();
    assert.strictEqual(objects.size, 0, 'Seluruh objek R2 kedaluwarsa harus terhapus');
    console.log('✓ [R2] Auto-cleanup TTL OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function run() {
  const imgBuf = await generateTestImage(1600, 1200);
  const pdfBuf = await generateTestPdf();

  await testLocalMode(imgBuf, pdfBuf);
  await testSaasR2AndKompressPro(imgBuf, pdfBuf);

  console.log('\nSEMUA PENGUJIAN SAAS, MIDTRANS, R2 & KOMPRESS PRO BERHASIL!');
}

run().catch((err) => {
  console.error('PENGUJIAN GAGAL:', err);
  process.exit(1);
});

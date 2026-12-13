const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { PDFDocument } = require('pdf-lib');
const config = require('../config');
const pdfTools = require('./pdfTools');

const execFileAsync = promisify(execFile);

const AI_MODES = {
  summary: {
    id: 'summary',
    label: 'Ringkasan Eksekutif',
    supportsBatch: false,
  },
  invoice: {
    id: 'invoice',
    label: 'Ekstrak Invoice / Struk → Excel',
    supportsBatch: true,
  },
  contract: {
    id: 'contract',
    label: 'Review Kontrak & Risiko',
    supportsBatch: false,
  },
  study: {
    id: 'study',
    label: 'Catatan Belajar & Kisi-Kisi',
    supportsBatch: false,
  },
};

let pdftotextBinCache = undefined;

async function detectPdftotext() {
  if (pdftotextBinCache !== undefined) return pdftotextBinCache;
  try {
    await execFileAsync('pdftotext', ['-v'], { timeout: 5000 });
    pdftotextBinCache = 'pdftotext';
    return 'pdftotext';
  } catch (err) {
    // pdftotext -v writes version to stderr and exits 0 or 99 on some builds
    const out = String(err?.stderr || err?.stdout || '').toLowerCase();
    if (out.includes('pdftotext') || out.includes('poppler')) {
      pdftotextBinCache = 'pdftotext';
      return 'pdftotext';
    }
    pdftotextBinCache = null;
    return null;
  }
}

/**
 * Fallback lightweight PDF literal text extraction when pdftotext isn't installed locally
 */
function fallbackExtractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const matches = [];
  const regex = /\(([^()\\]{3,200})\)\s*Tj/g;
  let m;
  while ((m = regex.exec(raw)) !== null) {
    const cleaned = m[1].replace(/[^\x20-\x7E\u00A0-\u024F]/g, ' ').trim();
    if (cleaned.length >= 2) matches.push(cleaned);
    if (matches.length > 500) break;
  }
  return matches.join('\n').trim();
}

async function extractTextFromPdf(buffer, { maxPages = 100 } = {}) {
  let totalPages = 1;
  try {
    const doc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    totalPages = doc.getPageCount();
  } catch {
    totalPages = 1;
  }

  const analyzedPages = Math.min(totalPages, Math.max(1, Number(maxPages || 100)));
  const truncated = totalPages > analyzedPages;
  const pdftotext = await detectPdftotext();

  let text = '';
  let usedOcr = false;

  if (pdftotext) {
    const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'kompress-pdftxt-'));
    const inputPath = path.join(workDir, 'input.pdf');
    const outPath = path.join(workDir, 'output.txt');
    await fsp.writeFile(inputPath, buffer);
    try {
      await execFileAsync(
        pdftotext,
        ['-f', '1', '-l', String(analyzedPages), '-layout', inputPath, outPath],
        { timeout: 60000, maxBuffer: 10 * 1024 * 1024 }
      );
      text = (await fsp.readFile(outPath, 'utf8')).trim();
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    text = fallbackExtractPdfText(buffer);
  }

  // Smart Auto-OCR fallback if PDF looks like a scanned image (< 40 readable chars)
  const readableLen = text.replace(/\s+/g, '').length;
  if (readableLen < 40) {
    const engines = await pdfTools.detectEngines();
    if (engines.tesseract && (engines.pdftoppm || engines.ghostscript)) {
      const ocrPages = Math.min(analyzedPages, 10);
      const ocrResult = await pdfTools.ocrPdf(buffer, {
        lang: 'ind+eng',
        dpi: 180,
        pages: `1-${ocrPages}`,
      });
      text = ocrResult.textBuffer.toString('utf8').trim();
      usedOcr = true;
    }
  }

  // Clamp characters to keep AI latency fast and within model token limits
  const maxChars = Math.max(4000, Number(config.ai?.maxChars || 32000));
  const charTruncated = text.length > maxChars;
  if (charTruncated) {
    text = `${text.slice(0, maxChars)}\n\n[... sebagian teks lanjutan dipotong agar proses AI tetap cepat ...]`;
  }

  return {
    text,
    totalPages,
    analyzedPages,
    truncated: truncated || charTruncated,
    usedOcr,
  };
}

function buildPrompt({ mode, language, customQuestion, documents }) {
  const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
  const extraQ = String(customQuestion || '').trim();

  const docsBlock = documents
    .map(
      (d, idx) =>
        `=== DOKUMEN ${idx + 1}: ${d.filename} (${d.analyzedPages}/${d.totalPages} halaman) ===\n${d.text}`
    )
    .join('\n\n');

  if (mode === 'invoice') {
    return {
      expectJson: true,
      system:
        `Kamu adalah asisten akuntansi & ekstraksi data dokumen yang sangat teliti. ` +
        `Ekstrak data dari dokumen invoice/kwitansi/PO/faktur menjadi JSON valid TANPA markdown fence tambahan. ` +
        `Format JSON wajib berupa objek: ` +
        `{"rows":[{"file":"nama file","nomor_dokumen":"-","tanggal":"YYYY-MM-DD atau -","vendor":"-","pelanggan":"-","deskripsi_ringkas":"-","mata_uang":"IDR","subtotal":0,"ppn":0,"total":0,"jatuh_tempo":"-","catatan":"-"}],"ringkasan":"Ringkasan singkat dalam ${langName}"}` +
        `. Pastikan angka subtotal, ppn, total berupa angka murni (tanpa titik pemisah ribuan atau simbol mata uang). Jika ada beberapa dokumen atau beberapa tagihan, masukkan semuanya ke array rows.`,
      user:
        `${docsBlock}\n\n` +
        (extraQ ? `Instruksi tambahan pengguna: ${extraQ}\n` : '') +
        `Kembalikan HANYA JSON valid sesuai skema di atas.`,
    };
  }

  if (mode === 'contract') {
    return {
      expectJson: false,
      system:
        `Kamu adalah analis dokumen hukum & kontrak profesional. Tulis jawaban rapi dalam ${langName} menggunakan format Markdown terstruktur (tanpa basa-basi pembuka).`,
      user:
        `Analisis dokumen kontrak/perjanjian/SOP berikut dan susun dengan bagian ini:\n` +
        `## Ringkasan Dokumen\n` +
        `## Para Pihak & Peran\n` +
        `## Tanggal, Durasi & Tenggat Penting\n` +
        `## Hak & Kewajiban Utama\n` +
        `## Poin Berisiko / Denda / Perlu Diwaspadai\n` +
        `## Rekomendasi Sebelum Menyetujui\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJawab khusus pertanyaan ini: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  if (mode === 'study') {
    return {
      expectJson: false,
      system:
        `Kamu adalah tutor akademik yang cerdas dan terstruktur. Tulis catatan belajar dalam ${langName} menggunakan Markdown yang mudah dipahami (tanpa basa-basi pembuka).`,
      user:
        `Ubah dokumen berikut menjadi catatan belajar siap pakai dengan struktur:\n` +
        `## Inti Materi & Tujuan\n` +
        `## Konsep & Istilah Penting\n` +
        `## Ringkasan Poin Per Bagian\n` +
        `## 5 Pertanyaan Kisi-Kisi & Jawaban Singkat\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJawab khusus pertanyaan ini: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  // Default: summary (Ringkasan Eksekutif)
  return {
    expectJson: false,
    system:
      `Kamu adalah asisten eksekutif yang ringkas, akurat, dan terstruktur. Tulis rangkuman dalam ${langName} menggunakan Markdown rapi (tanpa basa-basi pembuka).`,
    user:
      `Rangkum dokumen berikut secara padat dan siap baca untuk manajemen/operasional:\n` +
      `## Ringkasan Eksekutif\n(1 paragraf padat inti dokumen)\n` +
      `## Poin-Poin Utama\n(Bullet points paling penting)\n` +
      `## Angka, Data & Tanggal Penting\n(Daftar fakta kunci jika ada)\n` +
      `## Kesimpulan & Tindak Lanjut (Action Items)\n` +
      (extraQ ? `## Jawaban Pertanyaan Khusus\nJawab khusus pertanyaan ini: "${extraQ}"\n\n` : '\n') +
      docsBlock,
  };
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildInvoiceCsv(rows) {
  const headers = [
    'File',
    'Nomor Dokumen',
    'Tanggal',
    'Vendor / Penerbit',
    'Pelanggan / Penerima',
    'Deskripsi Ringkas',
    'Mata Uang',
    'Subtotal',
    'PPN / Pajak',
    'Total',
    'Jatuh Tempo',
    'Catatan',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.file || '-',
        r.nomor_dokumen || '-',
        r.tanggal || '-',
        r.vendor || '-',
        r.pelanggan || '-',
        r.deskripsi_ringkas || '-',
        r.mata_uang || 'IDR',
        r.subtotal ?? 0,
        r.ppn ?? 0,
        r.total ?? 0,
        r.jatuh_tempo || '-',
        r.catatan || '-',
      ]
        .map(csvEscape)
        .join(',')
    );
  }
  // Prepend UTF-8 BOM so Microsoft Excel opens Indonesian characters & columns cleanly
  return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
}

function parseAiJson(rawText) {
  const cleaned = String(rawText || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const slice = start !== -1 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

function createAiDocumentService(cfg = config, deps = {}) {
  async function defaultCallAi({ system, user, expectJson }) {
    const aiCfg = cfg.ai || {};
    if (!aiCfg.configured) {
      throw new Error(
        'AI Dokumen belum dikonfigurasi di server. Isi GEMINI_API_KEY (atau OPENAI_API_KEY + AI_BASE_URL) di .env.'
      );
    }

    const timeoutMs = Math.max(15000, Number(aiCfg.timeoutMs || 170000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    try {
      if (aiCfg.provider === 'gemini') {
        const model = aiCfg.geminiModel || 'gemini-2.5-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(aiCfg.geminiApiKey)}`;

        const body = {
          system_instruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: user }] }],
          generationConfig: {
            temperature: expectJson ? 0.1 : 0.3,
            maxOutputTokens: 2048,
            ...(expectJson ? { responseMimeType: 'application/json' } : {}),
          },
        };

        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            `Gemini API error (${res.status}): ${data?.error?.message || 'Gagal memproses AI'}`
          );
        }
        const text =
          data?.candidates?.[0]?.content?.parts
            ?.map((p) => p.text || '')
            .join('')
            .trim() || '';
        if (!text) throw new Error('Gemini tidak mengembalikan teks hasil.');
        return { text, provider: 'gemini', model };
      }

      // OpenAI-compatible (OpenAI, OpenRouter, Groq, DeepSeek, 9router VPS, etc.)
      const model = aiCfg.openaiModel || 'gpt-4o-mini';
      const url = `${aiCfg.baseUrl}/chat/completions`;
      const headers = { 'Content-Type': 'application/json' };
      if (aiCfg.openaiApiKey) {
        headers.Authorization = `Bearer ${aiCfg.openaiApiKey}`;
      }

      const body = {
        model,
        stream: false,
        temperature: expectJson ? 0.1 : 0.3,
        max_tokens: 4096,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
      };

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const rawText = await res.text().catch(() => '');
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      if (!res.ok) {
        const errDetail =
          (typeof data?.error === 'string' && data.error) ||
          data?.error?.message ||
          data?.message ||
          rawText.slice(0, 200) ||
          'Gagal memproses AI';
        throw new Error(`AI API error (${res.status}): ${errDetail}`);
      }

      const choice = data?.choices?.[0];
      const msg = choice?.message || {};
      let text = '';
      if (typeof msg.content === 'string' && msg.content.trim()) {
        text = msg.content.trim();
      } else if (Array.isArray(msg.content)) {
        text = msg.content
          .map((part) => (typeof part === 'string' ? part : part?.text || ''))
          .join('')
          .trim();
      } else if (typeof choice?.text === 'string' && choice.text.trim()) {
        text = choice.text.trim();
      } else if (typeof data?.output_text === 'string' && data.output_text.trim()) {
        text = data.output_text.trim();
      } else if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) {
        text = msg.reasoning_content.trim();
      } else if (typeof msg.reasoning === 'string' && msg.reasoning.trim()) {
        text = msg.reasoning.trim();
      }

      if (!text) {
        console.error(
          `[AI Dokumen] Response kosong dari model=${model} finish_reason=${choice?.finish_reason || '-'}:`,
          rawText.slice(0, 500)
        );
        throw new Error(
          `AI API tidak mengembalikan teks hasil (finish_reason: ${choice?.finish_reason || 'unknown'}). Cek docker logs kompress-app untuk detail respons model.`
        );
      }
      return { text, provider: 'openai', model };
    } catch (err) {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      if (err && (err.name === 'AbortError' || String(err.message || '').toLowerCase().includes('aborted'))) {
        console.error(`[AI Dokumen] Timeout setelah ${elapsedSec}s pada provider=${aiCfg.provider} model=${aiCfg.provider === 'gemini' ? aiCfg.geminiModel : aiCfg.openaiModel}`);
        throw new Error(
          `Waktu tunggu AI habis (${elapsedSec} detik). Model AI yang dipilih di 9router terlalu lambat merespons — gunakan model non-thinking/flash yang lebih cepat.`
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const callAi = deps.callAi || defaultCallAi;
  const extractText = deps.extractText || extractTextFromPdf;

  async function analyzeDocuments(files, options = {}) {
    const mode = AI_MODES[options.mode] ? options.mode : 'summary';
    const language = options.language === 'en' ? 'en' : 'id';
    const maxPages = Math.max(1, Number(options.maxPages || 100));
    const customQuestion = String(options.customQuestion || '').trim();

    if (!files || files.length === 0) {
      throw new Error('Unggah minimal 1 dokumen PDF terlebih dahulu.');
    }

    const extractedDocs = [];
    let anyTruncated = false;
    let anyOcr = false;
    let totalSourcePages = 0;
    let totalAnalyzedPages = 0;

    for (const file of files) {
      const info = await extractText(file.buffer, { maxPages });
      totalSourcePages += info.totalPages;
      totalAnalyzedPages += info.analyzedPages;
      if (info.truncated) anyTruncated = true;
      if (info.usedOcr) anyOcr = true;

      if (!info.text || info.text.replace(/\s+/g, '').length < 15) {
        throw new Error(
          `Dokumen "${file.originalname}" tidak mengandung teks yang bisa dibaca (kemungkinan hasil scan tanpa OCR).`
        );
      }
      extractedDocs.push({
        filename: file.originalname,
        ...info,
      });
    }

    const prompt = buildPrompt({
      mode,
      language,
      customQuestion,
      documents: extractedDocs,
    });

    const aiRes = await callAi(prompt);

    if (mode === 'invoice') {
      let parsed;
      try {
        parsed = parseAiJson(aiRes.text);
      } catch {
        throw new Error('AI gagal memformat tabel invoice. Coba ulangi atau pastikan dokumen jelas.');
      }
      const rows = Array.isArray(parsed.rows) ? parsed.rows : [];
      const csvBuffer = buildInvoiceCsv(rows);
      const summaryMd =
        `## Hasil Ekstrak Invoice / Data Keuangan\n\n` +
        `${parsed.ringkasan || `Berhasil mengekstrak ${rows.length} baris data dari ${files.length} dokumen.`}`;

      return {
        mode,
        modeLabel: AI_MODES[mode].label,
        provider: aiRes.provider,
        model: aiRes.model,
        markdown: summaryMd,
        invoiceRows: rows,
        csvBuffer,
        totalSourcePages,
        totalAnalyzedPages,
        truncated: anyTruncated,
        usedOcr: anyOcr,
      };
    }

    return {
      mode,
      modeLabel: AI_MODES[mode].label,
      provider: aiRes.provider,
      model: aiRes.model,
      markdown: aiRes.text,
      invoiceRows: null,
      csvBuffer: null,
      totalSourcePages,
      totalAnalyzedPages,
      truncated: anyTruncated,
      usedOcr: anyOcr,
    };
  }

  return {
    AI_MODES,
    isConfigured: () => Boolean(cfg.ai && cfg.ai.configured),
    getInfo: () => ({
      configured: Boolean(cfg.ai && cfg.ai.configured),
      provider: cfg.ai ? cfg.ai.provider : 'none',
      model:
        cfg.ai && cfg.ai.provider === 'gemini'
          ? cfg.ai.geminiModel
          : cfg.ai && cfg.ai.provider === 'openai'
          ? cfg.ai.openaiModel
          : null,
      freeDailyQuota: cfg.ai ? cfg.ai.freeDailyQuota : 1,
      freeMaxPages: cfg.ai ? cfg.ai.freeMaxPages : 5,
    }),
    analyzeDocuments,
    buildInvoiceCsv,
  };
}

module.exports = {
  AI_MODES,
  extractTextFromPdf,
  buildInvoiceCsv,
  createAiDocumentService,
};

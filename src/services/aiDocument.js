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
  qa: {
    id: 'qa',
    label: 'Tanya & Jabarkan Isi PDF',
    supportsBatch: false,
  },
  summary: {
    id: 'summary',
    label: 'Bedah Lengkap Dokumen',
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
    const out = String(err?.stderr || err?.stdout || '').toLowerCase();
    if (out.includes('pdftotext') || out.includes('poppler')) {
      pdftotextBinCache = 'pdftotext';
      return 'pdftotext';
    }
    pdftotextBinCache = null;
    return null;
  }
}

function fallbackExtractPdfText(buffer) {
  const raw = buffer.toString('latin1');
  const matches = [];
  const regex = /\(([^()\\]{3,200})\)\s*Tj/g;
  let m;
  while ((m = regex.exec(raw)) !== null) {
    const cleaned = m[1].replace(/[^\x20-\x7E\u00A0-\u024F]/g, ' ').trim();
    if (cleaned.length >= 2) matches.push(cleaned);
    if (matches.length > 800) break;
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
        { timeout: 60000, maxBuffer: 15 * 1024 * 1024 }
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
      const ocrPages = Math.min(analyzedPages, 12);
      const ocrResult = await pdfTools.ocrPdf(buffer, {
        lang: 'ind+eng',
        dpi: 180,
        pages: `1-${ocrPages}`,
      });
      text = ocrResult.textBuffer.toString('utf8').trim();
      usedOcr = true;
    }
  }

  const maxChars = Math.max(8000, Number(config.ai?.maxChars || 60000));
  const charTruncated = text.length > maxChars;
  if (charTruncated) {
    text = `${text.slice(0, maxChars)}\n\n[... sebagian teks lanjutan dipotong karena melewati batas karakter ...]`;
  }

  return {
    text,
    totalPages,
    analyzedPages,
    truncated: truncated || charTruncated,
    usedOcr,
  };
}

function buildPrompt({ mode, language, detailLevel, customQuestion, documents }) {
  const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
  const extraQ = String(customQuestion || '').trim();
  const isDetailed = detailLevel !== 'brief';

  const depthRule = isDetailed
    ? `Berikan penjabaran yang LENGKAP, MENDALAM, dan RINCI — JANGAN terlalu singkat! Sertakan semua angka, syarat, ketentuan, daftar formasi/item, tanggal, dan fakta spesifik yang ada di dokumen. Gunakan tabel Markdown (| Kolom | ... |) jika ada daftar data/jadwal/formasi agar mudah dibaca.`
    : `Tulis ringkasan yang padat namun tetap mempertahankan seluruh angka, syarat, dan tanggal penting.`;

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
        `{"rows":[{"file":"nama file","nomor_dokumen":"-","tanggal":"YYYY-MM-DD atau -","vendor":"-","pelanggan":"-","deskripsi_ringkas":"-","mata_uang":"IDR","subtotal":0,"ppn":0,"total":0,"jatuh_tempo":"-","catatan":"-"}],"ringkasan":"Penjabaran lengkap hasil ekstraksi dalam ${langName}"}` +
        `. Pastikan angka subtotal, ppn, total berupa angka murni (tanpa titik pemisah ribuan atau simbol mata uang). Jika ada beberapa dokumen atau beberapa tagihan, masukkan semuanya ke array rows.`,
      user:
        `${docsBlock}\n\n` +
        (extraQ ? `Instruksi tambahan pengguna: ${extraQ}\n` : '') +
        `Kembalikan HANYA JSON valid sesuai skema di atas.`,
    };
  }

  if (mode === 'qa') {
    const questionText =
      extraQ ||
      'Jabarkan seluruh isi penting dokumen ini secara lengkap dan terstruktur (poin utama, rincian daftar/tabel, syarat & ketentuan, jadwal/tanggal penting, serta hal yang wajib diperhatikan).';
    return {
      expectJson: false,
      system:
        `Kamu adalah asisten analis dokumen PDF yang sangat teliti, akurat, dan informatif. ` +
        `Jawab HANYA berdasarkan isi dokumen yang diberikan (jika informasi tidak ada di dokumen, katakan dengan jujur bahwa tidak tercantum di dokumen). ` +
        `Tulis jawaban dalam ${langName} dengan format Markdown rapi (heading ##, bullet points, bold, dan tabel Markdown bila relevan). ${depthRule}`,
      user:
        `Pertanyaan / Permintaan Pengguna:\n"${questionText}"\n\n` +
        `Jawab dan jabarkan secara menyeluruh berdasarkan dokumen berikut:\n\n${docsBlock}`,
    };
  }

  if (mode === 'contract') {
    return {
      expectJson: false,
      system:
        `Kamu adalah analis dokumen hukum & kontrak profesional. Tulis jawaban rapi dalam ${langName} menggunakan format Markdown terstruktur. ${depthRule}`,
      user:
        `Bedah dokumen kontrak/perjanjian/SOP berikut secara menyeluruh dengan bagian ini:\n` +
        `## Gambaran Umum Dokumen\n` +
        `## Para Pihak & Peran Masing-Masing\n` +
        `## Tanggal, Durasi, Nilai & Tenggat Penting\n` +
        `## Rincian Hak & Kewajiban Utama\n` +
        `## Pasal Berisiko, Denda, Penalti & Hal yang Perlu Diwaspadai\n` +
        `## Rekomendasi & Checklist Sebelum Menyetujui\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan jawaban lengkap untuk: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  if (mode === 'study') {
    return {
      expectJson: false,
      system:
        `Kamu adalah tutor akademik yang cerdas dan detail. Tulis catatan belajar dalam ${langName} menggunakan Markdown terstruktur. ${depthRule}`,
      user:
        `Ubah dokumen berikut menjadi catatan belajar lengkap siap pakai:\n` +
        `## Topik & Tujuan Pembelajaran\n` +
        `## Konsep, Definisi & Istilah Kunci\n` +
        `## Penjabaran Lengkap Per Bagian / Bab\n` +
        `## Rumus, Data, atau Fakta Penting\n` +
        `## 5 Pertanyaan Kisi-Kisi & Pembahasan Lengkap\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan jawaban lengkap untuk: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  // Default: summary (Bedah Lengkap Dokumen)
  return {
    expectJson: false,
    system:
      `Kamu adalah analis dokumen profesional yang menjelaskan isi dokumen secara menyeluruh, runtut, dan mudah dipahami. ` +
      `Tulis hasil dalam ${langName} menggunakan Markdown terstruktur (heading ##, bullet points, bold, dan tabel Markdown jika terdapat banyak rincian/formasi/jadwal). ${depthRule}`,
    user:
      `Bedah dan jabarkan isi dokumen berikut secara lengkap dengan struktur:\n` +
      `## Ringkasan Menyeluruh\n(Jelaskan konteks, tujuan, dan inti utama dokumen secara jelas)\n` +
      `## Penjabaran Rinci Per Bagian / Topik\n(Uraikan setiap bagian penting beserta rincian syarat, kualifikasi, item, atau ketentuannya — gunakan tabel bila ada daftar terstruktur)\n` +
      `## Daftar Angka, Kuota, Biaya & Tanggal Penting\n(Rinci semua angka dan jadwal penting yang muncul di dokumen)\n` +
      `## Hal Krusial & Tindak Lanjut (Action Items)\n(Poin wajib diperhatikan dan langkah selanjutnya)\n` +
      (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan secara detail jawaban untuk: "${extraQ}"\n\n` : '\n') +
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
  async function defaultCallAi({ system, user, history = [], expectJson = false }) {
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

        const contents = [];
        for (const h of history) {
          contents.push({
            role: h.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: String(h.content || '') }],
          });
        }
        contents.push({ role: 'user', parts: [{ text: user }] });

        const body = {
          system_instruction: { parts: [{ text: system }] },
          contents,
          generationConfig: {
            temperature: expectJson ? 0.1 : 0.3,
            maxOutputTokens: 6144,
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

      const messages = [{ role: 'system', content: system }];
      for (const h of history) {
        messages.push({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: String(h.content || ''),
        });
      }
      messages.push({ role: 'user', content: user });

      const body = {
        model,
        stream: false,
        temperature: expectJson ? 0.1 : 0.3,
        max_tokens: 6144,
        messages,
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
        console.error(
          `[AI Dokumen] Timeout setelah ${elapsedSec}s pada provider=${aiCfg.provider} model=${
            aiCfg.provider === 'gemini' ? aiCfg.geminiModel : aiCfg.openaiModel
          }`
        );
        throw new Error(
          `Waktu tunggu AI habis (${elapsedSec} detik). Model AI yang dipilih terlalu lambat merespons — gunakan model non-thinking/flash yang lebih cepat.`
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
    const mode = AI_MODES[options.mode] ? options.mode : 'qa';
    const language = options.language === 'en' ? 'en' : 'id';
    const detailLevel = options.detailLevel === 'brief' ? 'brief' : 'detailed';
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
      detailLevel,
      customQuestion,
      documents: extractedDocs,
    });

    const aiRes = await callAi(prompt);

    const combinedContext = extractedDocs
      .map((d, i) => `=== DOKUMEN ${i + 1}: ${d.filename} (${d.analyzedPages}/${d.totalPages} hal.) ===\n${d.text}`)
      .join('\n\n');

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
        combinedContext,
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
      combinedContext,
      totalSourcePages,
      totalAnalyzedPages,
      truncated: anyTruncated,
      usedOcr: anyOcr,
    };
  }

  async function chatWithDocument({ contextText, question, history = [], language = 'id' }) {
    const q = String(question || '').trim();
    if (!q) {
      throw new Error('Tulis pertanyaan tentang isi PDF terlebih dahulu.');
    }
    const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
    const system =
      `Kamu adalah asisten bedah dokumen PDF yang sangat teliti dan komunikatif. ` +
      `Jawab pertanyaan pengguna secara LENGKAP, JELAS, dan MENDALAM dalam ${langName} menggunakan format Markdown rapi (heading, bullet, bold, dan tabel Markdown bila ada daftar data/jadwal/formasi). ` +
      `Dasarkan seluruh jawaban HANYA pada isi dokumen di bawah ini; jika detail yang ditanyakan tidak ada di dokumen, sampaikan dengan jujur.\n\n` +
      `ISI DOKUMEN PDF:\n${contextText}`;

    const recentHistory = Array.isArray(history) ? history.slice(-6) : [];
    const aiRes = await callAi({
      system,
      user: q,
      history: recentHistory,
      expectJson: false,
    });

    return {
      answer: aiRes.text,
      provider: aiRes.provider,
      model: aiRes.model,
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
      freeFollowups: cfg.ai ? cfg.ai.freeFollowups : 2,
    }),
    analyzeDocuments,
    chatWithDocument,
    buildInvoiceCsv,
  };
}

module.exports = {
  AI_MODES,
  extractTextFromPdf,
  buildInvoiceCsv,
  createAiDocumentService,
};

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

const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah', 'ini', 'itu',
  'atau', 'juga', 'dalam', 'tidak', 'akan', 'bisa', 'ada', 'apa', 'saja', 'bagaimana',
  'tolong', 'jabarkan', 'jelaskan', 'rinci', 'lengkap', 'buat', 'buatkan', 'sebutkan',
  'dokumen', 'pdf', 'isi', 'secara', 'tentang', 'saya', 'kita', 'nya', 'oleh', 'agar',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how', 'please', 'explain',
]);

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

function splitIntoPages(rawText, expectedPages = 1) {
  const rawPages = String(rawText || '').split('\f');
  const pages = [];
  for (let i = 0; i < rawPages.length; i += 1) {
    const cleaned = rawPages[i].replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (cleaned) {
      pages.push({ pageNumber: i + 1, text: cleaned });
    }
  }
  if (pages.length === 0 && rawText && rawText.trim()) {
    pages.push({ pageNumber: 1, text: rawText.trim() });
  }
  // If single huge text without form feeds, chunk into ~3500-char virtual pages for Mini-RAG
  if (pages.length === 1 && pages[0].text.length > 5000 && expectedPages > 1) {
    const full = pages[0].text;
    const chunkSize = Math.max(2500, Math.ceil(full.length / expectedPages));
    const chunked = [];
    for (let pos = 0, pNum = 1; pos < full.length; pos += chunkSize, pNum += 1) {
      chunked.push({ pageNumber: pNum, text: full.slice(pos, pos + chunkSize).trim() });
    }
    return chunked;
  }
  return pages;
}

/**
 * Smart Page Retrieval (Zero-Latency Mini-RAG):
 * Picks the exact pages most relevant to the user's question so the LLM receives
 * focused ~14-18k chars instead of 60k+ chars -> 3-5x faster & more accurate!
 */
function selectRelevantContext(pages, query = '', maxChars = 18000) {
  if (!Array.isArray(pages) || pages.length === 0) return '';

  const totalLen = pages.reduce((s, p) => s + p.text.length + 24, 0);
  if (totalLen <= maxChars) {
    return pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');
  }

  const cleanQuery = String(query || '').toLowerCase();
  const tokens = Array.from(
    new Set(
      cleanQuery
        .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 2 && !STOPWORDS.has(w))
    )
  );

  // If no specific query keywords (e.g. general summary), sample beginning + evenly spaced pages + end
  if (tokens.length === 0) {
    const selected = [];
    let used = 0;
    const order = [0, 1, 2];
    if (pages.length > 3) order.push(pages.length - 1);
    for (let i = 3; i < pages.length - 1; i += 1) order.push(i);

    const picked = new Set();
    for (const idx of order) {
      if (idx < 0 || idx >= pages.length || picked.has(idx)) continue;
      const p = pages[idx];
      if (used + p.text.length + 24 > maxChars && selected.length > 0) continue;
      picked.add(idx);
      selected.push(p);
      used += p.text.length + 24;
      if (used >= maxChars * 0.92) break;
    }
    selected.sort((a, b) => a.pageNumber - b.pageNumber);
    return selected.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');
  }

  // Score every page by keyword frequency + exact phrase match
  const scored = pages.map((p, idx) => {
    const lower = p.text.toLowerCase();
    let score = idx === 0 ? 1.5 : 0; // slight boost to Page 1 (title/context)
    let distinctHits = 0;
    for (const kw of tokens) {
      let count = 0;
      let pos = lower.indexOf(kw);
      while (pos !== -1 && count < 10) {
        count += 1;
        pos = lower.indexOf(kw, pos + kw.length);
      }
      if (count > 0) {
        distinctHits += 1;
        score += 3 + Math.min(count, 8) * 1.2;
      }
    }
    score += distinctHits * 4;
    if (cleanQuery.length >= 6 && lower.includes(cleanQuery)) {
      score += 20;
    }
    return { page: p, score };
  });

  scored.sort((a, b) => b.score - a.score || a.page.pageNumber - b.page.pageNumber);

  const chosen = [];
  let usedChars = 0;
  for (const item of scored) {
    const blockLen = item.page.text.length + 24;
    if (usedChars + blockLen > maxChars && chosen.length > 0) {
      if (maxChars - usedChars > 1200) {
        chosen.push({
          pageNumber: item.page.pageNumber,
          text: item.page.text.slice(0, maxChars - usedChars - 40) + '\n[...]',
        });
        usedChars = maxChars;
      }
      break;
    }
    chosen.push(item.page);
    usedChars += blockLen;
  }

  chosen.sort((a, b) => a.pageNumber - b.pageNumber);
  return chosen.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');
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

  let rawText = '';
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
        { timeout: 60000, maxBuffer: 20 * 1024 * 1024 }
      );
      rawText = await fsp.readFile(outPath, 'utf8');
    } finally {
      await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
    }
  } else {
    rawText = fallbackExtractPdfText(buffer);
  }

  const readableLen = rawText.replace(/\s+/g, '').length;
  if (readableLen < 40) {
    const engines = await pdfTools.detectEngines();
    if (engines.tesseract && (engines.pdftoppm || engines.ghostscript)) {
      const ocrPages = Math.min(analyzedPages, 12);
      const ocrResult = await pdfTools.ocrPdf(buffer, {
        lang: 'ind+eng',
        dpi: 180,
        pages: `1-${ocrPages}`,
      });
      rawText = ocrResult.textBuffer.toString('utf8');
      usedOcr = true;
    }
  }

  const pages = splitIntoPages(rawText, analyzedPages);
  const text = pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n').trim();

  return {
    text,
    pages,
    totalPages,
    analyzedPages,
    truncated,
    usedOcr,
  };
}

function buildPrompt({ mode, language, detailLevel, customQuestion, documents, maxChars }) {
  const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
  const extraQ = String(customQuestion || '').trim();
  const isDetailed = detailLevel !== 'brief';

  const depthRule = isDetailed
    ? `Berikan penjabaran yang LENGKAP, MENDALAM, dan RINCI — JANGAN terlalu singkat! Sertakan angka, syarat, ketentuan, daftar formasi/item, nomor halaman [Hal. X], tanggal, dan fakta spesifik dari dokumen. Gunakan tabel Markdown (| Kolom | ... |) jika ada daftar data/jadwal/formasi.`
    : `Tulis ringkasan yang padat namun tetap mempertahankan seluruh angka, syarat, dan tanggal penting.`;

  const perDocBudget = Math.max(4000, Math.floor(maxChars / Math.max(1, documents.length)));
  const docsBlock = documents
    .map((d, idx) => {
      const focused =
        Array.isArray(d.pages) && d.pages.length > 0
          ? selectRelevantContext(d.pages, extraQ, perDocBudget)
          : String(d.text || '').slice(0, perDocBudget);
      return `=== DOKUMEN ${idx + 1}: ${d.filename} (${d.analyzedPages}/${d.totalPages} halaman) ===\n${focused}`;
    })
    .join('\n\n');

  if (mode === 'invoice') {
    return {
      expectJson: true,
      system:
        `Kamu adalah asisten akuntansi & ekstraksi data dokumen yang sangat teliti. ` +
        `Ekstrak data dari dokumen invoice/kwitansi/PO/faktur menjadi JSON valid TANPA markdown fence tambahan. ` +
        `Format JSON wajib berupa objek: ` +
        `{"rows":[{"file":"nama file","nomor_dokumen":"-","tanggal":"YYYY-MM-DD atau -","vendor":"-","pelanggan":"-","deskripsi_ringkas":"-","mata_uang":"IDR","subtotal":0,"ppn":0,"total":0,"jatuh_tempo":"-","catatan":"-"}],"ringkasan":"Penjabaran lengkap hasil ekstraksi dalam ${langName}"}` +
        `. Pastikan angka subtotal, ppn, total berupa angka murni (tanpa titik pemisah ribuan atau simbol mata uang).`,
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
        `Kamu adalah asisten analis dokumen PDF yang cepat, teliti, dan akurat. ` +
        `Jawab HANYA berdasarkan isi dokumen yang diberikan (jika tidak tercantum, katakan jujur tidak ada di dokumen). ` +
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
        `Kamu adalah analis dokumen hukum & kontrak profesional. Tulis jawaban rapi dalam ${langName} menggunakan Markdown terstruktur. ${depthRule}`,
      user:
        `Bedah dokumen kontrak/perjanjian/SOP berikut secara menyeluruh:\n` +
        `## Gambaran Umum Dokumen\n## Para Pihak & Peran\n## Tanggal, Durasi, Nilai & Tenggat Penting\n## Hak & Kewajiban Utama\n## Pasal Berisiko, Denda & Hal Perlu Diwaspadai\n## Rekomendasi Sebelum Menyetujui\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan untuk: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  if (mode === 'study') {
    return {
      expectJson: false,
      system:
        `Kamu adalah tutor akademik yang cerdas dan detail. Tulis catatan belajar dalam ${langName} menggunakan Markdown terstruktur. ${depthRule}`,
      user:
        `Ubah dokumen berikut menjadi catatan belajar lengkap:\n` +
        `## Topik & Tujuan\n## Konsep & Istilah Kunci\n## Penjabaran Rinci Per Bagian\n## Rumus, Data & Fakta Penting\n## 5 Pertanyaan Kisi-Kisi & Pembahasan\n` +
        (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan untuk: "${extraQ}"\n\n` : '\n') +
        docsBlock,
    };
  }

  return {
    expectJson: false,
    system:
      `Kamu adalah analis dokumen profesional yang menjelaskan isi dokumen secara menyeluruh, runtut, dan jelas. ` +
      `Tulis dalam ${langName} menggunakan Markdown terstruktur (heading ##, bullet, bold, dan tabel Markdown jika ada daftar/formasi/jadwal). ${depthRule}`,
    user:
      `Bedah dan jabarkan isi dokumen berikut secara lengkap:\n` +
      `## Ringkasan Menyeluruh\n## Penjabaran Rinci Per Bagian / Topik\n## Daftar Angka, Kuota, Biaya & Tanggal Penting\n## Hal Krusial & Tindak Lanjut\n` +
      (extraQ ? `## Jawaban Pertanyaan Khusus\nJabarkan untuk: "${extraQ}"\n\n` : '\n') +
      docsBlock,
  };
}

function csvEscape(val) {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function buildInvoiceCsv(rows) {
  const headers = [
    'File', 'Nomor Dokumen', 'Tanggal', 'Vendor / Penerbit', 'Pelanggan / Penerima',
    'Deskripsi Ringkas', 'Mata Uang', 'Subtotal', 'PPN / Pajak', 'Total', 'Jatuh Tempo', 'Catatan',
  ];
  const lines = [headers.map(csvEscape).join(',')];
  for (const r of rows) {
    lines.push(
      [
        r.file || '-', r.nomor_dokumen || '-', r.tanggal || '-', r.vendor || '-',
        r.pelanggan || '-', r.deskripsi_ringkas || '-', r.mata_uang || 'IDR',
        r.subtotal ?? 0, r.ppn ?? 0, r.total ?? 0, r.jatuh_tempo || '-', r.catatan || '-',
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

/**
 * Parse OpenAI-compatible SSE stream into live text chunks (gracefully falls back to plain JSON)
 */
async function readOpenAiResponseStream(res, onChunk) {
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();

  // If server returned regular JSON instead of SSE stream
  if (!contentType.includes('text/event-stream') || !res.body) {
    const rawText = await res.text().catch(() => '');
    let data = {};
    try { data = rawText ? JSON.parse(rawText) : {}; } catch { data = {}; }
    const choice = data?.choices?.[0];
    const msg = choice?.message || {};
    let text = '';
    if (typeof msg.content === 'string' && msg.content.trim()) text = msg.content.trim();
    else if (Array.isArray(msg.content)) text = msg.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('').trim();
    else if (typeof choice?.text === 'string' && choice.text.trim()) text = choice.text.trim();
    else if (typeof data?.output_text === 'string' && data.output_text.trim()) text = data.output_text.trim();
    else if (typeof msg.reasoning_content === 'string' && msg.reasoning_content.trim()) text = msg.reasoning_content.trim();
    else if (typeof msg.reasoning === 'string' && msg.reasoning.trim()) text = msg.reasoning.trim();
    return { text, rawText, finishReason: choice?.finish_reason || '' };
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let contentText = '';
  let reasoningText = '';
  let finishReason = '';
  let lastEmit = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || '';

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line || !line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const chunk = JSON.parse(payload);
        const choice = chunk?.choices?.[0];
        if (choice?.finish_reason) finishReason = choice.finish_reason;
        const delta = choice?.delta || {};
        if (typeof delta.content === 'string' && delta.content) {
          contentText += delta.content;
          const now = Date.now();
          if (onChunk && now - lastEmit >= 250) {
            lastEmit = now;
            onChunk(contentText);
          }
        } else if (typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
          reasoningText += delta.reasoning_content;
        }
      } catch {
        // Ignore malformed SSE lines
      }
    }
  }

  const finalText = contentText.trim() || reasoningText.trim();
  if (onChunk && finalText) onChunk(finalText);
  return { text: finalText, rawText: finalText, finishReason };
}

function createAiDocumentService(cfg = config, deps = {}) {
  async function defaultCallAi({ system, user, history = [], expectJson = false, isPro = false, onChunk = null }) {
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
        const model = (isPro && aiCfg.proModel) || aiCfg.geminiModel || 'gemini-2.5-flash';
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
            maxOutputTokens: 4096,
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
        if (onChunk) onChunk(text);
        return { text, provider: 'gemini', model };
      }

      // OpenAI-compatible (OpenAI, OpenRouter, Groq, DeepSeek, 9router VPS)
      const model = (isPro && aiCfg.proModel) || aiCfg.openaiModel || 'gpt-4o-mini';
      const url = `${aiCfg.baseUrl}/chat/completions`;
      const headers = { 'Content-Type': 'application/json' };
      if (aiCfg.openaiApiKey) headers.Authorization = `Bearer ${aiCfg.openaiApiKey}`;

      const messages = [{ role: 'system', content: system }];
      for (const h of history) {
        messages.push({
          role: h.role === 'assistant' ? 'assistant' : 'user',
          content: String(h.content || ''),
        });
      }
      messages.push({ role: 'user', content: user });

      // Enable real-time token streaming for prose answers when onChunk is supplied (fast TTFT!)
      const useStream = Boolean(onChunk && !expectJson);
      const body = {
        model,
        stream: useStream,
        temperature: expectJson ? 0.1 : 0.3,
        max_tokens: 4096,
        messages,
      };

      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!res.ok) {
        const rawErr = await res.text().catch(() => '');
        let errObj = {};
        try { errObj = rawErr ? JSON.parse(rawErr) : {}; } catch { errObj = {}; }
        const errDetail =
          (typeof errObj?.error === 'string' && errObj.error) ||
          errObj?.error?.message ||
          errObj?.message ||
          rawErr.slice(0, 200) ||
          'Gagal memproses AI';
        throw new Error(`AI API error (${res.status}): ${errDetail}`);
      }

      const parsed = await readOpenAiResponseStream(res, onChunk);
      if (!parsed.text) {
        console.error(
          `[AI Dokumen] Response kosong dari model=${model} finish_reason=${parsed.finishReason || '-'}:`,
          String(parsed.rawText || '').slice(0, 500)
        );
        throw new Error(
          `AI API tidak mengembalikan teks hasil (finish_reason: ${parsed.finishReason || 'unknown'}).`
        );
      }
      return { text: parsed.text, provider: 'openai', model };
    } catch (err) {
      const elapsedSec = Math.round((Date.now() - startedAt) / 1000);
      if (err && (err.name === 'AbortError' || String(err.message || '').toLowerCase().includes('aborted'))) {
        console.error(
          `[AI Dokumen] Timeout setelah ${elapsedSec}s pada provider=${aiCfg.provider} model=${
            (isPro && aiCfg.proModel) || (aiCfg.provider === 'gemini' ? aiCfg.geminiModel : aiCfg.openaiModel)
          }`
        );
        throw new Error(
          `Waktu tunggu AI habis (${elapsedSec} detik). Gunakan model flash/cepat di 9router atau set AI_PRO_MODEL di .env.`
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
    const isPro = Boolean(options.isPro);
    const onChunk = typeof options.onChunk === 'function' ? options.onChunk : null;

    if (!files || files.length === 0) {
      throw new Error('Unggah minimal 1 dokumen PDF terlebih dahulu.');
    }

    const extractedDocs = [];
    const allPages = [];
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
      const pagesArr =
        Array.isArray(info.pages) && info.pages.length > 0
          ? info.pages
          : [{ pageNumber: 1, text: info.text }];

      for (const p of pagesArr) {
        allPages.push({
          pageNumber: allPages.length + 1,
          sourcePage: p.pageNumber,
          filename: file.originalname,
          text: p.text,
        });
      }

      extractedDocs.push({
        filename: file.originalname,
        ...info,
        pages: pagesArr,
      });
    }

    const promptBudget =
      mode === 'qa' && customQuestion
        ? Number(cfg.ai?.qaMaxChars || 18000)
        : Number(cfg.ai?.maxChars || 30000);

    const prompt = buildPrompt({
      mode,
      language,
      detailLevel,
      customQuestion,
      documents: extractedDocs,
      maxChars: promptBudget,
    });

    const aiRes = await callAi({ ...prompt, isPro, onChunk });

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
        pages: allPages,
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
      pages: allPages,
      totalSourcePages,
      totalAnalyzedPages,
      truncated: anyTruncated,
      usedOcr: anyOcr,
    };
  }

  async function chatWithDocument({ pages = [], contextText = '', question, history = [], language = 'id', isPro = false, onChunk = null }) {
    const q = String(question || '').trim();
    if (!q) {
      throw new Error('Tulis pertanyaan tentang isi PDF terlebih dahulu.');
    }
    const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
    const qaBudget = Number(cfg.ai?.qaMaxChars || 18000);
    const focusedContext =
      Array.isArray(pages) && pages.length > 0
        ? selectRelevantContext(pages, q, qaBudget)
        : String(contextText || '').slice(0, qaBudget);

    const system =
      `Kamu adalah asisten bedah dokumen PDF yang cepat, teliti, dan komunikatif. ` +
      `Jawab pertanyaan pengguna secara LENGKAP, JELAS, dan MENDALAM dalam ${langName} menggunakan format Markdown rapi (heading, bullet, bold, nomor halaman [Hal. X], dan tabel Markdown bila ada daftar/jadwal/formasi). ` +
      `Dasarkan seluruh jawaban HANYA pada kutipan halaman dokumen di bawah ini; jika detail tidak ada di kutipan dokumen, katakan jujur.\n\n` +
      `KUTIPAN RELEVAN DOKUMEN PDF:\n${focusedContext}`;

    const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
    const aiRes = await callAi({
      system,
      user: q,
      history: recentHistory,
      expectJson: false,
      isPro,
      onChunk,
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
      proModel: cfg.ai && cfg.ai.proModel ? cfg.ai.proModel : null,
      freeDailyQuota: cfg.ai ? cfg.ai.freeDailyQuota : 1,
      freeMaxPages: cfg.ai ? cfg.ai.freeMaxPages : 5,
      freeFollowups: cfg.ai ? cfg.ai.freeFollowups : 2,
    }),
    analyzeDocuments,
    chatWithDocument,
    selectRelevantContext,
    buildInvoiceCsv,
  };
}

module.exports = {
  AI_MODES,
  extractTextFromPdf,
  selectRelevantContext,
  buildInvoiceCsv,
  createAiDocumentService,
};

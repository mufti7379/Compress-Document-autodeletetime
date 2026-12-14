const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { PDFDocument } = require('pdf-lib');
const config = require('../config');
const pdfTools = require('./pdfTools');
const { createWebSearchService, buildSearchQuery, formatWebResultsForPrompt } = require('./webSearch');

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
  web: {
    id: 'web',
    label: 'Riset Web AI (Di Luar Dokumen)',
    supportsBatch: false,
  },
};

const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'adalah', 'ini', 'itu',
  'atau', 'juga', 'dalam', 'tidak', 'akan', 'bisa', 'ada', 'apa', 'saja', 'bagaimana',
  'tolong', 'jabarkan', 'jelaskan', 'rinci', 'lengkap', 'buat', 'buatkan', 'sebutkan',
  'dokumen', 'pdf', 'isi', 'secara', 'tentang', 'saya', 'kita', 'nya', 'oleh', 'agar',
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'what', 'how', 'please', 'explain',
  'are', 'was', 'were', 'have', 'has', 'had', 'been', 'into', 'over', 'such', 'than',
]);

const PAGE_NUM_REGEX = /^(?:[-–—]\s*\d+\s*[-–—]|\d{1,4}|(?:page|halaman|hal\.?)\s*\d+(?:\s*(?:of|dari|\/)\s*\d+)?)$/i;
const PUBLISHER_NOISE_REGEX =
  /^(?:©\s*\d{4}|copyright\s+©?|all\s+rights\s+reserved|downloaded\s+from\s+|received:\s+\d|accepted:\s+\d|published\s+online:|e?-?issn\s*[:\d]|doi\s*:\s*10\.)/i;
const REFERENCES_HEADING_REGEX =
  /^(?:\d+\.?\s+)?(?:references|daftar\s+pustaka|bibliography|bibliografi|referensi|works\s+cited|literature\s+cited)\s*$/i;
const REFERENCES_QUERY_REGEX = /(?:daftar\s*pustaka|referensi|reference|bibliografi|bibliography|sitasi|citation)/i;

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
    const cleaned = rawPages[i].replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
    if (cleaned) {
      pages.push({ pageNumber: i + 1, text: cleaned });
    }
  }
  if (pages.length === 0 && rawText && rawText.trim()) {
    pages.push({ pageNumber: 1, text: rawText.replace(/\r\n?/g, '\n').trim() });
  }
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

// ============================================================================
// PILLAR 1: PRE-PROCESSING (Strip headers/footers, page numbers, references,
//           and compact wide-spaced layout tables into token-dense Markdown)
// ============================================================================

function normalizeEdgeLine(line) {
  return String(line || '')
    .trim()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Convert multi-space column-aligned rows (from `pdftotext -layout`) into compact
 * Markdown pipe rows to eliminate redundant whitespace tokens while preserving table structure.
 */
function compactTablesInText(text) {
  const lines = String(text || '').split('\n');
  const out = [];
  let compactedRows = 0;
  let i = 0;

  const splitCols = (line) =>
    line
      .trim()
      .split(/\s{3,}/)
      .map((c) => c.replace(/\s+/g, ' ').trim())
      .filter(Boolean);

  while (i < lines.length) {
    const cur = lines[i];
    const cols = cur.trim() ? splitCols(cur) : [];

    // Look ahead for at least 2 consecutive multi-column lines (table block)
    if (cols.length >= 3) {
      const tableRows = [cols];
      let j = i + 1;
      while (j < lines.length) {
        const nextLine = lines[j];
        if (!nextLine.trim()) break;
        const nextCols = splitCols(nextLine);
        if (nextCols.length >= 2) {
          tableRows.push(nextCols);
          j += 1;
        } else {
          break;
        }
      }

      if (tableRows.length >= 2) {
        const maxCols = Math.max(...tableRows.map((r) => r.length));
        const padRow = (r) => {
          const cells = r.slice();
          while (cells.length < maxCols) cells.push('');
          return `| ${cells.join(' | ')} |`;
        };
        out.push(padRow(tableRows[0]));
        out.push(`| ${Array(maxCols).fill('---').join(' | ')} |`);
        for (let r = 1; r < tableRows.length; r += 1) {
          out.push(padRow(tableRows[r]));
        }
        compactedRows += tableRows.length;
        i = j;
        continue;
      }
    }

    // Collapse redundant horizontal spaces on regular prose lines
    const collapsed = cur.replace(/[ \t]{2,}/g, ' ').trimEnd();
    out.push(collapsed);
    i += 1;
  }

  return {
    text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    compactedRows,
  };
}

/**
 * Clean extracted PDF pages:
 * 1) Remove repeating headers & footers across pages (>=40% frequency)
 * 2) Remove standalone page numbers & publisher/DOI/copyright boilerplate
 * 3) Strip trailing References / Daftar Pustaka section (saves 15-30% tokens on research PDFs)
 * 4) Compact wide-spaced layout tables into dense Markdown tables
 */
function cleanAndPreprocessPages(rawPages, { stripReferences = true } = {}) {
  if (!Array.isArray(rawPages) || rawPages.length === 0) {
    return {
      pages: [],
      stats: {
        rawChars: 0,
        cleanedChars: 0,
        savedPct: 0,
        strippedHeadersCount: 0,
        strippedRefsPages: 0,
        compactedTableRows: 0,
      },
    };
  }

  const rawChars = rawPages.reduce((sum, p) => sum + String(p.text || '').length, 0);

  // Step A: Detect repeating header/footer patterns (top 2 & bottom 2 non-empty lines)
  const repeatingEdgeLines = new Set();
  if (rawPages.length >= 3) {
    const edgeCounts = new Map();
    for (const p of rawPages) {
      const nonEmpty = String(p.text || '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const candidates = new Set([
        ...nonEmpty.slice(0, 2).map(normalizeEdgeLine),
        ...nonEmpty.slice(-2).map(normalizeEdgeLine),
      ]);
      for (const norm of candidates) {
        if (norm.length >= 4 && norm.length <= 140) {
          edgeCounts.set(norm, (edgeCounts.get(norm) || 0) + 1);
        }
      }
    }
    const minFreq = Math.max(3, Math.ceil(rawPages.length * 0.4));
    for (const [norm, count] of edgeCounts.entries()) {
      if (count >= minFreq) repeatingEdgeLines.add(norm);
    }
  }

  let strippedHeadersCount = 0;
  let strippedRefsPages = 0;
  let compactedTableRows = 0;
  let hitReferences = false;
  const minRefPageIndex = Math.floor(rawPages.length * 0.45);
  const cleanedPages = [];

  for (let idx = 0; idx < rawPages.length; idx += 1) {
    const page = rawPages[idx];

    if (hitReferences && stripReferences) {
      strippedRefsPages += 1;
      continue;
    }

    const lines = String(page.text || '').split('\n');
    const keptLines = [];
    const totalLines = lines.length;

    for (let li = 0; li < totalLines; li += 1) {
      const trimmed = lines[li].trim();

      if (!trimmed) {
        keptLines.push('');
        continue;
      }

      // Remove standalone page numbers
      if (PAGE_NUM_REGEX.test(trimmed)) {
        strippedHeadersCount += 1;
        continue;
      }

      // Remove publisher / copyright / DOI boilerplate on edge lines or short lines
      if (trimmed.length <= 140 && PUBLISHER_NOISE_REGEX.test(trimmed)) {
        strippedHeadersCount += 1;
        continue;
      }

      // Remove repeating header/footer detected across pages
      const isEdge = li < 3 || li >= totalLines - 3;
      if (isEdge && repeatingEdgeLines.has(normalizeEdgeLine(trimmed))) {
        strippedHeadersCount += 1;
        continue;
      }

      // Detect start of References / Daftar Pustaka in latter half of multi-page docs
      if (
        stripReferences &&
        rawPages.length >= 4 &&
        idx >= minRefPageIndex &&
        REFERENCES_HEADING_REGEX.test(trimmed)
      ) {
        hitReferences = true;
        strippedRefsPages += 1;
        break;
      }

      keptLines.push(lines[li]);
    }

    const joined = keptLines.join('\n').trim();
    if (!joined) continue;

    const compacted = compactTablesInText(joined);
    compactedTableRows += compacted.compactedRows;

    if (compacted.text) {
      cleanedPages.push({
        pageNumber: page.pageNumber,
        sourcePage: page.sourcePage || page.pageNumber,
        filename: page.filename,
        text: compacted.text,
      });
    }
  }

  // Safety fallback: never return empty if rawPages had text
  const finalPages =
    cleanedPages.length > 0
      ? cleanedPages
      : rawPages.map((p) => ({ ...p, text: String(p.text || '').trim() })).filter((p) => p.text);

  const cleanedChars = finalPages.reduce((sum, p) => sum + p.text.length, 0);
  const savedPct =
    rawChars > 0 ? Math.max(0, Math.round(((rawChars - cleanedChars) / rawChars) * 100)) : 0;

  return {
    pages: finalPages,
    stats: {
      rawChars,
      cleanedChars,
      savedPct,
      strippedHeadersCount,
      strippedRefsPages,
      compactedTableRows,
    },
  };
}

// ============================================================================
// PILLAR 2: SMART SECTION CHUNKING (400-800 TOKENS) + LOCAL BM25 TOP-K RAG
// ============================================================================

function tokenizeText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w));
}

function isLikelyHeading(line) {
  const t = String(line || '').trim();
  if (!t || t.length > 95) return false;
  if (/^(?:bab|pasal|bagian|chapter|section|lampiran)\s+[ivxlcdm0-9]+/i.test(t)) return true;
  if (/^\d+(?:\.\d+){0,2}\s+[A-ZÀ-ÿ]/.test(t)) return true;
  if (t.length >= 5 && t.length <= 70 && t === t.toUpperCase() && /[A-Z]/.test(t)) return true;
  return false;
}

/**
 * Split cleaned pages into semantic chunks (~2200 chars ≈ 500-650 tokens)
 * aligned to section headings and paragraph boundaries, pre-indexed with term frequencies.
 */
function buildRagChunks(pages, { targetChars = 2200, overlapChars = 220 } = {}) {
  if (!Array.isArray(pages) || pages.length === 0) return [];
  const chunks = [];
  let currentSection = '';

  const pushChunk = (page, sectionTitle, text) => {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    const tokens = tokenizeText(cleanText);
    const termFreq = new Map();
    for (const tok of tokens) {
      termFreq.set(tok, (termFreq.get(tok) || 0) + 1);
    }
    chunks.push({
      chunkIndex: chunks.length,
      pageNumber: page.pageNumber,
      filename: page.filename || null,
      sectionTitle: sectionTitle || '',
      text: cleanText,
      lowerText: cleanText.toLowerCase(),
      tokenCount: tokens.length,
      termFreq,
    });
  };

  for (const page of pages) {
    const paragraphs = String(page.text || '')
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);

    let buffer = '';
    let bufferSection = currentSection;

    for (const para of paragraphs) {
      const firstLine = para.split('\n')[0];
      if (isLikelyHeading(firstLine)) {
        if (buffer.length >= Math.floor(targetChars * 0.45)) {
          pushChunk(page, bufferSection, buffer);
          buffer = '';
        }
        currentSection = firstLine.trim().slice(0, 90);
        bufferSection = currentSection;
      }

      if (buffer && buffer.length + para.length + 2 > targetChars) {
        pushChunk(page, bufferSection, buffer);
        const tail = overlapChars > 0 ? buffer.slice(-overlapChars).trim() : '';
        buffer = tail ? `${tail}\n${para}` : para;
        bufferSection = currentSection;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }

      // If single giant paragraph/table exceeds targetChars * 1.4, slice cleanly by lines
      while (buffer.length > Math.floor(targetChars * 1.4)) {
        let cut = buffer.lastIndexOf('\n', targetChars);
        if (cut < Math.floor(targetChars * 0.5)) cut = targetChars;
        pushChunk(page, bufferSection, buffer.slice(0, cut));
        buffer = buffer.slice(Math.max(0, cut - overlapChars)).trim();
      }
    }

    if (buffer.trim()) {
      pushChunk(page, bufferSection, buffer);
    }
  }

  return chunks;
}

/**
 * Local BM25 + Phrase + Heading Reranker (Zero-Latency RAG):
 * Retrieves only the Top-K (default 5) most relevant chunks instead of uploading the full PDF.
 */
function retrieveTopKChunks(chunks, query = '', { topK = 5, maxChars = 14000 } = {}) {
  if (!Array.isArray(chunks) || chunks.length === 0) {
    return { context: '', selectedChunks: [], totalChunks: 0 };
  }

  const totalLen = chunks.reduce((s, c) => s + c.text.length + 32, 0);
  if (chunks.length <= topK && totalLen <= maxChars) {
    return {
      context: formatChunksContext(chunks),
      selectedChunks: chunks,
      totalChunks: chunks.length,
    };
  }

  const cleanQuery = String(query || '').trim().toLowerCase();
  const queryTerms = Array.from(new Set(tokenizeText(cleanQuery)));

  // If no specific query terms, pick intro + evenly spaced representative chunks across document
  if (queryTerms.length === 0) {
    const picked = [];
    const seen = new Set();
    const step = Math.max(1, Math.floor(chunks.length / Math.max(1, topK)));
    const candidateIdx = [0];
    for (let idx = step; idx < chunks.length && candidateIdx.length < topK; idx += step) {
      candidateIdx.push(idx);
    }
    if (!candidateIdx.includes(chunks.length - 1) && candidateIdx.length < topK) {
      candidateIdx.push(chunks.length - 1);
    }

    let used = 0;
    for (const idx of candidateIdx) {
      if (seen.has(idx) || !chunks[idx]) continue;
      const c = chunks[idx];
      if (used + c.text.length + 32 > maxChars && picked.length > 0) continue;
      seen.add(idx);
      picked.push(c);
      used += c.text.length + 32;
    }
    picked.sort((a, b) => a.chunkIndex - b.chunkIndex);
    return {
      context: formatChunksContext(picked),
      selectedChunks: picked,
      totalChunks: chunks.length,
    };
  }

  // Compute BM25 IDF across all chunks
  const N = chunks.length;
  const avgLen = chunks.reduce((s, c) => s + Math.max(1, c.tokenCount), 0) / N;
  const docFreq = new Map();
  for (const term of queryTerms) {
    let df = 0;
    for (const c of chunks) {
      if (c.termFreq.has(term) || c.lowerText.includes(term)) df += 1;
    }
    docFreq.set(term, df);
  }

  const k1 = 1.5;
  const b = 0.75;

  const scored = chunks.map((chunk) => {
    let score = chunk.pageNumber === 1 ? 0.35 : 0; // tiny tie-breaker for title/intro
    let distinctHits = 0;
    const dl = Math.max(1, chunk.tokenCount);
    const secLower = (chunk.sectionTitle || '').toLowerCase();

    for (const term of queryTerms) {
      const exactTf = chunk.termFreq.get(term) || 0;
      const partialHit = exactTf === 0 && term.length >= 4 && chunk.lowerText.includes(term) ? 0.6 : 0;
      const tf = exactTf || partialHit;
      if (tf > 0) {
        distinctHits += 1;
        const df = docFreq.get(term) || 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        const bm25 = idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (dl / avgLen))));
        score += bm25;
        if (secLower.includes(term)) score += 1.5; // section heading match bonus
      }
    }

    // Reranker bonuses: multi-term coverage + exact phrase match
    score += (distinctHits / queryTerms.length) * 3.0;
    if (cleanQuery.length >= 6 && chunk.lowerText.includes(cleanQuery)) {
      score += 8.0;
    }

    return { chunk, score, distinctHits };
  });

  scored.sort((a, b) => b.score - a.score || a.chunk.chunkIndex - b.chunk.chunkIndex);

  // Filter strictly to Top-K highest-scoring chunks within maxChars
  const selected = [];
  let usedChars = 0;
  for (const item of scored) {
    if (selected.length >= topK) break;
    const len = item.chunk.text.length + 32;
    if (usedChars + len > maxChars && selected.length > 0) continue;
    selected.push(item.chunk);
    usedChars += len;
  }

  // Re-order back to natural reading order so citations & narrative flow logically
  selected.sort((a, b) => a.chunkIndex - b.chunkIndex);

  return {
    context: formatChunksContext(selected),
    selectedChunks: selected,
    totalChunks: chunks.length,
  };
}

function formatChunksContext(chunks) {
  return chunks
    .map((c) => {
      const sec = c.sectionTitle ? ` — ${c.sectionTitle}` : '';
      return `[Halaman ${c.pageNumber}${sec}]\n${c.text}`;
    })
    .join('\n\n');
}

/**
 * Backward-compatible helper used by routes and unit tests:
 * builds semantic chunks from pages and returns Top-K BM25 relevant context.
 */
function selectRelevantContext(pages, query = '', maxChars = 14000, topK = 5) {
  if (!Array.isArray(pages) || pages.length === 0) return '';
  const totalLen = pages.reduce((s, p) => s + String(p.text || '').length + 24, 0);
  if (totalLen <= maxChars) {
    return pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');
  }
  const chunks = buildRagChunks(pages, { targetChars: Math.min(2200, Math.max(400, Math.floor(maxChars / 2))) });
  const { context } = retrieveTopKChunks(chunks, query, { topK, maxChars });
  return context;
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

  // Prefer native PDF text extraction; fall back to OCR ONLY when native text is absent (scanned PDF)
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

  const rawPages = splitIntoPages(rawText, analyzedPages);
  const text = rawPages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n').trim();

  return {
    text,
    pages: rawPages,
    totalPages,
    analyzedPages,
    truncated,
    usedOcr,
  };
}

// ============================================================================
// PILLAR 3 & 4: PROMPT CACHING PREFIX, CONCISE CITATIONS & MAP-REDUCE
// ============================================================================

function buildStaticDocumentSystemPrefix(fullDocsText, language = 'id', allowExternal = true) {
  const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
  // Keeping this exact leading system string identical across turns triggers automatic
  // Prompt Caching on OpenAI / DeepSeek / Gemini / Anthropic!
  const boundaryRule = allowExternal
    ? `4. PRIORITASKAN fakta dari dokumen PDF di bawah (sitasi [Hal. X]). NAMUN jika informasi yang ditanyakan pengguna (misalnya jobdesk, tugas & fungsi, regulasi terbaru, gaji, definisi, atau konteks umum) TIDAK tertulis atau tidak lengkap di PDF, JANGAN berhenti di kalimat "Tidak ditemukan di dokumen"! Sebutkan singkat 1 kalimat batas cakupan PDF, lalu LANGSUNG berikan penjelasan yang lengkap, akurat, dan bermanfaat pada bagian terpisah "## Pengayaan Eksternal (Di Luar Dokumen)" menggunakan referensi [Web 1], [Web 2] yang diberikan dan/atau pengetahuan umum Anda.`
    : `4. Dasarkan seluruh jawaban HANYA pada isi dokumen di bawah ini; jika tidak tercantum, nyatakan singkat tidak ditemukan di dokumen.`;

  return (
    `Kamu adalah asisten riset & analis dokumen PDF yang cepat, presisi, dan efisien. ` +
    `Aturan output wajib:\n` +
    `1. Jawab langsung ke inti temuan dalam ${langName} TANPA mengulang atau memparafrasekan pertanyaan pengguna.\n` +
    `2. Wajib sertakan sitasi halaman ringkas di setiap fakta/angka dari PDF seperti [Hal. 4], serta sitasi [Web 1], [Web 2] untuk fakta dari pencarian Web.\n` +
    `3. Gunakan Markdown terstruktur (heading ##, bullet, bold, dan tabel Markdown padat jika ada daftar/data/formasi).\n` +
    `${boundaryRule}\n\n` +
    `=== DOKUMEN SUMBER (STATIC CONTEXT) ===\n${fullDocsText}`
  );
}

function buildPrompt({
  mode,
  language,
  detailLevel,
  customQuestion,
  docsBlock,
  usePromptCachePrefix,
  staticPrefix,
  allowExternal = false,
}) {
  const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
  const extraQ = String(customQuestion || '').trim();
  const isDetailed = detailLevel !== 'brief';

  const citationRule =
    `Jawab langsung ke inti temuan TANPA mengulang pertanyaan pengguna. ` +
    `Sertakan sitasi halaman ringkas [Hal. X] untuk fakta PDF` +
    (allowExternal ? ` dan [Web 1], [Web 2] untuk fakta Web.` : `.`);

  const depthRule = isDetailed
    ? `${citationRule} Berikan penjabaran LENGKAP, MENDALAM, dan RINCI (angka, syarat, ketentuan, jadwal, daftar/tabel Markdown padat).`
    : `${citationRule} Tulis ringkasan padat dengan tetap mempertahankan seluruh angka, syarat, dan tanggal kunci.`;

  if (mode === 'invoice') {
    return {
      expectJson: true,
      system:
        `Kamu adalah asisten akuntansi & ekstraksi data dokumen yang teliti. ` +
        `Ekstrak data invoice/kwitansi/PO/faktur menjadi JSON valid TANPA markdown fence tambahan. ` +
        `Format JSON wajib: ` +
        `{"rows":[{"file":"nama file","nomor_dokumen":"-","tanggal":"YYYY-MM-DD atau -","vendor":"-","pelanggan":"-","deskripsi_ringkas":"-","mata_uang":"IDR","subtotal":0,"ppn":0,"total":0,"jatuh_tempo":"-","catatan":"-"}],"ringkasan":"Ringkasan singkat temuan ekstraksi dalam ${langName}"}` +
        `. Pastikan subtotal, ppn, total berupa angka murni tanpa pemisah ribuan.`,
      user:
        `${docsBlock}\n\n` +
        (extraQ ? `Instruksi tambahan: ${extraQ}\n` : '') +
        `Kembalikan HANYA JSON valid sesuai skema.`,
    };
  }

  if (mode === 'qa') {
    const questionText =
      extraQ ||
      'Jabarkan seluruh isi penting dokumen ini secara terstruktur (poin utama, rincian daftar/tabel, syarat & ketentuan, jadwal/tanggal penting, serta hal krusial).';

    if (usePromptCachePrefix && staticPrefix) {
      return {
        expectJson: false,
        system: staticPrefix,
        user: `${questionText}\n\n(${isDetailed ? 'Jabarkan rinci dan mendalam beserta sitasi [Hal. X]' + (allowExternal ? ' dan pengayaan eksternal jika ada bagian yang tidak dimuat di PDF.' : '.') : 'Jawab padat beserta sitasi [Hal. X].'})`,
      };
    }

    const scopeRule = allowExternal
      ? `Utamakan isi dokumen PDF (sitasi [Hal. X]). Jika detail yang ditanyakan (seperti jobdesk, tugas, fungsi, regulasi, definisi) tidak ada di PDF, jelaskan singkat batas isi PDF lalu LANGSUNG lengkapi dengan bagian "## Pengayaan Eksternal (Di Luar Dokumen)" dari hasil Web [Web 1], [Web 2] dan/atau pengetahuan umum Anda.`
      : `Jawab HANYA berdasarkan potongan teks dokumen yang diberikan (jika tidak ada, nyatakan jujur).`;

    return {
      expectJson: false,
      system:
        `Kamu adalah asisten riset & analis dokumen PDF yang cepat, akurat, dan terstruktur. ` +
        `${scopeRule} ` +
        `Tulis dalam ${langName} dengan Markdown rapi. ${depthRule}`,
      user:
        `=== POTONGAN RELEVAN DOKUMEN (TOP-K RAG) ===\n${docsBlock}\n\n` +
        `Permintaan:\n${questionText}`,
    };
  }

  const modeTemplates = {
    contract:
      `Bedah dokumen kontrak/perjanjian/SOP berikut:\n` +
      `## Gambaran Umum & Para Pihak\n## Nilai, Tanggal & Tenggat Penting\n## Hak & Kewajiban Utama\n## Pasal Berisiko, Denda & Poin Kritis\n## Rekomendasi Sebelum Menyetujui` +
      (extraQ ? `\n## Jawaban Pertanyaan Khusus\nFokus: ${extraQ}` : ''),
    study:
      `Ubah dokumen berikut menjadi catatan riset & belajar terstruktur:\n` +
      `## Topik & Tujuan Utama\n## Konsep & Istilah Kunci\n## Penjabaran Rinci Per Bagian\n## Data, Rumus & Fakta Penting\n## 5 Soal Kisi-Kisi & Pembahasan` +
      (extraQ ? `\n## Jawaban Pertanyaan Khusus\nFokus: ${extraQ}` : ''),
    summary:
      `Bedah dan jabarkan isi dokumen berikut secara terstruktur:\n` +
      `## Ringkasan Eksekutif\n## Penjabaran Rinci Per Bagian / Topik\n## Daftar Angka, Kuota, Biaya & Tanggal Penting\n## Hal Krusial & Tindak Lanjut` +
      (extraQ ? `\n## Jawaban Pertanyaan Khusus\nFokus: ${extraQ}` : ''),
  };

  const taskInstruction = modeTemplates[mode] || modeTemplates.summary;

  if (usePromptCachePrefix && staticPrefix) {
    return {
      expectJson: false,
      system: staticPrefix,
      user: `${taskInstruction}\n\n(${isDetailed ? 'Jabarkan rinci, lengkap, langsung ke inti tanpa mengulang instruksi, sertakan sitasi [Hal. X].' : 'Ringkas padat dengan sitasi [Hal. X].'})`,
    };
  }

  return {
    expectJson: false,
    system:
      `Kamu adalah analis dokumen profesional yang menulis dalam ${langName} dengan Markdown terstruktur. ${depthRule}`,
    user: `${taskInstruction}\n\n=== ISI DOKUMEN ===\n${docsBlock}`,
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

async function readOpenAiResponseStream(res, onChunk) {
  const contentType = String(res.headers.get('content-type') || '').toLowerCase();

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

/**
 * Resolve model according to Pillar 4 (separate lightweight indexing/map model vs main synthesis model)
 */
function resolveModel(aiCfg, { isPro = false, taskType = 'main' } = {}) {
  const defaultModel =
    aiCfg.provider === 'gemini'
      ? aiCfg.geminiModel || 'gemini-2.5-flash'
      : aiCfg.openaiModel || 'gpt-4o-mini';

  if (taskType === 'fast') {
    return aiCfg.fastModel || (isPro && aiCfg.proModel) || defaultModel;
  }
  return (isPro && aiCfg.proModel) || defaultModel;
}

function groupPagesIntoBatches(pages, batchChars = 11000, maxBatches = 6) {
  const batches = [];
  let current = [];
  let len = 0;

  for (const p of pages) {
    const plen = p.text.length + 24;
    if (current.length > 0 && len + plen > batchChars) {
      batches.push(current);
      current = [];
      len = 0;
    }
    current.push(p);
    len += plen;
  }
  if (current.length > 0) batches.push(current);

  if (batches.length <= maxBatches) return batches;

  // Evenly select maxBatches batches covering start, middle, and end of the huge PDF
  const sampled = [];
  for (let i = 0; i < maxBatches; i += 1) {
    const idx = Math.round((i * (batches.length - 1)) / (maxBatches - 1));
    if (!sampled.includes(batches[idx])) sampled.push(batches[idx]);
  }
  return sampled;
}

function createAiDocumentService(cfg = config, deps = {}) {
  async function defaultCallAi({
    system,
    user,
    history = [],
    expectJson = false,
    isPro = false,
    taskType = 'main',
    maxTokens = 4096,
    onChunk = null,
  }) {
    const aiCfg = cfg.ai || {};
    if (!aiCfg.configured) {
      throw new Error(
        'AI Dokumen belum dikonfigurasi di server. Isi GEMINI_API_KEY (atau OPENAI_API_KEY + AI_BASE_URL) di .env.'
      );
    }

    const model = resolveModel(aiCfg, { isPro, taskType });
    const timeoutMs = Math.max(15000, Number(aiCfg.timeoutMs || 170000));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const startedAt = Date.now();

    try {
      if (aiCfg.provider === 'gemini') {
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
            temperature: expectJson ? 0.1 : 0.25,
            maxOutputTokens: maxTokens,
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

      const useStream = Boolean(onChunk && !expectJson);
      const body = {
        model,
        stream: useStream,
        temperature: expectJson ? 0.1 : 0.25,
        max_tokens: maxTokens,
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
        console.error(`[AI Dokumen] Timeout setelah ${elapsedSec}s pada provider=${aiCfg.provider} model=${model}`);
        throw new Error(
          `Waktu tunggu AI habis (${elapsedSec} detik). Gunakan model flash/cepat di 9router atau set AI_PRO_MODEL / AI_FAST_MODEL di .env.`
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  const callAi = deps.callAi || defaultCallAi;
  const extractText = deps.extractText || extractTextFromPdf;
  const webSearchSvc = deps.webSearch || createWebSearchService(cfg);

  async function researchWeb({
    question,
    language = 'id',
    detailLevel = 'detailed',
    isPro = false,
    onStage = null,
    onChunk = null,
  }) {
    const q = String(question || '').trim();
    if (!q) {
      throw new Error('Ketik pertanyaan atau topik yang ingin dicari dengan AI Web Search.');
    }

    const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
    const isDetailed = detailLevel !== 'brief';
    const searchQuery = buildSearchQuery(q);

    if (onStage) onStage(`Mencari referensi Web terbaru: "${searchQuery.slice(0, 60)}"...`);
    const searchRes = await webSearchSvc.search(searchQuery, { language });
    const webSources = searchRes.results || [];
    const webBlock = formatWebResultsForPrompt(webSources);

    if (onStage) onStage('AI sedang mensintesis jawaban dari referensi Web...');

    const system =
      `Kamu adalah asisten riset AI dengan akses Pencarian Web langsung. ` +
      `Jawab pertanyaan pengguna langsung ke inti temuan dalam ${langName} TANPA mengulang pertanyaan pengguna. ` +
      `Gunakan Markdown terstruktur (heading ##, bullet, bold, dan tabel Markdown padat bila ada perbandingan/data/jadwal). ` +
      (webBlock
        ? `Utamakan informasi dari hasil Pencarian Web di bawah dan WAJIB sertakan sitasi [Web 1], [Web 2], dst. pada setiap fakta/angka/regulasi yang diambil. Jika ada informasi tambahan dari pengetahuan umum, bedakan dengan jelas.`
        : `Hasil pencarian web sedang kosong; jawab secara jujur berdasarkan pengetahuan Anda dan ingatkan pengguna untuk memverifikasi info terbaru.`);

    const userMsg =
      (webBlock ? `=== HASIL PENCARIAN WEB EKSTERNAL ===\n${webBlock}\n\n` : '') +
      `Permintaan (${isDetailed ? 'jabarkan lengkap & rinci' : 'ringkas & padat'}):\n${q}`;

    const aiRes = await callAi({
      system,
      user: userMsg,
      expectJson: false,
      isPro,
      taskType: 'main',
      onChunk,
    });

    return {
      mode: 'web',
      modeLabel: AI_MODES.web.label,
      provider: aiRes.provider,
      model: aiRes.model,
      markdown: aiRes.text,
      invoiceRows: null,
      csvBuffer: null,
      pages: [],
      chunks: [],
      staticCachePrefix: null,
      webSources,
      webQuery: searchRes.query || searchQuery,
      webProvider: searchRes.provider || 'none',
      ragStats: {
        strategy: 'web-search',
        rawChars: 0,
        cleanedChars: 0,
        savedPct: 0,
        strippedRefsPages: 0,
        compactedTableRows: 0,
        chunksTotal: 0,
        chunksUsed: 0,
        webSourcesCount: webSources.length,
        promptCacheEnabled: false,
      },
      totalSourcePages: 0,
      totalAnalyzedPages: 0,
      truncated: false,
      usedOcr: false,
    };
  }

  async function runMapReduceSummary({
    pages,
    mode,
    language,
    detailLevel,
    customQuestion,
    isPro,
    onStage,
    onChunk,
  }) {
    const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
    const batches = groupPagesIntoBatches(pages, 11000, 6);
    const sectionNotes = new Array(batches.length);

    const runBatch = async (batchIdx) => {
      const batch = batches[batchIdx];
      const firstP = batch[0].pageNumber;
      const lastP = batch[batch.length - 1].pageNumber;
      const batchText = batch.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');

      const mapRes = await callAi({
        system:
          `Kamu adalah asisten ekstraksi inti dokumen yang sangat ringkas dan akurat. ` +
          `Buat ringkasan padat dalam ${langName} dari bagian dokumen (Hal. ${firstP}-${lastP}) dengan mempertahankan SEMUA fakta, angka, syarat, tanggal, pasal/poin penting, dan sitasi [Hal. X]. ` +
          `Jawab langsung ke poin temuan tanpa basa-basi.`,
        user: batchText,
        expectJson: false,
        isPro,
        taskType: 'fast',
        maxTokens: 1200,
      });

      sectionNotes[batchIdx] = `### Ringkasan Bagian ${batchIdx + 1} (Hal. ${firstP}-${lastP})\n${mapRes.text}`;
    };

    // Execute Map phase with concurrency = 3 for speed without overloading 9router
    const concurrency = 3;
    let completed = 0;
    for (let start = 0; start < batches.length; start += concurrency) {
      const slice = [];
      for (let idx = start; idx < Math.min(batches.length, start + concurrency); idx += 1) {
        slice.push(
          runBatch(idx).then(() => {
            completed += 1;
            if (onStage) {
              onStage(`Map-Reduce: meringkas bagian ${completed}/${batches.length} (model cepat)...`);
            }
          })
        );
      }
      await Promise.all(slice);
    }

    if (onStage) {
      onStage('Map-Reduce: menyusun sintesis akhir secara menyeluruh...');
    }

    const combinedNotes = sectionNotes.filter(Boolean).join('\n\n');
    const reducePrompt = buildPrompt({
      mode,
      language,
      detailLevel,
      customQuestion,
      docsBlock: combinedNotes,
      usePromptCachePrefix: false,
      staticPrefix: null,
    });

    const finalRes = await callAi({
      ...reducePrompt,
      isPro,
      taskType: 'main',
      onChunk,
    });

    return { ...finalRes, mapBatches: batches.length };
  }

  async function analyzeDocuments(files, options = {}) {
    const mode = AI_MODES[options.mode] ? options.mode : 'qa';
    const language = options.language === 'en' ? 'en' : 'id';
    const detailLevel = options.detailLevel === 'brief' ? 'brief' : 'detailed';
    const maxPages = Math.max(1, Number(options.maxPages || 100));
    const customQuestion = String(options.customQuestion || '').trim();
    const isPro = Boolean(options.isPro);
    const enableWebSearch = Boolean(options.webSearch) || mode === 'web';
    const onChunk = typeof options.onChunk === 'function' ? options.onChunk : null;
    const onStage = typeof options.onStage === 'function' ? options.onStage : null;

    if ((!files || files.length === 0) && enableWebSearch) {
      return researchWeb({
        question: customQuestion,
        language,
        detailLevel,
        isPro,
        onStage,
        onChunk,
      });
    }

    if (!files || files.length === 0) {
      throw new Error('Unggah minimal 1 dokumen PDF terlebih dahulu (atau aktifkan Pencarian Web untuk riset tanpa PDF).');
    }

    const stripReferences = !REFERENCES_QUERY_REGEX.test(customQuestion);
    const allRawPages = [];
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
        allRawPages.push({
          pageNumber: allRawPages.length + 1,
          sourcePage: p.pageNumber,
          filename: file.originalname,
          text: p.text,
        });
      }
    }

    // Pillar 1: Pre-process & clean noise (headers, footers, page numbers, references, wide tables)
    const { pages: cleanedPages, stats: cleanStats } = cleanAndPreprocessPages(allRawPages, {
      stripReferences,
    });

    // Pillar 2: Build semantic local RAG chunk index (~500-650 tokens/chunk)
    const chunkChars = Number(cfg.ai?.chunkChars || 2200);
    const topK = Number(cfg.ai?.ragTopK || 5);
    const qaBudget = Number(cfg.ai?.qaMaxChars || 14000);
    const cacheMaxChars = Number(cfg.ai?.promptCacheMaxChars || 12000);
    const mapReduceThreshold = Number(cfg.ai?.mapReduceThresholdChars || 24000);
    const chunks = buildRagChunks(cleanedPages, { targetChars: chunkChars });

    const fullCleanText = cleanedPages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n');
    const fitsPromptCache = fullCleanText.length <= cacheMaxChars;
    const staticCachePrefixStrict = fitsPromptCache
      ? buildStaticDocumentSystemPrefix(fullCleanText, language, false)
      : null;
    const staticCachePrefixHybrid = fitsPromptCache
      ? buildStaticDocumentSystemPrefix(fullCleanText, language, true)
      : null;
    const activeStaticPrefix = enableWebSearch ? staticCachePrefixHybrid : staticCachePrefixStrict;

    // Optional external Web Search enrichment (runs alongside PDF RAG!)
    let webSources = [];
    let webQuery = '';
    let webProvider = 'none';
    let webEnrichSuffix = '';
    if (enableWebSearch && mode !== 'invoice') {
      const firstLineHint = (cleanedPages[0]?.text || '').split('\n').find((l) => l.trim().length > 10) || '';
      const qSeed = customQuestion || firstLineHint.slice(0, 100) || files[0].originalname;
      webQuery = buildSearchQuery(qSeed, files[0].originalname);
      if (webQuery) {
        if (onStage) onStage(`Mencari referensi Web eksternal: "${webQuery.slice(0, 55)}"...`);
        const wsRes = await webSearchSvc.search(webQuery, { language });
        webSources = wsRes.results || [];
        webProvider = wsRes.provider || 'none';
      }
      if (webSources.length > 0) {
        webEnrichSuffix =
          `\n\n=== REFERENSI WEB EKSTERNAL (UNTUK PENGAYAAN & VERIFIKASI DI LUAR PDF) ===\n` +
          `${formatWebResultsForPrompt(webSources)}\n\n` +
          `Instruksi pengayaan: Gabungkan temuan dari PDF (sitasi [Hal. X]) dengan pengayaan dari Web di atas (sitasi [Web 1], [Web 2]) serta pengetahuan umum Anda jika informasi yang ditanyakan tidak tercantum di PDF.`;
      } else {
        webEnrichSuffix =
          `\n\n(Mode Pengayaan Eksternal AKTIF: jika bagian yang ditanyakan tidak tercantum di PDF, jelaskan singkat batas isi PDF lalu langsung berikan penjelasan lengkap & akurat dari pengetahuan eksternal Anda di bagian "## Pengayaan Eksternal (Di Luar Dokumen)".)`;
      }
    }

    let aiRes;
    let strategy = 'rag-top-k';
    let chunksUsed = chunks.length;

    const isWholeDocSynthesis =
      mode === 'summary' ||
      mode === 'contract' ||
      mode === 'study' ||
      (mode === 'qa' && !customQuestion);

    if (mode === 'invoice') {
      strategy = 'invoice-extract';
      const docsBlock = fullCleanText.slice(0, Number(cfg.ai?.maxChars || 30000));
      const prompt = buildPrompt({
        mode,
        language,
        detailLevel,
        customQuestion,
        docsBlock,
        usePromptCachePrefix: false,
      });
      aiRes = await callAi({ ...prompt, isPro, taskType: 'fast', onChunk: null });
    } else if (isWholeDocSynthesis && fullCleanText.length > mapReduceThreshold && cleanedPages.length >= 4) {
      // Pillar 3B: Hierarchical Map-Reduce for long documents
      strategy = 'map-reduce';
      aiRes = await runMapReduceSummary({
        pages: cleanedPages,
        mode,
        language,
        detailLevel,
        customQuestion: customQuestion + (webEnrichSuffix ? `\n${webEnrichSuffix}` : ''),
        isPro,
        onStage,
        onChunk,
      });
    } else if (fitsPromptCache) {
      // Pillar 3A: Static prefix at the top of system prompt for automatic Prompt Caching!
      strategy = enableWebSearch ? 'prompt-cache+web' : 'prompt-cache';
      const prompt = buildPrompt({
        mode,
        language,
        detailLevel,
        customQuestion,
        docsBlock: fullCleanText,
        usePromptCachePrefix: true,
        staticPrefix: activeStaticPrefix,
        allowExternal: enableWebSearch,
      });
      if (webEnrichSuffix) prompt.user += webEnrichSuffix;
      aiRes = await callAi({ ...prompt, isPro, taskType: 'main', onChunk });
    } else {
      // Pillar 2: Top-K BM25 RAG retrieval (sends only Top-K chunks instead of whole PDF!)
      strategy = enableWebSearch ? 'rag-top-k+web' : 'rag-top-k';
      const ragRes = retrieveTopKChunks(chunks, customQuestion, { topK, maxChars: qaBudget });
      chunksUsed = ragRes.selectedChunks.length;
      const prompt = buildPrompt({
        mode,
        language,
        detailLevel,
        customQuestion,
        docsBlock: ragRes.context,
        usePromptCachePrefix: false,
        allowExternal: enableWebSearch,
      });
      if (webEnrichSuffix) prompt.user += webEnrichSuffix;
      aiRes = await callAi({ ...prompt, isPro, taskType: 'main', onChunk });
    }

    const ragStats = {
      strategy,
      rawChars: cleanStats.rawChars,
      cleanedChars: cleanStats.cleanedChars,
      savedPct: cleanStats.savedPct,
      strippedRefsPages: cleanStats.strippedRefsPages,
      compactedTableRows: cleanStats.compactedTableRows,
      chunksTotal: chunks.length,
      chunksUsed,
      webSourcesCount: webSources.length,
      promptCacheEnabled: Boolean(activeStaticPrefix),
    };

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
        pages: cleanedPages,
        chunks,
        staticCachePrefix: staticCachePrefixStrict,
        staticCachePrefixHybrid,
        ragStats,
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
      pages: cleanedPages,
      chunks,
      staticCachePrefix: staticCachePrefixStrict,
      staticCachePrefixHybrid,
      webSources,
      webQuery,
      webProvider,
      ragStats,
      totalSourcePages,
      totalAnalyzedPages,
      truncated: anyTruncated,
      usedOcr: anyOcr,
    };
  }

  async function chatWithDocument({
    pages = [],
    chunks = [],
    staticCachePrefix = null,
    staticCachePrefixHybrid = null,
    contextText = '',
    filename = '',
    isWebOnly = false,
    webSearch = false,
    question,
    history = [],
    language = 'id',
    isPro = false,
    onStage = null,
    onChunk = null,
  }) {
    const q = String(question || '').trim();
    if (!q) {
      throw new Error('Tulis pertanyaan tentang isi PDF atau pencarian web terlebih dahulu.');
    }

    const langName = language === 'en' ? 'English' : 'Bahasa Indonesia';
    const recentHistory = Array.isArray(history) ? history.slice(-4) : [];

    // Optional live Web Search enrichment (always on for standalone web-research sessions)
    let webSources = [];
    let webQuery = '';
    let webProvider = 'none';
    let webBlock = '';
    if (webSearch || isWebOnly) {
      webQuery = buildSearchQuery(q, isWebOnly ? '' : filename);
      if (webQuery) {
        if (onStage) onStage(`Mencari referensi Web: "${webQuery.slice(0, 55)}"...`);
        const wsRes = await webSearchSvc.search(webQuery, { language });
        webSources = wsRes.results || [];
        webProvider = wsRes.provider || 'none';
        webBlock = formatWebResultsForPrompt(webSources);
      }
    }

    // Standalone Web Research follow-up (no PDF)
    if (isWebOnly) {
      const system =
        `Kamu adalah asisten riset AI dengan akses Pencarian Web langsung. ` +
        `Jawab langsung ke inti temuan dalam ${langName} TANPA mengulang pertanyaan pengguna. ` +
        `Gunakan Markdown rapi (bullet, tabel padat jika perlu) dan wajib sertakan sitasi [Web 1], [Web 2], dst. dari hasil web.`;
      const userMsg =
        (webBlock ? `=== HASIL PENCARIAN WEB EKSTERNAL ===\n${webBlock}\n\n` : '') +
        `Pertanyaan:\n${q}`;
      const aiRes = await callAi({
        system,
        user: userMsg,
        history: recentHistory,
        expectJson: false,
        isPro,
        taskType: 'main',
        onChunk,
      });
      return {
        answer: aiRes.text,
        provider: aiRes.provider,
        model: aiRes.model,
        strategy: 'web-search',
        webSources,
        webQuery,
        webProvider,
      };
    }

    const webUserSuffix = webBlock
      ? `\n\n=== REFERENSI WEB EKSTERNAL (PENGAYAAN DI LUAR PDF) ===\n${webBlock}\n` +
        `(Gunakan sitasi [Hal. X] untuk isi PDF dan [Web 1], [Web 2] untuk pengayaan eksternal dari Web. Jika yang ditanyakan tidak tercantum di PDF, jelaskan singkat batas PDF lalu LANGSUNG jabarkan jawaban lengkapnya di bagian "## Pengayaan Eksternal (Di Luar Dokumen)".)`
      : webSearch
      ? `\n\n(Mode Pengayaan Eksternal AKTIF: jika pertanyaan pengguna seperti jobdesk/tugas/fungsi/regulasi tidak dimuat di PDF, sebutkan singkat batas isi PDF lalu LANGSUNG berikan penjelasan lengkap & akurat dari pengetahuan eksternal Anda di bagian "## Pengayaan Eksternal (Di Luar Dokumen)".)`
      : '';

    // Pillar 3A: If the compact document uses Prompt Caching, keep the IDENTICAL static system prefix
    // (selecting the Hybrid prefix when webSearch is ON so the system prompt NEVER blocks external answers!)
    const chosenStaticPrefix = webSearch
      ? staticCachePrefixHybrid ||
        (pages.length > 0
          ? buildStaticDocumentSystemPrefix(
              pages.map((p) => `[Halaman ${p.pageNumber}]\n${p.text}`).join('\n\n'),
              language,
              true
            )
          : null)
      : staticCachePrefix;

    if (chosenStaticPrefix) {
      const aiRes = await callAi({
        system: chosenStaticPrefix,
        user: q + webUserSuffix,
        history: recentHistory,
        expectJson: false,
        isPro,
        taskType: 'main',
        onChunk,
      });
      return {
        answer: aiRes.text,
        provider: aiRes.provider,
        model: aiRes.model,
        strategy: webSearch ? 'prompt-cache+web' : 'prompt-cache',
        webSources,
        webQuery,
        webProvider,
      };
    }

    // Pillar 2: Top-K BM25 Chunk Retrieval (3-5 chunks only, never re-upload full PDF!)
    const topK = Number(cfg.ai?.ragTopK || 5);
    const qaBudget = Number(cfg.ai?.qaMaxChars || 14000);
    const activeChunks =
      Array.isArray(chunks) && chunks.length > 0
        ? chunks
        : Array.isArray(pages) && pages.length > 0
        ? buildRagChunks(pages, { targetChars: Number(cfg.ai?.chunkChars || 2200) })
        : [];

    let focusedContext = '';
    let chunksUsed = 0;
    if (activeChunks.length > 0) {
      const ragRes = retrieveTopKChunks(activeChunks, q, { topK, maxChars: qaBudget });
      focusedContext = ragRes.context;
      chunksUsed = ragRes.selectedChunks.length;
    } else {
      focusedContext = String(contextText || '').slice(0, qaBudget);
    }

    const system =
      `Kamu adalah asisten riset PDF yang cepat, akurat, dan efisien. ` +
      `Jawab langsung ke inti temuan dalam ${langName} TANPA mengulang pertanyaan pengguna. ` +
      `Sertakan sitasi halaman ringkas [Hal. X] untuk fakta dari PDF` +
      (webSearch ? ` dan [Web 1], [Web 2] untuk fakta dari Web eksternal` : '') +
      `. Gunakan Markdown rapi (bullet/tabel padat jika relevan). ` +
      (webSearch
        ? `Prioritaskan isi potongan PDF di bawah; NAMUN jika detail yang ditanyakan (mis. jobdesk, tugas, fungsi, regulasi, definisi) tidak ada di PDF, jelaskan singkat batas PDF lalu LANGSUNG berikan penjabaran lengkap & akurat pada bagian "## Pengayaan Eksternal (Di Luar Dokumen)" menggunakan hasil Web dan/atau pengetahuan umum Anda.\n\n`
        : `Dasarkan jawaban HANYA pada potongan dokumen Top-${topK} berikut; jika tidak ada, nyatakan singkat tidak ditemukan di dokumen.\n\n`) +
      `=== POTONGAN RELEVAN DOKUMEN (TOP-K RAG) ===\n${focusedContext}`;

    const aiRes = await callAi({
      system,
      user: q + webUserSuffix,
      history: recentHistory,
      expectJson: false,
      isPro,
      taskType: 'main',
      onChunk,
    });

    return {
      answer: aiRes.text,
      provider: aiRes.provider,
      model: aiRes.model,
      strategy: webSearch ? 'rag-top-k+web' : 'rag-top-k',
      chunksUsed,
      chunksTotal: activeChunks.length,
      webSources,
      webQuery,
      webProvider,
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
      fastModel: cfg.ai && cfg.ai.fastModel ? cfg.ai.fastModel : null,
      ragTopK: cfg.ai ? cfg.ai.ragTopK : 5,
      webSearch: webSearchSvc.getInfo(),
      freeDailyQuota: cfg.ai ? cfg.ai.freeDailyQuota : 1,
      freeMaxPages: cfg.ai ? cfg.ai.freeMaxPages : 5,
      freeFollowups: cfg.ai ? cfg.ai.freeFollowups : 2,
    }),
    analyzeDocuments,
    researchWeb,
    chatWithDocument,
    cleanAndPreprocessPages,
    compactTablesInText,
    buildRagChunks,
    retrieveTopKChunks,
    selectRelevantContext,
    buildInvoiceCsv,
  };
}

module.exports = {
  AI_MODES,
  extractTextFromPdf,
  cleanAndPreprocessPages,
  compactTablesInText,
  buildRagChunks,
  retrieveTopKChunks,
  selectRelevantContext,
  buildInvoiceCsv,
  createAiDocumentService,
};

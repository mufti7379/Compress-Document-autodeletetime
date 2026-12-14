const config = require('../config');

const QUERY_FILLER = new Set([
  'tolong', 'jabarkan', 'jelaskan', 'rinci', 'lengkap', 'buatkan', 'buat', 'sebutkan',
  'dokumen', 'pdf', 'isi', 'secara', 'tentang', 'saya', 'kita', 'apa', 'saja', 'bagaimana',
  'coba', 'cari', 'carikan', 'please', 'explain', 'summarize', 'detail', 'details', 'document',
]);

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractDomain(url) {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function unwrapDuckDuckGoUrl(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return '';
  try {
    const normalized = href.startsWith('//') ? `https:${href}` : href;
    const u = new URL(normalized, 'https://duckduckgo.com');
    const uddg = u.searchParams.get('uddg');
    if (uddg) return decodeURIComponent(uddg);
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.toString();
  } catch {
    return '';
  }
  return '';
}

/**
 * Turn a verbose Indonesian/English question + optional PDF title into a crisp search query.
 */
function buildSearchQuery(question, docHint = '') {
  const cleanQ = String(question || '')
    .replace(/[^\p{L}\p{N}\s.,:/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const words = cleanQ
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !QUERY_FILLER.has(w.toLowerCase()));

  let base = words.length >= 2 ? words.join(' ') : cleanQ;

  const cleanHint = String(docHint || '')
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanHint && base.length < 70) {
    const hintWords = cleanHint
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !base.toLowerCase().includes(w.toLowerCase()))
      .slice(0, 5);
    if (hintWords.length > 0) {
      base = base ? `${base} ${hintWords.join(' ')}` : hintWords.join(' ');
    }
  }

  return base.slice(0, 160).trim();
}

async function searchViaTavily(query, { apiKey, maxResults = 4, timeoutMs = 8000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: maxResults,
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Tavily HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data.results) ? data.results : [];
    return list.slice(0, maxResults).map((r) => ({
      title: String(r.title || '').trim(),
      url: String(r.url || '').trim(),
      snippet: String(r.content || '').replace(/\s+/g, ' ').trim().slice(0, 320),
      domain: extractDomain(r.url),
    }));
  } finally {
    clearTimeout(timer);
  }
}

async function searchViaSerper(query, { apiKey, language = 'id', maxResults = 4, timeoutMs = 8000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://google.serper.dev/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': apiKey,
      },
      body: JSON.stringify({
        q: query,
        hl: language === 'en' ? 'en' : 'id',
        gl: language === 'en' ? 'us' : 'id',
        num: maxResults,
      }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Serper HTTP ${res.status}`);
    const data = await res.json();
    const list = Array.isArray(data.organic) ? data.organic : [];
    return list.slice(0, maxResults).map((r) => ({
      title: String(r.title || '').trim(),
      url: String(r.link || '').trim(),
      snippet: String(r.snippet || '').replace(/\s+/g, ' ').trim().slice(0, 320),
      domain: extractDomain(r.link),
    }));
  } finally {
    clearTimeout(timer);
  }
}

async function searchViaDuckDuckGo(query, { maxResults = 4, timeoutMs = 8000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const form = new URLSearchParams({ q: query, kl: 'id-id' });
    const res = await fetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml',
      },
      body: form.toString(),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
    const html = await res.text();

    const results = [];
    const blockRegex = /<div class="result results_links[\s\S]*?<div class="clear"><\/div>/gi;
    const blocks = html.match(blockRegex) || [];

    for (const block of blocks) {
      if (results.length >= maxResults) break;
      const linkMatch = block.match(/<a[^>]*class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!linkMatch) continue;
      const url = unwrapDuckDuckGoUrl(decodeHtmlEntities(linkMatch[1]));
      const title = decodeHtmlEntities(linkMatch[2]);
      const snipMatch = block.match(/<(?:a|div)[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/(?:a|div)>/i);
      const snippet = snipMatch ? decodeHtmlEntities(snipMatch[1]).slice(0, 320) : '';

      if (url && title && !url.includes('duckduckgo.com/y.js')) {
        results.push({
          title,
          url,
          snippet,
          domain: extractDomain(url),
        });
      }
    }

    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function searchViaWikipedia(query, { language = 'id', maxResults = 3, timeoutMs = 6000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const host = language === 'en' ? 'en.wikipedia.org' : 'id.wikipedia.org';
    const url =
      `https://${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}` +
      `&srlimit=${maxResults}&utf8=1&format=json`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'KompressStudioPro/1.0 (PDF Research Assistant)' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Wikipedia HTTP ${res.status}`);
    const data = await res.json();
    const list = data?.query?.search || [];
    return list.slice(0, maxResults).map((r) => {
      const pageUrl = `https://${host}/wiki/${encodeURIComponent(String(r.title || '').replace(/\s+/g, '_'))}`;
      return {
        title: String(r.title || '').trim(),
        url: pageUrl,
        snippet: decodeHtmlEntities(r.snippet).slice(0, 320),
        domain: host,
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

function formatWebResultsForPrompt(results) {
  if (!Array.isArray(results) || results.length === 0) return '';
  return results
    .map(
      (r, idx) =>
        `[Web ${idx + 1}] ${r.title} (${r.domain || r.url})\nURL: ${r.url}\nRingkasan: ${r.snippet || '-'}`
    )
    .join('\n\n');
}

function createWebSearchService(cfg = config, deps = {}) {
  const wsCfg = cfg.webSearch || {};
  const maxResultsDefault = Number(wsCfg.maxResults || 4);
  const timeoutMsDefault = Number(wsCfg.timeoutMs || 8000);

  async function defaultSearch(query, { language = 'id', maxResults = maxResultsDefault } = {}) {
    const cleanQ = String(query || '').trim();
    if (!cleanQ || wsCfg.provider === 'off') {
      return { provider: 'off', query: cleanQ, results: [] };
    }

    const providersToTry = [];
    if (wsCfg.provider === 'tavily' && wsCfg.tavilyApiKey) {
      providersToTry.push('tavily');
    } else if (wsCfg.provider === 'serper' && wsCfg.serperApiKey) {
      providersToTry.push('serper');
    } else if (wsCfg.provider === 'duckduckgo') {
      providersToTry.push('duckduckgo', 'wikipedia');
    } else {
      // auto order: Tavily -> Serper -> DuckDuckGo -> Wikipedia
      if (wsCfg.tavilyApiKey) providersToTry.push('tavily');
      if (wsCfg.serperApiKey) providersToTry.push('serper');
      providersToTry.push('duckduckgo', 'wikipedia');
    }

    for (const p of providersToTry) {
      try {
        let raw = [];
        if (p === 'tavily') {
          raw = await searchViaTavily(cleanQ, {
            apiKey: wsCfg.tavilyApiKey,
            maxResults,
            timeoutMs: timeoutMsDefault,
          });
        } else if (p === 'serper') {
          raw = await searchViaSerper(cleanQ, {
            apiKey: wsCfg.serperApiKey,
            language,
            maxResults,
            timeoutMs: timeoutMsDefault,
          });
        } else if (p === 'duckduckgo') {
          raw = await searchViaDuckDuckGo(cleanQ, { maxResults, timeoutMs: timeoutMsDefault });
        } else if (p === 'wikipedia') {
          raw = await searchViaWikipedia(cleanQ, {
            language,
            maxResults: Math.min(3, maxResults),
            timeoutMs: timeoutMsDefault,
          });
        }

        if (raw.length > 0) {
          const numbered = raw.map((item, idx) => ({
            index: idx + 1,
            title: item.title,
            url: item.url,
            snippet: item.snippet,
            domain: item.domain || extractDomain(item.url),
          }));
          return { provider: p, query: cleanQ, results: numbered };
        }
      } catch (err) {
        console.warn(`[WebSearch] Provider ${p} gagal (${err.message}), mencoba fallback...`);
      }
    }

    return { provider: 'none', query: cleanQ, results: [] };
  }

  const search = deps.search || defaultSearch;

  return {
    isEnabled: () => wsCfg.provider !== 'off',
    getInfo: () => ({
      enabled: wsCfg.provider !== 'off',
      provider:
        wsCfg.provider === 'auto'
          ? wsCfg.tavilyApiKey
            ? 'tavily'
            : wsCfg.serperApiKey
            ? 'serper'
            : 'duckduckgo'
          : wsCfg.provider || 'duckduckgo',
    }),
    buildSearchQuery,
    formatWebResultsForPrompt,
    search,
  };
}

module.exports = {
  buildSearchQuery,
  formatWebResultsForPrompt,
  createWebSearchService,
};

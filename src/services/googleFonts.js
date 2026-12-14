const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const CACHE_DIR = path.join(os.tmpdir(), 'kompress-gfonts');
const memoryCache = new Map(); // cacheKey -> Buffer | null

const BUILTIN_FONTS = new Set(['helvetica', 'times', 'courier', 'arial', 'times new roman', 'courier new']);

function sanitizeFontFamily(name) {
  return String(name || '')
    .trim()
    .replace(/[^a-zA-Z0-9\s-]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 60);
}

function isBuiltinFont(name) {
  return BUILTIN_FONTS.has(String(name || '').trim().toLowerCase());
}

function isValidTtfOrOtf(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100) return false;
  const sig = buf.subarray(0, 4).toString('hex');
  // TrueType: 00010000 or 'true' (74727565) or OpenType CFF 'OTTO' (4f54544f)
  return sig === '00010000' || sig === '74727565' || sig === '4f54544f';
}

async function fetchCssTtfUrl(family, { bold = false, italic = false, timeoutMs = 6000 } = {}) {
  const encoded = encodeURIComponent(family).replace(/%20/g, '+');
  const weight = bold ? 700 : 400;
  const ital = italic ? 1 : 0;

  // Try exact requested weight/style first, then fallback to default regular family
  const urls = [
    `https://fonts.googleapis.com/css2?family=${encoded}:ital,wght@${ital},${weight}`,
    `https://fonts.googleapis.com/css2?family=${encoded}:wght@${weight}`,
    `https://fonts.googleapis.com/css2?family=${encoded}`,
  ];

  for (const cssUrl of urls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(cssUrl, {
        headers: {
          // Classic non-WOFF2 User-Agent instructs Google Fonts CSS2 API to serve direct .ttf URLs!
          'User-Agent': 'Mozilla/5.0 (compatible; KompressPdfFontFetcher/1.0)',
          Accept: 'text/css,*/*;q=0.1',
        },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const css = await res.text();
      const match = css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+\.(?:ttf|otf))\)/i);
      if (match && match[1]) {
        return match[1];
      }
    } catch {
      // Try next variant URL
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

/**
 * Fetch and cache a TrueType/OpenType Google Font binary for pdf-lib embedding.
 * Returns Buffer on success, or null cleanly if offline / font not found.
 */
async function fetchGoogleFontTtf(familyName, { bold = false, italic = false } = {}) {
  const family = sanitizeFontFamily(familyName);
  if (!family || isBuiltinFont(family)) return null;

  const key = `${family.toLowerCase()}|${bold ? 'b' : 'r'}|${italic ? 'i' : 'n'}`;
  if (memoryCache.has(key)) {
    return memoryCache.get(key);
  }

  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
  const diskPath = path.join(CACHE_DIR, `${hash}.ttf`);

  // Check disk cache first
  try {
    const cachedBuf = await fsp.readFile(diskPath);
    if (isValidTtfOrOtf(cachedBuf)) {
      memoryCache.set(key, cachedBuf);
      return cachedBuf;
    }
  } catch {
    // Cache miss
  }

  try {
    const ttfUrl = await fetchCssTtfUrl(family, { bold, italic });
    if (!ttfUrl) {
      memoryCache.set(key, null);
      return null;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let buf = null;
    try {
      const res = await fetch(ttfUrl, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      buf = Buffer.from(await res.arrayBuffer());
    } finally {
      clearTimeout(timer);
    }

    if (!isValidTtfOrOtf(buf)) {
      memoryCache.set(key, null);
      return null;
    }

    await fsp.mkdir(CACHE_DIR, { recursive: true }).catch(() => {});
    await fsp.writeFile(diskPath, buf).catch(() => {});
    memoryCache.set(key, buf);
    return buf;
  } catch {
    return null;
  }
}

module.exports = {
  sanitizeFontFamily,
  isBuiltinFont,
  fetchGoogleFontTtf,
};

const fs = require('fs');
const fsp = require('fs').promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const CACHE_DIR = path.join(os.tmpdir(), 'kompress-gfonts');
const memoryCache = new Map(); // cacheKey -> Buffer | null

const BUILTIN_FONTS = new Set(['helvetica', 'times', 'courier', 'arial', 'times new roman', 'courier new']);

const BOOKMAN_PATHS = {
  regular: [
    '/usr/share/fonts/truetype/urw-base35/URWBookman-Light.ttf',
    'C:\\Windows\\Fonts\\BOOKOS.TTF',
    'C:\\Windows\\Fonts\\bookos.ttf',
  ],
  bold: [
    '/usr/share/fonts/truetype/urw-base35/URWBookman-Demi.ttf',
    'C:\\Windows\\Fonts\\BOOKOSB.TTF',
    'C:\\Windows\\Fonts\\bookosb.ttf',
  ],
  italic: [
    '/usr/share/fonts/truetype/urw-base35/URWBookman-LightItalic.ttf',
    'C:\\Windows\\Fonts\\BOOKOSI.TTF',
    'C:\\Windows\\Fonts\\bookosi.ttf',
  ],
  boldItalic: [
    '/usr/share/fonts/truetype/urw-base35/URWBookman-DemiItalic.ttf',
    'C:\\Windows\\Fonts\\BOOKOSBI.TTF',
    'C:\\Windows\\Fonts\\bookosbi.ttf',
  ],
};

// Local TrueType (.ttf ONLY — never CFF .otf!) fallback serif fonts installed in Docker
const LOCAL_SERIF_TTF_FALLBACKS = {
  regular: ['/usr/share/fonts/truetype/crosextra/Caladea-Regular.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSerif-Regular.ttf'],
  bold: ['/usr/share/fonts/truetype/crosextra/Caladea-Bold.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSerif-Bold.ttf'],
  italic: ['/usr/share/fonts/truetype/crosextra/Caladea-Italic.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSerif-Italic.ttf'],
  boldItalic: ['/usr/share/fonts/truetype/crosextra/Caladea-BoldItalic.ttf', '/usr/share/fonts/truetype/liberation2/LiberationSerif-BoldItalic.ttf'],
};

function isBookmanFamily(name) {
  const lower = String(name || '').trim().toLowerCase();
  return lower === 'bookman old style' || lower === 'bookman' || lower === 'urw bookman';
}

const bookmanPathCache = new Map();

function findLocalBookmanFontPath({ bold = false, italic = false } = {}) {
  const variant = bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular';
  if (bookmanPathCache.has(variant)) return bookmanPathCache.get(variant);

  const candidates = [...(BOOKMAN_PATHS[variant] || []), ...BOOKMAN_PATHS.regular];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        bookmanPathCache.set(variant, p);
        return p;
      }
    } catch {
      // Ignore permission/fs errors
    }
  }

  // Fallback on Linux/Docker: query fontconfig (fc-match) so URW Bookman is always found regardless of distro path
  if (process.platform !== 'win32') {
    const styleQuery =
      bold && italic
        ? 'URW Bookman:style=Demi Italic'
        : bold
        ? 'URW Bookman:style=Demi'
        : italic
        ? 'URW Bookman:style=Light Italic'
        : 'URW Bookman';
    try {
      const matched = execFileSync('fc-match', ['-f', '%{file}', styleQuery], {
        encoding: 'utf8',
        timeout: 2000,
      }).trim();
      if (
        matched &&
        matched.toLowerCase().endsWith('.ttf') &&
        /bookman|c059|b018/i.test(path.basename(matched)) &&
        fs.existsSync(matched)
      ) {
        bookmanPathCache.set(variant, matched);
        return matched;
      }
    } catch {
      // fc-match unavailable
    }
  }

  bookmanPathCache.set(variant, null);
  return null;
}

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
  // Strictly accept TrueType (.ttf: 00010000 or 'true' 74727565) ONLY!
  // Reject OpenType CFF ('OTTO' 4f54544f) because pdf-lib fontkit subsetting breaks glyph spacing on CFF .otf!
  return sig === '00010000' || sig === '74727565';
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

  // Bookman Old Style (standard Indonesian government/legal SK font):
  // Prefer local URW Bookman / Windows BOOKOS.TTF, otherwise fall back to Libre Baskerville on Google Fonts!
  let fetchFamily = family;
  if (isBookmanFamily(family)) {
    const localPath = findLocalBookmanFontPath({ bold, italic });
    if (localPath) {
      try {
        const localBuf = await fsp.readFile(localPath);
        if (isValidTtfOrOtf(localBuf)) {
          memoryCache.set(key, localBuf);
          return localBuf;
        }
      } catch {
        // Fall through to Google Fonts fallback
      }
    }
    fetchFamily = 'Libre Baskerville';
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
    const ttfUrl = await fetchCssTtfUrl(fetchFamily, { bold, italic });
    if (!ttfUrl) {
      // Offline fallback for Bookman/Serif: use local TrueType Caladea / Liberation Serif if available
      if (isBookmanFamily(family)) {
        const variant = bold && italic ? 'boldItalic' : bold ? 'bold' : italic ? 'italic' : 'regular';
        for (const p of [...(LOCAL_SERIF_TTF_FALLBACKS[variant] || []), ...LOCAL_SERIF_TTF_FALLBACKS.regular]) {
          try {
            if (fs.existsSync(p)) {
              const fbBuf = await fsp.readFile(p);
              if (isValidTtfOrOtf(fbBuf)) {
                memoryCache.set(key, fbBuf);
                return fbBuf;
              }
            }
          } catch {
            // Try next
          }
        }
      }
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
  isBookmanFamily,
  findLocalBookmanFontPath,
  fetchGoogleFontTtf,
};

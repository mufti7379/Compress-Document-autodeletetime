const crypto = require('crypto');
const { promisify } = require('util');
const config = require('../config');

const scryptAsync = promisify(crypto.scrypt);
const COOKIE_NAME = 'kompress_token';

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(String(password), salt, 64);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

async function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hex] = parts;
  const expected = Buffer.from(hex, 'hex');
  const actual = await scryptAsync(String(password), salt, 64);
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(expected, actual);
}

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function signToken(payload, secret = config.auth.jwtSecret, ttlDays = config.auth.tokenTtlDays) {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlDays * 24 * 60 * 60,
  };
  const h = base64UrlEncode(JSON.stringify(header));
  const b = base64UrlEncode(JSON.stringify(body));
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`${h}.${b}`)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `${h}.${b}.${sig}`;
}

function verifyToken(token, secret = config.auth.jwtSecret) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const [h, b, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`${h}.${b}`)
      .digest('base64')
      .replace(/=/g, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    const a = Buffer.from(sig);
    const c = Buffer.from(expectedSig);
    if (a.length !== c.length || !crypto.timingSafeEqual(a, c)) return null;

    const payload = JSON.parse(base64UrlDecode(b));
    if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const pair of String(cookieHeader).split(';')) {
    const idx = pair.indexOf('=');
    if (idx <= 0) continue;
    const key = pair.slice(0, idx).trim();
    const val = pair.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function setAuthCookie(res, token, req) {
  const isSecure =
    config.nodeEnv === 'production' &&
    (req.secure || req.headers['x-forwarded-proto'] === 'https');
  const maxAge = config.auth.tokenTtlDays * 24 * 60 * 60;
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (isSecure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
}

function clearAuthCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

async function ensureSeedAdmin(db, cfg = config) {
  if (!cfg.auth.adminEmail || !cfg.auth.adminPassword) return;
  const existing = await db.findUserByEmail(cfg.auth.adminEmail);
  if (existing) {
    if (existing.role !== 'admin') {
      await db.updateUserPlan(existing.id, { role: 'admin', planCode: 'pro_quarterly', planExpiresAt: null });
    }
    return;
  }
  const passwordHash = await hashPassword(cfg.auth.adminPassword);
  await db.createUser({
    name: cfg.auth.adminName || 'Administrator',
    email: cfg.auth.adminEmail,
    passwordHash,
    role: 'admin',
    planCode: 'pro_quarterly',
    planExpiresAt: null,
  });
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  parseCookies,
  setAuthCookie,
  clearAuthCookie,
  ensureSeedAdmin,
};

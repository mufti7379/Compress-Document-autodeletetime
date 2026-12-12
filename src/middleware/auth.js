const config = require('../config');
const authService = require('../services/auth');

function extractClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function createAuthMiddleware(db, cfg = config) {
  async function attachUser(req, _res, next) {
    try {
      req.clientIp = extractClientIp(req);
      req.user = null;

      let token = null;
      const authHeader = req.headers.authorization;
      if (authHeader && authHeader.startsWith('Bearer ')) {
        token = authHeader.slice(7).trim();
      } else {
        const cookies = authService.parseCookies(req.headers.cookie);
        token = cookies[authService.COOKIE_NAME] || null;
      }

      if (token) {
        const payload = authService.verifyToken(token, cfg.auth.jwtSecret);
        if (payload && payload.uid) {
          const user = await db.findUserById(payload.uid);
          if (user) {
            const { password_hash, ...safeUser } = user;
            // Check subscription expiration
            const isExpired =
              safeUser.plan_code !== 'free' &&
              safeUser.plan_expires_at &&
              new Date(safeUser.plan_expires_at).getTime() <= Date.now();

            safeUser.effective_plan_code =
              safeUser.role === 'admin'
                ? 'pro_quarterly'
                : isExpired
                ? 'free'
                : safeUser.plan_code || 'free';
            safeUser.plan_expired = Boolean(isExpired);
            req.user = safeUser;
          }
        }
      }

      const planCode = req.user ? req.user.effective_plan_code : 'free';
      const dbPlan = (await db.getPlan(planCode)) || {
        code: 'free',
        name: 'Gratis',
        price_idr: 0,
        daily_quota: 5,
        max_file_mb: 50,
        max_batch_files: 5,
        allow_pro_tools: false,
      };

      if (!req.user) {
        req.plan = {
          ...dbPlan,
          code: 'guest',
          name: 'Tamu (Belum Login)',
          daily_quota: cfg.saas.guestDailyQuota,
          max_file_mb: cfg.saas.guestMaxFileMB,
          max_batch_files: Math.min(dbPlan.max_batch_files, 3),
          allow_pro_tools: false,
        };
      } else if (req.user.role === 'admin') {
        req.plan = {
          ...dbPlan,
          daily_quota: 99999,
          max_file_mb: cfg.maxFileSizeMB,
          max_batch_files: cfg.maxBatchFiles,
          allow_pro_tools: true,
        };
      } else {
        req.plan = dbPlan;
      }

      req.isPro = Boolean(req.plan.allow_pro_tools) || (req.user && req.user.role === 'admin');
      next();
    } catch (err) {
      next(err);
    }
  }

  function requireAuth(req, res, next) {
    if (!req.user) {
      return res.status(401).json({
        code: 'AUTH_REQUIRED',
        error: 'Silakan masuk atau daftar akun terlebih dahulu.',
      });
    }
    return next();
  }

  function requireAdmin(req, res, next) {
    if (!req.user || req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Akses ditolak. Khusus Administrator.' });
    }
    return next();
  }

  function enforcePlan({ tool, proOnly = false } = {}) {
    return async (req, res, next) => {
      if (!cfg.saas.enforcePlans) {
        return next();
      }
      if (proOnly && !req.isPro) {
        return res.status(403).json({
          code: 'PRO_REQUIRED',
          upgradeRequired: true,
          tool,
          error: req.user
            ? `Fitur ini khusus pelanggan Pro. Upgrade paket Anda untuk mengakses semua alat Nitro PDF Pro.`
            : `Fitur ini khusus pelanggan Pro. Silakan masuk dan berlangganan paket Pro.`,
        });
      }

      const usedToday = await db.countDailyUsage({
        userId: req.user ? req.user.id : null,
        clientIp: req.clientIp,
      });

      if (usedToday >= req.plan.daily_quota) {
        return res.status(429).json({
          code: 'QUOTA_EXCEEDED',
          upgradeRequired: true,
          usedToday,
          dailyQuota: req.plan.daily_quota,
          error: req.user
            ? `Kuota harian paket ${req.plan.name} (${req.plan.daily_quota} proses/hari) sudah habis. Upgrade ke Pro untuk kuota hingga 500–1000/hari.`
            : `Batas tamu (${req.plan.daily_quota} proses/hari) tercapai. Daftar akun gratis atau upgrade ke Pro untuk melanjutkan.`,
        });
      }

      return next();
    };
  }

  function validateUploadLimits(req, res) {
    if (!cfg.saas.enforcePlans) return true;
    let files = [];
    if (Array.isArray(req.files)) {
      files = req.files;
    } else if (req.files && typeof req.files === 'object') {
      files = Object.values(req.files).flat();
    } else if (req.file) {
      files = [req.file];
    }
    const maxBytes = (req.plan?.max_file_mb || cfg.maxFileSizeMB) * 1024 * 1024;
    const maxBatch = req.plan?.max_batch_files || cfg.maxBatchFiles;

    if (files.length > maxBatch) {
      res.status(403).json({
        code: 'BATCH_LIMIT_EXCEEDED',
        upgradeRequired: !req.isPro,
        error: `Paket ${req.plan.name} maksimal ${maxBatch} file sekaligus. Upgrade ke Pro untuk hingga ${cfg.maxBatchFiles} file.`,
      });
      return false;
    }

    const tooBig = files.find((f) => f.buffer && f.buffer.length > maxBytes);
    if (tooBig) {
      res.status(413).json({
        code: 'FILE_SIZE_LIMIT_EXCEEDED',
        upgradeRequired: !req.isPro,
        error: `File "${tooBig.originalname}" melebihi batas paket ${req.plan.name} (${req.plan.max_file_mb} MB/file). Upgrade ke Pro untuk batas hingga 100 MB.`,
      });
      return false;
    }
    return true;
  }

  return {
    attachUser,
    requireAuth,
    requireAdmin,
    enforcePlan,
    validateUploadLimits,
  };
}

module.exports = { createAuthMiddleware };

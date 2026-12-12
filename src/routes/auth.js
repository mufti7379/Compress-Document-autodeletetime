const express = require('express');
const authService = require('../services/auth');
const { syncPendingTransactionsForUser } = require('../services/midtrans');

function createAuthRouter({ db, config, midtrans }) {
  const router = express.Router();

  async function buildSessionPayload(req, userOverride = null) {
    const user = userOverride || req.user;
    const usedToday = await db.countDailyUsage({
      userId: user ? user.id : null,
      clientIp: req.clientIp,
    });

    let plan = req.plan;
    let isPro = req.isPro;
    if (userOverride) {
      const effectiveCode =
        userOverride.role === 'admin' ? 'pro_quarterly' : userOverride.plan_code || 'free';
      plan = (await db.getPlan(effectiveCode)) || req.plan;
      isPro = Boolean(plan.allow_pro_tools) || userOverride.role === 'admin';
    }

    return {
      authenticated: Boolean(user),
      saasEnforcePlans: config.saas.enforcePlans,
      user: user
        ? {
            id: user.id,
            name: user.name,
            email: user.email,
            role: user.role,
            planCode: user.effective_plan_code || user.plan_code || 'free',
            planExpiresAt: user.plan_expires_at || null,
            planExpired: Boolean(user.plan_expired),
          }
        : null,
      plan,
      isPro: Boolean(isPro),
      usage: {
        usedToday,
        dailyQuota: plan ? plan.daily_quota : config.saas.guestDailyQuota,
        remaining: Math.max(0, (plan ? plan.daily_quota : config.saas.guestDailyQuota) - usedToday),
      },
    };
  }

  router.get('/me', async (req, res) => {
    try {
      let refreshedUser = null;
      if (req.user && midtrans) {
        const activated = await syncPendingTransactionsForUser(db, midtrans, req.user.id).catch(
          () => false
        );
        if (activated) {
          const fresh = await db.findUserById(req.user.id);
          if (fresh) {
            const { password_hash, ...safe } = fresh;
            safe.effective_plan_code = safe.role === 'admin' ? 'pro_quarterly' : safe.plan_code;
            refreshedUser = safe;
          }
        }
      }
      const payload = await buildSessionPayload(req, refreshedUser);
      return res.json(payload);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/register', async (req, res) => {
    try {
      const name = String(req.body.name || '').trim();
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');

      if (name.length < 2) {
        return res.status(400).json({ error: 'Nama minimal 2 karakter.' });
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Format email tidak valid.' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password minimal 6 karakter.' });
      }

      const existing = await db.findUserByEmail(email);
      if (existing) {
        return res.status(409).json({ error: 'Email sudah terdaftar. Silakan masuk.' });
      }

      const passwordHash = await authService.hashPassword(password);
      const isInitialAdmin = config.auth.adminEmail && email === config.auth.adminEmail;
      const created = await db.createUser({
        name,
        email,
        passwordHash,
        role: isInitialAdmin ? 'admin' : 'user',
        planCode: isInitialAdmin ? 'pro_quarterly' : 'free',
        planExpiresAt: null,
      });

      const token = authService.signToken(
        { uid: created.id, role: created.role },
        config.auth.jwtSecret,
        config.auth.tokenTtlDays
      );
      authService.setAuthCookie(res, token, req);

      const { password_hash, ...safeUser } = created;
      safeUser.effective_plan_code = safeUser.plan_code;
      const payload = await buildSessionPayload(req, safeUser);
      return res.status(201).json(payload);
    } catch (err) {
      if (err.code === 'ER_DUP_ENTRY') {
        return res.status(409).json({ error: 'Email sudah terdaftar.' });
      }
      return res.status(500).json({ error: err.message || 'Gagal mendaftar akun.' });
    }
  });

  router.post('/login', async (req, res) => {
    try {
      const email = String(req.body.email || '').trim().toLowerCase();
      const password = String(req.body.password || '');

      if (!email || !password) {
        return res.status(400).json({ error: 'Email dan password wajib diisi.' });
      }

      const user = await db.findUserByEmail(email);
      if (!user) {
        return res.status(401).json({ error: 'Email atau password salah.' });
      }

      const valid = await authService.verifyPassword(password, user.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Email atau password salah.' });
      }

      const token = authService.signToken(
        { uid: user.id, role: user.role },
        config.auth.jwtSecret,
        config.auth.tokenTtlDays
      );
      authService.setAuthCookie(res, token, req);

      const { password_hash, ...safeUser } = user;
      const isExpired =
        safeUser.plan_code !== 'free' &&
        safeUser.plan_expires_at &&
        new Date(safeUser.plan_expires_at).getTime() <= Date.now();
      safeUser.effective_plan_code =
        safeUser.role === 'admin' ? 'pro_quarterly' : isExpired ? 'free' : safeUser.plan_code;
      safeUser.plan_expired = Boolean(isExpired);

      const payload = await buildSessionPayload(req, safeUser);
      return res.json(payload);
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Gagal masuk.' });
    }
  });

  router.post('/logout', (_req, res) => {
    authService.clearAuthCookie(res);
    return res.json({ ok: true });
  });

  return router;
}

module.exports = { createAuthRouter };

const express = require('express');
const crypto = require('crypto');

function createAdminRouter({ db, authMiddleware }) {
  const router = express.Router();

  router.use(authMiddleware.requireAdmin);

  router.get('/overview', async (_req, res) => {
    try {
      const overview = await db.getAdminOverview();
      return res.json(overview);
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/users', async (req, res) => {
    try {
      const users = await db.listUsers(req.query.q || '');
      return res.json({ users });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.patch('/users/:id/plan', async (req, res) => {
    try {
      const userId = Number(req.params.id);
      const planCode = req.body.planCode ? String(req.body.planCode).trim() : undefined;
      const durationDays = req.body.durationDays !== undefined ? Number(req.body.durationDays) : null;
      const role = ['user', 'admin'].includes(req.body.role) ? req.body.role : undefined;

      let planExpiresAt;
      if (planCode === 'free') {
        planExpiresAt = null;
      } else if (durationDays !== null && Number.isFinite(durationDays) && durationDays > 0) {
        const user = await db.findUserById(userId);
        const now = Date.now();
        const base =
          user && user.plan_expires_at && new Date(user.plan_expires_at).getTime() > now
            ? new Date(user.plan_expires_at).getTime()
            : now;
        planExpiresAt = new Date(base + durationDays * 24 * 60 * 60 * 1000);
      } else if (planCode && planCode !== 'free') {
        const plan = await db.getPlan(planCode);
        const days = plan && plan.duration_days > 0 ? plan.duration_days : 30;
        planExpiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
      }

      const updated = await db.updateUserPlan(userId, { planCode, planExpiresAt, role });
      if (!updated) return res.status(404).json({ error: 'Pengguna tidak ditemukan.' });

      let manualOrderId = null;
      if (req.body.recordManualTransaction && planCode && planCode !== 'free') {
        const plan = await db.getPlan(planCode);
        manualOrderId = `MAN-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
        await db.createTransaction({
          orderId: manualOrderId,
          userId,
          planCode,
          amountIdr: plan ? plan.price_idr : 0,
          status: 'paid',
        });
      }

      await db
        .recordPaymentLog({
          orderId: manualOrderId,
          userId,
          eventType: 'manual_grant',
          source: 'admin_manual',
          status: planCode === 'free' ? 'cancelled' : 'paid',
          paymentType: 'admin_manual',
          amountIdr: planCode && planCode !== 'free' ? (await db.getPlan(planCode))?.price_idr || 0 : 0,
          message:
            planCode === 'free'
              ? `Admin ${req.user.email} mengembalikan akun ke paket Gratis`
              : `Admin ${req.user.email} mengaktifkan paket ${planCode} (${durationDays || 30} hari)`,
          payload: { adminId: req.user.id, planCode, durationDays, role },
          clientIp: req.clientIp || '',
        })
        .catch(() => {});

      return res.json({ user: updated });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/transactions', async (_req, res) => {
    try {
      const transactions = await db.listTransactions({ limit: 150 });
      return res.json({ transactions });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/payment-logs', async (req, res) => {
    try {
      const logs = await db.listPaymentLogs({
        eventType: req.query.event || '',
        search: req.query.q || '',
        limit: Math.min(300, Number(req.query.limit || 200)),
      });
      return res.json({ logs });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/plans', async (_req, res) => {
    try {
      const plans = await db.getPlans(true);
      return res.json({ plans });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.patch('/plans/:code', async (req, res) => {
    try {
      const updated = await db.updatePlan(req.params.code, {
        name: req.body.name,
        price_idr: req.body.price_idr,
        duration_days: req.body.duration_days,
        daily_quota: req.body.daily_quota,
        max_file_mb: req.body.max_file_mb,
        max_batch_files: req.body.max_batch_files,
        allow_pro_tools: req.body.allow_pro_tools,
        is_active: req.body.is_active,
      });
      if (!updated) return res.status(404).json({ error: 'Paket tidak ditemukan.' });
      return res.json({ plan: updated });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createAdminRouter };

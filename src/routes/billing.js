const express = require('express');
const crypto = require('crypto');
const { applyMidtransStatus } = require('../services/midtrans');

function createBillingRouter({ db, midtrans, authMiddleware }) {
  const router = express.Router();

  router.get('/plans', async (_req, res) => {
    try {
      const plans = await db.getPlans(false);
      return res.json({
        plans,
        midtrans: midtrans.getClientInfo(),
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.post('/checkout', authMiddleware.requireAuth, async (req, res) => {
    try {
      const planCode = String(req.body.planCode || '').trim();
      const plan = await db.getPlan(planCode);
      if (!plan || !plan.is_active || plan.price_idr <= 0) {
        return res.status(400).json({ error: 'Paket langganan tidak valid atau gratis.' });
      }

      const orderId = `KMP-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const snap = await midtrans.createSnapTransaction({
        orderId,
        amountIdr: plan.price_idr,
        plan,
        user: req.user,
      });

      await db.createTransaction({
        orderId,
        userId: req.user.id,
        planCode: plan.code,
        amountIdr: plan.price_idr,
        status: 'pending',
        midtransToken: snap.token,
        midtransRedirectUrl: snap.redirectUrl,
      });

      await db
        .recordPaymentLog({
          orderId,
          userId: req.user.id,
          eventType: 'checkout_created',
          source: 'snap_checkout',
          status: 'pending',
          amountIdr: plan.price_idr,
          message: `Checkout Midtrans dibuat untuk paket ${plan.name} (Rp ${plan.price_idr.toLocaleString('id-ID')})`,
          payload: { orderId, planCode: plan.code, amountIdr: plan.price_idr },
          clientIp: req.clientIp || '',
        })
        .catch(() => {});

      return res.json({
        orderId,
        planCode: plan.code,
        amountIdr: plan.price_idr,
        snapToken: snap.token,
        redirectUrl: snap.redirectUrl,
        midtrans: midtrans.getClientInfo(),
      });
    } catch (err) {
      await db
        .recordPaymentLog({
          userId: req.user ? req.user.id : null,
          eventType: 'checkout_error',
          source: 'snap_checkout',
          status: 'error',
          message: err.message || 'Gagal membuat transaksi Midtrans',
          payload: { planCode: req.body?.planCode || null },
          clientIp: req.clientIp || '',
        })
        .catch(() => {});
      return res.status(400).json({ error: err.message || 'Gagal memulai pembayaran Midtrans.' });
    }
  });

  // Midtrans Payment Notification Webhook (configure this URL in Midtrans Dashboard)
  router.post('/midtrans-webhook', async (req, res) => {
    try {
      const body = req.body || {};
      const validSig = midtrans.verifyWebhookSignature({
        order_id: body.order_id,
        status_code: body.status_code,
        gross_amount: body.gross_amount,
        signature_key: body.signature_key,
      });

      if (!validSig) {
        await db
          .recordPaymentLog({
            orderId: body.order_id || null,
            eventType: 'webhook_invalid_sig',
            source: 'midtrans_webhook',
            status: 'rejected',
            paymentType: body.payment_type || null,
            amountIdr: Number(body.gross_amount || 0),
            message: 'Webhook ditolak: signature SHA-512 tidak valid',
            payload: body,
            clientIp: req.clientIp || '',
          })
          .catch(() => {});
        return res.status(403).json({ error: 'Invalid Midtrans signature.' });
      }

      const tx = await db.findTransactionByOrderId(body.order_id);
      if (!tx) {
        await db
          .recordPaymentLog({
            orderId: body.order_id || null,
            eventType: 'webhook_received',
            source: 'midtrans_webhook',
            status: 'error',
            paymentType: body.payment_type || null,
            amountIdr: Number(body.gross_amount || 0),
            message: 'Webhook diterima tetapi order_id tidak ditemukan di database',
            payload: body,
            clientIp: req.clientIp || '',
          })
          .catch(() => {});
        return res.status(404).json({ error: 'Order tidak ditemukan.' });
      }

      const mapped = midtrans.mapTransactionStatus(body.transaction_status, body.fraud_status);
      await db
        .recordPaymentLog({
          orderId: tx.order_id,
          userId: tx.user_id,
          eventType: 'webhook_received',
          source: 'midtrans_webhook',
          status: mapped,
          paymentType: body.payment_type || null,
          amountIdr: tx.amount_idr,
          message: `Webhook Midtrans: transaction_status=${body.transaction_status || '-'} (${body.payment_type || '-'})`,
          payload: body,
          clientIp: req.clientIp || '',
        })
        .catch(() => {});

      await applyMidtransStatus(db, tx, mapped, body.payment_type, body, {
        source: 'midtrans_webhook',
        clientIp: req.clientIp || '',
      });

      return res.json({ received: true, status: mapped });
    } catch (err) {
      return res.status(500).json({ error: err.message || 'Webhook error' });
    }
  });

  router.get('/status/:orderId', authMiddleware.requireAuth, async (req, res) => {
    try {
      let tx = await db.findTransactionByOrderId(req.params.orderId);
      if (!tx || (tx.user_id !== req.user.id && req.user.role !== 'admin')) {
        return res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      }

      if (tx.status === 'pending' && midtrans.isConfigured()) {
        const remote = await midtrans.fetchTransactionStatus(tx.order_id);
        if (remote && remote.transaction_status) {
          const mapped = midtrans.mapTransactionStatus(
            remote.transaction_status,
            remote.fraud_status
          );
          if (mapped !== tx.status) {
            tx = await applyMidtransStatus(db, tx, mapped, remote.payment_type, remote, {
              source: 'status_poll',
              clientIp: req.clientIp || '',
            });
          }
        }
      }

      return res.json({
        orderId: tx.order_id,
        planCode: tx.plan_code,
        amountIdr: tx.amount_idr,
        status: tx.status,
        paymentType: tx.payment_type,
        paidAt: tx.paid_at,
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  router.get('/history', authMiddleware.requireAuth, async (req, res) => {
    try {
      const items = await db.listTransactions({ userId: req.user.id, limit: 50 });
      return res.json({ transactions: items });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });

  return router;
}

module.exports = { createBillingRouter };

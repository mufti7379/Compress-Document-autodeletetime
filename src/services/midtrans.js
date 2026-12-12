const crypto = require('crypto');
const config = require('../config');

function createMidtransService(cfg = config) {
  function authHeader() {
    const encoded = Buffer.from(`${cfg.midtrans.serverKey}:`).toString('base64');
    return `Basic ${encoded}`;
  }

  function verifyWebhookSignature({ order_id, status_code, gross_amount, signature_key }) {
    if (!cfg.midtrans.serverKey || !signature_key) return false;
    const raw = `${order_id || ''}${status_code || ''}${gross_amount || ''}${cfg.midtrans.serverKey}`;
    const expected = crypto.createHash('sha512').update(raw).digest('hex');
    const a = Buffer.from(String(signature_key).toLowerCase());
    const b = Buffer.from(expected.toLowerCase());
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  }

  function mapTransactionStatus(transactionStatus, fraudStatus) {
    const st = String(transactionStatus || '').toLowerCase();
    const fr = String(fraudStatus || '').toLowerCase();
    if (st === 'settlement') return 'paid';
    if (st === 'capture') {
      return fr === 'challenge' ? 'pending' : 'paid';
    }
    if (st === 'pending') return 'pending';
    if (st === 'expire') return 'expired';
    if (st === 'cancel') return 'cancelled';
    if (st === 'deny' || st === 'failure') return 'failed';
    return 'pending';
  }

  async function createSnapTransaction({ orderId, amountIdr, plan, user }) {
    if (!cfg.midtrans.configured) {
      throw new Error(
        'Midtrans belum dikonfigurasi di server. Isi MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY di .env.'
      );
    }

    const payload = {
      transaction_details: {
        order_id: orderId,
        gross_amount: Math.round(Number(amountIdr)),
      },
      item_details: [
        {
          id: plan.code,
          price: Math.round(Number(amountIdr)),
          quantity: 1,
          name: `Kompress Studio - ${plan.name}`.slice(0, 50),
        },
      ],
      customer_details: {
        first_name: (user.name || 'Pengguna').slice(0, 50),
        email: user.email,
      },
      callbacks: {
        finish: `${cfg.appUrl}/?payment=finish&order_id=${encodeURIComponent(orderId)}`,
      },
    };

    const res = await fetch(`${cfg.midtrans.snapBaseUrl}/snap/v1/transactions`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        Authorization: authHeader(),
      },
      body: JSON.stringify(payload),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.token) {
      const msg = Array.isArray(data.error_messages)
        ? data.error_messages.join(', ')
        : data.status_message || `Midtrans HTTP ${res.status}`;
      throw new Error(`Gagal membuat transaksi Midtrans: ${msg}`);
    }

    return {
      token: data.token,
      redirectUrl: data.redirect_url,
    };
  }

  async function fetchTransactionStatus(orderId) {
    if (!cfg.midtrans.configured) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(`${cfg.midtrans.apiBaseUrl}/v2/${encodeURIComponent(orderId)}/status`, {
        headers: {
          Accept: 'application/json',
          Authorization: authHeader(),
        },
        signal: controller.signal,
      });
      if (!res.ok) return null;
      return res.json().catch(() => null);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    isConfigured: () => Boolean(cfg.midtrans.configured),
    getClientInfo: () => ({
      configured: Boolean(cfg.midtrans.configured),
      clientKey: cfg.midtrans.clientKey || null,
      isProduction: Boolean(cfg.midtrans.isProduction),
      snapJsUrl: `${cfg.midtrans.snapBaseUrl}/snap/snap.js`,
    }),
    verifyWebhookSignature,
    mapTransactionStatus,
    createSnapTransaction,
    fetchTransactionStatus,
  };
}

const activatingOrders = new Set();

async function applyMidtransStatus(db, tx, newStatus, paymentType, rawPayload, meta = {}) {
  if (!tx) return null;
  if (activatingOrders.has(tx.order_id)) {
    return db.findTransactionByOrderId(tx.order_id);
  }
  activatingOrders.add(tx.order_id);
  try {
    const freshTx = (await db.findTransactionByOrderId(tx.order_id)) || tx;
    const alreadyPaid = freshTx.status === 'paid';
    const source = meta.source || 'midtrans_webhook';

    const updatedTx = await db.updateTransaction(freshTx.order_id, {
      status: alreadyPaid ? 'paid' : newStatus,
      payment_type: paymentType || freshTx.payment_type || null,
      midtrans_payload_json: rawPayload ? JSON.stringify(rawPayload) : freshTx.midtrans_payload_json,
      paid_at: newStatus === 'paid' && !freshTx.paid_at ? new Date() : freshTx.paid_at,
    });

    if (newStatus === 'paid' && !alreadyPaid) {
      const plan = await db.getPlan(freshTx.plan_code);
      const user = await db.findUserById(freshTx.user_id);
      if (plan && user) {
        const durationDays = Math.max(1, Number(plan.duration_days || 30));
        const now = Date.now();
        const currentExp =
          user.plan_expires_at && new Date(user.plan_expires_at).getTime() > now
            ? new Date(user.plan_expires_at).getTime()
            : now;
        const nextExp = new Date(currentExp + durationDays * 24 * 60 * 60 * 1000);
        await db.updateUserPlan(user.id, {
          planCode: plan.code,
          planExpiresAt: nextExp,
        });

        await db
          .recordPaymentLog({
            orderId: freshTx.order_id,
            userId: user.id,
            eventType: 'subscription_activated',
            source,
            status: 'paid',
            paymentType: paymentType || freshTx.payment_type || null,
            amountIdr: freshTx.amount_idr,
            message: `Paket ${plan.name} aktif otomatis (+${durationDays} hari s/d ${nextExp.toISOString().slice(0, 10)})`,
            payload: rawPayload,
            clientIp: meta.clientIp || '',
          })
          .catch(() => {});
      }
    } else if (newStatus !== freshTx.status) {
      await db
        .recordPaymentLog({
          orderId: freshTx.order_id,
          userId: freshTx.user_id,
          eventType: 'status_synced',
          source,
          status: newStatus,
          paymentType: paymentType || freshTx.payment_type || null,
          amountIdr: freshTx.amount_idr,
          message: `Status order berubah ${freshTx.status} -> ${newStatus}`,
          payload: rawPayload,
          clientIp: meta.clientIp || '',
        })
        .catch(() => {});
    }

    return updatedTx;
  } finally {
    activatingOrders.delete(tx.order_id);
  }
}

async function syncPendingTransactionsForUser(db, midtrans, userId) {
  if (!midtrans || !midtrans.isConfigured() || !userId) return false;
  const txs = await db.listTransactions({ userId, limit: 10 });
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const recentPending = txs
    .filter((t) => t.status === 'pending' && new Date(t.created_at).getTime() >= cutoff)
    .slice(0, 3);

  let activatedAny = false;
  for (const tx of recentPending) {
    const remote = await midtrans.fetchTransactionStatus(tx.order_id);
    if (remote && remote.transaction_status) {
      const mapped = midtrans.mapTransactionStatus(remote.transaction_status, remote.fraud_status);
      if (mapped !== tx.status) {
        await applyMidtransStatus(db, tx, mapped, remote.payment_type, remote, {
          source: 'auto_sync_me',
        });
        if (mapped === 'paid') activatedAny = true;
      }
    }
  }
  return activatedAny;
}

module.exports = {
  createMidtransService,
  applyMidtransStatus,
  syncPendingTransactionsForUser,
};

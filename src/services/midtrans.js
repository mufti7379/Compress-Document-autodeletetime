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
    const res = await fetch(`${cfg.midtrans.apiBaseUrl}/v2/${encodeURIComponent(orderId)}/status`, {
      headers: {
        Accept: 'application/json',
        Authorization: authHeader(),
      },
    });
    if (!res.ok) return null;
    return res.json().catch(() => null);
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

module.exports = { createMidtransService };

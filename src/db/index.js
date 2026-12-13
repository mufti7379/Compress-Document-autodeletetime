const mysql = require('mysql2/promise');
const config = require('../config');

const DEFAULT_PLANS = [
  {
    code: 'free',
    name: 'Gratis (Starter)',
    price_idr: 0,
    duration_days: 0,
    daily_quota: 5,
    max_file_mb: 50,
    max_batch_files: 5,
    allow_pro_tools: 0,
    features: [
      '5 proses per hari (Tamu: 3/hari)',
      'Maksimal 50 MB per file (5 file/batch)',
      'Kompres Gambar & PDF, Gabung PDF, Kelola Halaman',
      'Gambar ke PDF & Watermark standar',
    ],
    is_active: 1,
  },
  {
    code: 'pro_monthly',
    name: 'Pro 1 Bulan',
    price_idr: 30000,
    duration_days: 30,
    daily_quota: 500,
    max_file_mb: 100,
    max_batch_files: 20,
    allow_pro_tools: 1,
    features: [
      'Hingga 500 proses per hari (tanpa antre)',
      'Maksimal 100 MB per file & 20 file sekaligus',
      'Editor Visual Halaman PDF (drag-drop, putar, hapus)',
      'Tanda Tangan Digital (E-Signature) + PDF → Word (DOCX)',
      'OCR Scan (Indonesia & Inggris), Office → PDF, Kunci/Buka PDF',
    ],
    is_active: 1,
  },
  {
    code: 'pro_quarterly',
    name: 'Pro 3 Bulan (Hemat 17%)',
    price_idr: 75000,
    duration_days: 90,
    daily_quota: 1000,
    max_file_mb: 100,
    max_batch_files: 20,
    allow_pro_tools: 1,
    features: [
      'Semua fitur Pro selama 3 bulan penuh (90 hari)',
      'Hingga 1.000 proses per hari & 100 MB per file',
      'Editor Visual, E-Signature, PDF → Word, OCR ID+EN',
      'Hemat Rp 15.000 dibanding langganan bulanan',
    ],
    is_active: 1,
  },
];

function parsePlanRow(row) {
  if (!row) return null;
  let features = [];
  if (Array.isArray(row.features)) {
    features = row.features;
  } else if (typeof row.features_json === 'string') {
    try {
      features = JSON.parse(row.features_json);
    } catch {
      features = [];
    }
  }
  return {
    code: row.code,
    name: row.name,
    price_idr: Number(row.price_idr || 0),
    duration_days: Number(row.duration_days || 0),
    daily_quota: Number(row.daily_quota || 5),
    max_file_mb: Number(row.max_file_mb || 15),
    max_batch_files: Number(row.max_batch_files || 5),
    allow_pro_tools: Boolean(row.allow_pro_tools),
    features,
    is_active: Boolean(row.is_active),
  };
}

function createMemoryDb() {
  const plans = new Map(
    DEFAULT_PLANS.map((p) => [
      p.code,
      { ...p, features_json: JSON.stringify(p.features) },
    ])
  );
  const users = [];
  const transactions = [];
  const paymentLogs = [];
  const usageLogs = [];
  let nextUserId = 1;
  let nextTxId = 1;
  let nextPaymentLogId = 1;
  let nextUsageId = 1;

  return {
    driver: 'memory',
    async init() {},
    async checkHealth() {
      return { ok: true, driver: 'memory' };
    },
    async getPlans(includeInactive = false) {
      return Array.from(plans.values())
        .filter((p) => includeInactive || p.is_active)
        .map(parsePlanRow)
        .sort((a, b) => a.price_idr - b.price_idr);
    },
    async getPlan(code) {
      return parsePlanRow(plans.get(code));
    },
    async updatePlan(code, patch) {
      const existing = plans.get(code);
      if (!existing) return null;
      const updated = {
        ...existing,
        name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
        price_idr: patch.price_idr !== undefined ? Number(patch.price_idr) : existing.price_idr,
        duration_days: patch.duration_days !== undefined ? Number(patch.duration_days) : existing.duration_days,
        daily_quota: patch.daily_quota !== undefined ? Number(patch.daily_quota) : existing.daily_quota,
        max_file_mb: patch.max_file_mb !== undefined ? Number(patch.max_file_mb) : existing.max_file_mb,
        max_batch_files: patch.max_batch_files !== undefined ? Number(patch.max_batch_files) : existing.max_batch_files,
        allow_pro_tools: patch.allow_pro_tools !== undefined ? (patch.allow_pro_tools ? 1 : 0) : existing.allow_pro_tools,
        is_active: patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : existing.is_active,
      };
      plans.set(code, updated);
      return parsePlanRow(updated);
    },
    async createUser({ name, email, passwordHash, role = 'user', planCode = 'free', planExpiresAt = null }) {
      const normalized = email.toLowerCase().trim();
      if (users.some((u) => u.email === normalized)) {
        const err = new Error('Email sudah terdaftar.');
        err.code = 'ER_DUP_ENTRY';
        throw err;
      }
      const user = {
        id: nextUserId++,
        name: name.trim(),
        email: normalized,
        password_hash: passwordHash,
        role,
        plan_code: planCode,
        plan_expires_at: planExpiresAt,
        created_at: new Date(),
        updated_at: new Date(),
      };
      users.push(user);
      return { ...user };
    },
    async findUserByEmail(email) {
      const u = users.find((x) => x.email === String(email || '').toLowerCase().trim());
      return u ? { ...u } : null;
    },
    async findUserById(id) {
      const u = users.find((x) => x.id === Number(id));
      return u ? { ...u } : null;
    },
    async listUsers(search = '') {
      const q = String(search || '').toLowerCase().trim();
      return users
        .filter((u) => !q || u.email.includes(q) || u.name.toLowerCase().includes(q))
        .sort((a, b) => b.id - a.id)
        .map(({ password_hash, ...pub }) => pub);
    },
    async updateUserPlan(userId, { planCode, planExpiresAt, role }) {
      const u = users.find((x) => x.id === Number(userId));
      if (!u) return null;
      if (planCode !== undefined) u.plan_code = planCode;
      if (planExpiresAt !== undefined) u.plan_expires_at = planExpiresAt;
      if (role !== undefined) u.role = role;
      u.updated_at = new Date();
      const { password_hash, ...pub } = u;
      return pub;
    },
    async createTransaction({ orderId, userId, planCode, amountIdr, status = 'pending', midtransToken = null, midtransRedirectUrl = null }) {
      const tx = {
        id: nextTxId++,
        order_id: orderId,
        user_id: Number(userId),
        plan_code: planCode,
        amount_idr: Number(amountIdr),
        status,
        payment_type: null,
        midtrans_token: midtransToken,
        midtrans_redirect_url: midtransRedirectUrl,
        midtrans_payload_json: null,
        paid_at: null,
        created_at: new Date(),
      };
      transactions.push(tx);
      return { ...tx };
    },
    async findTransactionByOrderId(orderId) {
      const tx = transactions.find((t) => t.order_id === orderId);
      return tx ? { ...tx } : null;
    },
    async updateTransaction(orderId, patch) {
      const tx = transactions.find((t) => t.order_id === orderId);
      if (!tx) return null;
      Object.assign(tx, patch);
      return { ...tx };
    },
    async listTransactions({ userId = null, limit = 100 } = {}) {
      return transactions
        .filter((t) => !userId || t.user_id === Number(userId))
        .sort((a, b) => b.id - a.id)
        .slice(0, limit)
        .map((t) => {
          const u = users.find((x) => x.id === t.user_id);
          return {
            ...t,
            user_email: u ? u.email : null,
            user_name: u ? u.name : null,
          };
        });
    },
    async recordPaymentLog({
      orderId = null,
      userId = null,
      eventType = 'event',
      source = 'system',
      status = null,
      paymentType = null,
      amountIdr = 0,
      message = '',
      payload = null,
      clientIp = '',
    }) {
      const entry = {
        id: nextPaymentLogId++,
        order_id: orderId ? String(orderId).slice(0, 80) : null,
        user_id: userId ? Number(userId) : null,
        event_type: String(eventType).slice(0, 50),
        source: String(source).slice(0, 40),
        status: status ? String(status).slice(0, 30) : null,
        payment_type: paymentType ? String(paymentType).slice(0, 50) : null,
        amount_idr: Number(amountIdr || 0),
        message: String(message || '').slice(0, 500),
        payload_json: payload ? (typeof payload === 'string' ? payload : JSON.stringify(payload)) : null,
        client_ip: String(clientIp || '').slice(0, 64),
        created_at: new Date(),
      };
      paymentLogs.push(entry);
      return entry;
    },
    async listPaymentLogs({ eventType = '', search = '', limit = 200 } = {}) {
      const q = String(search || '').toLowerCase().trim();
      const ev = String(eventType || '').trim().toLowerCase();
      return paymentLogs
        .map((l) => {
          const u = l.user_id ? users.find((x) => x.id === l.user_id) : null;
          return {
            ...l,
            user_email: u ? u.email : null,
            user_name: u ? u.name : null,
          };
        })
        .filter((l) => {
          if (ev && ev !== 'all') {
            if (ev === 'webhook' && !l.event_type.startsWith('webhook')) return false;
            else if (
              ev === 'error' &&
              !['webhook_invalid_sig', 'checkout_error'].includes(l.event_type) &&
              !['failed', 'expired', 'cancelled', 'rejected', 'error'].includes(l.status || '')
            ) {
              return false;
            } else if (ev !== 'webhook' && ev !== 'error' && l.event_type !== ev) {
              return false;
            }
          }
          if (!q) return true;
          return (
            String(l.order_id || '').toLowerCase().includes(q) ||
            String(l.user_email || '').toLowerCase().includes(q) ||
            String(l.message || '').toLowerCase().includes(q) ||
            String(l.event_type || '').toLowerCase().includes(q)
          );
        })
        .sort((a, b) => b.id - a.id)
        .slice(0, limit);
    },
    async recordUsage({ userId = null, clientIp = '', tool = 'compress', fileCount = 1, totalBytes = 0 }) {
      usageLogs.push({
        id: nextUsageId++,
        user_id: userId ? Number(userId) : null,
        client_ip: String(clientIp || '').slice(0, 64),
        tool,
        file_count: Number(fileCount || 1),
        total_bytes: Number(totalBytes || 0),
        created_at: new Date(),
      });
    },
    async countDailyUsage({ userId = null, clientIp = '' }) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      return usageLogs.filter((l) => {
        if (l.created_at < startOfDay) return false;
        if (userId) return l.user_id === Number(userId);
        return l.user_id === null && l.client_ip === clientIp;
      }).length;
    },
    async countDailyUsageByTool({ userId = null, clientIp = '', tool = '' }) {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      return usageLogs.filter((l) => {
        if (l.created_at < startOfDay) return false;
        if (tool && l.tool !== tool) return false;
        if (userId) return l.user_id === Number(userId);
        return l.user_id === null && l.client_ip === clientIp;
      }).length;
    },
    async getAdminOverview() {
      const now = new Date();
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const activePro = users.filter(
        (u) => u.plan_code !== 'free' && (!u.plan_expires_at || new Date(u.plan_expires_at) > now)
      ).length;
      const totalRevenueIdr = transactions
        .filter((t) => t.status === 'paid')
        .reduce((sum, t) => sum + Number(t.amount_idr || 0), 0);
      const todayJobs = usageLogs.filter((l) => l.created_at >= startOfDay).length;
      const paidTransactions = transactions.filter((t) => t.status === 'paid').length;
      const pendingTransactions = transactions.filter((t) => t.status === 'pending').length;
      const toolCounts = new Map();
      for (const l of usageLogs) {
        toolCounts.set(l.tool, (toolCounts.get(l.tool) || 0) + 1);
      }
      const topTools = Array.from(toolCounts.entries())
        .map(([tool, count]) => ({ tool, count }))
        .sort((a, b) => b.count - a.count)
        .slice(0, 6);
      return {
        totalUsers: users.length,
        activeProUsers: activePro,
        totalRevenueIdr,
        paidTransactions,
        pendingTransactions,
        todayJobs,
        totalJobs: usageLogs.length,
        topTools,
      };
    },
    async close() {},
  };
}

function createMysqlDb(dbCfg) {
  let pool = null;
  let initialized = false;

  function getPool() {
    if (!pool) {
      pool = mysql.createPool({
        host: dbCfg.host,
        port: dbCfg.port,
        user: dbCfg.user,
        password: dbCfg.password,
        database: dbCfg.database,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
        charset: 'utf8mb4',
        allowPublicKeyRetrieval: dbCfg.allowPublicKeyRetrieval !== false,
        ssl: dbCfg.ssl ? { rejectUnauthorized: false } : undefined,
      });
    }
    return pool;
  }

  async function init() {
    if (initialized) return;
    const p = getPool();

    await p.query(`
      CREATE TABLE IF NOT EXISTS plans (
        code VARCHAR(40) PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        price_idr INT NOT NULL DEFAULT 0,
        duration_days INT NOT NULL DEFAULT 0,
        daily_quota INT NOT NULL DEFAULT 5,
        max_file_mb INT NOT NULL DEFAULT 15,
        max_batch_files INT NOT NULL DEFAULT 5,
        allow_pro_tools TINYINT(1) NOT NULL DEFAULT 0,
        features_json TEXT NULL,
        is_active TINYINT(1) NOT NULL DEFAULT 1,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await p.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(120) NOT NULL,
        email VARCHAR(190) NOT NULL UNIQUE,
        password_hash VARCHAR(255) NOT NULL,
        role VARCHAR(20) NOT NULL DEFAULT 'user',
        plan_code VARCHAR(40) NOT NULL DEFAULT 'free',
        plan_expires_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_users_plan (plan_code, plan_expires_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await p.query(`
      CREATE TABLE IF NOT EXISTS transactions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        order_id VARCHAR(80) NOT NULL UNIQUE,
        user_id INT NOT NULL,
        plan_code VARCHAR(40) NOT NULL,
        amount_idr INT NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'pending',
        payment_type VARCHAR(50) NULL,
        midtrans_token VARCHAR(255) NULL,
        midtrans_redirect_url TEXT NULL,
        midtrans_payload_json LONGTEXT NULL,
        paid_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_tx_user (user_id, created_at),
        INDEX idx_tx_status (status)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await p.query(`
      CREATE TABLE IF NOT EXISTS payment_logs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        order_id VARCHAR(80) NULL,
        user_id INT NULL,
        event_type VARCHAR(50) NOT NULL,
        source VARCHAR(40) NOT NULL DEFAULT 'system',
        status VARCHAR(30) NULL,
        payment_type VARCHAR(50) NULL,
        amount_idr INT NOT NULL DEFAULT 0,
        message VARCHAR(500) NOT NULL DEFAULT '',
        payload_json LONGTEXT NULL,
        client_ip VARCHAR(64) NOT NULL DEFAULT '',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_plog_order (order_id),
        INDEX idx_plog_event (event_type, created_at),
        INDEX idx_plog_created (created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    await p.query(`
      CREATE TABLE IF NOT EXISTS usage_logs (
        id BIGINT AUTO_INCREMENT PRIMARY KEY,
        user_id INT NULL,
        client_ip VARCHAR(64) NOT NULL DEFAULT '',
        tool VARCHAR(50) NOT NULL,
        file_count INT NOT NULL DEFAULT 1,
        total_bytes BIGINT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_usage_user_day (user_id, created_at),
        INDEX idx_usage_ip_day (client_ip, created_at)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `);

    for (const plan of DEFAULT_PLANS) {
      await p.query(
        `INSERT IGNORE INTO plans (code, name, price_idr, duration_days, daily_quota, max_file_mb, max_batch_files, allow_pro_tools, features_json, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          plan.code,
          plan.name,
          plan.price_idr,
          plan.duration_days,
          plan.daily_quota,
          plan.max_file_mb,
          plan.max_batch_files,
          plan.allow_pro_tools,
          JSON.stringify(plan.features),
          plan.is_active,
        ]
      );
    }

    // Migrasi otomatis paket free lama (15 MB -> 50 MB, 5 batch) tanpa menimpa kustomisasi admin lain
    const freePlan = DEFAULT_PLANS.find((x) => x.code === 'free');
    if (freePlan) {
      await p.query(
        `UPDATE plans SET max_file_mb = ?, max_batch_files = ?, features_json = ? WHERE code = 'free' AND max_file_mb = 15`,
        [freePlan.max_file_mb, freePlan.max_batch_files, JSON.stringify(freePlan.features)]
      );
    }

    // Migrasi otomatis harga paket Pro baru (1 bulan Rp 30.000 & 3 bulan Rp 75.000; nonaktifkan pro_yearly lama)
    const monthlyPlan = DEFAULT_PLANS.find((x) => x.code === 'pro_monthly');
    if (monthlyPlan) {
      await p.query(
        `UPDATE plans SET name = ?, price_idr = ?, features_json = ? WHERE code = 'pro_monthly' AND price_idr IN (49000, 20000)`,
        [monthlyPlan.name, monthlyPlan.price_idr, JSON.stringify(monthlyPlan.features)]
      );
    }
    const quarterlyPlan = DEFAULT_PLANS.find((x) => x.code === 'pro_quarterly');
    if (quarterlyPlan) {
      await p.query(
        `UPDATE plans SET name = ?, price_idr = ?, features_json = ? WHERE code = 'pro_quarterly' AND price_idr = 50000`,
        [quarterlyPlan.name, quarterlyPlan.price_idr, JSON.stringify(quarterlyPlan.features)]
      );
    }
    await p.query(`UPDATE plans SET is_active = 0 WHERE code = 'pro_yearly'`);

    initialized = true;
  }

  return {
    driver: 'mysql',
    init,
    async checkHealth() {
      try {
        await getPool().query('SELECT 1');
        return { ok: true, driver: 'mysql', host: dbCfg.host, database: dbCfg.database };
      } catch (err) {
        return { ok: false, driver: 'mysql', host: dbCfg.host, database: dbCfg.database, error: err.message };
      }
    },
    async getPlans(includeInactive = false) {
      const sql = includeInactive
        ? 'SELECT * FROM plans ORDER BY price_idr ASC'
        : 'SELECT * FROM plans WHERE is_active = 1 ORDER BY price_idr ASC';
      const [rows] = await getPool().query(sql);
      return rows.map(parsePlanRow);
    },
    async getPlan(code) {
      const [rows] = await getPool().query('SELECT * FROM plans WHERE code = ? LIMIT 1', [code]);
      return parsePlanRow(rows[0]);
    },
    async updatePlan(code, patch) {
      const existing = await this.getPlan(code);
      if (!existing) return null;
      const next = {
        name: patch.name !== undefined ? String(patch.name).trim() : existing.name,
        price_idr: patch.price_idr !== undefined ? Number(patch.price_idr) : existing.price_idr,
        duration_days: patch.duration_days !== undefined ? Number(patch.duration_days) : existing.duration_days,
        daily_quota: patch.daily_quota !== undefined ? Number(patch.daily_quota) : existing.daily_quota,
        max_file_mb: patch.max_file_mb !== undefined ? Number(patch.max_file_mb) : existing.max_file_mb,
        max_batch_files: patch.max_batch_files !== undefined ? Number(patch.max_batch_files) : existing.max_batch_files,
        allow_pro_tools: patch.allow_pro_tools !== undefined ? (patch.allow_pro_tools ? 1 : 0) : existing.allow_pro_tools ? 1 : 0,
        is_active: patch.is_active !== undefined ? (patch.is_active ? 1 : 0) : existing.is_active ? 1 : 0,
      };
      await getPool().query(
        `UPDATE plans SET name=?, price_idr=?, duration_days=?, daily_quota=?, max_file_mb=?, max_batch_files=?, allow_pro_tools=?, is_active=? WHERE code=?`,
        [
          next.name,
          next.price_idr,
          next.duration_days,
          next.daily_quota,
          next.max_file_mb,
          next.max_batch_files,
          next.allow_pro_tools,
          next.is_active,
          code,
        ]
      );
      return this.getPlan(code);
    },
    async createUser({ name, email, passwordHash, role = 'user', planCode = 'free', planExpiresAt = null }) {
      const normalized = email.toLowerCase().trim();
      const [res] = await getPool().query(
        `INSERT INTO users (name, email, password_hash, role, plan_code, plan_expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [name.trim(), normalized, passwordHash, role, planCode, planExpiresAt]
      );
      return this.findUserById(res.insertId);
    },
    async findUserByEmail(email) {
      const [rows] = await getPool().query('SELECT * FROM users WHERE email = ? LIMIT 1', [
        String(email || '').toLowerCase().trim(),
      ]);
      return rows[0] || null;
    },
    async findUserById(id) {
      const [rows] = await getPool().query('SELECT * FROM users WHERE id = ? LIMIT 1', [Number(id)]);
      return rows[0] || null;
    },
    async listUsers(search = '') {
      const q = `%${String(search || '').trim()}%`;
      const [rows] = search
        ? await getPool().query(
            `SELECT id, name, email, role, plan_code, plan_expires_at, created_at, updated_at
             FROM users WHERE email LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 200`,
            [q, q]
          )
        : await getPool().query(
            `SELECT id, name, email, role, plan_code, plan_expires_at, created_at, updated_at
             FROM users ORDER BY id DESC LIMIT 200`
          );
      return rows;
    },
    async updateUserPlan(userId, { planCode, planExpiresAt, role }) {
      const existing = await this.findUserById(userId);
      if (!existing) return null;
      const nextPlan = planCode !== undefined ? planCode : existing.plan_code;
      const nextExp = planExpiresAt !== undefined ? planExpiresAt : existing.plan_expires_at;
      const nextRole = role !== undefined ? role : existing.role;
      await getPool().query(
        `UPDATE users SET plan_code=?, plan_expires_at=?, role=? WHERE id=?`,
        [nextPlan, nextExp, nextRole, Number(userId)]
      );
      const updated = await this.findUserById(userId);
      if (!updated) return null;
      const { password_hash, ...pub } = updated;
      return pub;
    },
    async createTransaction({ orderId, userId, planCode, amountIdr, status = 'pending', midtransToken = null, midtransRedirectUrl = null }) {
      await getPool().query(
        `INSERT INTO transactions (order_id, user_id, plan_code, amount_idr, status, midtrans_token, midtrans_redirect_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [orderId, Number(userId), planCode, Number(amountIdr), status, midtransToken, midtransRedirectUrl]
      );
      return this.findTransactionByOrderId(orderId);
    },
    async findTransactionByOrderId(orderId) {
      const [rows] = await getPool().query('SELECT * FROM transactions WHERE order_id = ? LIMIT 1', [orderId]);
      return rows[0] || null;
    },
    async updateTransaction(orderId, patch) {
      const fields = [];
      const values = [];
      const allowed = ['status', 'payment_type', 'midtrans_token', 'midtrans_redirect_url', 'midtrans_payload_json', 'paid_at'];
      for (const key of allowed) {
        if (patch[key] !== undefined) {
          fields.push(`${key} = ?`);
          values.push(patch[key]);
        }
      }
      if (fields.length === 0) return this.findTransactionByOrderId(orderId);
      values.push(orderId);
      await getPool().query(`UPDATE transactions SET ${fields.join(', ')} WHERE order_id = ?`, values);
      return this.findTransactionByOrderId(orderId);
    },
    async listTransactions({ userId = null, limit = 100 } = {}) {
      const sql = userId
        ? `SELECT t.*, u.email AS user_email, u.name AS user_name
           FROM transactions t LEFT JOIN users u ON u.id = t.user_id
           WHERE t.user_id = ? ORDER BY t.id DESC LIMIT ?`
        : `SELECT t.*, u.email AS user_email, u.name AS user_name
           FROM transactions t LEFT JOIN users u ON u.id = t.user_id
           ORDER BY t.id DESC LIMIT ?`;
      const params = userId ? [Number(userId), Number(limit)] : [Number(limit)];
      const [rows] = await getPool().query(sql, params);
      return rows;
    },
    async recordPaymentLog({
      orderId = null,
      userId = null,
      eventType = 'event',
      source = 'system',
      status = null,
      paymentType = null,
      amountIdr = 0,
      message = '',
      payload = null,
      clientIp = '',
    }) {
      const payloadStr = payload
        ? typeof payload === 'string'
          ? payload
          : JSON.stringify(payload)
        : null;
      await getPool().query(
        `INSERT INTO payment_logs (order_id, user_id, event_type, source, status, payment_type, amount_idr, message, payload_json, client_ip)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          orderId ? String(orderId).slice(0, 80) : null,
          userId ? Number(userId) : null,
          String(eventType).slice(0, 50),
          String(source).slice(0, 40),
          status ? String(status).slice(0, 30) : null,
          paymentType ? String(paymentType).slice(0, 50) : null,
          Number(amountIdr || 0),
          String(message || '').slice(0, 500),
          payloadStr,
          String(clientIp || '').slice(0, 64),
        ]
      );
    },
    async listPaymentLogs({ eventType = '', search = '', limit = 200 } = {}) {
      const clauses = [];
      const params = [];
      const ev = String(eventType || '').trim().toLowerCase();
      if (ev && ev !== 'all') {
        if (ev === 'webhook') {
          clauses.push(`l.event_type LIKE 'webhook%'`);
        } else if (ev === 'error') {
          clauses.push(
            `(l.event_type IN ('webhook_invalid_sig', 'checkout_error') OR l.status IN ('failed', 'expired', 'cancelled', 'rejected', 'error'))`
          );
        } else {
          clauses.push(`l.event_type = ?`);
          params.push(ev);
        }
      }
      const q = String(search || '').trim();
      if (q) {
        const like = `%${q}%`;
        clauses.push(`(l.order_id LIKE ? OR u.email LIKE ? OR l.message LIKE ? OR l.event_type LIKE ?)`);
        params.push(like, like, like, like);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      params.push(Number(limit));
      const [rows] = await getPool().query(
        `SELECT l.*, u.email AS user_email, u.name AS user_name
         FROM payment_logs l
         LEFT JOIN users u ON u.id = l.user_id
         ${where}
         ORDER BY l.id DESC
         LIMIT ?`,
        params
      );
      return rows;
    },
    async recordUsage({ userId = null, clientIp = '', tool = 'compress', fileCount = 1, totalBytes = 0 }) {
      await getPool().query(
        `INSERT INTO usage_logs (user_id, client_ip, tool, file_count, total_bytes) VALUES (?, ?, ?, ?, ?)`,
        [userId ? Number(userId) : null, String(clientIp || '').slice(0, 64), tool, Number(fileCount || 1), Number(totalBytes || 0)]
      );
    },
    async countDailyUsage({ userId = null, clientIp = '' }) {
      const [rows] = userId
        ? await getPool().query(
            `SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id = ? AND created_at >= CURDATE()`,
            [Number(userId)]
          )
        : await getPool().query(
            `SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id IS NULL AND client_ip = ? AND created_at >= CURDATE()`,
            [String(clientIp || '').slice(0, 64)]
          );
      return Number(rows[0] ? rows[0].cnt : 0);
    },
    async countDailyUsageByTool({ userId = null, clientIp = '', tool = '' }) {
      const [rows] = userId
        ? await getPool().query(
            `SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id = ? AND tool = ? AND created_at >= CURDATE()`,
            [Number(userId), String(tool)]
          )
        : await getPool().query(
            `SELECT COUNT(*) AS cnt FROM usage_logs WHERE user_id IS NULL AND client_ip = ? AND tool = ? AND created_at >= CURDATE()`,
            [String(clientIp || '').slice(0, 64), String(tool)]
          );
      return Number(rows[0] ? rows[0].cnt : 0);
    },
    async getAdminOverview() {
      const [[uRow]] = await getPool().query(
        `SELECT COUNT(*) AS totalUsers,
                SUM(CASE WHEN plan_code <> 'free' AND (plan_expires_at IS NULL OR plan_expires_at > NOW()) THEN 1 ELSE 0 END) AS activeProUsers
         FROM users`
      );
      const [[tRow]] = await getPool().query(
        `SELECT COALESCE(SUM(CASE WHEN status = 'paid' THEN amount_idr ELSE 0 END), 0) AS totalRevenueIdr,
                SUM(CASE WHEN status = 'paid' THEN 1 ELSE 0 END) AS paidTransactions,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pendingTransactions
         FROM transactions`
      );
      const [[jRow]] = await getPool().query(
        `SELECT COUNT(*) AS totalJobs,
                SUM(CASE WHEN created_at >= CURDATE() THEN 1 ELSE 0 END) AS todayJobs
         FROM usage_logs`
      );
      const [toolRows] = await getPool().query(
        `SELECT tool, COUNT(*) AS count FROM usage_logs GROUP BY tool ORDER BY count DESC LIMIT 6`
      );
      return {
        totalUsers: Number(uRow.totalUsers || 0),
        activeProUsers: Number(uRow.activeProUsers || 0),
        totalRevenueIdr: Number(tRow.totalRevenueIdr || 0),
        paidTransactions: Number(tRow.paidTransactions || 0),
        pendingTransactions: Number(tRow.pendingTransactions || 0),
        todayJobs: Number(jRow.todayJobs || 0),
        totalJobs: Number(jRow.totalJobs || 0),
        topTools: toolRows.map((r) => ({ tool: r.tool, count: Number(r.count || 0) })),
      };
    },
    async close() {
      if (pool) await pool.end();
    },
  };
}

function createDatabase(cfg = config) {
  if (cfg.db && cfg.db.driver === 'mysql') {
    return createMysqlDb(cfg.db);
  }
  return createMemoryDb();
}

const defaultDb = createDatabase(config);

module.exports = {
  DEFAULT_PLANS,
  createDatabase,
  createMemoryDb,
  defaultDb,
};

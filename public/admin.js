(() => {
  const SECTION_META = {
    overview: {
      title: 'Ringkasan Operasional',
      sub: 'Pantau pengguna, pendapatan langganan Midtrans, dan kesehatan sistem.',
    },
    users: {
      title: 'Manajemen Pengguna',
      sub: 'Cari akun, aktifkan atau perpanjang paket Pro manual, dan kelola hak akses.',
    },
    transactions: {
      title: 'Riwayat Transaksi Midtrans',
      sub: 'Pantau seluruh pembayaran QRIS, Virtual Account, E-Wallet, dan aktivasi manual.',
    },
    'payment-logs': {
      title: 'Logs Pembayaran & Webhook',
      sub: 'Audit lengkap setiap event checkout Midtrans, notifikasi webhook, sinkronisasi status, aktivasi Pro, dan error.',
    },
    plans: {
      title: 'Paket & Harga Langganan',
      sub: 'Ubah harga IDR, batas kuota harian, batas MB file, dan aktif/nonaktif paket secara live.',
    },
  };

  const state = {
    section: 'overview',
    userFilter: 'all',
    txFilter: 'all',
    logFilter: 'all',
    users: [],
    transactions: [],
    paymentLogs: [],
    plans: [],
    overview: null,
    health: null,
  };

  const els = {
    gateScreen: document.getElementById('gateScreen'),
    gateSpinner: document.getElementById('gateSpinner'),
    gateTitle: document.getElementById('gateTitle'),
    gateDesc: document.getElementById('gateDesc'),
    gateActions: document.getElementById('gateActions'),
    adminShell: document.getElementById('adminShell'),

    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebarBackdrop'),
    openSidebarBtn: document.getElementById('openSidebarBtn'),
    closeSidebarBtn: document.getElementById('closeSidebarBtn'),
    navItems: document.querySelectorAll('.nav-item'),
    navUserCount: document.getElementById('navUserCount'),
    navPendingCount: document.getElementById('navPendingCount'),
    navLogCount: document.getElementById('navLogCount'),

    adminAvatar: document.getElementById('adminAvatar'),
    adminName: document.getElementById('adminName'),
    adminEmail: document.getElementById('adminEmail'),
    adminLogoutBtn: document.getElementById('adminLogoutBtn'),

    pageTitle: document.getElementById('pageTitle'),
    pageSubtitle: document.getElementById('pageSubtitle'),
    systemHealthPills: document.getElementById('systemHealthPills'),
    refreshAllBtn: document.getElementById('refreshAllBtn'),

    kpiUsers: document.getElementById('kpiUsers'),
    kpiPro: document.getElementById('kpiPro'),
    kpiRevenue: document.getElementById('kpiRevenue'),
    kpiTxMeta: document.getElementById('kpiTxMeta'),
    kpiJobs: document.getElementById('kpiJobs'),
    recentTxWrap: document.getElementById('recentTxWrap'),
    topToolsWrap: document.getElementById('topToolsWrap'),
    infraStatusList: document.getElementById('infraStatusList'),

    userSearchInput: document.getElementById('userSearchInput'),
    userSearchBtn: document.getElementById('userSearchBtn'),
    userFilterPills: document.querySelectorAll('[data-user-filter]'),
    usersTableWrap: document.getElementById('usersTableWrap'),

    txFilterPills: document.querySelectorAll('[data-tx-filter]'),
    txTableWrap: document.getElementById('txTableWrap'),

    logSearchInput: document.getElementById('logSearchInput'),
    logSearchBtn: document.getElementById('logSearchBtn'),
    logFilterPills: document.querySelectorAll('[data-log-filter]'),
    logsTableWrap: document.getElementById('logsTableWrap'),

    plansGrid: document.getElementById('plansGrid'),
    toast: document.getElementById('toast'),
  };

  let toastTimer = null;
  function showToast(msg, type = 'ok') {
    els.toast.textContent = msg;
    els.toast.className = `toast ${type}`;
    els.toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add('hidden'), 3000);
  }

  function formatIdr(amount) {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(Number(amount || 0));
  }

  function formatDate(d) {
    if (!d) return '-';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
  }

  function formatDateTime(d) {
    if (!d) return '-';
    const dt = new Date(d);
    if (Number.isNaN(dt.getTime())) return '-';
    return dt.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toggleSidebar(open) {
    els.sidebar.classList.toggle('open', open);
    els.sidebarBackdrop.classList.toggle('hidden', !open);
  }

  function switchSection(section) {
    state.section = section;
    const meta = SECTION_META[section] || SECTION_META.overview;
    els.pageTitle.textContent = meta.title;
    els.pageSubtitle.textContent = meta.sub;

    els.navItems.forEach((b) => b.classList.toggle('active', b.dataset.section === section));
    document.querySelectorAll('.dash-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `sec-${section}`);
    });
    toggleSidebar(false);
  }

  function renderHealth() {
    const h = state.health;
    if (!h) return;
    const r2Ok = h.storage && h.storage.ok;
    const dbOk = h.database && h.database.ok;
    const mtOk = h.midtrans && h.midtrans.configured;

    els.systemHealthPills.innerHTML = `
      <span class="pill ${dbOk ? 'ok' : 'warn'}">DB: ${escapeHtml(h.database?.driver || '?')}</span>
      <span class="pill ${r2Ok ? 'ok' : 'warn'}">Storage: ${escapeHtml(h.storage?.driver || '?')}</span>
      <span class="pill ${mtOk ? 'ok' : 'warn'}">Midtrans: ${mtOk ? (h.midtrans.isProduction ? 'Live' : 'Sandbox') : 'Belum Diset'}</span>
    `;

    const engines = h.engines || {};
    const rows = [
      { label: 'Database', val: h.database?.driver === 'mysql' ? `MySQL (${h.database.database})` : 'In-Memory', ok: dbOk },
      { label: 'Cloudflare R2 / Storage', val: h.storage?.driver === 'r2' ? `R2 (${h.storage.bucket})` : 'Lokal', ok: r2Ok },
      { label: 'Midtrans Payment', val: mtOk ? (h.midtrans.isProduction ? 'Production' : 'Sandbox') : 'Belum dikonfigurasi', ok: mtOk },
      { label: 'AI Dokumen', val: h.ai?.configured ? `${h.ai.provider} (${h.ai.model})` : 'Belum diset (.env)', ok: Boolean(h.ai?.configured) },
      { label: 'Ghostscript (Kompres PDF)', val: engines.ghostscript ? 'Aktif' : 'Fallback', ok: engines.ghostscript },
      { label: 'Poppler + QPDF + LibreOffice + OCR', val: `${engines.pdftoppm ? 'PDF' : '-'} / ${engines.qpdf ? 'QPDF' : '-'} / ${engines.libreoffice ? 'LO' : '-'} / ${engines.tesseract ? 'OCR' : '-'}`, ok: Boolean(engines.pdftoppm && engines.qpdf && engines.libreoffice && engines.tesseract) },
    ];

    els.infraStatusList.innerHTML = rows
      .map(
        (r) => `<div class="infra-row">
          <span>${escapeHtml(r.label)}</span>
          <span class="tag ${r.ok ? 'tag-ok' : 'tag-warn'}">${escapeHtml(r.val)}</span>
        </div>`
      )
      .join('');
  }

  function renderOverview() {
    const ov = state.overview;
    if (!ov) return;
    els.kpiUsers.textContent = String(ov.totalUsers);
    els.kpiPro.textContent = String(ov.activeProUsers);
    els.kpiRevenue.textContent = formatIdr(ov.totalRevenueIdr);
    els.kpiTxMeta.textContent = `${ov.paidTransactions || 0} lunas · ${ov.pendingTransactions || 0} pending`;
    els.kpiJobs.textContent = `${ov.todayJobs} / ${ov.totalJobs}`;

    els.navUserCount.textContent = String(ov.totalUsers);
    if ((ov.pendingTransactions || 0) > 0) {
      els.navPendingCount.textContent = String(ov.pendingTransactions);
      els.navPendingCount.classList.remove('hidden');
    } else {
      els.navPendingCount.classList.add('hidden');
    }

    // Top tools
    const tools = ov.topTools || [];
    if (tools.length === 0) {
      els.topToolsWrap.innerHTML = '<div class="empty-state">Belum ada aktivitas pemrosesan dokumen.</div>';
    } else {
      const maxCount = Math.max(1, tools[0].count);
      els.topToolsWrap.innerHTML = tools
        .map((t) => {
          const pct = Math.max(8, Math.round((t.count / maxCount) * 100));
          return `<div class="bar-row">
            <div class="bar-meta"><span>${escapeHtml(t.tool)}</span><span>${t.count}×</span></div>
            <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          </div>`;
        })
        .join('');
    }

    // Recent 5 transactions
    const recent = state.transactions.slice(0, 6);
    if (recent.length === 0) {
      els.recentTxWrap.innerHTML = '<div class="empty-state">Belum ada transaksi langganan.</div>';
    } else {
      els.recentTxWrap.innerHTML = `
        <table class="data-table">
          <thead><tr><th>Order</th><th>User</th><th>Paket</th><th>Nominal</th><th>Status</th></tr></thead>
          <tbody>
            ${recent
              .map(
                (t) => `<tr>
                  <td><code>${escapeHtml(t.order_id)}</code></td>
                  <td>${escapeHtml(t.user_email || t.user_id)}</td>
                  <td>${escapeHtml(t.plan_code)}</td>
                  <td>${formatIdr(t.amount_idr)}</td>
                  <td><span class="tag ${t.status === 'paid' ? 'tag-ok' : t.status === 'pending' ? 'tag-warn' : 'tag-err'}">${escapeHtml(t.status)}</span></td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`;
    }
  }

  function renderUsers() {
    const now = Date.now();
    const filtered = state.users.filter((u) => {
      const isPro =
        u.role === 'admin' ||
        (u.plan_code !== 'free' && (!u.plan_expires_at || new Date(u.plan_expires_at).getTime() > now));
      if (state.userFilter === 'pro') return isPro && u.role !== 'admin';
      if (state.userFilter === 'free') return !isPro;
      if (state.userFilter === 'admin') return u.role === 'admin';
      return true;
    });

    if (filtered.length === 0) {
      els.usersTableWrap.innerHTML = '<div class="empty-state">Tidak ada pengguna ditemukan.</div>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr><th>Pengguna</th><th>Role</th><th>Paket</th><th>Berlaku s/d</th><th>Terdaftar</th><th>Aksi Cepat</th></tr></thead>`;
    const tbody = document.createElement('tbody');

    for (const u of filtered) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${escapeHtml(u.name)}</strong><br/><span class="muted">${escapeHtml(u.email)}</span></td>
        <td><span class="tag ${u.role === 'admin' ? 'tag-admin' : ''}">${escapeHtml(u.role)}</span></td>
        <td><span class="tag ${u.plan_code !== 'free' ? 'tag-ok' : ''}">${escapeHtml(u.plan_code)}</span></td>
        <td>${u.plan_expires_at ? formatDate(u.plan_expires_at) : '-'}</td>
        <td>${formatDate(u.created_at)}</td>
      `;

      const td = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'action-row';

      const b30 = document.createElement('button');
      b30.type = 'button';
      b30.className = 'btn btn-primary btn-sm';
      b30.textContent = '+Pro 1 Bln';
      b30.addEventListener('click', () => updateUserPlan(u.id, 'pro_monthly', 30));

      const b90 = document.createElement('button');
      b90.type = 'button';
      b90.className = 'btn btn-secondary btn-sm';
      b90.textContent = '+Pro 3 Bln';
      b90.addEventListener('click', () => updateUserPlan(u.id, 'pro_quarterly', 90));

      const bFree = document.createElement('button');
      bFree.type = 'button';
      bFree.className = 'btn btn-ghost btn-sm';
      bFree.textContent = 'Set Free';
      bFree.addEventListener('click', () => updateUserPlan(u.id, 'free', 0));

      wrap.append(b30, b90, bFree);
      td.appendChild(wrap);
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    els.usersTableWrap.innerHTML = '';
    els.usersTableWrap.appendChild(table);
  }

  async function updateUserPlan(userId, planCode, durationDays) {
    try {
      const res = await fetch(`/api/admin/users/${userId}/plan`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          planCode,
          durationDays,
          recordManualTransaction: planCode !== 'free',
        }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || 'Gagal memperbarui paket user.', 'err');
        return;
      }
      showToast(
        planCode === 'free'
          ? 'Paket pengguna dikembalikan ke Gratis.'
          : `Paket Pro (${durationDays} hari) berhasil diaktifkan!`
      );
      await loadAllData();
    } catch {
      showToast('Koneksi gagal.', 'err');
    }
  }

  function renderTransactions() {
    const filtered = state.transactions.filter((t) => {
      if (state.txFilter === 'paid') return t.status === 'paid';
      if (state.txFilter === 'pending') return t.status === 'pending';
      if (state.txFilter === 'failed') return ['failed', 'expired', 'cancelled'].includes(t.status);
      return true;
    });

    if (filtered.length === 0) {
      els.txTableWrap.innerHTML = '<div class="empty-state">Tidak ada transaksi pada filter ini.</div>';
      return;
    }

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr><th>Order ID</th><th>Pengguna</th><th>Paket</th><th>Nominal</th><th>Metode</th><th>Status</th><th>Tanggal</th><th>Aksi</th></tr></thead>`;
    const tbody = document.createElement('tbody');

    for (const t of filtered) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><code>${escapeHtml(t.order_id)}</code></td>
        <td><strong>${escapeHtml(t.user_name || '-')}</strong><br/><span class="muted">${escapeHtml(t.user_email || t.user_id)}</span></td>
        <td>${escapeHtml(t.plan_code)}</td>
        <td><strong>${formatIdr(t.amount_idr)}</strong></td>
        <td>${escapeHtml(t.payment_type || 'manual/snap')}</td>
        <td><span class="tag ${t.status === 'paid' ? 'tag-ok' : t.status === 'pending' ? 'tag-warn' : 'tag-err'}">${escapeHtml(t.status)}</span></td>
        <td>${formatDate(t.created_at)}</td>
      `;
      const td = document.createElement('td');
      if (t.status === 'pending') {
        const syncBtn = document.createElement('button');
        syncBtn.type = 'button';
        syncBtn.className = 'btn btn-secondary btn-sm';
        syncBtn.textContent = 'Cek Midtrans';
        syncBtn.addEventListener('click', async () => {
          syncBtn.disabled = true;
          const r = await fetch(`/api/billing/status/${encodeURIComponent(t.order_id)}`);
          const d = await r.json().catch(() => ({}));
          showToast(`Status ${t.order_id}: ${d.status || 'dicek'}`);
          await loadAllData();
        });
        td.appendChild(syncBtn);
      } else {
        td.textContent = '-';
      }
      tr.appendChild(td);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    els.txTableWrap.innerHTML = '';
    els.txTableWrap.appendChild(table);
  }

  function renderPaymentLogs() {
    els.navLogCount.textContent = String(state.paymentLogs.length);
    if (state.paymentLogs.length === 0) {
      els.logsTableWrap.innerHTML = '<div class="empty-state">Belum ada log aktivitas pembayaran.</div>';
      return;
    }

    const eventTagClass = (ev, st) => {
      if (ev === 'subscription_activated' || st === 'paid') return 'tag-ok';
      if (ev === 'webhook_invalid_sig' || ev === 'checkout_error' || ['failed', 'rejected', 'error'].includes(st)) return 'tag-err';
      if (ev === 'manual_grant') return 'tag-admin';
      if (ev.startsWith('webhook')) return 'tag-info';
      return 'tag-warn';
    };

    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr><th>Waktu</th><th>Event</th><th>Sumber</th><th>Order / User</th><th>Status</th><th>Detail &amp; Payload</th></tr></thead>`;
    const tbody = document.createElement('tbody');

    for (const log of state.paymentLogs) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td style="white-space:nowrap">${escapeHtml(formatDateTime(log.created_at))}</td>
        <td><span class="tag ${eventTagClass(log.event_type, log.status)}">${escapeHtml(log.event_type)}</span></td>
        <td><span class="muted">${escapeHtml(log.source)}</span>${log.client_ip ? `<br/><small class="muted">${escapeHtml(log.client_ip)}</small>` : ''}</td>
        <td>
          ${log.order_id ? `<code>${escapeHtml(log.order_id)}</code><br/>` : ''}
          <span class="muted">${escapeHtml(log.user_email || (log.user_id ? `User #${log.user_id}` : '-'))}</span>
        </td>
        <td>
          ${log.status ? `<span class="tag ${log.status === 'paid' ? 'tag-ok' : log.status === 'pending' ? 'tag-warn' : 'tag-err'}">${escapeHtml(log.status)}</span>` : '-'}
          ${log.amount_idr ? `<br/><small class="muted">${formatIdr(log.amount_idr)}</small>` : ''}
        </td>
      `;

      const detailTd = document.createElement('td');
      const msgDiv = document.createElement('div');
      msgDiv.textContent = log.message || '-';
      detailTd.appendChild(msgDiv);

      if (log.payload_json) {
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'link-btn';
        toggleBtn.style.marginTop = '4px';
        toggleBtn.textContent = 'Lihat Payload JSON';

        const pre = document.createElement('pre');
        pre.className = 'payload-pre hidden';
        try {
          pre.textContent = JSON.stringify(JSON.parse(log.payload_json), null, 2);
        } catch {
          pre.textContent = log.payload_json;
        }

        toggleBtn.addEventListener('click', () => {
          const isHidden = pre.classList.toggle('hidden');
          toggleBtn.textContent = isHidden ? 'Lihat Payload JSON' : 'Tutup JSON';
        });
        detailTd.append(toggleBtn, pre);
      }

      tr.appendChild(detailTd);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    els.logsTableWrap.innerHTML = '';
    els.logsTableWrap.appendChild(table);
  }

  async function loadPaymentLogs() {
    const q = els.logSearchInput.value.trim();
    const res = await fetch(
      `/api/admin/payment-logs?event=${encodeURIComponent(state.logFilter)}&q=${encodeURIComponent(q)}`
    );
    if (res.ok) {
      const data = await res.json();
      state.paymentLogs = data.logs || [];
      renderPaymentLogs();
    }
  }

  function renderPlans() {
    els.plansGrid.innerHTML = '';
    for (const p of state.plans) {
      const card = document.createElement('div');
      card.className = `plan-editor-card ${p.is_active ? '' : 'inactive'}`;
      card.innerHTML = `
        <div class="card-head" style="margin-bottom:0">
          <div>
            <strong>${escapeHtml(p.name)}</strong>
            <div class="muted">Kode: <code>${escapeHtml(p.code)}</code></div>
          </div>
          <span class="tag ${p.is_active ? 'tag-ok' : ''}">${p.is_active ? 'Aktif' : 'Nonaktif'}</span>
        </div>
        <div class="field">
          <label>Nama Paket</label>
          <input type="text" class="text-input f-name" value="${escapeHtml(p.name)}" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Harga (IDR)</label>
            <input type="number" class="text-input f-price" value="${p.price_idr}" />
          </div>
          <div class="field">
            <label>Durasi (Hari)</label>
            <input type="number" class="text-input f-days" value="${p.duration_days}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Kuota / Hari</label>
            <input type="number" class="text-input f-quota" value="${p.daily_quota}" />
          </div>
          <div class="field">
            <label>Maks MB / File</label>
            <input type="number" class="text-input f-mb" value="${p.max_file_mb}" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Maks Batch File</label>
            <input type="number" class="text-input f-batch" value="${p.max_batch_files}" />
          </div>
          <div class="field" style="justify-content:flex-end">
            <label class="check-inline">
              <input type="checkbox" class="f-active" ${p.is_active ? 'checked' : ''} />
              Tampilkan di Pricing
            </label>
            <label class="check-inline">
              <input type="checkbox" class="f-pro" ${p.allow_pro_tools ? 'checked' : ''} />
              Akses Fitur Pro
            </label>
          </div>
        </div>
      `;

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-primary btn-block';
      saveBtn.textContent = 'Simpan Perubahan Paket';
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        saveBtn.textContent = 'Menyimpan...';
        try {
          const res = await fetch(`/api/admin/plans/${encodeURIComponent(p.code)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: card.querySelector('.f-name').value.trim(),
              price_idr: Number(card.querySelector('.f-price').value),
              duration_days: Number(card.querySelector('.f-days').value),
              daily_quota: Number(card.querySelector('.f-quota').value),
              max_file_mb: Number(card.querySelector('.f-mb').value),
              max_batch_files: Number(card.querySelector('.f-batch').value),
              is_active: card.querySelector('.f-active').checked,
              allow_pro_tools: card.querySelector('.f-pro').checked,
            }),
          });
          if (res.ok) {
            showToast(`Paket "${p.code}" berhasil diperbarui!`);
            await loadAllData();
          } else {
            showToast('Gagal menyimpan paket.', 'err');
          }
        } catch {
          showToast('Koneksi gagal.', 'err');
        } finally {
          saveBtn.disabled = false;
          saveBtn.textContent = 'Simpan Perubahan Paket';
        }
      });

      card.appendChild(saveBtn);
      els.plansGrid.appendChild(card);
    }
  }

  async function loadUsers(q = '') {
    const res = await fetch(`/api/admin/users?q=${encodeURIComponent(q)}`);
    if (res.ok) {
      const data = await res.json();
      state.users = data.users || [];
      renderUsers();
    }
  }

  async function loadAllData() {
    const [ovRes, uRes, txRes, logRes, plRes, hRes] = await Promise.all([
      fetch('/api/admin/overview'),
      fetch(`/api/admin/users?q=${encodeURIComponent(els.userSearchInput.value.trim())}`),
      fetch('/api/admin/transactions'),
      fetch(
        `/api/admin/payment-logs?event=${encodeURIComponent(state.logFilter)}&q=${encodeURIComponent(els.logSearchInput.value.trim())}`
      ),
      fetch('/api/admin/plans'),
      fetch('/api/health'),
    ]);

    if (ovRes.ok) state.overview = await ovRes.json();
    if (uRes.ok) state.users = (await uRes.json()).users || [];
    if (txRes.ok) state.transactions = (await txRes.json()).transactions || [];
    if (logRes.ok) state.paymentLogs = (await logRes.json()).logs || [];
    if (plRes.ok) state.plans = (await plRes.json()).plans || [];
    if (hRes.ok || hRes.status === 503) state.health = await hRes.json().catch(() => null);

    renderHealth();
    renderOverview();
    renderUsers();
    renderTransactions();
    renderPaymentLogs();
    renderPlans();
  }

  async function boot() {
    try {
      const res = await fetch('/api/auth/me');
      const data = await res.json();
      if (!data.authenticated) {
        window.location.replace('/login?next=/admin');
        return;
      }
      if (!data.user || data.user.role !== 'admin') {
        els.gateSpinner.classList.add('hidden');
        els.gateTitle.textContent = 'Akses Ditolak';
        els.gateDesc.textContent = 'Halaman ini khusus untuk akun Administrator.';
        els.gateActions.classList.remove('hidden');
        return;
      }

      els.adminName.textContent = data.user.name;
      els.adminEmail.textContent = data.user.email;
      els.adminAvatar.textContent = (data.user.name || 'A').slice(0, 2).toUpperCase();

      els.gateScreen.classList.add('hidden');
      els.adminShell.classList.remove('hidden');
      await loadAllData();
    } catch {
      els.gateSpinner.classList.add('hidden');
      els.gateTitle.textContent = 'Gagal Memuat Dashboard';
      els.gateDesc.textContent = 'Tidak dapat terhubung ke server.';
      els.gateActions.classList.remove('hidden');
    }
  }

  // Event bindings
  els.navItems.forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.section));
  });
  document.querySelectorAll('[data-jump]').forEach((btn) => {
    btn.addEventListener('click', () => switchSection(btn.dataset.jump));
  });

  els.openSidebarBtn.addEventListener('click', () => toggleSidebar(true));
  els.closeSidebarBtn.addEventListener('click', () => toggleSidebar(false));
  els.sidebarBackdrop.addEventListener('click', () => toggleSidebar(false));

  els.refreshAllBtn.addEventListener('click', async () => {
    await loadAllData();
    showToast('Data dashboard diperbarui.');
  });

  els.userSearchBtn.addEventListener('click', () => loadUsers(els.userSearchInput.value.trim()));
  els.userSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadUsers(els.userSearchInput.value.trim());
  });

  els.userFilterPills.forEach((p) => {
    p.addEventListener('click', () => {
      els.userFilterPills.forEach((x) => x.classList.remove('active'));
      p.classList.add('active');
      state.userFilter = p.dataset.userFilter;
      renderUsers();
    });
  });

  els.txFilterPills.forEach((p) => {
    p.addEventListener('click', () => {
      els.txFilterPills.forEach((x) => x.classList.remove('active'));
      p.classList.add('active');
      state.txFilter = p.dataset.txFilter;
      renderTransactions();
    });
  });

  els.logSearchBtn.addEventListener('click', loadPaymentLogs);
  els.logSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadPaymentLogs();
  });
  els.logFilterPills.forEach((p) => {
    p.addEventListener('click', () => {
      els.logFilterPills.forEach((x) => x.classList.remove('active'));
      p.classList.add('active');
      state.logFilter = p.dataset.logFilter;
      loadPaymentLogs();
    });
  });

  els.adminLogoutBtn.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  });

  boot();
})();

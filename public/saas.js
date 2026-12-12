(() => {
  const saasState = {
    authenticated: false,
    user: null,
    plan: null,
    isPro: false,
    saasEnforcePlans: true,
    usage: { usedToday: 0, dailyQuota: 3, remaining: 3 },
    plans: [],
    midtrans: { configured: false, clientKey: null, snapJsUrl: null },
    authMode: 'login',
  };

  let snapScriptLoaded = false;

  const els = {
    quotaBadge: document.getElementById('quotaBadge'),
    openPricingBtn: document.getElementById('openPricingBtn'),
    openAdminBtn: document.getElementById('openAdminBtn'),
    openAuthBtn: document.getElementById('openAuthBtn'),
    userChip: document.getElementById('userChip'),
    userNameLabel: document.getElementById('userNameLabel'),
    userPlanTag: document.getElementById('userPlanTag'),
    logoutBtn: document.getElementById('logoutBtn'),

    authModal: document.getElementById('authModal'),
    authModalTitle: document.getElementById('authModalTitle'),
    authTabs: document.querySelectorAll('[data-auth-tab]'),
    authAlert: document.getElementById('authAlert'),
    authForm: document.getElementById('authForm'),
    authNameWrap: document.getElementById('authNameWrap'),
    authName: document.getElementById('authName'),
    authEmail: document.getElementById('authEmail'),
    authPassword: document.getElementById('authPassword'),
    authSubmitBtn: document.getElementById('authSubmitBtn'),

    pricingModal: document.getElementById('pricingModal'),
    pricingAlert: document.getElementById('pricingAlert'),
    pricingGrid: document.getElementById('pricingGrid'),
    billingHistoryWrap: document.getElementById('billingHistoryWrap'),
    billingHistoryList: document.getElementById('billingHistoryList'),

    adminModal: document.getElementById('adminModal'),
    adminOverviewCards: document.getElementById('adminOverviewCards'),
    adminTabs: document.querySelectorAll('[data-admin-tab]'),
    adminAlert: document.getElementById('adminAlert'),
    adminUsersPane: document.getElementById('adminUsersPane'),
    adminTransactionsPane: document.getElementById('adminTransactionsPane'),
    adminPlansPane: document.getElementById('adminPlansPane'),
    adminUserSearch: document.getElementById('adminUserSearch'),
    adminSearchBtn: document.getElementById('adminSearchBtn'),
    adminUsersTable: document.getElementById('adminUsersTable'),
    adminTxTable: document.getElementById('adminTxTable'),
    adminPlansList: document.getElementById('adminPlansList'),
  };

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

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('hidden');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('hidden');
  }

  function renderSessionBar() {
    const u = saasState.usage;
    els.quotaBadge.textContent = saasState.isPro
      ? `Pro · ${u.remaining} kuota hari ini`
      : `Kuota: ${u.remaining}/${u.dailyQuota} hari ini`;
    els.quotaBadge.className = `pill ${saasState.isPro ? 'pill-pro' : u.remaining === 0 ? 'pill-warning' : 'pill-muted'}`;

    if (saasState.authenticated && saasState.user) {
      els.openAuthBtn.classList.add('hidden');
      els.userChip.classList.remove('hidden');
      els.userNameLabel.textContent = saasState.user.name;
      els.userPlanTag.textContent =
        saasState.user.role === 'admin'
          ? 'ADMIN'
          : saasState.isPro
          ? 'PRO'
          : 'GRATIS';
      els.userPlanTag.className = `tag ${saasState.isPro ? 'tag-saved' : ''}`;
      els.openAdminBtn.classList.toggle('hidden', saasState.user.role !== 'admin');
      els.openPricingBtn.textContent = saasState.isPro ? '★ Kelola Langganan' : '★ Upgrade Pro';
    } else {
      els.openAuthBtn.classList.remove('hidden');
      els.userChip.classList.add('hidden');
      els.openAdminBtn.classList.add('hidden');
      els.openPricingBtn.textContent = '★ Upgrade Pro';
    }

    window.dispatchEvent(new CustomEvent('kompress:session', { detail: saasState }));
  }

  async function refreshSession() {
    try {
      const res = await fetch('/api/auth/me');
      if (!res.ok) return;
      const data = await res.json();
      saasState.authenticated = Boolean(data.authenticated);
      saasState.user = data.user || null;
      saasState.plan = data.plan || null;
      saasState.isPro = Boolean(data.isPro);
      saasState.saasEnforcePlans = data.saasEnforcePlans !== false;
      saasState.usage = data.usage || saasState.usage;
      renderSessionBar();
    } catch {
      // Ignore network error on initial load
    }
  }

  function setAuthMode(mode) {
    saasState.authMode = mode;
    els.authTabs.forEach((b) => b.classList.toggle('active', b.dataset.authTab === mode));
    els.authNameWrap.classList.toggle('hidden', mode !== 'register');
    els.authName.required = mode === 'register';
    els.authModalTitle.textContent = mode === 'register' ? 'Daftar Akun Baru' : 'Masuk ke Akun Anda';
    els.authSubmitBtn.textContent = mode === 'register' ? 'Daftar Sekarang' : 'Masuk';
    els.authAlert.classList.add('hidden');
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    els.authAlert.classList.add('hidden');
    els.authSubmitBtn.disabled = true;

    const endpoint = saasState.authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const body = {
      email: els.authEmail.value.trim(),
      password: els.authPassword.value,
    };
    if (saasState.authMode === 'register') {
      body.name = els.authName.value.trim();
    }

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) {
        els.authAlert.textContent = data.error || 'Autentikasi gagal.';
        els.authAlert.classList.remove('hidden');
      } else {
        await refreshSession();
        els.authForm.reset();
        closeModal('authModal');
      }
    } catch {
      els.authAlert.textContent = 'Gagal terhubung ke server.';
      els.authAlert.classList.remove('hidden');
    } finally {
      els.authSubmitBtn.disabled = false;
    }
  }

  async function loadSnapScript(snapJsUrl, clientKey) {
    if (snapScriptLoaded && window.snap) return true;
    if (!snapJsUrl || !clientKey) return false;
    return new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = snapJsUrl;
      script.setAttribute('data-client-key', clientKey);
      script.onload = () => {
        snapScriptLoaded = true;
        resolve(true);
      };
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  }

  async function openPricing(reasonMessage = '') {
    openModal('pricingModal');
    if (reasonMessage) {
      els.pricingAlert.textContent = reasonMessage;
      els.pricingAlert.className = 'alert info';
      els.pricingAlert.classList.remove('hidden');
    } else {
      els.pricingAlert.classList.add('hidden');
    }

    try {
      const res = await fetch('/api/billing/plans');
      const data = await res.json();
      saasState.plans = data.plans || [];
      saasState.midtrans = data.midtrans || saasState.midtrans;
      renderPricingGrid();
      if (saasState.authenticated) {
        loadMyBillingHistory();
      } else {
        els.billingHistoryWrap.classList.add('hidden');
      }
    } catch {
      els.pricingAlert.textContent = 'Gagal memuat daftar paket langganan.';
      els.pricingAlert.className = 'alert';
      els.pricingAlert.classList.remove('hidden');
    }
  }

  function renderPricingGrid() {
    els.pricingGrid.innerHTML = '';
    const activeCode = saasState.user ? saasState.user.planCode : 'free';

    for (const plan of saasState.plans) {
      const card = document.createElement('div');
      const isFeatured = plan.code === 'pro_monthly';
      card.className = `plan-card ${isFeatured ? 'featured' : ''}`;

      const periodLabel =
        plan.duration_days >= 360 ? '/tahun' : plan.duration_days > 0 ? `/${plan.duration_days} hari` : '/selamanya';

      const title = document.createElement('strong');
      title.textContent = plan.name;

      const price = document.createElement('div');
      price.className = 'plan-price';
      price.innerHTML = `${plan.price_idr === 0 ? 'Gratis' : formatIdr(plan.price_idr)} <span>${periodLabel}</span>`;

      const list = document.createElement('ul');
      list.className = 'plan-features';
      for (const feat of plan.features || []) {
        const li = document.createElement('li');
        li.textContent = feat;
        list.appendChild(li);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      if (plan.price_idr === 0) {
        btn.className = 'btn btn-secondary';
        btn.disabled = true;
        btn.textContent = activeCode === 'free' ? 'Paket Saat Ini' : 'Paket Dasar';
      } else {
        btn.className = 'btn btn-primary';
        btn.textContent =
          activeCode === plan.code
            ? 'Perpanjang via Midtrans'
            : 'Berlangganan via Midtrans';
        btn.addEventListener('click', () => startCheckout(plan.code, btn));
      }

      card.append(title, price, list, btn);
      els.pricingGrid.appendChild(card);
    }
  }

  async function startCheckout(planCode, btnEl) {
    if (!saasState.authenticated) {
      closeModal('pricingModal');
      setAuthMode('register');
      openModal('authModal');
      els.authAlert.textContent = 'Daftar atau masuk terlebih dahulu untuk berlangganan paket Pro.';
      els.authAlert.className = 'alert info';
      els.authAlert.classList.remove('hidden');
      return;
    }

    const origText = btnEl.textContent;
    btnEl.disabled = true;
    btnEl.textContent = 'Menyiapkan Midtrans...';
    els.pricingAlert.classList.add('hidden');

    try {
      const res = await fetch('/api/billing/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planCode }),
      });
      const data = await res.json();
      if (!res.ok) {
        els.pricingAlert.textContent = data.error || 'Gagal memulai pembayaran.';
        els.pricingAlert.className = 'alert';
        els.pricingAlert.classList.remove('hidden');
        return;
      }

      const loaded = await loadSnapScript(data.midtrans.snapJsUrl, data.midtrans.clientKey);
      if (loaded && window.snap && data.snapToken) {
        window.snap.pay(data.snapToken, {
          onSuccess: async () => {
            await pollOrderStatus(data.orderId);
          },
          onPending: async () => {
            els.pricingAlert.textContent = `Menunggu pembayaran untuk Order ${data.orderId}. Paket aktif otomatis setelah lunas.`;
            els.pricingAlert.className = 'alert info';
            els.pricingAlert.classList.remove('hidden');
            loadMyBillingHistory();
          },
          onError: () => {
            els.pricingAlert.textContent = 'Pembayaran gagal diproses. Silakan coba lagi.';
            els.pricingAlert.className = 'alert';
            els.pricingAlert.classList.remove('hidden');
          },
        });
      } else if (data.redirectUrl) {
        window.open(data.redirectUrl, '_blank', 'noopener');
        els.pricingAlert.textContent = `Halaman pembayaran Midtrans dibuka di tab baru (Order ${data.orderId}).`;
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
      }
    } catch {
      els.pricingAlert.textContent = 'Koneksi gagal saat menghubungi server pembayaran.';
      els.pricingAlert.className = 'alert';
      els.pricingAlert.classList.remove('hidden');
    } finally {
      btnEl.disabled = false;
      btnEl.textContent = origText;
    }
  }

  async function pollOrderStatus(orderId) {
    try {
      const res = await fetch(`/api/billing/status/${encodeURIComponent(orderId)}`);
      const data = await res.json();
      if (data.status === 'paid') {
        await refreshSession();
        els.pricingAlert.textContent = 'Pembayaran berhasil! Paket Pro Anda sudah aktif.';
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
      }
    } catch {
      // Ignore
    }
  }

  async function loadMyBillingHistory() {
    try {
      const res = await fetch('/api/billing/history');
      if (!res.ok) return;
      const { transactions } = await res.json();
      if (!transactions || transactions.length === 0) {
        els.billingHistoryWrap.classList.add('hidden');
        return;
      }
      els.billingHistoryWrap.classList.remove('hidden');
      els.billingHistoryList.innerHTML = `
        <table class="data-table">
          <thead><tr><th>Order ID</th><th>Paket</th><th>Nominal</th><th>Status</th><th>Tanggal</th></tr></thead>
          <tbody>
            ${transactions
              .map(
                (t) => `<tr>
                  <td><code>${t.order_id}</code></td>
                  <td>${t.plan_code}</td>
                  <td>${formatIdr(t.amount_idr)}</td>
                  <td><span class="tag ${t.status === 'paid' ? 'tag-saved' : t.status === 'pending' ? 'tag-warn' : 'tag-error'}">${t.status}</span></td>
                  <td>${formatDate(t.created_at)}</td>
                </tr>`
              )
              .join('')}
          </tbody>
        </table>`;
    } catch {
      // Ignore
    }
  }

  // ==================== ADMIN PANEL ====================
  async function openAdminPanel() {
    openModal('adminModal');
    els.adminAlert.classList.add('hidden');
    await Promise.all([loadAdminOverview(), loadAdminUsers(), loadAdminTransactions(), loadAdminPlans()]);
  }

  async function loadAdminOverview() {
    const res = await fetch('/api/admin/overview');
    if (!res.ok) return;
    const d = await res.json();
    els.adminOverviewCards.innerHTML = `
      <div class="kpi-card"><span>Total Pengguna</span><strong>${d.totalUsers}</strong></div>
      <div class="kpi-card"><span>Pelanggan Pro Aktif</span><strong>${d.activeProUsers}</strong></div>
      <div class="kpi-card"><span>Total Pendapatan</span><strong>${formatIdr(d.totalRevenueIdr)}</strong></div>
      <div class="kpi-card"><span>Proses Hari Ini / Total</span><strong>${d.todayJobs} / ${d.totalJobs}</strong></div>
    `;
  }

  async function loadAdminUsers(query = '') {
    const res = await fetch(`/api/admin/users?q=${encodeURIComponent(query)}`);
    if (!res.ok) return;
    const { users } = await res.json();
    const table = document.createElement('table');
    table.className = 'data-table';
    table.innerHTML = `<thead><tr><th>User</th><th>Role</th><th>Paket</th><th>Berlaku s/d</th><th>Aksi Cepat</th></tr></thead>`;
    const tbody = document.createElement('tbody');

    for (const u of users) {
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td><strong>${u.name}</strong><br/><span class="muted-sm">${u.email}</span></td>
        <td><span class="tag">${u.role}</span></td>
        <td><span class="tag ${u.plan_code !== 'free' ? 'tag-saved' : ''}">${u.plan_code}</span></td>
        <td>${u.plan_expires_at ? formatDate(u.plan_expires_at) : '-'}</td>
      `;
      const actionTd = document.createElement('td');
      const btnPro30 = document.createElement('button');
      btnPro30.type = 'button';
      btnPro30.className = 'btn btn-primary btn-sm';
      btnPro30.textContent = '+Pro 30h';
      btnPro30.addEventListener('click', () => adminSetUserPlan(u.id, 'pro_monthly', 30));

      const btnFree = document.createElement('button');
      btnFree.type = 'button';
      btnFree.className = 'btn btn-ghost btn-sm';
      btnFree.textContent = 'Set Free';
      btnFree.addEventListener('click', () => adminSetUserPlan(u.id, 'free', 0));

      actionTd.append(btnPro30, ' ', btnFree);
      tr.appendChild(actionTd);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    els.adminUsersTable.innerHTML = '';
    els.adminUsersTable.appendChild(table);
  }

  async function adminSetUserPlan(userId, planCode, durationDays) {
    const res = await fetch(`/api/admin/users/${userId}/plan`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ planCode, durationDays, recordManualTransaction: planCode !== 'free' }),
    });
    if (res.ok) {
      await Promise.all([loadAdminOverview(), loadAdminUsers(els.adminUserSearch.value), loadAdminTransactions(), refreshSession()]);
    }
  }

  async function loadAdminTransactions() {
    const res = await fetch('/api/admin/transactions');
    if (!res.ok) return;
    const { transactions } = await res.json();
    els.adminTxTable.innerHTML = `
      <table class="data-table">
        <thead><tr><th>Order</th><th>User</th><th>Paket</th><th>Nominal</th><th>Metode</th><th>Status</th><th>Tanggal</th></tr></thead>
        <tbody>
          ${(transactions || [])
            .map(
              (t) => `<tr>
                <td><code>${t.order_id}</code></td>
                <td>${t.user_email || t.user_id}</td>
                <td>${t.plan_code}</td>
                <td>${formatIdr(t.amount_idr)}</td>
                <td>${t.payment_type || 'manual/snap'}</td>
                <td><span class="tag ${t.status === 'paid' ? 'tag-saved' : t.status === 'pending' ? 'tag-warn' : 'tag-error'}">${t.status}</span></td>
                <td>${formatDate(t.created_at)}</td>
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  }

  async function loadAdminPlans() {
    const res = await fetch('/api/admin/plans');
    if (!res.ok) return;
    const { plans } = await res.json();
    els.adminPlansList.innerHTML = '';

    for (const p of plans) {
      const box = document.createElement('div');
      box.className = 'admin-plan-box';
      box.innerHTML = `
        <strong>${p.name}</strong> <span class="muted-sm">(${p.code})</span>
        <div class="field-group mt-12">
          <label class="field-label">Harga (IDR)</label>
          <input type="number" class="text-input p-price" value="${p.price_idr}" />
        </div>
        <div class="grid-2 field-group">
          <div>
            <label class="field-label">Kuota/Hari</label>
            <input type="number" class="text-input p-quota" value="${p.daily_quota}" />
          </div>
          <div>
            <label class="field-label">Maks MB/File</label>
            <input type="number" class="text-input p-mb" value="${p.max_file_mb}" />
          </div>
        </div>
      `;
      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = 'Simpan Perubahan';
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        const r = await fetch(`/api/admin/plans/${encodeURIComponent(p.code)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            price_idr: Number(box.querySelector('.p-price').value),
            daily_quota: Number(box.querySelector('.p-quota').value),
            max_file_mb: Number(box.querySelector('.p-mb').value),
          }),
        });
        saveBtn.disabled = false;
        saveBtn.textContent = r.ok ? 'Tersimpan ✓' : 'Gagal';
        setTimeout(() => { saveBtn.textContent = 'Simpan Perubahan'; }, 1500);
      });
      box.appendChild(saveBtn);
      els.adminPlansList.appendChild(box);
    }
  }

  // Event bindings
  els.openAuthBtn.addEventListener('click', () => {
    setAuthMode('login');
    openModal('authModal');
  });
  els.openPricingBtn.addEventListener('click', () => openPricing());
  els.openAdminBtn.addEventListener('click', openAdminPanel);
  els.logoutBtn.addEventListener('click', async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    await refreshSession();
  });

  els.authTabs.forEach((b) => b.addEventListener('click', () => setAuthMode(b.dataset.authTab)));
  els.authForm.addEventListener('submit', handleAuthSubmit);

  els.adminTabs.forEach((b) => {
    b.addEventListener('click', () => {
      els.adminTabs.forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      const tab = b.dataset.adminTab;
      els.adminUsersPane.classList.toggle('hidden', tab !== 'users');
      els.adminTransactionsPane.classList.toggle('hidden', tab !== 'transactions');
      els.adminPlansPane.classList.toggle('hidden', tab !== 'plans');
    });
  });

  els.adminSearchBtn.addEventListener('click', () => loadAdminUsers(els.adminUserSearch.value));

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  // Expose helper for app.js & pdf-studio.js
  window.KompressSaas = {
    state: saasState,
    refreshSession,
    openPricing,
    openAuth: (mode = 'login') => {
      setAuthMode(mode);
      openModal('authModal');
    },
    handleApiUpgrade(payload) {
      if (payload && payload.upgradeRequired) {
        openPricing(payload.error || 'Upgrade ke Pro untuk melanjutkan.');
        return true;
      }
      return false;
    },
  };

  // Check if returning from Midtrans redirect URL
  const params = new URLSearchParams(window.location.search);
  const finishOrder = params.get('order_id');
  refreshSession().then(() => {
    if (finishOrder && saasState.authenticated) {
      pollOrderStatus(finishOrder);
    }
  });
})();

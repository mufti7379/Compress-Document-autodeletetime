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
    pendingPlanCode: null,
  };

  let snapScriptLoaded = false;

  const els = {
    quotaBadge: document.getElementById('quotaBadge'),
    openPricingBtn: document.getElementById('openPricingBtn'),
    pricingBtnText: document.getElementById('pricingBtnText'),
    openAdminBtn: document.getElementById('openAdminBtn'),
    openAuthBtn: document.getElementById('openAuthBtn'),
    userChip: document.getElementById('userChip'),
    userAvatar: document.getElementById('userAvatar'),
    userNameLabel: document.getElementById('userNameLabel'),
    userPlanTag: document.getElementById('userPlanTag'),
    logoutBtn: document.getElementById('logoutBtn'),

    authModal: document.getElementById('authModal'),
    authModalTitle: document.getElementById('authModalTitle'),
    authModalSubtitle: document.getElementById('authModalSubtitle'),
    authTabs: document.querySelectorAll('[data-auth-tab]'),
    authAlert: document.getElementById('authAlert'),
    authForm: document.getElementById('authForm'),
    authNameWrap: document.getElementById('authNameWrap'),
    authName: document.getElementById('authName'),
    authEmail: document.getElementById('authEmail'),
    authPassword: document.getElementById('authPassword'),
    authPasswordHint: document.getElementById('authPasswordHint'),
    authRegisterPerks: document.getElementById('authRegisterPerks'),
    togglePasswordBtn: document.getElementById('togglePasswordBtn'),
    eyeIconShow: document.getElementById('eyeIconShow'),
    eyeIconHide: document.getElementById('eyeIconHide'),
    authSubmitBtn: document.getElementById('authSubmitBtn'),
    authSwitchText: document.getElementById('authSwitchText'),
    authSwitchLink: document.getElementById('authSwitchLink'),

    pricingModal: document.getElementById('pricingModal'),
    pricingCurrentBanner: document.getElementById('pricingCurrentBanner'),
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

  function getInitials(name) {
    const parts = String(name || 'U')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function syncBodyScroll() {
    const anyOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some(
      (el) => !el.classList.contains('hidden')
    );
    document.body.style.overflow = anyOpen ? 'hidden' : '';
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (el) {
      el.classList.remove('hidden');
      syncBodyScroll();
    }
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) {
      el.classList.add('hidden');
      syncBodyScroll();
    }
  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
    syncBodyScroll();
  }

  function renderSessionBar() {
    const u = saasState.usage;
    els.quotaBadge.textContent = saasState.isPro
      ? `Pro · ${u.remaining} kuota hari ini`
      : `Kuota: ${u.remaining}/${u.dailyQuota} hari ini`;
    els.quotaBadge.className = `pill ${
      saasState.isPro ? 'pill-pro' : u.remaining === 0 ? 'pill-warning' : 'pill-muted'
    }`;

    if (saasState.authenticated && saasState.user) {
      els.openAuthBtn.classList.add('hidden');
      els.userChip.classList.remove('hidden');
      els.userAvatar.textContent = getInitials(saasState.user.name);
      els.userNameLabel.textContent = saasState.user.name;
      els.userPlanTag.textContent =
        saasState.user.role === 'admin'
          ? 'ADMIN'
          : saasState.isPro
          ? 'PRO'
          : 'GRATIS';
      els.userPlanTag.className = `tag ${saasState.isPro ? 'tag-saved' : ''}`;
      els.openAdminBtn.classList.toggle('hidden', saasState.user.role !== 'admin');
      if (els.pricingBtnText) {
        els.pricingBtnText.textContent = saasState.isPro ? 'Langganan Pro' : 'Upgrade Pro';
      }
    } else {
      els.openAuthBtn.classList.remove('hidden');
      els.userChip.classList.add('hidden');
      els.openAdminBtn.classList.add('hidden');
      if (els.pricingBtnText) {
        els.pricingBtnText.textContent = 'Upgrade Pro';
      }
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

  function resetPasswordVisibility() {
    els.authPassword.type = 'password';
    els.eyeIconShow.classList.remove('hidden');
    els.eyeIconHide.classList.add('hidden');
  }

  function setAuthMode(mode) {
    saasState.authMode = mode;
    const isReg = mode === 'register';
    els.authTabs.forEach((b) => b.classList.toggle('active', b.dataset.authTab === mode));
    els.authNameWrap.classList.toggle('hidden', !isReg);
    els.authName.required = isReg;
    els.authPassword.autocomplete = isReg ? 'new-password' : 'current-password';
    els.authPasswordHint.classList.toggle('hidden', !isReg);
    els.authRegisterPerks.classList.toggle('hidden', !isReg);
    els.authModalTitle.textContent = isReg ? 'Buat Akun Gratis' : 'Selamat Datang Kembali';
    els.authModalSubtitle.textContent = isReg
      ? 'Daftar cepat dalam 10 detik untuk kuota lebih besar & fitur Pro.'
      : 'Masuk untuk mengakses kuota harian dan langganan Pro Anda.';
    els.authSubmitBtn.textContent = isReg ? 'Daftar Sekarang' : 'Masuk';
    els.authSwitchText.textContent = isReg ? 'Sudah punya akun?' : 'Belum punya akun?';
    els.authSwitchLink.textContent = isReg ? 'Masuk di sini' : 'Daftar gratis sekarang';
    els.authAlert.classList.add('hidden');
    resetPasswordVisibility();

    setTimeout(() => {
      if (isReg) els.authName.focus();
      else els.authEmail.focus();
    }, 50);
  }

  async function handleAuthSubmit(e) {
    e.preventDefault();
    els.authAlert.classList.add('hidden');
    const origText = els.authSubmitBtn.textContent;
    els.authSubmitBtn.disabled = true;
    els.authSubmitBtn.textContent = saasState.authMode === 'register' ? 'Mendaftarkan...' : 'Memeriksa...';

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
        els.authAlert.className = 'alert';
        els.authAlert.classList.remove('hidden');
      } else {
        await refreshSession();
        els.authForm.reset();
        closeModal('authModal');
        if (saasState.pendingPlanCode) {
          const planCode = saasState.pendingPlanCode;
          saasState.pendingPlanCode = null;
          openPricing(`Akun berhasil masuk! Klik tombol pada paket pilihan Anda (${planCode}) untuk melanjutkan pembayaran.`);
        }
      }
    } catch {
      els.authAlert.textContent = 'Gagal terhubung ke server.';
      els.authAlert.className = 'alert';
      els.authAlert.classList.remove('hidden');
    } finally {
      els.authSubmitBtn.disabled = false;
      els.authSubmitBtn.textContent = origText;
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

  function renderCurrentPlanBanner() {
    if (!saasState.authenticated || !saasState.user) {
      els.pricingCurrentBanner.className = 'current-plan-banner';
      els.pricingCurrentBanner.innerHTML = `
        <div>
          <strong>Mode Tamu</strong> · Sisa kuota hari ini: <strong>${saasState.usage.remaining}/${saasState.usage.dailyQuota}</strong> proses.
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="bannerLoginBtn">Masuk / Daftar Gratis</button>
      `;
      els.pricingCurrentBanner.classList.remove('hidden');
      const btn = document.getElementById('bannerLoginBtn');
      if (btn) {
        btn.addEventListener('click', () => {
          closeModal('pricingModal');
          setAuthMode('register');
          openModal('authModal');
        });
      }
      return;
    }

    const isPro = saasState.isPro;
    const expText = saasState.user.planExpiresAt
      ? `Aktif hingga <strong>${formatDate(saasState.user.planExpiresAt)}</strong>`
      : saasState.user.role === 'admin'
      ? 'Akses penuh Administrator'
      : 'Paket dasar tanpa batas waktu';

    els.pricingCurrentBanner.className = `current-plan-banner ${isPro ? 'is-pro' : ''}`;
    els.pricingCurrentBanner.innerHTML = `
      <div>
        <strong>${saasState.user.name}</strong> (${saasState.user.email}) ·
        Paket saat ini: <span class="tag ${isPro ? 'tag-saved' : ''}">${saasState.plan ? saasState.plan.name : saasState.user.planCode}</span>
      </div>
      <div class="muted-sm">${expText} · Sisa kuota hari ini: <strong>${saasState.usage.remaining}</strong></div>
    `;
    els.pricingCurrentBanner.classList.remove('hidden');
  }

  async function openPricing(reasonMessage = '') {
    openModal('pricingModal');
    renderCurrentPlanBanner();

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

      if (!reasonMessage && !saasState.midtrans.configured) {
        els.pricingAlert.textContent =
          'Pembayaran otomatis Midtrans belum diaktifkan di server (.env). Anda tetap bisa melihat rincian paket atau menghubungi Admin untuk aktivasi manual.';
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
      }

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
    const checkSvg = `<svg class="check-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

    for (const plan of saasState.plans) {
      const card = document.createElement('div');
      const isPopular = plan.code === 'pro_monthly';
      const isYearly = plan.code === 'pro_yearly';
      card.className = `plan-card ${isPopular ? 'popular' : isYearly ? 'best-value' : ''}`;

      if (isPopular) {
        const ribbon = document.createElement('span');
        ribbon.className = 'plan-ribbon';
        ribbon.textContent = 'Paling Populer';
        card.appendChild(ribbon);
      } else if (isYearly) {
        const ribbon = document.createElement('span');
        ribbon.className = 'plan-ribbon ribbon-green';
        ribbon.textContent = 'Paling Hemat';
        card.appendChild(ribbon);
      }

      const title = document.createElement('div');
      title.className = 'plan-head-title';
      title.textContent = plan.name;

      const periodLabel =
        plan.duration_days >= 360
          ? '/ tahun'
          : plan.duration_days > 0
          ? `/ ${plan.duration_days} hari`
          : '/ selamanya';

      const priceWrap = document.createElement('div');
      priceWrap.className = 'plan-price-wrap';
      const price = document.createElement('div');
      price.className = 'plan-price';
      price.innerHTML = `${plan.price_idr === 0 ? 'Rp 0' : formatIdr(plan.price_idr)} <span>${periodLabel}</span>`;
      priceWrap.appendChild(price);

      if (isYearly && plan.price_idr > 0) {
        const perMonth = document.createElement('div');
        perMonth.className = 'plan-per-month';
        perMonth.textContent = `Setara ${formatIdr(Math.round(plan.price_idr / 12))} / bulan`;
        priceWrap.appendChild(perMonth);
      } else if (isPopular) {
        const note = document.createElement('div');
        note.className = 'muted-sm';
        note.textContent = 'Fleksibel tanpa perpanjangan paksa';
        priceWrap.appendChild(note);
      } else {
        const note = document.createElement('div');
        note.className = 'muted-sm';
        note.textContent = 'Cocok untuk kebutuhan harian ringan';
        priceWrap.appendChild(note);
      }

      const specs = document.createElement('div');
      specs.className = 'plan-specs';
      specs.innerHTML = `
        <span class="plan-spec-chip">${plan.daily_quota} proses/hari</span>
        <span class="plan-spec-chip">Maks ${plan.max_file_mb} MB</span>
        <span class="plan-spec-chip">${plan.max_batch_files} batch</span>
      `;

      const list = document.createElement('ul');
      list.className = 'plan-check-list';
      for (const feat of plan.features || []) {
        const li = document.createElement('li');
        li.innerHTML = `${checkSvg}<span></span>`;
        li.querySelector('span').textContent = feat;
        list.appendChild(li);
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      if (plan.price_idr === 0) {
        btn.className = 'btn btn-secondary plan-cta';
        btn.disabled = true;
        btn.textContent = activeCode === 'free' ? 'Paket Anda Saat Ini' : 'Paket Dasar';
      } else {
        btn.className = `btn ${isPopular ? 'btn-pro' : 'btn-primary'} plan-cta`;
        btn.textContent =
          activeCode === plan.code
            ? 'Perpanjang Paket Sekarang'
            : `Pilih ${plan.name}`;
        btn.addEventListener('click', () => startCheckout(plan.code, btn));
      }

      card.append(title, priceWrap, specs, list, btn);
      els.pricingGrid.appendChild(card);
    }
  }

  async function startCheckout(planCode, btnEl) {
    if (!saasState.authenticated) {
      saasState.pendingPlanCode = planCode;
      closeModal('pricingModal');
      setAuthMode('register');
      openModal('authModal');
      els.authAlert.textContent = 'Daftar atau masuk terlebih dahulu untuk melanjutkan pembayaran paket Pro.';
      els.authAlert.className = 'alert info';
      els.authAlert.classList.remove('hidden');
      return;
    }

    const origText = btnEl.textContent;
    btnEl.disabled = true;
    btnEl.textContent = 'Menyiapkan pembayaran...';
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
            els.pricingAlert.textContent = `Menunggu pembayaran Order ${data.orderId}. Paket Pro otomatis aktif begitu pembayaran diterima.`;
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
        els.pricingAlert.textContent = `Halaman pembayaran Midtrans dibuka di tab baru (Order ${data.orderId}). Klik "Cek Status" setelah selesai membayar.`;
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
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
        renderCurrentPlanBanner();
        renderPricingGrid();
        els.pricingAlert.textContent = 'Pembayaran berhasil dikonfirmasi! Paket Pro Anda sudah aktif.';
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
      } else {
        els.pricingAlert.textContent = `Status Order ${orderId}: ${data.status}.`;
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
      const table = document.createElement('table');
      table.className = 'data-table';
      table.innerHTML = `<thead><tr><th>Order ID</th><th>Paket</th><th>Nominal</th><th>Status</th><th>Tanggal</th><th>Aksi</th></tr></thead>`;
      const tbody = document.createElement('tbody');

      for (const t of transactions) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><code>${t.order_id}</code></td>
          <td>${t.plan_code}</td>
          <td>${formatIdr(t.amount_idr)}</td>
          <td><span class="tag ${t.status === 'paid' ? 'tag-saved' : t.status === 'pending' ? 'tag-warn' : 'tag-error'}">${t.status}</span></td>
          <td>${formatDate(t.created_at)}</td>
        `;
        const actTd = document.createElement('td');
        if (t.status === 'pending') {
          const checkBtn = document.createElement('button');
          checkBtn.type = 'button';
          checkBtn.className = 'btn btn-secondary btn-sm';
          checkBtn.textContent = 'Cek Status';
          checkBtn.addEventListener('click', () => pollOrderStatus(t.order_id));
          actTd.appendChild(checkBtn);
        } else {
          actTd.textContent = '-';
        }
        tr.appendChild(actTd);
        tbody.appendChild(tr);
      }

      table.appendChild(tbody);
      els.billingHistoryList.innerHTML = '';
      els.billingHistoryList.appendChild(table);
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
      await Promise.all([
        loadAdminOverview(),
        loadAdminUsers(els.adminUserSearch.value),
        loadAdminTransactions(),
        refreshSession(),
      ]);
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
        setTimeout(() => {
          saveBtn.textContent = 'Simpan Perubahan';
        }, 1500);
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
  els.authSwitchLink.addEventListener('click', () => {
    setAuthMode(saasState.authMode === 'login' ? 'register' : 'login');
  });
  els.togglePasswordBtn.addEventListener('click', () => {
    const isHidden = els.authPassword.type === 'password';
    els.authPassword.type = isHidden ? 'text' : 'password';
    els.eyeIconShow.classList.toggle('hidden', isHidden);
    els.eyeIconHide.classList.toggle('hidden', !isHidden);
  });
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
      if (e.target === bg) {
        bg.classList.add('hidden');
        syncBodyScroll();
      }
    });
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeAllModals();
  });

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

  const params = new URLSearchParams(window.location.search);
  const finishOrder = params.get('order_id');
  refreshSession().then(() => {
    if (finishOrder && saasState.authenticated) {
      pollOrderStatus(finishOrder);
    }
  });
})();

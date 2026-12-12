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
  };

  let snapScriptLoaded = false;
  let activePollTimer = null;

  function stopAutoPoll() {
    if (activePollTimer) {
      clearInterval(activePollTimer);
      activePollTimer = null;
    }
  }

  function startAutoPollOrder(orderId) {
    stopAutoPoll();
    let attempts = 0;
    const runCheck = async () => {
      attempts += 1;
      const status = await pollOrderStatus(orderId, true);
      if (status === 'paid' || status === 'failed' || status === 'expired' || status === 'cancelled' || attempts >= 45) {
        stopAutoPoll();
      }
    };
    runCheck();
    activePollTimer = setInterval(runCheck, 4000);
  }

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

    pricingModal: document.getElementById('pricingModal'),
    pricingCurrentBanner: document.getElementById('pricingCurrentBanner'),
    pricingAlert: document.getElementById('pricingAlert'),
    pricingGrid: document.getElementById('pricingGrid'),
    billingHistoryWrap: document.getElementById('billingHistoryWrap'),
    billingHistoryList: document.getElementById('billingHistoryList'),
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

  function goToLogin({ mode = 'login', reason = '', next = '/' } = {}) {
    const q = new URLSearchParams();
    if (mode === 'register') q.set('mode', 'register');
    if (reason) q.set('reason', reason);
    if (next && next !== '/') q.set('next', next);
    const qs = q.toString();
    window.location.href = qs ? `/login?${qs}` : '/login';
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
        <a href="/login?mode=register&next=%2F%3Fupgrade%3Dopen" class="btn btn-secondary btn-sm">Masuk / Daftar Gratis</a>
      `;
      els.pricingCurrentBanner.classList.remove('hidden');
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
      const isMultiMonth = plan.code === 'pro_quarterly' || plan.code === 'pro_yearly' || plan.duration_days >= 90;
      card.className = `plan-card ${isPopular ? 'popular' : isMultiMonth ? 'best-value' : ''}`;

      if (isPopular) {
        const ribbon = document.createElement('span');
        ribbon.className = 'plan-ribbon';
        ribbon.textContent = 'Paling Populer';
        card.appendChild(ribbon);
      } else if (isMultiMonth) {
        const ribbon = document.createElement('span');
        ribbon.className = 'plan-ribbon ribbon-green';
        ribbon.textContent = 'Paling Hemat';
        card.appendChild(ribbon);
      }

      const title = document.createElement('div');
      title.className = 'plan-head-title';
      title.textContent = plan.name;

      const months = plan.duration_days >= 30 ? Math.round(plan.duration_days / 30) : 0;
      const periodLabel =
        plan.duration_days >= 360
          ? '/ tahun'
          : months > 1
          ? `/ ${months} bulan`
          : plan.duration_days === 30
          ? '/ bulan'
          : plan.duration_days > 0
          ? `/ ${plan.duration_days} hari`
          : '/ selamanya';

      const priceWrap = document.createElement('div');
      priceWrap.className = 'plan-price-wrap';
      const price = document.createElement('div');
      price.className = 'plan-price';
      price.innerHTML = `${plan.price_idr === 0 ? 'Rp 0' : formatIdr(plan.price_idr)} <span>${periodLabel}</span>`;
      priceWrap.appendChild(price);

      if (isMultiMonth && plan.price_idr > 0 && months > 1) {
        const perMonth = document.createElement('div');
        perMonth.className = 'plan-per-month';
        perMonth.textContent = `Setara ${formatIdr(Math.round(plan.price_idr / months))} / bulan`;
        priceWrap.appendChild(perMonth);
      } else if (isPopular) {
        const note = document.createElement('div');
        note.className = 'muted-sm';
        note.textContent = 'Fleksibel 30 hari, tanpa auto-debit';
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
        <span class="plan-spec-chip">${plan.daily_quota}/hari</span>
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
      goToLogin({
        mode: 'register',
        reason: 'upgrade',
        next: `/?upgrade=${encodeURIComponent(planCode)}`,
      });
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
          onSuccess: () => {
            els.pricingAlert.textContent = `Pembayaran diterima! Mengaktifkan paket Pro secara otomatis...`;
            els.pricingAlert.className = 'alert info';
            els.pricingAlert.classList.remove('hidden');
            startAutoPollOrder(data.orderId);
          },
          onPending: () => {
            els.pricingAlert.textContent = `Menunggu pembayaran Order ${data.orderId}. Halaman ini otomatis mengecek setiap 4 detik dan langsung mengaktifkan Pro begitu lunas.`;
            els.pricingAlert.className = 'alert info';
            els.pricingAlert.classList.remove('hidden');
            loadMyBillingHistory();
            startAutoPollOrder(data.orderId);
          },
          onClose: () => {
            startAutoPollOrder(data.orderId);
          },
          onError: () => {
            els.pricingAlert.textContent = 'Pembayaran gagal diproses. Silakan coba lagi.';
            els.pricingAlert.className = 'alert';
            els.pricingAlert.classList.remove('hidden');
          },
        });
      } else if (data.redirectUrl) {
        window.open(data.redirectUrl, '_blank', 'noopener');
        els.pricingAlert.textContent = `Halaman pembayaran Midtrans dibuka di tab baru (Order ${data.orderId}). Paket Pro otomatis aktif begitu pembayaran selesai.`;
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
        startAutoPollOrder(data.orderId);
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

  async function pollOrderStatus(orderId, silentPending = false) {
    try {
      const res = await fetch(`/api/billing/status/${encodeURIComponent(orderId)}`);
      const data = await res.json();
      if (data.status === 'paid') {
        stopAutoPoll();
        await refreshSession();
        renderCurrentPlanBanner();
        renderPricingGrid();
        els.pricingAlert.textContent = 'Pembayaran berhasil dikonfirmasi! Paket Pro Anda sudah aktif secara otomatis.';
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
      } else if (!silentPending) {
        els.pricingAlert.textContent = `Status Order ${orderId}: ${data.status}.`;
        els.pricingAlert.className = 'alert info';
        els.pricingAlert.classList.remove('hidden');
        loadMyBillingHistory();
      }
      return data.status;
    } catch {
      return null;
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

  // Event bindings (defensive null guards)
  if (els.openPricingBtn) els.openPricingBtn.addEventListener('click', () => openPricing());
  if (els.logoutBtn) {
    els.logoutBtn.addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      await refreshSession();
    });
  }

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
    openAuth: (mode = 'login') => goToLogin({ mode }),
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
  const upgradeTarget = params.get('upgrade');

  refreshSession().then(() => {
    if (finishOrder && saasState.authenticated) {
      pollOrderStatus(finishOrder);
    } else if (upgradeTarget) {
      openPricing(
        saasState.authenticated
          ? 'Akun berhasil masuk! Pilih paket Pro di bawah ini untuk melanjutkan pembayaran.'
          : ''
      );
      window.history.replaceState({}, '', '/');
    }
  });
})();

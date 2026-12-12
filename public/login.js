(() => {
  const params = new URLSearchParams(window.location.search);
  const initialMode =
    window.location.pathname === '/register' || params.get('mode') === 'register'
      ? 'register'
      : 'login';

  // Only allow safe local redirect paths
  function getSafeNextUrl() {
    const next = params.get('next') || '/';
    if (next.startsWith('/') && !next.startsWith('//')) {
      return next;
    }
    return '/';
  }

  const state = {
    mode: initialMode,
    busy: false,
  };

  const els = {
    asideTitle: document.getElementById('asideTitle'),
    asideText: document.getElementById('asideText'),
    formTitle: document.getElementById('formTitle'),
    formSub: document.getElementById('formSub'),
    alert: document.getElementById('authAlert'),
    alertText: document.getElementById('alertText'),
    form: document.getElementById('authForm'),
    nameField: document.getElementById('nameField'),
    inputName: document.getElementById('inputName'),
    inputEmail: document.getElementById('inputEmail'),
    inputPassword: document.getElementById('inputPassword'),
    toggleEye: document.getElementById('toggleEye'),
    eyeShow: document.getElementById('eyeShow'),
    eyeHide: document.getElementById('eyeHide'),
    modeHintText: document.getElementById('modeHintText'),
    switchModeBtn: document.getElementById('switchModeBtn'),
    submitBtn: document.getElementById('submitBtn'),
  };

  function showAlert(message, type = 'error') {
    els.alertText.textContent = message;
    els.alert.className = `am-alert ${type === 'ok' ? 'ok' : 'error'}`;
    els.alert.classList.remove('hidden');
  }

  function clearAlert() {
    els.alert.classList.add('hidden');
    els.alertText.textContent = '';
  }

  function setMode(mode) {
    state.mode = mode;
    const isReg = mode === 'register';
    document.title = isReg ? 'Daftar Akun — Kompress Studio Pro' : 'Masuk — Kompress Studio Pro';

    els.nameField.classList.toggle('hidden', !isReg);
    els.inputName.required = isReg;
    els.inputPassword.autocomplete = isReg ? 'new-password' : 'current-password';

    if (isReg) {
      els.asideTitle.textContent = 'Mulai Gratis di Kompress Studio';
      els.asideText.textContent =
        'Buat akun untuk mendapatkan kuota harian lebih besar, riwayat transaksi, dan akses instan ke fitur Nitro PDF Pro.';
      els.formTitle.textContent = 'Daftar Akun Baru';
      els.formSub.textContent = 'Lengkapi data singkat di bawah ini untuk membuat akun Anda.';
      els.modeHintText.textContent = 'Sudah punya akun?';
      els.switchModeBtn.textContent = 'Masuk di sini';
      els.submitBtn.textContent = 'Daftar Sekarang';
      setTimeout(() => els.inputName.focus(), 40);
    } else {
      els.asideTitle.textContent = 'Kelola & Kompres Dokumen Lebih Cepat';
      els.asideText.textContent =
        'Satu akun untuk kompresi PDF & gambar, editor visual halaman, tanda tangan digital, OCR, dan konversi Office secara privat.';
      els.formTitle.textContent = 'Masuk ke Akun';
      els.formSub.textContent = 'Masukkan email dan password Anda untuk mengakses Kompress Studio Pro.';
      els.modeHintText.textContent = 'Belum punya akun?';
      els.switchModeBtn.textContent = 'Daftar Gratis';
      els.submitBtn.textContent = 'Masuk';
      setTimeout(() => els.inputEmail.focus(), 40);
    }
  }

  // If already logged in, redirect straight to next URL
  async function checkExistingSession() {
    try {
      const res = await fetch('/api/auth/me');
      if (!res.ok) return;
      const data = await res.json();
      if (data.authenticated) {
        window.location.replace(getSafeNextUrl());
      }
    } catch {
      // Ignore
    }
  }

  els.toggleEye.addEventListener('click', () => {
    const reveal = els.inputPassword.type === 'password';
    els.inputPassword.type = reveal ? 'text' : 'password';
    els.eyeShow.classList.toggle('hidden', reveal);
    els.eyeHide.classList.toggle('hidden', !reveal);
  });

  els.switchModeBtn.addEventListener('click', () => {
    clearAlert();
    setMode(state.mode === 'login' ? 'register' : 'login');
  });

  els.form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (state.busy) return;
    clearAlert();

    const name = els.inputName.value.trim();
    const email = els.inputEmail.value.trim();
    const password = els.inputPassword.value;

    if (state.mode === 'register' && name.length < 2) {
      showAlert('Nama lengkap minimal 2 karakter.');
      els.inputName.focus();
      return;
    }
    if (!email || !email.includes('@')) {
      showAlert('Masukkan alamat email yang valid.');
      els.inputEmail.focus();
      return;
    }
    if (password.length < 6) {
      showAlert('Password minimal 6 karakter.');
      els.inputPassword.focus();
      return;
    }

    state.busy = true;
    const origLabel = els.submitBtn.textContent;
    els.submitBtn.disabled = true;
    els.submitBtn.textContent = state.mode === 'register' ? 'Mendaftarkan...' : 'Memeriksa...';

    const endpoint = state.mode === 'register' ? '/api/auth/register' : '/api/auth/login';
    const payload = state.mode === 'register' ? { name, email, password } : { email, password };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        showAlert(data.error || 'Gagal memproses autentikasi.');
        state.busy = false;
        els.submitBtn.disabled = false;
        els.submitBtn.textContent = origLabel;
        return;
      }

      showAlert(
        state.mode === 'register'
          ? 'Pendaftaran berhasil! Mengalihkan ke aplikasi...'
          : 'Login berhasil! Mengalihkan ke aplikasi...',
        'ok'
      );
      setTimeout(() => {
        window.location.href = getSafeNextUrl();
      }, 350);
    } catch {
      showAlert('Tidak dapat terhubung ke server. Periksa koneksi Anda.');
      state.busy = false;
      els.submitBtn.disabled = false;
      els.submitBtn.textContent = origLabel;
    }
  });

  // Show contextual notice if redirected from Pro Upgrade
  if (params.get('reason') === 'upgrade') {
    showAlert('Silakan masuk atau daftar terlebih dahulu untuk melanjutkan langganan Pro.', 'ok');
  }

  setMode(initialMode);
  checkExistingSession();
})();

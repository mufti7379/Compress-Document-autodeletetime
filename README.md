# Kompress — Alat Kompresi Gambar & Dokumen PDF (Docker + Multi-Project VPS Ready)

Aplikasi web modern untuk mengompresi **gambar (JPG, PNG, WebP, AVIF)** dan **dokumen PDF** langsung di server VPS Anda sendiri secara privat.

## Fitur Utama

### Kompresi Gambar & PDF
- **Kompresi Gambar (`sharp` / libvips)** — Mendukung preset kualitas (*Maksimal, Seimbang, Tinggi, Kustom*), konversi format output (`JPG`, `PNG`, `WebP`, atau tetap asli), resize resolusi maksimal dengan rasio terjaga, serta penghapusan metadata EXIF.
- **Kompresi PDF (`Ghostscript`)** — Kompresi PDF mendalam berbasis Ghostscript (`/screen`, `/ebook`, `/printer` + downsampling DPI & kualitas JPEG).
- **Target Ukuran Maksimal** — Atur target seperti `< 500 KB` atau `< 1 MB`; sistem otomatis mencari kualitas & skala terbaik agar hasil berada di bawah target.

### PDF Studio Lengkap (Kompress Pro)
- **Gabung PDF (Merge)** — Gabungkan banyak dokumen PDF dengan pengatur urutan ↑ / ↓.
- **Kelola Halaman PDF** — Ekstrak rentang halaman (`1-3, 5`), pisah tiap halaman menjadi arsip ZIP, hapus halaman tertentu, dan putar halaman (90°/180°/270°).
- **Editor Visual Halaman PDF `[PRO]`** — Preview thumbnail tiap halaman, drag & drop urutan, putar 90°, dan hapus halaman langsung.
- **Tanda Tangan Digital (E-Signature) `[PRO]`** — Gambar tanda tangan di canvas, ketik nama bergaya tulisan tangan, atau upload PNG, posisikan langsung pada preview halaman PDF, lalu simpan permanen.
- **Konversi Gambar ↔ PDF** — Gabungkan banyak gambar (JPG/PNG/WebP) menjadi PDF (A4/Letter/Fit) serta ubah halaman PDF menjadi gambar JPG/PNG (`pdftoppm` / Ghostscript).
- **Watermark & Nomor Halaman** — Tambahkan watermark teks transparan/miring dan penomoran halaman otomatis.
- **PDF → Word (DOCX) `[PRO]`** — Ubah file PDF menjadi `.docx` via LibreOffice.
- **OCR Scan (Indonesia + Inggris) `[PRO]`** — Pindai PDF hasil scan menjadi **Searchable PDF** + file teks `.txt` menggunakan Tesseract OCR (`ind+eng`).
- **Kunci & Buka Password PDF `[PRO]`** — Enkripsi PDF AES-256 dengan kontrol izin cetak/salin serta buka kunci password PDF (`qpdf`).
- **Office → PDF `[PRO]`** — Konversi batch Word (`.docx`, `.doc`), Excel (`.xlsx`, `.xls`), PowerPoint (`.pptx`, `.ppt`), ODT, RTF, dan CSV ke PDF via LibreOffice headless.

### Sistem Langganan SaaS (MySQL 8.4 + Midtrans + Admin Panel)
- **Akun User & Pembatasan Kuota**: Tamu/Gratis memiliki kuota harian & batas ukuran file tertentu, sedangkan pelanggan **Pro** mendapat kuota tinggi & membuka seluruh fitur Kompress Pro.
- **Midtrans Snap & Webhook SHA-512**: Pembayaran otomatis via QRIS, Virtual Account Bank, E-Wallet (GoPay/OVO/Dana), & Kartu Kredit.
- **Admin Dashboard**: Kelola user, aktifkan/perpanjang paket Pro manual, pantau pendapatan & transaksi Midtrans, serta ubah harga/kuota paket secara langsung.

---

## Setup Database MySQL 8.4 (Menggunakan Container MySQL VPS yang Ada)

Buat database & user khusus di container MySQL 8.4 VPS Anda (misal container `bsip_data` di network `etos_internal`):

```bash
docker exec -i bsip_data mysql -u root -p <<'SQL'
CREATE DATABASE IF NOT EXISTS kompress_saas CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'kompress_user'@'%' IDENTIFIED BY 'GANTI_PASSWORD_KUAT';
GRANT ALL PRIVILEGES ON kompress_saas.* TO 'kompress_user'@'%';
FLUSH PRIVILEGES;
SQL
```

Lalu isi di `.env`:
```env
DB_DRIVER=mysql
DB_HOST=bsip_data
DB_PORT=3306
DB_USER=kompress_user
DB_PASSWORD=GANTI_PASSWORD_KUAT
DB_NAME=kompress_saas
DB_NETWORK=etos_internal
```
*(Tabel `plans`, `users`, `transactions`, `usage_logs`, paket default, serta akun admin awal dari `ADMIN_EMAIL` / `ADMIN_PASSWORD` dibuat otomatis saat container pertama kali berjalan.)*

## Setup AI Dokumen (✨ Rangkum, Review Kontrak & Ekstrak Invoice → Excel)

Fitur **AI Dokumen** mendukung **4 mode 1-klik** (Ringkasan Eksekutif, Ekstrak Invoice → CSV Excel, Review Kontrak & Risiko, dan Catatan Belajar) dengan **auto-OCR** untuk PDF scan. User Gratis/Tamu mendapat **1× coba gratis/hari** (maks 5 hal.), sementara pelanggan **Kompress Pro** mendapat analisis penuh hingga 100 halaman & batch banyak invoice sekaligus.

Pilih salah satu provider di `.env`:
- **Opsi 1 — Google Gemini API (Rekomendasi awalan, ada free tier di [aistudio.google.com](https://aistudio.google.com)):**
  ```env
  AI_PROVIDER=gemini
  GEMINI_API_KEY=AIza...
  GEMINI_MODEL=gemini-2.5-flash
  ```
- **Opsi 2 — OpenAI / OpenRouter / Groq / `9router` VPS Anda:**
  ```env
  AI_PROVIDER=openai
  OPENAI_API_KEY=sk-...
  AI_BASE_URL=https://api.openai.com/v1
  OPENAI_MODEL=gpt-4o-mini
  ```

## Setup Payment Gateway Midtrans

1. Masuk ke **Midtrans Dashboard** (Sandbox untuk tes atau Production untuk live).
2. Buka **Settings → Access Keys**, salin **Server Key** dan **Client Key** ke `.env`:
   ```env
   MIDTRANS_IS_PRODUCTION=false
   MIDTRANS_SERVER_KEY=SB-Mid-server-...
   MIDTRANS_CLIENT_KEY=SB-Mid-client-...
   ```
3. Buka **Settings → Configuration → Payment Notification URL**, isi:
   ```text
   https://compress.mufutirf.my.id/api/billing/midtrans-webhook
   ```
   Setelah pembayaran lunas (`settlement`), Midtrans akan memanggil webhook tersebut dan paket **Pro** user langsung aktif otomatis.

### Infrastruktur & Privasi
- **Batch Upload & Unduh ZIP** — Campur banyak file sekaligus, unduh per file atau satu file `.zip`.
- **Penyimpanan Privat Cloudflare R2 + Auto-Hapus TTL** — Hasil disimpan privat di bucket Cloudflare R2 (unduhan file tunggal via *presigned URL* tanpa membebani bandwidth VPS, dan otomatis dihapus setelah `CLEANUP_TTL_MINUTES`).
- **Siap Multi-Project VPS** — Port & nama container bisa diatur lewat `.env`, batas RAM/CPU terisolasi (`MEM_LIMIT=1536m`), log otomatis dirotasi.

---

## Integrasi Cloudflare R2 (Privat + Auto-Hapus TTL)

Secara default `STORAGE_DRIVER=auto` — aplikasi otomatis memakai **Cloudflare R2** segera setelah kredensial R2 di `.env` diisi, dan fallback ke penyimpanan lokal jika kosong.

### 1. Buat R2 API Token di Cloudflare
1. Buka **Cloudflare Dashboard → R2 Object Storage → Overview**.
2. Catat **Account ID** Anda dan nama **Bucket** yang ingin dipakai (biarkan bucket tetap **Privat / tidak publik**).
3. Klik **Manage R2 API Tokens → Create API Token**, beri izin **Object Read & Write** khusus untuk bucket tersebut.
4. Salin **Access Key ID** dan **Secret Access Key** ke `.env`:

```env
STORAGE_DRIVER=r2
R2_ACCOUNT_ID=isi_account_id_cloudflare_anda
R2_ACCESS_KEY_ID=isi_access_key_id
R2_SECRET_ACCESS_KEY=isi_secret_access_key
R2_BUCKET_NAME=nama-bucket-r2-anda
R2_PREFIX=kompress
R2_DOWNLOAD_MODE=presigned
CLEANUP_TTL_MINUTES=30
```

- `R2_PREFIX=kompress`: semua hasil kompresi ditempatkan di dalam folder `kompress/<jobId>/` sehingga aman bila bucket dipakai bersama project lain.
- `R2_DOWNLOAD_MODE=presigned`: unduhan file tunggal mengarahkan browser ke *presigned URL* sementara R2 (0 biaya egress Cloudflare & menghemat bandwidth VPS). Ubah ke `proxy` jika ingin semua unduhan lewat server VPS.
- **Pembersihan Otomatis**: Server menghapus objek kedaluwarsa dari R2 secara berkala setiap beberapa menit sesuai `CLEANUP_TTL_MINUTES`. Sebagai pengaman tambahan jika container pernah mati lama, Anda juga bisa menambahkan **Object Lifecycle Rule** di Cloudflare R2 untuk prefix `kompress/` (hapus otomatis setelah 1 hari).

---

## Cara Deploy di VPS (Bersama Project Docker Lain)

### 1. Siapkan `.env`

Salin template konfigurasi lalu sesuaikan:

```bash
cp .env.example .env
nano .env
```

Variabel penting untuk menghindari bentrok dengan project lain:
- `CONTAINER_NAME=kompress-app` — pastikan unik di VPS Anda.
- `HOST_PORT=8085` — pilih port kosong di VPS (default hanya bind ke `127.0.0.1` agar tidak terbuka langsung ke publik).
- `MEM_LIMIT=1024m` & `CPU_LIMIT=1.5` — membatasi pemakaian resource agar project lain tetap stabil.

---

### Skenario A — Reverse Proxy di Host VPS (Nginx / Caddy) *(Paling Umum)*

1. Jalankan container:
   ```bash
   docker compose up -d --build
   ```
2. Verifikasi container sehat:
   ```bash
   curl http://127.0.0.1:8085/api/health
   ```
3. Pasang salah satu template reverse proxy:
   - **Nginx**: salin `deploy/nginx-vhost.conf` ke `/etc/nginx/sites-available/kompress.conf`, sesuaikan domain, lalu aktifkan HTTPS dengan `certbot`.
   - **Caddy**: tambahkan blok dari `deploy/Caddyfile.example` ke `Caddyfile` Anda (HTTPS otomatis).

---

### Skenario B — Reverse Proxy di Dalam Docker (Nginx Proxy Manager / Caddy / Traefik)

Jika di VPS sudah ada container reverse proxy untuk banyak project sekaligus:

1. Buat shared Docker network (sekali saja jika belum ada):
   ```bash
   docker network create proxy_net
   ```
2. Pastikan nilai `PROXY_NETWORK` (dan `APP_DOMAIN` untuk Traefik) di `.env` sudah sesuai.
3. Jalankan dengan file override `deploy/docker-compose.proxy.yml`:
   ```bash
   docker compose -f docker-compose.yml -f deploy/docker-compose.proxy.yml up -d --build
   ```
4. Di **Nginx Proxy Manager** / **Caddy**, tambahkan proxy host mengarah ke:
   - **Forward Hostname / IP**: `kompress-app`
   - **Forward Port**: `3000`
   - Pastikan *Client Max Body Size* di proxy minimal `150M` untuk batch file besar.

---

### Skenario C — Akses Langsung via `IP-VPS:PORT` (Tanpa Domain/Reverse Proxy)

Ubah di `.env`:
```env
HOST_BIND=0.0.0.0
HOST_PORT=8085
```
Lalu jalankan:
```bash
docker compose up -d --build
```
Buka `http://IP-VPS-ANDA:8085` (pastikan firewall seperti UFW membuka port `8085` jika diperlukan).

---

## Menjalankan Lokal (Pengembangan)

```bash
npm install
npm run dev
```

Aplikasi berjalan di `http://localhost:3000`.
> **Catatan:** Untuk kompresi PDF penuh menggunakan Ghostscript, disarankan menjalankan lewat Docker (Ghostscript sudah terpasang otomatis di dalam image).

## Pengujian Otomatis

```bash
npm test
```

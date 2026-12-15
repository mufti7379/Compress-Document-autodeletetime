FROM node:22-bookworm-slim

# Install seluruh engine Kompress Pro PDF & Office Suite:
# - ghostscript       : kompresi PDF maksimal + fallback render halaman
# - poppler-utils     : pdftoppm & pdftotext (PDF -> JPG/PNG & deteksi PDF scan)
# - qpdf              : enkripsi AES-256 (Protect) & dekripsi (Unlock) PDF
# - libreoffice-nogui : konversi Office <-> PDF (DOCX/XLSX/PPTX -> PDF & PDF -> DOCX)
# - python3 + RapidOCR (PP-OCRv5/v4 ONNX) : engine OCR utama berakurasi tinggi untuk tabel & watermark (Rp 0 biaya API)
# - tesseract-ocr (+ind/eng) : fallback OCR dokumen scan
# - Font metrik-kompatibel Microsoft Office:
#     fonts-crosextra-carlito (Calibri/Aptos), fonts-crosextra-caladea (Cambria),
#     fonts-liberation + fonts-liberation2 (Arial/Times New Roman/Courier New),
#     fonts-opensymbol (bullet & simbol Word), fonts-noto-core, fonts-urw-base35, fonts-roboto
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ghostscript \
       poppler-utils \
       qpdf \
       libreoffice-nogui \
       python3 \
       python3-venv \
       libgomp1 \
       libglib2.0-0 \
       tesseract-ocr \
       tesseract-ocr-ind \
       tesseract-ocr-eng \
       fontconfig \
       fonts-liberation \
       fonts-liberation2 \
       fonts-crosextra-carlito \
       fonts-crosextra-caladea \
       fonts-opensymbol \
       fonts-noto-core \
       fonts-dejavu-core \
       fonts-urw-base35 \
       fonts-roboto \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Pasang RapidOCR (PP-OCRv5/v4 ONNX) + OpenCV Headless dalam venv terisolasi (CPU-friendly, tanpa PyTorch)
RUN python3 -m venv /opt/ocr-venv \
    && /opt/ocr-venv/bin/pip install --no-cache-dir --upgrade pip \
    && /opt/ocr-venv/bin/pip install --no-cache-dir \
       rapidocr \
       onnxruntime \
       opencv-python-headless \
       numpy

# Pasang peta substitusi font 1:1 metrik Microsoft Office agar tata letak DOCX/XLSX/PPTX tidak berantakan
COPY deploy/fonts-ms-compat.conf /etc/fonts/local.conf
RUN fc-cache -f -v

WORKDIR /app

# Install production dependencies saja agar image tetap bersih
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi \
    && npm cache clean --force

# Salin source code aplikasi & worker RapidOCR
COPY src ./src
COPY public ./public
COPY scripts ./scripts

# Siapkan folder penyimpanan sementara & hak akses milik user non-root (node)
RUN mkdir -p /app/tmp /opt/ocr-cache \
    && chown -R node:node /app /opt/ocr-venv /opt/ocr-cache

USER node

ENV NODE_ENV=production
ENV PORT=3000
ENV LANG=C.UTF-8
ENV LC_ALL=C.UTF-8
ENV RAPIDOCR_PYTHON=/opt/ocr-venv/bin/python3
ENV OMP_NUM_THREADS=2
ENV XDG_CACHE_HOME=/opt/ocr-cache

# Pre-download & verifikasi bobot model ONNX PP-OCRv5/v4 saat docker build agar 100% siap offline di runtime
RUN /opt/ocr-venv/bin/python3 /app/scripts/rapidocr_worker.py --warmup

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]

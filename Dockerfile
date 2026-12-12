FROM node:22-bookworm-slim

# Install seluruh engine Kompress Pro PDF & Office Suite:
# - ghostscript       : kompresi PDF maksimal + fallback render halaman
# - poppler-utils     : pdftoppm (PDF -> JPG/PNG & thumbnail visual editor)
# - qpdf              : enkripsi AES-256 (Protect) & dekripsi (Unlock) PDF
# - libreoffice-nogui : konversi Office <-> PDF (DOCX/XLSX/PPTX -> PDF & PDF -> DOCX)
# - tesseract-ocr (+ind/eng) : OCR dokumen scan (Bahasa Indonesia & Inggris)
# - fonts-liberation & fonts-dejavu-core : font standar agar dokumen Office rapi
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ghostscript \
       poppler-utils \
       qpdf \
       libreoffice-nogui \
       tesseract-ocr \
       tesseract-ocr-ind \
       tesseract-ocr-eng \
       fonts-liberation \
       fonts-dejavu-core \
       ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install production dependencies saja agar image tetap bersih
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev; else npm install --omit=dev; fi \
    && npm cache clean --force

# Salin source code aplikasi
COPY src ./src
COPY public ./public

# Siapkan folder penyimpanan sementara milik user non-root (node)
RUN mkdir -p /app/tmp && chown -R node:node /app

USER node

ENV NODE_ENV=production
ENV PORT=3000

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=25s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]

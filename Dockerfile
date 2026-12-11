FROM node:22-bookworm-slim

# Install seluruh engine PDF & Office suite:
# - ghostscript       : kompresi PDF maksimal + fallback render halaman
# - poppler-utils     : pdftoppm (PDF -> JPG/PNG cepat & tajam)
# - qpdf              : enkripsi AES-256 (Protect) & dekripsi (Unlock) PDF
# - libreoffice-nogui : konversi DOCX/XLSX/PPTX/ODT -> PDF tanpa bloat X11 GUI
# - fonts-liberation & fonts-dejavu-core : font standar agar dokumen Office rapi
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
       ghostscript \
       poppler-utils \
       qpdf \
       libreoffice-nogui \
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

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "src/server.js"]

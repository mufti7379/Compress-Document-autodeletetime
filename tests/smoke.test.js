const assert = require('assert');
const { Readable } = require('stream');
const sharp = require('sharp');
const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
const s3Sdk = require('@aws-sdk/client-s3');
const { createApp } = require('../src/server');
const { createStorage } = require('../src/services/storage');

async function generateTestImage(width = 1600, height = 1200) {
  const channels = 3;
  const raw = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * channels;
      raw[idx] = (x * 255) / width;
      raw[idx + 1] = (y * 255) / height;
      raw[idx + 2] = ((x + y) * 127) / (width + height) + ((x * 13 + y * 7) % 40);
    }
  }
  return sharp(raw, { raw: { width, height, channels } }).png({ compressionLevel: 1 }).toBuffer();
}

async function generateTestPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 1; i <= 3; i += 1) {
    const page = doc.addPage([595, 842]);
    page.drawText(`Dokumen Uji Kompress — Halaman ${i}`, {
      x: 50,
      y: 760,
      size: 20,
      font,
      color: rgb(0.1, 0.2, 0.5),
    });
    page.drawRectangle({
      x: 50,
      y: 600,
      width: 495,
      height: 120,
      color: rgb(0.92, 0.94, 0.98),
    });
  }
  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

function createMockR2Env() {
  const objects = new Map();

  const mockS3Client = {
    async send(command) {
      if (command instanceof s3Sdk.HeadBucketCommand) {
        return {};
      }
      if (command instanceof s3Sdk.PutObjectCommand) {
        const body = Buffer.isBuffer(command.input.Body)
          ? command.input.Body
          : Buffer.from(command.input.Body);
        objects.set(command.input.Key, {
          body,
          contentType: command.input.ContentType,
          lastModified: new Date(),
        });
        return {};
      }
      if (command instanceof s3Sdk.HeadObjectCommand) {
        if (!objects.has(command.input.Key)) {
          const err = new Error('NotFound');
          err.name = 'NotFound';
          throw err;
        }
        return {};
      }
      if (command instanceof s3Sdk.GetObjectCommand) {
        const item = objects.get(command.input.Key);
        if (!item) {
          const err = new Error('NoSuchKey');
          err.name = 'NoSuchKey';
          throw err;
        }
        return {
          Body: Readable.from([item.body]),
          ContentType: item.contentType,
        };
      }
      if (command instanceof s3Sdk.ListObjectsV2Command) {
        const prefix = command.input.Prefix || '';
        const Contents = [];
        for (const [Key, val] of objects.entries()) {
          if (Key.startsWith(prefix)) {
            Contents.push({ Key, LastModified: val.lastModified });
          }
        }
        return { Contents, IsTruncated: false };
      }
      if (command instanceof s3Sdk.DeleteObjectsCommand) {
        for (const obj of command.input.Delete.Objects || []) {
          objects.delete(obj.Key);
        }
        return {};
      }
      throw new Error(`Unsupported mock S3 command: ${command.constructor.name}`);
    },
  };

  const mockGetSignedUrl = async (_client, command, opts) => {
    const key = encodeURIComponent(command.input.Key);
    const disp = encodeURIComponent(command.input.ResponseContentDisposition || '');
    return `https://mock-account.r2.cloudflarestorage.com/${command.input.Bucket}/${key}?X-Amz-Expires=${opts.expiresIn}&disp=${disp}`;
  };

  const r2Config = {
    cleanupTtlMs: 30 * 60 * 1000,
    storageDriver: 'r2',
    r2: {
      configured: true,
      endpoint: 'https://mock-account.r2.cloudflarestorage.com',
      accessKeyId: 'test-key',
      secretAccessKey: 'test-secret',
      bucketName: 'my-r2-bucket',
      prefix: 'kompress',
      downloadMode: 'presigned',
    },
  };

  const storage = createStorage(r2Config, {
    s3Client: mockS3Client,
    sdkCommands: s3Sdk,
    getSignedUrl: mockGetSignedUrl,
  });

  return { storage, objects };
}

async function testLocalMode(imgBuf, pdfBuf) {
  const path = require('path');
  const localStorage = createStorage({
    storageDriver: 'local',
    storageDir: path.resolve(__dirname, '..', 'tmp'),
    cleanupTtlMs: 30 * 60 * 1000,
  });
  const app = createApp({ storage: localStorage });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const homeRes = await fetch(`${baseUrl}/`);
    assert.strictEqual(homeRes.status, 200, 'Homepage harus mengembalikan HTTP 200');
    const html = await homeRes.text();
    assert.ok(html.includes('Kompress'), 'HTML homepage harus memuat judul aplikasi');

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200, '/api/health harus mengembalikan HTTP 200');
    const health = await healthRes.json();
    assert.strictEqual(health.status, 'ok');
    assert.strictEqual(health.storage.driver, 'local');
    console.log('✓ [Lokal] Health & homepage OK (ghostscript:', health.ghostscript, ')');

    const form1 = new FormData();
    form1.append('files', new Blob([imgBuf], { type: 'image/png' }), 'foto-uji.png');
    form1.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'dokumen-uji.pdf');
    form1.append('preset', 'balanced');
    form1.append('imageFormat', 'webp');
    form1.append('maxWidth', '800');
    form1.append('maxHeight', '800');

    const comp1Res = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form1 });
    assert.strictEqual(comp1Res.status, 200);
    const comp1 = await comp1Res.json();

    assert.strictEqual(comp1.summary.succeeded, 2);
    const imgItem = comp1.files.find((f) => f.type === 'image');
    const pdfItem = comp1.files.find((f) => f.type === 'pdf');
    assert.ok(imgItem && imgItem.outputName.endsWith('.webp'));
    assert.ok(imgItem.dimensions.width <= 800 && imgItem.dimensions.height <= 800);
    assert.ok(imgItem.compressedSize < imgItem.originalSize);
    assert.ok(pdfItem && pdfItem.pageCount === 3);
    console.log(
      `✓ [Lokal] Batch compress OK: IMG ${imgItem.originalSize} -> ${imgItem.compressedSize} B (-${imgItem.savedPercent}%), PDF ${pdfItem.originalSize} -> ${pdfItem.compressedSize} B`
    );

    const dlImgRes = await fetch(`${baseUrl}${imgItem.downloadUrl}`);
    assert.strictEqual(dlImgRes.status, 200);
    const dlImgBytes = Buffer.from(await dlImgRes.arrayBuffer());
    assert.strictEqual(dlImgBytes.length, imgItem.compressedSize);

    const dlZipRes = await fetch(`${baseUrl}${comp1.zipDownloadUrl}`);
    assert.strictEqual(dlZipRes.status, 200);
    const zipBytes = Buffer.from(await dlZipRes.arrayBuffer());
    assert.strictEqual(zipBytes[0], 0x50);
    assert.strictEqual(zipBytes[1], 0x4b);
    console.log(`✓ [Lokal] Download tunggal & ZIP OK (${zipBytes.length} bytes)`);

    const form2 = new FormData();
    form2.append('files', new Blob([imgBuf], { type: 'image/png' }), 'target-test.png');
    form2.append('preset', 'high');
    form2.append('imageFormat', 'jpeg');
    form2.append('targetSizeKB', '30');

    const comp2Res = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form2 });
    assert.strictEqual(comp2Res.status, 200);
    const comp2 = await comp2Res.json();
    const targetImg = comp2.files[0];
    assert.strictEqual(targetImg.targetMet, true);
    assert.ok(targetImg.compressedSize <= 30 * 1024);
    console.log(`✓ [Lokal] Target size <= 30 KB OK: hasil ${(targetImg.compressedSize / 1024).toFixed(1)} KB`);

    await fetch(`${baseUrl}/api/jobs/${comp1.jobId}`, { method: 'DELETE' });
    const afterDel = await fetch(`${baseUrl}${imgItem.downloadUrl}`);
    assert.strictEqual(afterDel.status, 404);
    await fetch(`${baseUrl}/api/jobs/${comp2.jobId}`, { method: 'DELETE' });
    console.log('✓ [Lokal] Cleanup job OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function testR2Mode(imgBuf, pdfBuf) {
  const { storage, objects } = createMockR2Env();
  const app = createApp({ storage });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.strictEqual(healthRes.status, 200);
    const health = await healthRes.json();
    assert.strictEqual(health.storage.driver, 'r2');
    assert.strictEqual(health.storage.ok, true);
    assert.strictEqual(health.storage.bucket, 'my-r2-bucket');
    console.log('✓ [R2] Health & ListObjectsV2 OK');

    const form = new FormData();
    form.append('files', new Blob([imgBuf], { type: 'image/png' }), 'produk.png');
    form.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'invoice.pdf');
    form.append('preset', 'balanced');
    form.append('imageFormat', 'webp');

    const compRes = await fetch(`${baseUrl}/api/compress`, { method: 'POST', body: form });
    assert.strictEqual(compRes.status, 200);
    const comp = await compRes.json();
    assert.strictEqual(comp.storage.driver, 'r2');
    assert.strictEqual(comp.summary.succeeded, 2);

    // Ensure R2 contains ONLY compressed outputs + meta.json under kompress/<jobId>/
    const storedKeys = Array.from(objects.keys());
    assert.strictEqual(storedKeys.length, 3, 'R2 harus berisi 2 file hasil kompresi + 1 meta.json');
    assert.ok(storedKeys.every((k) => k.startsWith(`kompress/${comp.jobId}/`)));
    console.log('✓ [R2] Upload hasil kompresi ke bucket OK:', storedKeys.join(', '));

    // Presigned redirect download check
    const imgItem = comp.files.find((f) => f.type === 'image');
    const dlRes = await fetch(`${baseUrl}${imgItem.downloadUrl}`, { redirect: 'manual' });
    assert.strictEqual(dlRes.status, 302, 'Mode presigned harus mengembalikan HTTP 302 redirect');
    const loc = dlRes.headers.get('location') || '';
    assert.ok(loc.includes('r2.cloudflarestorage.com/my-r2-bucket/'), 'Redirect harus ke presigned URL R2');
    assert.ok(loc.includes('attachment'), 'Presigned URL harus menyertakan Content-Disposition attachment');
    console.log('✓ [R2] Presigned URL download redirect OK');

    // Batch ZIP streamed directly from R2
    const zipRes = await fetch(`${baseUrl}${comp.zipDownloadUrl}`);
    assert.strictEqual(zipRes.status, 200);
    const zipBuf = Buffer.from(await zipRes.arrayBuffer());
    assert.strictEqual(zipBuf[0], 0x50);
    assert.strictEqual(zipBuf[1], 0x4b);
    console.log(`✓ [R2] Stream batch ZIP dari R2 OK (${zipBuf.length} bytes)`);

    // Simulate TTL expiration & verify auto-cleanup deletes objects in R2
    const metaKey = `kompress/${comp.jobId}/meta.json`;
    const meta = JSON.parse(objects.get(metaKey).body.toString('utf8'));
    meta.expiresAt = Date.now() - 1000;
    objects.get(metaKey).body = Buffer.from(JSON.stringify(meta), 'utf8');

    await storage.cleanupExpiredJobs();
    assert.strictEqual(objects.size, 0, 'Cleanup TTL harus menghapus seluruh objek job kedaluwarsa di R2');

    const afterExpired = await fetch(`${baseUrl}${imgItem.downloadUrl}`, { redirect: 'manual' });
    assert.strictEqual(afterExpired.status, 404, 'Unduhan setelah TTL habis harus mengembalikan 404');
    console.log('✓ [R2] Auto-cleanup TTL & blokir unduhan kedaluwarsa OK');

    // === Nitro PDF Suite Tests (using R2 storage) ===
    // 1. Inspect PDF
    const fInspect = new FormData();
    fInspect.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'sample.pdf');
    const inspectRes = await fetch(`${baseUrl}/api/pdf/inspect`, { method: 'POST', body: fInspect });
    assert.strictEqual(inspectRes.status, 200);
    const inspectData = await inspectRes.json();
    assert.strictEqual(inspectData.pageCount, 3);
    assert.strictEqual(inspectData.encrypted, false);

    // 2. Merge 2 PDFs -> 6 pages
    const fMerge = new FormData();
    fMerge.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'a.pdf');
    fMerge.append('files', new Blob([pdfBuf], { type: 'application/pdf' }), 'b.pdf');
    fMerge.append('outputName', 'dokumen-gabungan');
    const mergeRes = await fetch(`${baseUrl}/api/pdf/merge`, { method: 'POST', body: fMerge });
    assert.strictEqual(mergeRes.status, 200);
    const mergeData = await mergeRes.json();
    assert.strictEqual(mergeData.files[0].pageCount, 6);
    assert.strictEqual(mergeData.files[0].outputName, 'dokumen-gabungan.pdf');

    // 3. Organize PDF: extract, split_all (+ ZIP), delete, rotate
    const fExtract = new FormData();
    fExtract.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fExtract.append('mode', 'extract');
    fExtract.append('pages', '1, 3');
    const extRes = await fetch(`${baseUrl}/api/pdf/organize`, { method: 'POST', body: fExtract });
    assert.strictEqual(extRes.status, 200);
    const extData = await extRes.json();
    assert.strictEqual(extData.files[0].pageCount, 2);

    const fSplit = new FormData();
    fSplit.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fSplit.append('mode', 'split_all');
    fSplit.append('pages', '1-2');
    const splitRes = await fetch(`${baseUrl}/api/pdf/organize`, { method: 'POST', body: fSplit });
    assert.strictEqual(splitRes.status, 200);
    const splitData = await splitRes.json();
    assert.strictEqual(splitData.files.length, 2);
    assert.ok(splitData.zipDownloadUrl);
    const splitZipRes = await fetch(`${baseUrl}${splitData.zipDownloadUrl}`);
    assert.strictEqual(splitZipRes.status, 200);

    const fDel = new FormData();
    fDel.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fDel.append('mode', 'delete');
    fDel.append('pages', '2');
    const delPgRes = await fetch(`${baseUrl}/api/pdf/organize`, { method: 'POST', body: fDel });
    assert.strictEqual(delPgRes.status, 200);
    assert.strictEqual((await delPgRes.json()).files[0].pageCount, 2);

    const fRot = new FormData();
    fRot.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'doc.pdf');
    fRot.append('mode', 'rotate');
    fRot.append('pages', '1');
    fRot.append('angle', '90');
    const rotRes = await fetch(`${baseUrl}/api/pdf/organize`, { method: 'POST', body: fRot });
    assert.strictEqual(rotRes.status, 200);
    assert.strictEqual((await rotRes.json()).files[0].pageCount, 3);

    // 4. Images to PDF (2 images -> 2-page PDF)
    const smallImg = await sharp(imgBuf).resize(400).jpeg({ quality: 80 }).toBuffer();
    const fI2P = new FormData();
    fI2P.append('files', new Blob([smallImg], { type: 'image/jpeg' }), 'foto1.jpg');
    fI2P.append('files', new Blob([smallImg], { type: 'image/jpeg' }), 'foto2.jpg');
    fI2P.append('pageSize', 'a4');
    fI2P.append('orientation', 'auto');
    const i2pRes = await fetch(`${baseUrl}/api/pdf/images-to-pdf`, { method: 'POST', body: fI2P });
    assert.strictEqual(i2pRes.status, 200);
    assert.strictEqual((await i2pRes.json()).files[0].pageCount, 2);

    // 5. Watermark & Page Numbers
    const fAnn = new FormData();
    fAnn.append('file', new Blob([pdfBuf], { type: 'application/pdf' }), 'laporan.pdf');
    fAnn.append('watermarkText', 'RAHASIA');
    fAnn.append('addPageNumbers', 'true');
    fAnn.append('pageNumberFormat', 'halaman_of_total');
    const annRes = await fetch(`${baseUrl}/api/pdf/annotate`, { method: 'POST', body: fAnn });
    assert.strictEqual(annRes.status, 200);
    const annData = await annRes.json();
    assert.strictEqual(annData.files[0].pageCount, 3);

    console.log('✓ [Nitro PDF Suite] Inspect, Merge, Extract, Split+ZIP, Delete, Rotate, Img->PDF, Watermark+PageNum OK');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

async function run() {
  const imgBuf = await generateTestImage(1600, 1200);
  const pdfBuf = await generateTestPdf();

  await testLocalMode(imgBuf, pdfBuf);
  await testR2Mode(imgBuf, pdfBuf);

  console.log('\nSEMUA PENGUJIAN (LOKAL & CLOUDFLARE R2) BERHASIL!');
}

run().catch((err) => {
  console.error('PENGUJIAN GAGAL:', err);
  process.exit(1);
});

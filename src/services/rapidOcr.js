const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { spawn, execFile } = require('child_process');
const { promisify } = require('util');

const execFileAsync = promisify(execFile);

const WORKER_SCRIPT = path.resolve(__dirname, '..', '..', 'scripts', 'rapidocr_worker.py');
const IDLE_SHUTDOWN_MS = Math.max(30000, Number(process.env.RAPIDOCR_IDLE_MS || 120000));
const PAGE_TIMEOUT_MS = Math.max(15000, Number(process.env.RAPIDOCR_TIMEOUT_MS || 60000));

let cachedCheck = null;
let workerProc = null;
let workerReadyPromise = null;
let workerEngineLabel = 'rapidocr';
let idleTimer = null;
let nextReqId = 1;
const pendingMap = new Map();
let queueTail = Promise.resolve();

function getPythonCandidates() {
  const list = [];
  if (process.env.RAPIDOCR_PYTHON) list.push(process.env.RAPIDOCR_PYTHON);
  if (process.platform !== 'win32') {
    list.push('/opt/ocr-venv/bin/python3', 'python3', 'python');
  } else {
    list.push('python', 'python3', 'py');
  }
  return list;
}

async function detectRapidOcr() {
  if (cachedCheck !== null) return cachedCheck;
  if (String(process.env.OCR_ENGINE || '').toLowerCase() === 'tesseract') {
    cachedCheck = { available: false, pythonBin: null, reason: 'disabled-by-env' };
    return cachedCheck;
  }
  if (!fs.existsSync(WORKER_SCRIPT)) {
    cachedCheck = { available: false, pythonBin: null, reason: 'worker-missing' };
    return cachedCheck;
  }

  for (const bin of getPythonCandidates()) {
    try {
      const { stdout } = await execFileAsync(bin, [WORKER_SCRIPT, '--check'], {
        timeout: 8000,
        maxBuffer: 1024 * 1024,
      });
      const parsed = JSON.parse(String(stdout || '').trim());
      if (parsed && parsed.ok) {
        cachedCheck = {
          available: true,
          pythonBin: bin,
          package: parsed.package || 'rapidocr',
        };
        return cachedCheck;
      }
    } catch {
      // Try next Python candidate
    }
  }

  cachedCheck = { available: false, pythonBin: null, reason: 'not-installed' };
  return cachedCheck;
}

function resetIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    if (pendingMap.size === 0 && workerProc) {
      shutdownWorker();
    }
  }, IDLE_SHUTDOWN_MS);
  if (idleTimer.unref) idleTimer.unref();
}

function shutdownWorker() {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const proc = workerProc;
  workerProc = null;
  workerReadyPromise = null;
  if (proc) {
    try {
      proc.stdin.write(`${JSON.stringify({ id: 0, cmd: 'quit' })}\n`);
    } catch {
      // Ignore write failure
    }
    setTimeout(() => {
      try {
        if (!proc.killed) proc.kill('SIGKILL');
      } catch {
        // Ignore kill error
      }
    }, 800).unref?.();
  }
  for (const [id, entry] of pendingMap.entries()) {
    clearTimeout(entry.timer);
    entry.reject(new Error('RapidOCR worker dihentikan sebelum selesai.'));
    pendingMap.delete(id);
  }
}

async function ensureWorker() {
  const info = await detectRapidOcr();
  if (!info.available || !info.pythonBin) {
    throw new Error('RapidOCR tidak tersedia pada environment ini.');
  }
  if (workerProc && workerReadyPromise) {
    await workerReadyPromise;
    return workerProc;
  }

  workerReadyPromise = new Promise((resolve, reject) => {
    const proc = spawn(info.pythonBin, [WORKER_SCRIPT], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        OMP_NUM_THREADS: process.env.OMP_NUM_THREADS || '2',
      },
    });
    workerProc = proc;

    let settledReady = false;
    const readyTimer = setTimeout(() => {
      if (!settledReady) {
        settledReady = true;
        shutdownWorker();
        reject(new Error('RapidOCR worker timeout saat memuat model ONNX.'));
      }
    }, 60000);

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = String(line || '').trim();
      if (!trimmed) return;
      let msg;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        return;
      }

      if (msg.ready && !settledReady) {
        settledReady = true;
        clearTimeout(readyTimer);
        workerEngineLabel = msg.engine || 'rapidocr';
        resetIdleTimer();
        resolve(proc);
        return;
      }

      if (msg.id != null && pendingMap.has(msg.id)) {
        const entry = pendingMap.get(msg.id);
        pendingMap.delete(msg.id);
        clearTimeout(entry.timer);
        resetIdleTimer();
        if (msg.ok) {
          entry.resolve(msg);
        } else {
          entry.reject(new Error(msg.error || 'RapidOCR gagal memproses halaman.'));
        }
      }
    });

    proc.stderr.on('data', (chunk) => {
      const txt = String(chunk || '').trim();
      if (txt) {
        console.warn('[RapidOCR]', txt.slice(0, 400));
      }
    });

    proc.on('exit', (code) => {
      clearTimeout(readyTimer);
      if (workerProc === proc) {
        workerProc = null;
        workerReadyPromise = null;
      }
      if (!settledReady) {
        settledReady = true;
        reject(new Error(`RapidOCR worker berhenti saat startup (exit ${code}).`));
      }
      for (const [id, entry] of pendingMap.entries()) {
        clearTimeout(entry.timer);
        entry.reject(new Error(`RapidOCR worker berhenti tak terduga (exit ${code}).`));
        pendingMap.delete(id);
      }
    });
  });

  await workerReadyPromise;
  return workerProc;
}

/**
 * Run RapidOCR (PP-OCRv5/v4 ONNX) + Table-Border Cross-Splitting on a single PNG image file.
 * Requests are queued sequentially so RAM stays bounded inside the Docker container.
 */
function runRapidOcrImage(imagePath, gridLines = null) {
  const job = () =>
    new Promise(async (resolve, reject) => {
      try {
        const proc = await ensureWorker();
        const id = nextReqId;
        nextReqId += 1;

        const timer = setTimeout(() => {
          if (pendingMap.has(id)) {
            pendingMap.delete(id);
            shutdownWorker();
            reject(new Error('RapidOCR timeout saat membaca halaman.'));
          }
        }, PAGE_TIMEOUT_MS);

        pendingMap.set(id, { resolve, reject, timer });

        const payload = {
          id,
          imagePath,
          vLines: (gridLines && Array.isArray(gridLines.vLines) ? gridLines.vLines : []).map((l) => ({
            x1: l.x1,
            y1: l.y1,
            x2: l.x2,
            y2: l.y2,
          })),
          hLines: (gridLines && Array.isArray(gridLines.hLines) ? gridLines.hLines : []).map((l) => ({
            x1: l.x1,
            y1: l.y1,
            x2: l.x2,
            y2: l.y2,
          })),
        };
        proc.stdin.write(`${JSON.stringify(payload)}\n`);
      } catch (err) {
        reject(err);
      }
    });

  const resultPromise = queueTail.then(job, job);
  queueTail = resultPromise.catch(() => {});
  return resultPromise;
}

function getActiveEngineLabel() {
  return workerEngineLabel;
}

process.on('exit', () => {
  try {
    if (workerProc && !workerProc.killed) workerProc.kill('SIGKILL');
  } catch {
    // Ignore
  }
});

module.exports = {
  detectRapidOcr,
  runRapidOcrImage,
  shutdownWorker,
  getActiveEngineLabel,
};

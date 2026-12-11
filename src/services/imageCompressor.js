const sharp = require('sharp');

const PRESET_QUALITY = {
  extreme: 45,
  balanced: 72,
  high: 88,
};

function normalizeFormat(requestedFormat, inputFormat) {
  if (requestedFormat && requestedFormat !== 'keep') {
    if (requestedFormat === 'jpg') return 'jpeg';
    if (['jpeg', 'png', 'webp'].includes(requestedFormat)) {
      return requestedFormat;
    }
  }
  if (inputFormat === 'jpg' || inputFormat === 'jpeg') return 'jpeg';
  if (inputFormat === 'png') return 'png';
  if (inputFormat === 'webp') return 'webp';
  return 'jpeg';
}

function formatToExtension(format) {
  if (format === 'jpeg') return '.jpg';
  if (format === 'png') return '.png';
  if (format === 'webp') return '.webp';
  return '.jpg';
}

function formatToMime(format) {
  if (format === 'jpeg') return 'image/jpeg';
  if (format === 'png') return 'image/png';
  if (format === 'webp') return 'image/webp';
  return 'application/octet-stream';
}

async function encodeImage(inputBuffer, { format, quality, width, height, stripMetadata }) {
  let pipeline = sharp(inputBuffer, { failOn: 'none' }).rotate();

  if (width || height) {
    pipeline = pipeline.resize({
      width: width || undefined,
      height: height || undefined,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }

  if (!stripMetadata) {
    pipeline = pipeline.keepMetadata();
  }

  const clampedQuality = Math.max(10, Math.min(100, Math.round(quality)));

  if (format === 'jpeg') {
    pipeline = pipeline.jpeg({
      quality: clampedQuality,
      mozjpeg: true,
      progressive: true,
    });
  } else if (format === 'webp') {
    pipeline = pipeline.webp({
      quality: clampedQuality,
      effort: 5,
    });
  } else if (format === 'png') {
    pipeline = pipeline.png({
      compressionLevel: 9,
      palette: clampedQuality < 95,
      quality: clampedQuality,
      effort: 8,
    });
  }

  const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
  return { buffer: data, info };
}

async function compressImage(inputBuffer, options = {}) {
  const meta = await sharp(inputBuffer, { failOn: 'none' }).metadata();
  const originalWidth = meta.width || null;
  const originalHeight = meta.height || null;

  const targetFormat = normalizeFormat(options.imageFormat || 'keep', meta.format);
  const stripMetadata = options.stripMetadata !== false;
  const maxWidth = options.maxWidth ? Number(options.maxWidth) : null;
  const maxHeight = options.maxHeight ? Number(options.maxHeight) : null;
  const targetSizeBytes = options.targetSizeKB ? Math.round(Number(options.targetSizeKB) * 1024) : null;

  let baseQuality = PRESET_QUALITY[options.preset] || 75;
  if (options.preset === 'custom' && options.quality) {
    baseQuality = Number(options.quality);
  } else if (options.quality && !options.preset) {
    baseQuality = Number(options.quality);
  }
  baseQuality = Math.max(10, Math.min(100, Math.round(baseQuality)));

  const formatChanged =
    options.imageFormat &&
    options.imageFormat !== 'keep' &&
    normalizeFormat(options.imageFormat, meta.format) !== normalizeFormat('keep', meta.format);
  const resizeRequested = Boolean(maxWidth || maxHeight);

  let result = await encodeImage(inputBuffer, {
    format: targetFormat,
    quality: baseQuality,
    width: maxWidth,
    height: maxHeight,
    stripMetadata,
  });

  let usedQuality = baseQuality;
  let targetMet = targetSizeBytes ? result.buffer.length <= targetSizeBytes : null;

  if (targetSizeBytes && result.buffer.length > targetSizeBytes) {
    // Phase 1: Binary search quality between 15 and baseQuality
    let low = 15;
    let high = Math.max(16, baseQuality - 1);
    let bestUnderTarget = null;
    let smallestAttempt = { ...result, quality: usedQuality };

    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const attempt = await encodeImage(inputBuffer, {
        format: targetFormat,
        quality: mid,
        width: maxWidth,
        height: maxHeight,
        stripMetadata,
      });

      if (attempt.buffer.length < smallestAttempt.buffer.length) {
        smallestAttempt = { ...attempt, quality: mid };
      }

      if (attempt.buffer.length <= targetSizeBytes) {
        bestUnderTarget = { ...attempt, quality: mid };
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    if (bestUnderTarget) {
      result = bestUnderTarget;
      usedQuality = bestUnderTarget.quality;
      targetMet = true;
    } else {
      result = smallestAttempt;
      usedQuality = smallestAttempt.quality;

      // Phase 2: Progressively downscale dimensions if quality alone wasn't enough
      const startW = result.info.width || originalWidth || 1600;
      const startH = result.info.height || originalHeight || 1600;
      const scales = [0.85, 0.72, 0.6, 0.48, 0.36, 0.25];

      for (const scale of scales) {
        const scaledW = Math.max(240, Math.round(startW * scale));
        const scaledH = Math.max(240, Math.round(startH * scale));
        const attempt = await encodeImage(inputBuffer, {
          format: targetFormat,
          quality: Math.min(usedQuality, 35),
          width: scaledW,
          height: scaledH,
          stripMetadata,
        });

        if (attempt.buffer.length < result.buffer.length) {
          result = attempt;
          usedQuality = Math.min(usedQuality, 35);
        }

        if (attempt.buffer.length <= targetSizeBytes) {
          targetMet = true;
          break;
        }
      }
    }
  }

  // Avoid increasing file size if no format change and no resize were requested
  let keptOriginal = false;
  if (!formatChanged && !resizeRequested && result.buffer.length >= inputBuffer.length) {
    keptOriginal = true;
    result = {
      buffer: inputBuffer,
      info: {
        width: originalWidth,
        height: originalHeight,
        format: targetFormat,
      },
    };
    if (targetSizeBytes) {
      targetMet = inputBuffer.length <= targetSizeBytes;
    }
  }

  return {
    buffer: result.buffer,
    format: targetFormat,
    extension: formatToExtension(targetFormat),
    mimeType: formatToMime(targetFormat),
    width: result.info.width || originalWidth,
    height: result.info.height || originalHeight,
    originalWidth,
    originalHeight,
    qualityUsed: usedQuality,
    targetMet,
    keptOriginal,
    engine: 'sharp',
  };
}

module.exports = {
  compressImage,
};

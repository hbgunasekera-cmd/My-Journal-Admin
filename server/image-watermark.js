import sharp from 'sharp';
import { WATERMARK_WORDMARK_PNG } from './image-watermark-wordmark.js';

const MAX_IMAGE_PIXELS = 64_000_000;

export async function addMyJournalWatermark(imageBuffer, { resize = null, quality = 88 } = {}) {
  let pipeline = sharp(imageBuffer, {
    failOn: 'none',
    limitInputPixels: MAX_IMAGE_PIXELS
  }).rotate();

  if (resize && Number.isInteger(resize.width) && Number.isInteger(resize.height)) {
    pipeline = pipeline.resize({
      width: resize.width,
      height: resize.height,
      fit: resize.fit === 'cover' ? 'cover' : 'inside',
      withoutEnlargement: resize.fit !== 'cover'
    });
  } else {
    // Match the client gallery's bounded output size and preserve its aspect ratio.
    pipeline = pipeline.resize({
      width: 1800,
      height: 1800,
      fit: 'inside',
      withoutEnlargement: true
    });
  }

  const { data: resizedImage, info } = await pipeline
    .jpeg({ quality: 90 })
    .toBuffer({ resolveWithObject: true });

  const { width, height } = info;
  if (!Number.isInteger(width) || !Number.isInteger(height)) {
    throw new Error('Could not read the image dimensions for watermarking.');
  }

  // Reuse the exact transparent wordmark asset from the client app. Sizing is
  // based on image height for landscape shots so it stays equally legible in
  // portrait and landscape galleries.
  const watermarkWidth = Math.max(1, Math.round(
    width > height
      ? height * (9 / 16) * 0.2
      : width * 0.2
  ));
  const { data: watermark, info: watermarkInfo } = await sharp(WATERMARK_WORDMARK_PNG)
    .resize({ width: watermarkWidth })
    .png()
    .toBuffer({ resolveWithObject: true });

  const left = Math.max(0, width - watermarkInfo.width - Math.round(width * 0.02));
  const top = Math.max(0, height - watermarkInfo.height - Math.round(height * 0.025));

  return sharp(resizedImage)
    .composite([{ input: watermark, left, top, blend: 'over' }])
    .jpeg({ quality, mozjpeg: true })
    .toBuffer();
}

export function buildWatermarkedCoverProxyUrl(sourceUrl) {
  if (typeof sourceUrl !== 'string' || !sourceUrl.trim()) return null;
  const configuredOrigin = process.env.PUBLIC_ADMIN_APP_URL
    || (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : 'https://my-journal-admin.vercel.app');
  let proxyUrl;
  try {
    proxyUrl = new URL('/api/cover-image-proxy', configuredOrigin);
  } catch {
    return null;
  }
  proxyUrl.searchParams.set('url', sourceUrl.trim());
  proxyUrl.searchParams.set('watermark', '1');
  return proxyUrl.href;
}

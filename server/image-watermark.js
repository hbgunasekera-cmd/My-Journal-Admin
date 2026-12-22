import sharp from 'sharp';

const WATERMARK_LABEL = 'MY JOURNAL';

const makeWatermarkSvg = (width, height) => {
  const fontSize = Math.max(10, Math.min(44, Math.round(width * 0.02)));
  const marginRight = Math.max(12, Math.round(width * 0.035));
  const marginBottom = Math.max(10, Math.round(height * 0.025));
  const letterSpacing = Math.max(1, Math.round(fontSize * 0.2));
  const strokeWidth = Math.max(1, Math.round(fontSize * 0.055));

  return Buffer.from(`<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <text x="${width - marginRight}" y="${height - marginBottom}" text-anchor="end" dominant-baseline="alphabetic"
      font-family="Arial, Helvetica, sans-serif" font-size="${fontSize}" font-weight="300" letter-spacing="${letterSpacing}"
      fill="#ffffff" stroke="#07111c" stroke-opacity="0.48" stroke-width="${strokeWidth}" stroke-linejoin="round" paint-order="stroke fill">${WATERMARK_LABEL}</text>
  </svg>`);
};

export async function addMyJournalWatermark(imageBuffer, { resize = null, quality = 90 } = {}) {
  let pipeline = sharp(imageBuffer).rotate();
  if (resize && Number.isInteger(resize.width) && Number.isInteger(resize.height)) {
    pipeline = pipeline.resize({
      width: resize.width,
      height: resize.height,
      fit: resize.fit === 'cover' ? 'cover' : 'contain',
      background: '#fff'
    });
  }

  const normalizedImage = await pipeline.toBuffer();
  const metadata = await sharp(normalizedImage).metadata();
  if (!Number.isInteger(metadata.width) || !Number.isInteger(metadata.height)) {
    throw new Error('Could not read the image dimensions for watermarking.');
  }

  return sharp(normalizedImage)
    .composite([{ input: makeWatermarkSvg(metadata.width, metadata.height), top: 0, left: 0 }])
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

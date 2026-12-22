import sharp from 'sharp';

const WATERMARK_LABEL = 'MY JOURNAL';

const WATERMARK_GLYPHS = {
  M: 'M0.05 0.96V0.04L0.35 0.62L0.65 0.04V0.96',
  Y: 'M0.05 0.04L0.35 0.5L0.65 0.04M0.35 0.5V0.96',
  J: 'M0.65 0.04V0.68C0.65 1.02 0.05 1.02 0.05 0.68',
  O: 'M0.35 0.04C0.12 0.04 0.05 0.2 0.05 0.5C0.05 0.8 0.12 0.96 0.35 0.96C0.58 0.96 0.65 0.8 0.65 0.5C0.65 0.2 0.58 0.04 0.35 0.04Z',
  U: 'M0.05 0.04V0.7C0.05 1.02 0.65 1.02 0.65 0.7V0.04',
  R: 'M0.05 0.96V0.04H0.36C0.78 0.04 0.78 0.52 0.36 0.52H0.05M0.35 0.52L0.68 0.96',
  N: 'M0.05 0.96V0.04L0.65 0.96V0.04',
  A: 'M0.05 0.96L0.35 0.04L0.65 0.96M0.16 0.64H0.54',
  L: 'M0.05 0.04V0.96H0.65'
};

const makeWatermarkSvg = (width, height) => {
  const glyphHeight = Math.min(44, width * 0.025);
  const glyphWidth = glyphHeight * 0.7;
  const letterSpacing = glyphHeight * 0.28;
  const spaceWidth = glyphHeight * 0.75;
  const strokeWidth = Math.max(1.1, glyphHeight * 0.1);
  let labelWidth = 0;
  const glyphs = [];

  for (const character of WATERMARK_LABEL) {
    if (character === ' ') {
      labelWidth += spaceWidth;
      continue;
    }
    glyphs.push(`<path d="${WATERMARK_GLYPHS[character]}" transform="translate(${labelWidth} 0) scale(${glyphHeight})"/>`);
    labelWidth += glyphWidth + letterSpacing;
  }

  labelWidth = Math.max(0, labelWidth - letterSpacing);
  const marginRight = Math.max(4, Math.round(width * 0.035));
  const marginBottom = Math.max(4, Math.round(height * 0.025));
  const left = Math.max(0, width - marginRight - labelWidth);
  const top = Math.max(0, height - marginBottom - glyphHeight);
  const shadowStrokeWidth = (strokeWidth + 2) / glyphHeight;
  const foregroundStrokeWidth = strokeWidth / glyphHeight;

  return Buffer.from(`<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <g transform="translate(${left} ${top})" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <g stroke="#07111c" stroke-opacity="0.82" stroke-width="${shadowStrokeWidth}">${glyphs.join('')}</g>
      <g stroke="#ffffff" stroke-width="${foregroundStrokeWidth}">${glyphs.join('')}</g>
    </g>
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

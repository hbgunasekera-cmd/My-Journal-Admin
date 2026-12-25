import { fetchTrustedImage, validateImageUrl } from '../server/api-security.js';
import { withApiErrorLogging, writeAdminErrorLog } from '../server/error-logger.js';
import { addMyJournalWatermark } from '../server/image-watermark.js';
import sharp from 'sharp';

const getGoogleImageAlternateUrl = (value) => {
  const url = new URL(value);
  if (/^lh\d+\.googleusercontent\.com$/i.test(url.hostname)) {
    url.hostname = 'photos.fife.usercontent.google.com';
    return url.toString();
  }
  if (url.hostname.toLowerCase() === 'photos.fife.usercontent.google.com') {
    url.hostname = 'lh3.googleusercontent.com';
    return url.toString();
  }
  return null;
};

const getQueryString = (value) => (
  typeof value === 'string'
    ? value
    : Array.isArray(value) && typeof value[0] === 'string'
      ? value[0]
      : ''
);

const normalizeMyJournalGalleryImageUrl = (value, requestQuery) => {
  try {
    const url = new URL(value);
    if (!['www.myjournalview.com', 'myjournalview.com'].includes(url.hostname.toLowerCase())) return value;

    const pageMatch = url.pathname.match(/^\/gallery\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/i);
    if (pageMatch) {
      const imageUrl = new URL('/api/gallery-photo', url.origin);
      imageUrl.searchParams.set('slug', pageMatch[1]);
      imageUrl.searchParams.set('filename', 'photo-00.jpg');
      imageUrl.searchParams.set('cover', 'column');
      imageUrl.searchParams.set('render', 'image');
      return imageUrl.toString();
    }
    if (!/^\/api\/gallery-photo\/?$/i.test(url.pathname)) return value;

    // Older share links left inner gallery parameters beside the outer `url`
    // parameter. Restore only the known gallery fields, then validate the
    // final URL normally. A bare gallery-photo request means the cover image.
    for (const key of ['slug', 'filename', 'cover', 'render', 'v']) {
      if (url.searchParams.has(key)) continue;
      const forwardedValue = getQueryString(requestQuery?.[key]);
      if (forwardedValue) url.searchParams.set(key, forwardedValue);
    }
    if (!url.searchParams.has('filename') && url.searchParams.has('slug')) {
      url.searchParams.set('filename', 'photo-00.jpg');
    }
    if (!url.searchParams.has('cover') && url.searchParams.has('slug')) {
      url.searchParams.set('cover', 'column');
    }
    if (!url.searchParams.has('render') && url.searchParams.has('slug')) {
      url.searchParams.set('render', 'image');
    }
    return url.toString();
  } catch {
    return value;
  }
};

const getSafeImageErrorSummary = (error) => {
  const status = Number(error?.status);
  if (Number.isInteger(status) && status > 0) return `HTTP ${status}`;
  if (error?.name === 'AbortError') return 'request timed out';
  const message = String(error?.message || '');
  const safeMessages = [
    'Image host is not allowed.',
    'Image redirect could not be followed safely.',
    'Image URL is invalid.',
    'The requested resource is not an image.',
    'Image exceeds the 10 MB limit.',
    'Image exceeds the 24 MB limit.',
    'Image response had no body.',
    'Image redirect limit exceeded.'
  ];
  return safeMessages.includes(message) ? message : 'network or image fetch failed';
};

const fetchGooglePhotoImage = async (imageUrl, browserHeaders, options) => {
  try {
    return await fetchTrustedImage(imageUrl, browserHeaders, options);
  } catch (primaryError) {
    const alternateUrl = getGoogleImageAlternateUrl(imageUrl);
    const primaryStatus = Number(primaryError?.status);
    const canTryAlternate = alternateUrl
      && ![403, 429, 502, 503, 504, 509].includes(primaryStatus)
      && (primaryStatus === 404
        || primaryStatus === 410
        || primaryError?.name === 'TypeError'
        || /redirect could not be followed safely|not an image|no body|host is not allowed/i
          .test(String(primaryError?.message || '')));
    if (!canTryAlternate) throw primaryError;

    try {
      return await fetchTrustedImage(alternateUrl, browserHeaders, options);
    } catch (alternateError) {
      const combinedError = new Error(
        `Google Photos image fetch failed on both approved endpoints (${getSafeImageErrorSummary(primaryError)}; alternate endpoint: ${getSafeImageErrorSummary(alternateError)}).`
      );
      combinedError.status = Number(alternateError?.status) || primaryStatus || undefined;
      combinedError.primaryStatus = primaryStatus || null;
      combinedError.alternateStatus = Number(alternateError?.status) || null;
      throw combinedError;
    }
  }
};

async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const rawUrl = normalizeMyJournalGalleryImageUrl(
    typeof req.query?.url === 'string' ? req.query.url : '',
    req.query
  );
  if (!rawUrl) return res.status(400).json({ error: 'Missing image URL.' });

  try {
    const parsedUrl = validateImageUrl(rawUrl);
    const isOriginalDownload = req.query?.original === '1';
    // Normal proxy requests keep Google Photos' supplied size suffix. The
    // explicit original=1 download path requests =s0 for Unsplash exports.
    if (parsedUrl.hostname === 'googleusercontent.com'
      || parsedUrl.hostname.endsWith('.googleusercontent.com')
      || parsedUrl.hostname === 'photos.fife.usercontent.google.com') {
      const sizeSuffix = parsedUrl.pathname.match(/=([^/]+)$/)?.[1] || '';
      if (isOriginalDownload) {
        parsedUrl.pathname = sizeSuffix
          ? `${parsedUrl.pathname.slice(0, -sizeSuffix.length)}s0`
          : `${parsedUrl.pathname}=s0`;
      } else if (!sizeSuffix) parsedUrl.pathname = `${parsedUrl.pathname}=w1920`;
      else if (/^s0$/i.test(sizeSuffix)) parsedUrl.pathname = `${parsedUrl.pathname.slice(0, -sizeSuffix.length)}w1920`;
    }
    const { buffer, contentType } = await fetchGooglePhotoImage(parsedUrl.toString(), {
      userAgent: req.headers['user-agent'],
      acceptLanguage: req.headers['accept-language'],
      referer: req.headers.referer
    }, { maxBytes: isOriginalDownload ? 24 * 1024 * 1024 : undefined });
    const shouldConvertToJpeg = !isOriginalDownload && req.query?.format === 'jpeg';
    const requestedWidth = Number.parseInt(req.query?.width, 10);
    const requestedHeight = Number.parseInt(req.query?.height, 10);
    const width = Number.isInteger(requestedWidth) && requestedWidth >= 128 && requestedWidth <= 5000
      ? requestedWidth
      : 1080;
    const height = Number.isInteger(requestedHeight) && requestedHeight >= 128 && requestedHeight <= 5000
      ? requestedHeight
      : 1080;
    const fit = ['cover', 'inside'].includes(req.query?.fit) ? req.query.fit : 'contain';
    const shouldWatermark = !isOriginalDownload && req.query?.watermark === '1';
    const outputBuffer = shouldWatermark
      ? await addMyJournalWatermark(buffer, {
        resize: shouldConvertToJpeg ? { width, height, fit } : null,
        quality: 88
      })
      : shouldConvertToJpeg
      ? await sharp(buffer)
        .rotate()
        .resize({
          width,
          height,
          fit,
          withoutEnlargement: fit === 'inside',
          background: '#fff'
        })
        .flatten({ background: '#fff' })
        .jpeg({ quality: 88 })
        .toBuffer()
      : buffer;

    res.setHeader('Content-Type', shouldConvertToJpeg || shouldWatermark ? 'image/jpeg' : contentType);
    res.setHeader('Content-Length', outputBuffer.length);
    if (shouldConvertToJpeg || shouldWatermark) res.setHeader('Content-Disposition', 'inline; filename="cover.jpg"');
    if (isOriginalDownload) {
      const metadata = await sharp(outputBuffer, { failOn: 'none' }).metadata();
      const rotatesDimensions = [5, 6, 7, 8].includes(metadata.orientation);
      const imageWidth = rotatesDimensions ? metadata.height : metadata.width;
      const imageHeight = rotatesDimensions ? metadata.width : metadata.height;
      const extensionByType = {
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp',
        'image/avif': 'avif',
        'image/gif': 'gif'
      };
      const extension = extensionByType[contentType] || 'img';
      res.setHeader('Content-Disposition', `inline; filename="cover-original.${extension}"`);
      if (Number.isInteger(imageWidth) && imageWidth > 0) res.setHeader('X-Image-Width', String(imageWidth));
      if (Number.isInteger(imageHeight) && imageHeight > 0) res.setHeader('X-Image-Height', String(imageHeight));
      if (Number.isInteger(imageWidth) && Number.isInteger(imageHeight)) {
        res.setHeader('X-Image-Megapixels', ((imageWidth * imageHeight) / 1_000_000).toFixed(2));
      }
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', isOriginalDownload ? 'no-store' : 'public, max-age=86400, immutable');
    if (req.method === 'HEAD') return res.status(200).end();
    return res.status(200).send(outputBuffer);
  } catch (error) {
    const upstreamStatus = Number(error?.status);
    const status = error.name === 'AbortError'
      ? 504
      : [403, 429, 503, 509].includes(upstreamStatus)
        ? upstreamStatus
        : error?.name === 'TypeError' || upstreamStatus >= 500
          ? 502
          : 400;
    const locationId = typeof req.query?.location_id === 'string'
      && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.query.location_id)
      ? req.query.location_id
      : null;
    const photoNumber = Number.parseInt(req.query?.photo_number, 10);
    const isAlbumSyncRequest = req.query?.task === 'google-photos-backup' && locationId;
    const backendLogged = await writeAdminErrorLog(error, {
      errorType: isAlbumSyncRequest ? 'Google Photos backend transfer' : 'Cover image proxy',
      source: '/api/cover-image-proxy',
      userAgent: req.headers['user-agent'],
      context: {
        task: isAlbumSyncRequest ? 'google-photos-backup' : 'cover-image-proxy',
        action: 'fetch-source-image',
        location_id: locationId,
        photo_number: Number.isInteger(photoNumber) ? photoNumber : null,
        photo_kind: ['gallery', 'cover'].includes(req.query?.photo_kind) ? req.query.photo_kind : null,
        source_host: (() => {
          try { return new URL(rawUrl).hostname; } catch { return null; }
        })(),
        source_path: (() => {
          try { return new URL(rawUrl).pathname; } catch { return null; }
        })(),
        source_query_keys: (() => {
          try { return [...new URL(rawUrl).searchParams.keys()].sort(); } catch { return []; }
        })(),
        upstream_status: upstreamStatus || null,
        primary_status: Number(error?.primaryStatus) || null,
        alternate_status: Number(error?.alternateStatus) || null,
        response_status: status
      }
    });
    // withApiErrorLogging wraps this route too; avoid a second generic record
    // after the detailed proxy record has been written above.
    req.adminErrorLogged = backendLogged;
    return res.status(status).json({
      error: [403, 429, 502, 503, 504, 509].includes(status)
        ? 'The image host is temporarily limiting requests. Pause the transfer and try again later.'
        : error.message || 'Unable to fetch this image from an approved image host.',
      backend_logged: backendLogged
    });
  }
}

export default withApiErrorLogging(handler);

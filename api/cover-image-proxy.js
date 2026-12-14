import { fetchTrustedImage, validateImageUrl } from '../server/api-security.js';
import { withApiErrorLogging, writeAdminErrorLog } from '../server/error-logger.js';
import sharp from 'sharp';

async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const rawUrl = typeof req.query?.url === 'string' ? req.query.url : '';
  if (!rawUrl) return res.status(400).json({ error: 'Missing image URL.' });

  try {
    const parsedUrl = validateImageUrl(rawUrl);
    if (/^lh\d+\.googleusercontent\.com$/i.test(parsedUrl.hostname)) {
      parsedUrl.pathname = `${parsedUrl.pathname.replace(/=[^/]*$/, '')}=s0`;
    }

    const { buffer, contentType } = await fetchTrustedImage(parsedUrl.toString(), {
      userAgent: req.headers['user-agent'],
      acceptLanguage: req.headers['accept-language'],
      referer: req.headers.referer
    });
    const shouldConvertToJpeg = req.query?.format === 'jpeg';
    const requestedWidth = Number.parseInt(req.query?.width, 10);
    const requestedHeight = Number.parseInt(req.query?.height, 10);
    const width = Number.isInteger(requestedWidth) && requestedWidth >= 128 && requestedWidth <= 1600
      ? requestedWidth
      : 1080;
    const height = Number.isInteger(requestedHeight) && requestedHeight >= 128 && requestedHeight <= 1600
      ? requestedHeight
      : 1080;
    const fit = req.query?.fit === 'cover' ? 'cover' : 'contain';
    const outputBuffer = shouldConvertToJpeg
      ? await sharp(buffer)
        .rotate()
        .resize({
          width,
          height,
          fit,
          background: '#fff'
        })
        .flatten({ background: '#fff' })
        .jpeg({ quality: 88 })
        .toBuffer()
      : buffer;

    res.setHeader('Content-Type', shouldConvertToJpeg ? 'image/jpeg' : contentType);
    res.setHeader('Content-Length', outputBuffer.length);
    if (shouldConvertToJpeg) res.setHeader('Content-Disposition', 'inline; filename="cover.jpg"');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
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
        upstream_status: upstreamStatus || null,
        response_status: status
      }
    });
    // withApiErrorLogging wraps this route too; avoid a second generic record
    // after the detailed proxy record has been written above.
    req.adminErrorLogged = backendLogged;
    return res.status(status).json({
      error: [403, 429, 502, 503, 504, 509].includes(status)
        ? 'The image host is temporarily limiting requests. Pause the transfer and try again later.'
        : 'Unable to fetch this image from an approved image host.',
      backend_logged: backendLogged
    });
  }
}

export default withApiErrorLogging(handler);

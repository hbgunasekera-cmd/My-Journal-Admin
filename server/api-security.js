const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_HOST_SUFFIXES = [
  '.googleusercontent.com',
  '.supabase.co',
  '.unsplash.com',
  '.pexels.com'
];
const IMAGE_HOSTS = new Set([
  'googleusercontent.com',
  'photos.fife.usercontent.google.com',
  'i.ytimg.com',
  'pbs.twimg.com',
  'cdn.bsky.app',
  'files.mastodon.social'
]);

export function isTrustedMutation(req) {
  const cronSecret = process.env.CRON_SECRET;
  const authorization = req.headers.authorization || req.headers.Authorization;
  if (cronSecret && authorization === `Bearer ${cronSecret}`) return true;

  const origin = req.headers.origin;
  if (!origin) return false;

  let parsedOrigin;
  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const trustedOrigins = new Set([
    'https://my-journal-admin.vercel.app',
    'https://my-journal-editor.vercel.app'
  ]);
  if (process.env.PUBLIC_APP_URL) {
    try {
      trustedOrigins.add(new URL(process.env.PUBLIC_APP_URL).origin);
    } catch {
      // Ignore malformed optional configuration.
    }
  }
  if (process.env.VERCEL_URL) {
    trustedOrigins.add(`https://${process.env.VERCEL_URL}`);
  }
  if (trustedOrigins.has(parsedOrigin.origin)) return true;

  const { hostname, port, protocol } = parsedOrigin;
  const localProtocol = protocol === 'http:' || protocol === 'https:';
  if (!localProtocol) return false;
  if (['localhost', '127.0.0.1', '[::1]'].includes(hostname) && ['5173', '3000', '4173'].includes(port)) {
    return true;
  }

  const octets = hostname.split('.').map(Number);
  const validIpv4 = octets.length === 4 && octets.every((octet) => Number.isInteger(octet) && octet >= 0 && octet <= 255);
  const privateIpv4 = validIpv4 && (
    octets[0] === 10 ||
    (octets[0] === 192 && octets[1] === 168) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31)
  );
  return Boolean(privateIpv4 && port === '5173');
}

export function requireTrustedMutation(req, res) {
  if (isTrustedMutation(req)) return true;
  res.setHeader('Cache-Control', 'no-store');
  res.status(403).json({ error: 'Request origin is not allowed.' });
  return false;
}

export function validateImageUrl(value) {
  if (typeof value !== 'string' || value.length > 2048) {
    throw new Error('Image URL must be a valid URL under 2048 characters.');
  }

  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('Image URL is invalid.');
  }

  const hostname = url.hostname.toLowerCase();
  const isMyJournalHost = ['www.myjournalview.com', 'myjournalview.com'].includes(hostname);
  const validPublicGalleryImage = isMyJournalHost
    && /^\/gallery\/[a-z0-9]+(?:-[a-z0-9]+)*\/photo-00\.jpg$/i.test(url.pathname);
  const slug = url.searchParams.get('slug') || '';
  const version = url.searchParams.get('v') || '';
  const renderMode = url.searchParams.get('render');
  const validGalleryImageApi = isMyJournalHost
    && url.pathname === '/api/gallery-photo'
    && /^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)
    && url.searchParams.get('filename') === 'photo-00.jpg'
    && ['column', null].includes(url.searchParams.get('cover'))
    && ['image', null].includes(renderMode)
    && (!version || /^[a-f0-9]{16}$/i.test(version));
  const isMyJournalGalleryProxy = validPublicGalleryImage || validGalleryImageApi;
  const allowedHost = isMyJournalGalleryProxy
    || IMAGE_HOSTS.has(hostname)
    || IMAGE_HOST_SUFFIXES.some((suffix) => hostname.endsWith(suffix));
  const allowedPort = !url.port || url.port === '443' || (url.protocol === 'http:' && url.port === '80');
  if (!['https:', 'http:'].includes(url.protocol) || !allowedHost || url.username || url.password || !allowedPort) {
    throw new Error('Image host is not allowed.');
  }
  url.protocol = 'https:';
  url.port = '';
  return url;
}

const getSafeForwardedHeader = (value, maxLength) => (
  typeof value === 'string'
  && value.length > 0
  && value.length <= maxLength
  && !/[\r\n]/.test(value)
    ? value
    : null
);

function getTrustedBrowserReferer(value) {
  const candidate = getSafeForwardedHeader(value, 2048);
  if (!candidate) return null;

  try {
    const referer = new URL(candidate);
    if (referer.protocol !== 'https:') return null;

    const trustedOrigins = new Set(['https://my-journal-admin.vercel.app']);
    for (const configuredUrl of [process.env.PUBLIC_APP_URL, process.env.VERCEL_URL]) {
      if (!configuredUrl) continue;
      try {
        trustedOrigins.add(new URL(
          configuredUrl.startsWith('http') ? configuredUrl : `https://${configuredUrl}`
        ).origin);
      } catch {
        // Ignore invalid optional deployment configuration.
      }
    }

    return trustedOrigins.has(referer.origin) ? referer.origin : null;
  } catch {
    return null;
  }
}

export async function fetchTrustedImage(value, browserHeaders = {}, { maxBytes = MAX_IMAGE_BYTES } = {}) {
  const safeMaxBytes = Number.isInteger(maxBytes) && maxBytes >= MAX_IMAGE_BYTES && maxBytes <= 24 * 1024 * 1024
    ? maxBytes
    : MAX_IMAGE_BYTES;
  let url = validateImageUrl(value);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12_000);
  const requestHeaders = {
    'User-Agent': getSafeForwardedHeader(browserHeaders.userAgent, 512)
      || 'Mozilla/5.0 (compatible; MyJournalImageFetcher/1.0)',
    // Keep the request image-focused while forwarding the real browser language preferences.
    'Accept': 'image/jpeg,image/png,image/webp,image/avif,image/*;q=0.8,*/*;q=0.5'
  };
  const acceptLanguage = getSafeForwardedHeader(browserHeaders.acceptLanguage, 256);
  const referer = getTrustedBrowserReferer(browserHeaders.referer);
  if (acceptLanguage) requestHeaders['Accept-Language'] = acceptLanguage;
  if (referer) requestHeaders.Referer = referer;

  try {
    for (let redirects = 0; redirects <= 3; redirects += 1) {
      const response = await fetch(url, {
        redirect: 'manual',
        signal: controller.signal,
        headers: requestHeaders
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || redirects === 3) throw new Error('Image redirect could not be followed safely.');
        url = validateImageUrl(new URL(location, url).toString());
        continue;
      }
      if (!response.ok) {
        const error = new Error(`Image host returned HTTP ${response.status}.`);
        error.status = response.status;
        throw error;
      }

      const contentType = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const contentLength = Number(response.headers.get('content-length') || 0);
      if (!contentType.startsWith('image/')) throw new Error('The requested resource is not an image.');
      if (contentLength > safeMaxBytes) {
        throw new Error(`Image exceeds the ${Math.round(safeMaxBytes / (1024 * 1024))} MB limit.`);
      }
      if (!response.body) throw new Error('Image response had no body.');

      const reader = response.body.getReader();
      const chunks = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > safeMaxBytes) {
          await reader.cancel();
          throw new Error(`Image exceeds the ${Math.round(safeMaxBytes / (1024 * 1024))} MB limit.`);
        }
        chunks.push(Buffer.from(value));
      }
      return { buffer: Buffer.concat(chunks), contentType, url: url.toString() };
    }
    throw new Error('Image redirect limit exceeded.');
  } finally {
    clearTimeout(timeout);
  }
}

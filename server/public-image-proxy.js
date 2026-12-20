import { createHash } from 'node:crypto';

export const PUBLIC_SITE_ORIGIN = 'https://www.myjournalview.com';

const normalizeSlug = (value) => String(value || '')
  .trim()
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[–—]/g, '-')
  .replace(/[^a-z0-9\s-]/g, '')
  .replace(/\s+/g, '-')
  .replace(/-+/g, '-')
  .replace(/^-+|-+$/g, '');

export function buildPublicGalleryCoverProxyUrl({ slug, placeName, sourceUrl }) {
  const safeSlug = normalizeSlug(slug || placeName);
  if (!safeSlug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(safeSlug) || !sourceUrl) return null;

  const imageUrl = new URL('/api/gallery-photo', PUBLIC_SITE_ORIGIN);
  imageUrl.searchParams.set('slug', safeSlug);
  imageUrl.searchParams.set('filename', 'photo-00.jpg');
  imageUrl.searchParams.set('cover', 'column');
  imageUrl.searchParams.set('render', 'image');
  // A one-way version key refreshes first-party/CDN caches when the cover
  // changes without putting the underlying Google or Supabase URL in public.
  imageUrl.searchParams.set(
    'v',
    createHash('sha256').update(String(sourceUrl)).digest('hex').slice(0, 16)
  );
  return imageUrl.href;
}

export function buildPublicGalleryCoverProxyUrlFromLink(galleryLink, sourceUrl) {
  if (typeof galleryLink !== 'string' || !sourceUrl) return null;
  try {
    const parsed = new URL(galleryLink);
    if (
      parsed.protocol !== 'https:' ||
      !['www.myjournalview.com', 'myjournalview.com'].includes(parsed.hostname.toLowerCase())
    ) return null;

    const match = parsed.pathname.match(/^\/gallery\/([^/]+)\/?$/i);
    if (!match) return null;
    return buildPublicGalleryCoverProxyUrl({ slug: decodeURIComponent(match[1]), sourceUrl });
  } catch {
    return null;
  }
}

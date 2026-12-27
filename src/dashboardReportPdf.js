const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 42;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  navy: '#17324d',
  ink: '#243447',
  muted: '#64748b',
  grid: '#dbe4ee',
  paper: '#f5f8fc',
  blue: '#4387d8',
  teal: '#26a69a',
  amber: '#e3a52f',
  orange: '#ed7d3a',
  red: '#d95d5d',
  purple: '#8b72c7',
  cyan: '#36a8bd',
  green: '#48a878',
  rose: '#d96d82',
  gray: '#8998a9'
};

const toAscii = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\x20-\x7e]/g, '?')
  .replace(/\s+/g, ' ')
  .trim();

const escapePdfText = (value) => toAscii(value).replace(/[\\()]/g, '\\$&');
const rgb = (hex) => {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((index) => (parseInt(value.slice(index, index + 2), 16) / 255).toFixed(3));
};
const number = (value) => Number(value || 0).toLocaleString('en-US');
const relatedRecord = (record, relation) => Array.isArray(record?.[relation]) ? record[relation][0] : record?.[relation];

const makeCounts = (records, getter) => {
  const counts = new Map();
  records.forEach((record) => {
    const label = toAscii(getter(record) || 'Unknown') || 'Unknown';
    counts.set(label, (counts.get(label) || 0) + 1);
  });
  return [...counts.entries()].map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const aggregateInteractions = (records, nameGetter) => {
  const groups = new Map();
  records.forEach((record) => {
    const label = toAscii(nameGetter(record) || 'Unknown') || 'Unknown';
    groups.set(label, (groups.get(label) || 0) + 1);
  });
  return [...groups.entries()].map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const getQrVisitDetails = (visit = {}) => {
  const rawPath = String(visit.landing_url || visit.landing_page || visit.page_path || '').trim();
  let queryUtmSource = '';
  try {
    queryUtmSource = new URLSearchParams(rawPath.includes('?') ? rawPath.split('?').slice(1).join('?').split('#')[0] : '').get('utm_source') || '';
  } catch {
    // Use the stored source fields when the landing URL is malformed.
  }
  const utmSource = String(visit.utm_source || queryUtmSource || '').trim().toLowerCase();
  const normalizedUtmSource = utmSource.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const normalizedSource = String(visit.source || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const randomQr = normalizedUtmSource === 'scan_qr_random' || normalizedSource === 'qr_scan_random';
  const isQr = randomQr
    || /(?:^|_)(?:qr|qrcode)(?:_|$)/.test(normalizedUtmSource)
    || normalizedSource === 'qr_scan'
    || normalizedSource.startsWith('qr_scan_');
  if (!isQr) return null;

  let landingPage = rawPath || 'Unknown landing page';
  try {
    if (/^https?:\/\//i.test(landingPage)) {
      const parsed = new URL(landingPage);
      landingPage = `${parsed.origin}${parsed.pathname}`;
    } else {
      landingPage = landingPage.split(/[?#]/)[0].trim();
    }
  } catch {
    landingPage = landingPage.split(/[?#]/)[0].trim();
  }
  const normalizedLanding = landingPage.toLowerCase().replace(/\/+$/, '') || '/';
  let normalizedLandingPath = normalizedLanding;
  if (/^https?:\/\//i.test(landingPage)) {
    try { normalizedLandingPath = new URL(landingPage).pathname.toLowerCase().replace(/\/+$/, '') || '/'; } catch { /* Keep the normalized destination. */ }
  }
  const isMainPage = ['/', 'main page', 'home', 'index.html'].includes(normalizedLandingPath);
  const isGallery = visit.category === 'gallery' || /^\/?gallery(?:\/|$)/.test(normalizedLandingPath);
  const type = randomQr
    ? 'QR Scan - Random'
    : isMainPage
      ? 'QR Scan - Main Page'
      : isGallery
        ? 'QR Scan - Gallery'
        : 'QR Scan - Other';
  let displayLanding = landingPage;
  if (isMainPage) displayLanding = 'Main Page (/)';
  else if (landingPage !== 'Unknown landing page' && !/^https?:\/\//i.test(landingPage)) {
    displayLanding = `/${landingPage.replace(/^\/+/, '')}`;
  }
  return { type, landingPage: displayLanding, key: `${type.toLowerCase()}\u0000${normalizedLanding}` };
};

const reportSlug = (value = '') => toAscii(value)
  .toLowerCase()
  .replace(/[^a-z0-9]+/g, '-')
  .replace(/^-+|-+$/g, '');

const getReportPath = (record = {}) => String(record.normalizedPagePath || record.page_path || record.landing_url || '')
  .split(/[?#]/)[0]
  .trim()
  .toLowerCase()
  .replace(/\\+/g, '/')
  .replace(/^https?:\/\/[^/]+/i, '')
  .replace(/\/+$/, '') || '/';

const getDestinationMatch = (record = {}, destinationById, destinationsBySlug) => {
  const locationId = String(record.location_id || record.destination_id || '').trim();
  if (locationId && destinationById.has(locationId)) return destinationById.get(locationId);

  const path = getReportPath(record);
  const parts = path.split('/').filter(Boolean);
  const contentPart = /^(gallery|place|article|articles|video|videos)$/.test(parts[0] || '') ? parts.slice(1) : parts;
  const normalizedPart = reportSlug(contentPart.join('-'));
  if (!normalizedPart) return null;
  const candidates = [...destinationsBySlug.entries()].sort((a, b) => b[0].length - a[0].length);
  for (const [slug, destination] of candidates) {
    if (normalizedPart === slug) return destination;
  }
  return null;
};

const getHumanSourceLabel = (visit = {}) => {
  const qr = getQrVisitDetails(visit);
  if (qr) return qr.type;

  const source = String(visit.source || '').trim();
  let utmSource = String(visit.utm_source || '').trim().toLowerCase();
  [visit.page_path, visit.landing_url, visit.landing_page].filter(Boolean).forEach((candidate) => {
    try {
      const landing = new URL(String(candidate), 'https://www.myjournalview.com');
      utmSource ||= String(landing.searchParams.get('utm_source') || '').toLowerCase();
    } catch {
      // Continue checking the other stored URL/path fields for UTM values.
    }
  });
  const normalizedUtmSource = utmSource.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (normalizedUtmSource === 'media_partnership') return 'Media Partnership';

  const referrer = String(visit.referrer || '').trim();
  let referrerHost = '';
  try {
    if (referrer) referrerHost = new URL(/^https?:\/\//i.test(referrer) ? referrer : `https://${referrer}`).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    referrerHost = '';
  }

  if (/^search engine$/i.test(source)) {
    return /(^|\.)google\./i.test(referrerHost) ? 'Google organic' : referrerHost ? `${referrerHost} organic` : 'Organic search';
  }
  if (/^direct$/i.test(source) && referrerHost && !/(^|\.)myjournalview\.com$/i.test(referrerHost)) {
    return `Partner website: ${referrerHost}`;
  }
  return source || (referrerHost ? `Partner website: ${referrerHost}` : 'Direct');
};

const correlateQrFollowUpEvents = (qrScans, events, windowMs = 30 * 60 * 1000) => {
  const bySession = new Map();
  const byIp = new Map();
  const addAnchor = (map, key, scan) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(scan);
  };
  qrScans.forEach((scan) => {
    const timestamp = Date.parse(scan.created_at || '');
    if (!Number.isFinite(timestamp)) return;
    const anchor = { timestamp };
    addAnchor(bySession, String(scan.session_id || '').trim(), anchor);
    addAnchor(byIp, String(scan.ip_address || scan.client_ip || scan.ip || '').trim(), anchor);
  });
  const latestPriorAnchor = (anchors, timestamp) => {
    if (!anchors) return null;
    let selected = null;
    for (const anchor of anchors) {
      const delta = timestamp - anchor.timestamp;
      if (delta > 0 && delta <= windowMs && (!selected || anchor.timestamp > selected.timestamp)) selected = anchor;
    }
    return selected;
  };

  const totals = { destinationViews: 0, galleryOpens: 0, locationLikes: 0, locationShares: 0, routePlannerVisits: 0, sessionMatched: 0, ipMatched: 0 };
  (Array.isArray(events) ? events : []).forEach(({ record, kind }) => {
    const timestamp = Date.parse(record?.created_at || '');
    if (!Number.isFinite(timestamp)) return;
    const sessionId = String(record?.session_id || '').trim();
    const ip = String(record?.ip_address || record?.client_ip || record?.ip || '').trim();
    const anchor = latestPriorAnchor(sessionId ? bySession.get(sessionId) : null, timestamp)
      || latestPriorAnchor(ip ? byIp.get(ip) : null, timestamp);
    if (!anchor) return;
    if (sessionId && bySession.get(sessionId)?.includes(anchor)) totals.sessionMatched += 1;
    else totals.ipMatched += 1;

    if (kind === 'visit') {
      const path = getReportPath(record);
      const category = String(record?.category || '').toLowerCase();
      if (path === '/route-planner' || path === '/plan' || /^route planner$/i.test(String(record?.page_path || ''))) totals.routePlannerVisits += 1;
      else if (category === 'gallery' || /^\/(?:gallery)(?:\/|$)/.test(path)) totals.galleryOpens += 1;
      else if (category === 'article' || /^\/(?:place|article|articles)(?:\/|$)/.test(path)) totals.destinationViews += 1;
    } else if (kind === 'locationLike') totals.locationLikes += 1;
    else if (kind === 'locationShare') totals.locationShares += 1;
  });
  return totals;
};

const buildTrend = (visits, periodType, rangeStart) => {
  const valid = visits.map((visit) => ({ visit, date: new Date(visit.created_at) }))
    .filter(({ date }) => Number.isFinite(date.getTime()));
  if (!valid.length) return [];

  const groups = new Map();
  const add = (key, label, visit) => {
    const row = groups.get(key) || { key, label, total: 0, human: 0, automated: 0, unclassified: 0, article: 0, gallery: 0, video: 0 };
    row.total += 1;
    if (visit.isHuman) {
      row.human += 1;
      if (['article', 'gallery', 'video'].includes(visit.category)) row[visit.category] += 1;
    } else if (visit.isBot) row.automated += 1;
    else row.unclassified += 1;
    groups.set(key, row);
  };

  const years = valid.map(({ date }) => date.getFullYear());
  const firstYear = Math.min(...years);
  const lastYear = Math.max(...years);
  valid.forEach(({ visit, date }) => {
    if (periodType === 'daily') {
      const hour = date.getHours();
      const key = String(hour).padStart(2, '0');
      add(key, key + ':00', visit);
    } else if (periodType === 'monthly') {
      const key = String(date.getDate()).padStart(2, '0');
      add(key, String(date.getDate()), visit);
    } else if (periodType === 'yearly') {
      const key = String(date.getMonth()).padStart(2, '0');
      add(key, date.toLocaleDateString('en-US', { month: 'short' }), visit);
    } else if (lastYear - firstYear >= 3) {
      add(String(date.getFullYear()), String(date.getFullYear()), visit);
    } else {
      const key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
      add(key, date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }), visit);
    }
  });

  const ensure = (key, label) => {
    if (!groups.has(key)) groups.set(key, { key, label, total: 0, human: 0, automated: 0, unclassified: 0, article: 0, gallery: 0, video: 0 });
  };
  if (periodType === 'daily' && rangeStart) {
    for (let hour = 0; hour < 24; hour += 1) {
      const key = String(hour).padStart(2, '0');
      ensure(key, key + ':00');
    }
  } else if (periodType === 'monthly' && rangeStart) {
    const days = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= days; day += 1) {
      const key = String(day).padStart(2, '0');
      ensure(key, String(day));
    }
  } else if (periodType === 'yearly' && rangeStart) {
    for (let month = 0; month < 12; month += 1) {
      const key = String(month).padStart(2, '0');
      ensure(key, new Date(rangeStart.getFullYear(), month, 1).toLocaleDateString('en-US', { month: 'short' }));
    }
  } else if (periodType === 'overall') {
    if (lastYear - firstYear >= 3) {
      for (let year = firstYear; year <= lastYear; year += 1) ensure(String(year), String(year));
    } else {
      const timestamps = valid.map(({ date }) => date.getTime());
      const first = new Date(Math.min(...timestamps));
      const last = new Date(Math.max(...timestamps));
      const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
      const cap = 48;
      let steps = 0;
      while (cursor <= last && steps < cap) {
        const key = cursor.getFullYear() + '-' + String(cursor.getMonth() + 1).padStart(2, '0');
        ensure(key, cursor.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }));
        cursor.setMonth(cursor.getMonth() + 1);
        steps += 1;
      }
    }
  }
  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
};

const getShareCategoryKey = (record = {}) => {
  const metadata = [
    record.content_type,
    record.contentType,
    record.share_category,
    record.shared_content_type,
    record.target_type,
    record.page_type,
    record.share_type,
    record.type,
    record.page_path,
    record.url,
    record.share_url
  ].filter((value) => typeof value === 'string').join(' ').toLowerCase();
  if (/\b(video|videos|video clip|clip)\b/.test(metadata)) return 'videoShares';
  if (/\b(gallery|galleries|photo|photos|image|images)\b/.test(metadata)) return 'galleryShares';
  if (/\b(article|articles|place|places|story|stories)\b/.test(metadata)) return 'articleShares';
  return null;
};

const buildEngagementTrend = (likes, shares, comments, periodType, rangeStart) => {
  const groups = new Map();
  let unclassifiedShares = 0;
  const records = [
    ...likes.map((record) => ({ record, series: 'likes' })),
    ...shares.map((record) => ({ record, series: 'shares' })),
    ...comments.map((record) => ({ record, series: 'comments' }))
  ].map((entry) => ({ ...entry, date: new Date(entry.record?.created_at || '') }))
    .filter((entry) => Number.isFinite(entry.date.getTime()));
  if (!records.length) return { data: [], unclassifiedShares: 0 };

  const firstYear = Math.min(...records.map(({ date }) => date.getFullYear()));
  const lastYear = Math.max(...records.map(({ date }) => date.getFullYear()));
  const overallByYear = periodType === 'overall' && lastYear - firstYear >= 3;
  const getBucket = (date) => {
    if (periodType === 'daily') {
      const key = String(date.getHours()).padStart(2, '0');
      return { key, label: key + ':00' };
    }
    if (periodType === 'monthly') {
      const key = String(date.getDate()).padStart(2, '0');
      return { key, label: String(date.getDate()) };
    }
    if (periodType === 'yearly') {
      const key = String(date.getMonth()).padStart(2, '0');
      return { key, label: date.toLocaleDateString('en-US', { month: 'short' }) };
    }
    if (overallByYear) {
      const key = String(date.getFullYear());
      return { key, label: key };
    }
    const key = date.getFullYear() + '-' + String(date.getMonth() + 1).padStart(2, '0');
    return { key, label: date.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }) };
  };
  const emptyRow = ({ key, label }) => ({ key, label, likes: 0, shares: 0, articleShares: 0, galleryShares: 0, videoShares: 0, comments: 0, total: 0 });
  records.forEach(({ record, date, series }) => {
    const bucket = getBucket(date);
    const row = groups.get(bucket.key) || emptyRow(bucket);
    if (series === 'shares') {
      const shareCategory = getShareCategoryKey(record);
      if (!shareCategory) {
        unclassifiedShares += 1;
        return;
      }
      row.shares += 1;
      row[shareCategory] += 1;
    } else row[series] += 1;
    row.total = row.likes + row.shares + row.comments;
    groups.set(bucket.key, row);
  });

  const ensure = (key, label) => {
    if (!groups.has(key)) groups.set(key, emptyRow({ key, label }));
  };
  if (periodType === 'daily' && rangeStart) {
    for (let hour = 0; hour < 24; hour += 1) {
      const key = String(hour).padStart(2, '0');
      ensure(key, key + ':00');
    }
  } else if (periodType === 'monthly' && rangeStart) {
    const days = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= days; day += 1) {
      const key = String(day).padStart(2, '0');
      ensure(key, String(day));
    }
  } else if (periodType === 'yearly' && rangeStart) {
    for (let month = 0; month < 12; month += 1) {
      const key = String(month).padStart(2, '0');
      ensure(key, new Date(rangeStart.getFullYear(), month, 1).toLocaleDateString('en-US', { month: 'short' }));
    }
  } else if (periodType === 'overall') {
    if (overallByYear) {
      for (let year = firstYear; year <= lastYear; year += 1) ensure(String(year), String(year));
    } else {
      const timestamps = records.map(({ date }) => date.getTime());
      const first = new Date(Math.min(...timestamps));
      const last = new Date(Math.max(...timestamps));
      const cursor = new Date(first.getFullYear(), first.getMonth(), 1);
      let steps = 0;
      while (cursor <= last && steps < 48) {
        const key = cursor.getFullYear() + '-' + String(cursor.getMonth() + 1).padStart(2, '0');
        ensure(key, cursor.toLocaleDateString('en-US', { month: 'short', year: '2-digit' }));
        cursor.setMonth(cursor.getMonth() + 1);
        steps += 1;
      }
    }
  }
  return { data: [...groups.values()].sort((a, b) => a.key.localeCompare(b.key)), unclassifiedShares };
};

export const createDashboardReportPdf = ({
  reportLabel,
  periodType,
  rangeStart,
  visits = [],
  destinations = [],
  locationLikes = [],
  locationShares = [],
  videoLikes = [],
  videoShares = [],
  subscribers = [],
  comments = [],
  suggestions = [],
  pendingPhotographyRequests = [],
  approvedPhotographyPartners = []
}) => {
  const pages = [];
  let operations = [];

  const rect = (x, top, width, height, color) => {
    const [r, g, b] = rgb(color);
    operations.push(r + ' ' + g + ' ' + b + ' rg ' + x.toFixed(2) + ' ' + (PAGE_HEIGHT - top - height).toFixed(2) + ' ' + width.toFixed(2) + ' ' + height.toFixed(2) + ' re f');
  };
  const line = (x1, top1, x2, top2, color = COLORS.grid, width = 0.7) => {
    const [r, g, b] = rgb(color);
    operations.push(r + ' ' + g + ' ' + b + ' RG ' + width + ' w ' + x1.toFixed(2) + ' ' + (PAGE_HEIGHT - top1).toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + (PAGE_HEIGHT - top2).toFixed(2) + ' l S');
  };
  const text = (x, top, value, size = 9, color = COLORS.ink, font = 'F1') => {
    const [r, g, b] = rgb(color);
    operations.push('BT /' + font + ' ' + size + ' Tf ' + r + ' ' + g + ' ' + b + ' rg 1 0 0 1 ' + x.toFixed(2) + ' ' + (PAGE_HEIGHT - top - size).toFixed(2) + ' Tm (' + escapePdfText(value) + ') Tj ET');
  };
  const wrap = (value, maxWidth, size = 9) => {
    const words = toAscii(value).split(' ').filter(Boolean);
    const maxChars = Math.max(12, Math.floor(maxWidth / (size * 0.51)));
    const lines = [];
    let current = '';
    words.forEach((word) => {
      if (current && (current + ' ' + word).length > maxChars) {
        lines.push(current);
        current = word;
      } else current = current ? current + ' ' + word : word;
    });
    if (current) lines.push(current);
    return lines.length ? lines : [''];
  };
  const drawWrapped = (value, x, top, width, size = 9, color = COLORS.ink, leading = 13, maxLines = 5) => {
    const lines = wrap(value, width, size).slice(0, maxLines);
    lines.forEach((entry, index) => text(x, top + index * leading, entry, size, color));
    return lines.length * leading;
  };
  const beginPage = (sectionTitle, sectionNote = '') => {
    if (operations.length) pages.push(operations.join('\n'));
    operations = [];
    rect(0, 0, PAGE_WIDTH, 83, COLORS.navy);
    text(MARGIN, 12, 'MY JOURNAL VIEW  /  DASHBOARD REPORT', 8, '#c8d8e8', 'F2');
    text(MARGIN, 29, sectionTitle, 17, '#ffffff', 'F2');
    const label = toAscii(reportLabel || 'Dashboard report');
    text(MARGIN, 55, label.length > 82 ? label.slice(0, 79) + '...' : label, 8, '#dbe8f5');
    if (sectionNote) {
      const note = toAscii(sectionNote);
      const noteText = note.length > 72 ? note.slice(0, 69) + '...' : note;
      text(PAGE_WIDTH - MARGIN - Math.min(220, noteText.length * 4), 31, noteText, 7, '#b8cadd');
    }
    line(MARGIN, PAGE_HEIGHT - 30, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - 30, COLORS.grid, 0.6);
    return 103;
  };
  const heading = (title, x, top, width = CONTENT_WIDTH) => {
    text(x, top, title, 10, COLORS.navy, 'F2');
    line(x, top + 17, x + width, top + 17, COLORS.grid, 0.65);
    return top + 25;
  };
  const metricCard = (x, top, width, label, value, color) => {
    rect(x, top, width, 55, COLORS.paper);
    rect(x, top, 4, 55, color);
    text(x + 11, top + 9, label, 7.5, COLORS.muted, 'F2');
    text(x + 11, top + 25, number(value), 16, COLORS.navy, 'F2');
  };
  const addRankList = (title, rows, x, top, width, { limit = 7, color = COLORS.blue, note = '' } = {}) => {
    let y = heading(title, x, top, width);
    if (note) {
      y += drawWrapped(note, x, y, width, 7.5, COLORS.muted, 10, 2) + 3;
    }
    const shown = rows.slice(0, limit);
    if (!shown.length) {
      text(x, y + 3, 'No records in this period.', 8, COLORS.muted);
      return y + 26;
    }
    const max = Math.max(1, ...shown.map((row) => row.count));
    shown.forEach((row, index) => {
      const label = toAscii(row.label || 'Unknown');
      const maxLabel = Math.max(14, Math.floor((width - 47) / 4.1));
      const shortLabel = label.length > maxLabel ? label.slice(0, maxLabel - 2) + '..' : label;
      text(x, y + 1, String(index + 1) + '.', 7, COLORS.muted);
      const rowColor = Array.isArray(color) ? color[index % color.length] : color;
      text(x + 15, y, shortLabel, 8, COLORS.ink, 'F1');
      text(x + width - 32, y, number(row.count), 8, COLORS.ink, 'F2');
      const barX = x + 15;
      const barWidth = width - 51;
      rect(barX, y + 12, Math.max(2, barWidth * row.count / max), 4, rowColor);
      y += 23;
    });
    return y + 2;
  };
  const addGroupedChart = (title, data, series, x, top, width, chartHeight = 148) => {
    let y = heading(title, x, top, width);
    if (!data.length) {
      text(x, y + 5, 'No visit records for this period.', 8, COLORS.muted);
      return y + 28;
    }
    let legendX = x;
    series.forEach((item) => {
      rect(legendX, y + 1, 8, 8, item.color);
      text(legendX + 12, y, item.label, 7.5, COLORS.muted);
      legendX += Math.max(82, item.label.length * 5 + 28);
    });
    y += 17;
    const plotLeft = x + 34;
    const plotTop = y;
    const plotWidth = width - 39;
    const maxValue = Math.max(1, ...data.map((row) => series.reduce((sum, entry) => sum + (row[entry.key] || 0), 0)));
    const axisMax = Math.max(1, Math.ceil(maxValue / 4) * 4);
    for (let tick = 0; tick <= 4; tick += 1) {
      const yLine = plotTop + chartHeight - tick * chartHeight / 4;
      line(plotLeft, yLine, plotLeft + plotWidth, yLine, tick === 0 ? '#9aaabd' : COLORS.grid, tick === 0 ? 0.8 : 0.45);
      text(x, yLine - 4, number(axisMax * tick / 4), 7, COLORS.muted);
    }
    const slotWidth = plotWidth / data.length;
    const barWidth = Math.max(1.5, Math.min(8, slotWidth * 0.18));
    const labelInterval = data.length > 24 ? 5 : data.length > 12 ? 3 : data.length > 8 ? 2 : 1;
    data.forEach((row, index) => {
      const center = plotLeft + (index + 0.5) * slotWidth;
      const groupWidth = series.length * barWidth + (series.length - 1) * 1.5;
      const startX = center - groupWidth / 2;
      series.forEach((entry, seriesIndex) => {
        const value = row[entry.key] || 0;
        const height = value / axisMax * chartHeight;
        if (height > 0) rect(startX + seriesIndex * (barWidth + 1.5), plotTop + chartHeight - height, barWidth, Math.max(1, height), entry.color);
      });
      if (index % labelInterval === 0 || index === data.length - 1) {
        const label = toAscii(row.label).slice(0, 8);
        text(center - Math.min(16, label.length * 2), plotTop + chartHeight + 5, label, 7, COLORS.muted);
      }
    });
    return plotTop + chartHeight + 22;
  };
  const addEngagementChart = (title, data, x, top, width, chartHeight = 145, unclassifiedShares = 0) => {
    let y = heading(title, x, top, width);
    if (!data.length) {
      text(x, y + 5, 'No interaction records for this period.', 8, COLORS.muted);
      return y + 28;
    }
    const series = [
      { label: 'Likes', color: '#22c55e' },
      { label: 'Article shares', color: '#1d4ed8' },
      { label: 'Gallery shares', color: '#3b82f6' },
      { label: 'Video shares', color: '#60a5fa' },
      { label: 'Comments', color: '#f97316' }
    ];
    let legendX = x;
    series.forEach((item) => {
      rect(legendX, y + 1, 7, 7, item.color);
      text(legendX + 10, y, item.label, 6.7, COLORS.muted);
      legendX += Math.max(73, item.label.length * 4.2 + 20);
    });
    y += 15;
    const plotLeft = x + 34;
    const plotTop = y;
    const plotWidth = width - 39;
    const maxValue = Math.max(1, ...data.map((row) => Math.max(row.likes, row.shares, row.comments)));
    const axisMax = Math.max(1, Math.ceil(maxValue / 4) * 4);
    for (let tick = 0; tick <= 4; tick += 1) {
      const yLine = plotTop + chartHeight - tick * chartHeight / 4;
      line(plotLeft, yLine, plotLeft + plotWidth, yLine, tick === 0 ? '#9aaabd' : COLORS.grid, tick === 0 ? 0.8 : 0.45);
      text(x, yLine - 4, number(axisMax * tick / 4), 7, COLORS.muted);
    }
    const slotWidth = plotWidth / data.length;
    const barWidth = Math.max(1.3, Math.min(8, slotWidth * 0.2));
    const barGap = 1.5;
    const groupWidth = barWidth * 3 + barGap * 2;
    const labelInterval = data.length > 24 ? 5 : data.length > 12 ? 3 : data.length > 8 ? 2 : 1;
    data.forEach((row, index) => {
      const center = plotLeft + (index + 0.5) * slotWidth;
      const startX = center - groupWidth / 2;
      const addBar = (barIndex, value, color) => {
        const height = value / axisMax * chartHeight;
        if (height > 0) rect(startX + barIndex * (barWidth + barGap), plotTop + chartHeight - height, barWidth, Math.max(1, height), color);
      };
      addBar(0, row.likes, '#22c55e');
      const shareX = startX + barWidth + barGap;
      let stacked = 0;
      [
        ['articleShares', '#1d4ed8'],
        ['galleryShares', '#3b82f6'],
        ['videoShares', '#60a5fa']
      ].forEach(([key, color]) => {
        const value = row[key] || 0;
        const segmentHeight = value / axisMax * chartHeight;
        if (segmentHeight > 0) rect(shareX, plotTop + chartHeight - (stacked + value) / axisMax * chartHeight, barWidth, Math.max(1, segmentHeight), color);
        stacked += value;
      });
      addBar(2, row.comments, '#f97316');
      if (index % labelInterval === 0 || index === data.length - 1) {
        const label = toAscii(row.label).slice(0, 8);
        text(center - Math.min(16, label.length * 2), plotTop + chartHeight + 5, label, 7, COLORS.muted);
      }
    });
    const chartBottom = plotTop + chartHeight + 22;
    if (unclassifiedShares) {
      text(x, chartBottom, 'Excluded from share bars: ' + number(unclassifiedShares) + ' records without Article, Gallery, or Video type.', 7, COLORS.muted);
      return chartBottom + 13;
    }
    return chartBottom;
  };
  const addEngagementIntervalTable = (title, rows, x, top, width) => {
    let y = heading(title, x, top, width);
    if (!rows.length) {
      text(x, y + 3, 'No interaction records for this period.', 8, COLORS.muted);
      return y + 23;
    }
    const columns = [
      { label: 'Period', key: 'label', width: 55 },
      { label: 'Likes', key: 'likes', width: 55, color: '#22c55e' },
      { label: 'Article', key: 'articleShares', width: 67, color: '#1d4ed8' },
      { label: 'Gallery', key: 'galleryShares', width: 67, color: '#3b82f6' },
      { label: 'Video', key: 'videoShares', width: 60, color: '#60a5fa' },
      { label: 'Shares', key: 'shares', width: 65, color: COLORS.blue },
      { label: 'Comments', key: 'comments', width: 65, color: '#f97316' },
      { label: 'Total', key: 'total', width: width - 434, color: COLORS.navy, bold: true }
    ];
    let columnX = x;
    columns.forEach((column) => {
      text(columnX + 2, y, column.label, 6.6, column.color || COLORS.muted, 'F2');
      columnX += column.width;
    });
    y += 13;
    rows.forEach((row) => {
      columnX = x;
      columns.forEach((column) => {
        const value = column.key === 'label' ? toAscii(row.label).slice(0, 11) : number(row[column.key] || 0);
        text(columnX + 2, y, value, 7, COLORS.ink, column.bold ? 'F2' : 'F1');
        columnX += column.width;
      });
      line(x, y + 10, x + width, y + 10, '#edf1f6', 0.35);
      y += 12;
    });
    return y + 2;
  };
  const addIntervalTable = (title, rows, fields, x, top, width) => {
    const y0 = heading(title, x, top, width);
    const half = (width - 14) / 2;
    const groups = [rows.slice(0, Math.ceil(rows.length / 2)), rows.slice(Math.ceil(rows.length / 2))];
    groups.forEach((group, groupIndex) => {
      const gx = x + groupIndex * (half + 14);
      let y = y0;
      const nameWidth = Math.min(60, half * 0.28);
      text(gx, y, 'Period', 7, COLORS.muted, 'F2');
      fields.forEach((field, index) => {
        const colX = gx + nameWidth + index * ((half - nameWidth) / fields.length);
        text(colX, y, field.label, 6.1, field.color, 'F2');
      });
      y += 14;
      group.forEach((row) => {
        text(gx, y, toAscii(row.label).slice(0, 14), 7.5, COLORS.ink);
        fields.forEach((field, index) => {
          const colX = gx + nameWidth + index * ((half - nameWidth) / fields.length);
          text(colX, y, number(row[field.key] || 0), 7.2, COLORS.ink);
        });
        line(gx, y + 11, gx + half, y + 11, '#edf1f6', 0.35);
        y += 15;
      });
    });
    return y0 + Math.max(groups[0].length, groups[1].length) * 14 + 19;
  };

  const totalVisits = visits.length;
  const humanVisits = visits.filter((visit) => visit.isHuman);
  const automatedVisits = visits.filter((visit) => visit.isBot);
  const unclassifiedVisits = Math.max(0, totalVisits - humanVisits.length - automatedVisits.length);
  const networkReviewVisits = visits.filter((visit) => visit.classification === 'Network Review').length;
  const unclassifiedOnlyVisits = visits.filter((visit) => visit.classification === 'Unclassified').length;
  const serviceNetworkVisits = visits.filter((visit) => visit.isServiceNetwork).length;
  const hostingNetworkVisits = visits.filter((visit) => visit.isHostingNetwork).length;
  const socialPlatformNetworkVisits = visits.filter((visit) => visit.isSocialPlatformNetwork).length;
  const anonymousNetworkVisits = visits.filter((visit) => visit.isAnonymousNetwork).length;
  const infrastructureCityReviewVisits = visits.filter((visit) => (
    visit.classification === 'Network Review' && visit.isInfrastructureAssociatedLocation
  )).length;
  const infrastructureCityCounts = makeCounts(
    visits.filter((visit) => visit.classification === 'Network Review' && visit.isInfrastructureAssociatedLocation),
    (visit) => String(visit.city || 'Unknown') + ', ' + String(visit.country || 'Unknown')
  );
  const networkReviewReasonTotals = { infrastructureCity: 0, anonymousNetwork: 0, unverifiedCrawler: 0, other: 0 };
  visits.filter((visit) => visit.classification === 'Network Review').forEach((visit) => {
    const evidence = String(visit.classificationEvidence || '');
    if (visit.isAnonymousNetwork) networkReviewReasonTotals.anonymousNetwork += 1;
    else if (/pinterestbot user-agent matched.*did not verify/i.test(evidence)) networkReviewReasonTotals.unverifiedCrawler += 1;
    else if (visit.isInfrastructureAssociatedLocation) networkReviewReasonTotals.infrastructureCity += 1;
    else networkReviewReasonTotals.other += 1;
  });
  const networkCheckCounts = visits.reduce((counts, visit) => {
    const status = String(visit.network_check_status || '').trim().toLowerCase();
    if (Object.hasOwn(counts, status)) counts[status] += 1;
    else counts.unrecorded += 1;
    return counts;
  }, { checked: 0, 'no-asn': 0, 'no-ip': 0, unavailable: 0, 'private-ip': 0, pending: 0, unrecorded: 0 });
  const asnOwners = new Map();
  visits.forEach((visit) => {
    const asn = String(visit.asn || '').trim();
    const organization = String(visit.asn_org || '').trim();
    if (!asn && !organization) return;
    const classification = String(visit.classification || 'Unclassified');
    const key = [asn, organization, classification].join('\u0000');
    const row = asnOwners.get(key) || {
      asn,
      organization: organization || 'Organization unavailable',
      networkType: String(visit.asn_type || 'Unspecified').trim() || 'Unspecified',
      classification,
      visits: 0
    };
    row.visits += 1;
    asnOwners.set(key, row);
  });
  const asnOwnerRows = [...asnOwners.values()]
    .sort((left, right) => right.visits - left.visits || left.organization.localeCompare(right.organization))
    .slice(0, 10);
  const trend = buildTrend(visits, periodType, rangeStart);
  const countryCounts = makeCounts(humanVisits, (visit) => visit.country || 'Unknown');
  const cityCounts = makeCounts(humanVisits.filter((visit) => visit.city), (visit) => String(visit.city) + ', ' + String(visit.country || 'Unknown'));
  const qrLandingGroups = new Map();
  const qrTypeTotals = new Map([
    ['QR Scan - Main Page', 0],
    ['QR Scan - Gallery', 0],
    ['QR Scan - Random', 0],
    ['QR Scan - Other', 0]
  ]);
  visits.forEach((visit) => {
    const qrDetails = getQrVisitDetails(visit);
    if (!qrDetails) return;
    qrTypeTotals.set(qrDetails.type, (qrTypeTotals.get(qrDetails.type) || 0) + 1);
    const row = qrLandingGroups.get(qrDetails.key) || {
      type: qrDetails.type,
      landingPage: qrDetails.landingPage,
      human: 0,
      automated: 0,
      unclassified: 0,
      total: 0
    };
    row.total += 1;
    if (visit.isHuman) row.human += 1;
    else if (visit.isBot) row.automated += 1;
    else row.unclassified += 1;
    qrLandingGroups.set(qrDetails.key, row);
  });
  const qrLandingRows = [...qrLandingGroups.values()].sort((left, right) => right.total - left.total || left.type.localeCompare(right.type) || left.landingPage.localeCompare(right.landingPage));
  const sourceCounts = makeCounts(humanVisits, getHumanSourceLabel);
  const reportSourceCounts = sourceCounts.slice(0, 7);
  const mediaPartnershipSource = sourceCounts.find((row) => /^media partnership$/i.test(row.label));
  if (mediaPartnershipSource && !reportSourceCounts.some((row) => row.label === mediaPartnershipSource.label)) {
    if (reportSourceCounts.length >= 7) reportSourceCounts[reportSourceCounts.length - 1] = mediaPartnershipSource;
    else reportSourceCounts.push(mediaPartnershipSource);
  }
  const deviceCounts = makeCounts(visits, (visit) => visit.device || 'Unknown');
  const osCounts = makeCounts(visits, (visit) => visit.os || 'Unknown');
  const pageCounts = makeCounts(humanVisits, (visit) => {
    const page = visit.normalizedPagePath || visit.page_path || 'Unknown';
    return String(page).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') === 'media_partnership'
      ? 'Media Partnership'
      : page;
  });
  const categoryCounts = [
    { label: 'Article', count: humanVisits.filter((visit) => visit.category === 'article').length },
    { label: 'Gallery', count: humanVisits.filter((visit) => visit.category === 'gallery').length },
    { label: 'Video', count: humanVisits.filter((visit) => visit.category === 'video').length }
  ];
  const articleTotal = categoryCounts[0].count;
  const galleryTotal = categoryCounts[1].count;
  const videoTotal = categoryCounts[2].count;
  const engagementTrend = buildEngagementTrend(locationLikes, locationShares, comments, periodType, rangeStart);

  const destinationById = new Map();
  const destinationsBySlug = new Map();
  const destinationRowsById = new Map();
  (Array.isArray(destinations) ? destinations : []).forEach((destination) => {
    if (!destination || !destination.place_name) return;
    const id = String(destination.id || '').trim();
    const slug = reportSlug(destination.slug || destination.location_slug || destination.place_name);
    const row = {
      id,
      name: toAscii(destination.place_name),
      placeVisits: 0,
      galleryVisits: 0,
      videoVisits: 0,
      likes: 0,
      shares: 0,
      qrScans: 0
    };
    if (id) {
      destinationById.set(id, destination);
      destinationRowsById.set(id, row);
    }
    if (slug) destinationsBySlug.set(slug, destination);
  });
  const destinationRowFor = (destination) => {
    if (!destination) return null;
    const id = String(destination.id || '').trim();
    if (id && destinationRowsById.has(id)) return destinationRowsById.get(id);
    const slug = reportSlug(destination.slug || destination.location_slug || destination.place_name);
    if (!slug) return null;
    const row = [...destinationRowsById.values()].find((candidate) => reportSlug(candidate.name) === slug);
    return row || null;
  };
  let unlinkedVideoVisits = 0;
  let videoQrScans = 0;
  let unassignedQrScans = 0;
  humanVisits.forEach((visit) => {
    const destination = getDestinationMatch(visit, destinationById, destinationsBySlug);
    const row = destinationRowFor(destination);
    if (visit.category === 'article' && row) row.placeVisits += 1;
    else if (visit.category === 'gallery' && row) row.galleryVisits += 1;
    else if (visit.category === 'video') {
      if (row) row.videoVisits += 1;
      else unlinkedVideoVisits += 1;
    }
    const qrDetails = getQrVisitDetails(visit);
    if (qrDetails) {
      if (row) row.qrScans += 1;
      else {
        unassignedQrScans += 1;
        if (visit.category === 'video' || /^\/(?:videos?)(?:\/|$)/.test(getReportPath(visit))) videoQrScans += 1;
      }
    }
  });
  const resolveInteractionDestination = (record) => {
    const related = relatedRecord(record, 'travel_bucket_list');
    const id = String(record?.location_id || record?.destination_id || related?.id || '').trim();
    if (id && destinationById.has(id)) return destinationById.get(id);
    const slug = reportSlug(related?.place_name || record?.place_name || '');
    return slug ? destinationsBySlug.get(slug) || null : null;
  };
  locationLikes.forEach((record) => {
    const row = destinationRowFor(resolveInteractionDestination(record));
    if (row) row.likes += 1;
  });
  locationShares.forEach((record) => {
    const row = destinationRowFor(resolveInteractionDestination(record));
    if (row) row.shares += 1;
  });
  const destinationPerformanceRows = [...destinationRowsById.values()]
    .filter((row) => row.placeVisits || row.galleryVisits || row.videoVisits || row.likes || row.shares || row.qrScans)
    .sort((left, right) => (right.placeVisits + right.galleryVisits + right.videoVisits + right.likes + right.shares + right.qrScans)
      - (left.placeVisits + left.galleryVisits + left.videoVisits + left.likes + left.shares + left.qrScans) || left.name.localeCompare(right.name));
  if (unlinkedVideoVisits || videoLikes.length || videoShares.length || videoQrScans) {
    destinationPerformanceRows.push({
      name: 'Video content without a place link',
      placeVisits: 0,
      galleryVisits: 0,
      videoVisits: unlinkedVideoVisits,
      likes: videoLikes.length,
      shares: videoShares.length,
      qrScans: videoQrScans
    });
  }
  if (unassignedQrScans) {
    destinationPerformanceRows.push({
      name: 'QR scans not linked to a destination',
      placeVisits: 0,
      galleryVisits: 0,
      videoVisits: 0,
      likes: 0,
      shares: 0,
      qrScans: unassignedQrScans - videoQrScans
    });
  }

  const humanQrScans = humanVisits.filter((visit) => getQrVisitDetails(visit));
  const qrFollowUpEvents = [
    ...humanVisits.filter((visit) => !getQrVisitDetails(visit)).map((record) => ({ record, kind: 'visit' })),
    ...locationLikes.map((record) => ({ record, kind: 'locationLike' })),
    ...locationShares.map((record) => ({ record, kind: 'locationShare' }))
  ];
  const qrFollowUps = correlateQrFollowUpEvents(humanQrScans, qrFollowUpEvents);

  const locationName = (record) => {
    if (String(record.type || '').trim().toLowerCase() === 'video') {
      return record.video_title || (record.video_id ? 'Video clip ' + record.video_id : 'Video clip');
    }
    return relatedRecord(record, 'travel_bucket_list')?.place_name || 'Unknown location';
  };
  const videoName = (record) => relatedRecord(record, 'hub_videos')?.title || record.video_title || (record.video_id ? 'Video ' + record.video_id : 'Unknown video');
  const locationLikeRanks = aggregateInteractions(locationLikes, locationName);
  const locationShareRanks = aggregateInteractions(locationShares, locationName);
  const videoLikeRanks = aggregateInteractions(videoLikes, videoName);
  const videoShareRanks = aggregateInteractions(videoShares, videoName);

  const pendingComments = comments.filter((item) => !item.reply_text);
  const commentRanks = aggregateInteractions(pendingComments, (item) => relatedRecord(item, 'travel_bucket_list')?.place_name || 'General entry');
  const suggestionRanks = aggregateInteractions(suggestions, (item) => String(item.category || 'Uncategorized') + ' - ' + String(item.place_name || 'Unnamed location'));
  const activeSubscribers = subscribers.filter((item) => item.is_active !== false).length;
  const inactiveSubscribers = subscribers.length - activeSubscribers;
  const maxHumanPercent = totalVisits ? Math.round(humanVisits.length * 100 / totalVisits) : 0;
  const leadingCountry = countryCounts[0];
  const leadingCategory = categoryCounts.slice().sort((a, b) => b.count - a.count)[0];

  // Page 1: useful summary, not a dump of the dashboard's individual records.
  let y = beginPage('Executive summary', 'A concise view of the selected reporting period');
  text(MARGIN, y, 'Prepared ' + new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }), 8, COLORS.muted);
  y += 24;
  const cardGap = 9;
  const cardWidth = (CONTENT_WIDTH - cardGap * 3) / 4;
  [
    ['Visits', totalVisits, COLORS.blue],
    ['Human-classified', humanVisits.length, COLORS.teal],
    ['Automated', automatedVisits.length, COLORS.orange],
    ['Unclassified / review', unclassifiedVisits, COLORS.gray]
  ].forEach((metric, index) => metricCard(MARGIN + index * (cardWidth + cardGap), y, cardWidth, metric[0], metric[1], metric[2]));
  y += 75;
  y = heading('What stands out', MARGIN, y);
  const insights = [
    totalVisits ? 'Traffic classification: ' + maxHumanPercent + '% human-classified visits (' + number(humanVisits.length) + '), ' + number(automatedVisits.length) + ' automated, and ' + number(unclassifiedVisits) + ' unclassified or review visits.' + (serviceNetworkVisits > 0 ? ' ' + number(serviceNetworkVisits) + ' visits on identified hosting/cloud or social-platform networks are included in Automated.' : '') + (networkReviewVisits > 0 ? ' Includes ' + number(networkReviewVisits) + ' network-review visits (' + number(infrastructureCityReviewVisits) + ' city hints).' : '') : 'No website visit records were found for this reporting period.',
    leadingCountry ? 'Leading human-classified visit country: ' + leadingCountry.label + ' (' + number(leadingCountry.count) + ' visits).' : 'No human-classified visits had a country recorded.',
    leadingCategory && leadingCategory.count ? 'Most visited tracked content: ' + leadingCategory.label + ' (' + number(leadingCategory.count) + ' human-classified visits across articles, galleries, and videos).' : 'No human-classified visits matched the tracked article, gallery, or video routes.'
  ];
  insights.forEach((insight, index) => {
    rect(MARGIN, y, CONTENT_WIDTH, 43, index % 2 ? '#f7f9fc' : '#f0f6fb');
    rect(MARGIN, y, 3, 43, [COLORS.blue, COLORS.orange, COLORS.purple][index]);
    drawWrapped(insight, MARGIN + 12, y + 8, CONTENT_WIDTH - 24, 9, COLORS.ink, 13, 2);
    y += 51;
  });
  y += 3;
  y = heading('Engagement snapshot', MARGIN, y);
  const engagement = [
    ['Location likes', locationLikes.length, COLORS.rose],
    ['Location shares', locationShares.length, COLORS.green],
    ['Video likes', videoLikes.length, COLORS.purple],
    ['Video shares', videoShares.length, COLORS.cyan]
  ];
  const smallGap = 8;
  const smallWidth = (CONTENT_WIDTH - smallGap * 3) / 4;
  engagement.forEach((metric, index) => metricCard(MARGIN + index * (smallWidth + smallGap), y, smallWidth, metric[0], metric[1], metric[2]));
  y += 72;
  y = heading('Audience and work queue', MARGIN, y);
  drawWrapped('Subscribers: ' + number(subscribers.length) + ' (' + number(activeSubscribers) + ' active, ' + number(inactiveSubscribers) + ' inactive). Approved photography partners: ' + number(approvedPhotographyPartners.length) + '. Pending photography requests: ' + number(pendingPhotographyRequests.length) + '. Pending comments: ' + number(pendingComments.length) + '. Pending location suggestions: ' + number(suggestions.length) + '.', MARGIN, y, CONTENT_WIDTH, 9, COLORS.ink, 14, 4);
  y += 55;
  rect(MARGIN, y, CONTENT_WIDTH, 73, '#f7f9fc');
  text(MARGIN + 12, y + 10, 'How to read this report', 8, COLORS.navy, 'F2');
  drawWrapped('Human-classified visits require a recognized browser and no automation, hosting, anonymity, or infrastructure-city review signal. Strong crawler signatures, stored automation flags, webdriver flags, high-rate sessions, and ASN-identified hosting/cloud or social-platform service networks count as Automated. Pinterestbot requires reverse and forward DNS verification. City-only and anonymous-network signals remain in Network Review because they do not prove automation; generic ISP or business ASN ownership is not enough to label a visit Automated. Visits are page openings, not unique people. Geography includes human-classified visits only.', MARGIN + 12, y + 26, CONTENT_WIDTH - 24, 7.5, COLORS.muted, 11, 4);

  // ASN and network classification details are included for the exact report
  // period. Do not expose visitor IP addresses in the downloadable report.
  y = beginPage('Network verification and ASN results', 'Server-enriched IPinfo results and the resulting traffic classification');
  const networkMetricGap = 8;
  const networkMetricWidth = (CONTENT_WIDTH - networkMetricGap * 3) / 4;
  [
    ['Visits w/ ASN', visits.filter((visit) => String(visit.asn || '').trim()).length, COLORS.blue],
    ['Service-network', serviceNetworkVisits, COLORS.orange],
    ['Network Review', networkReviewVisits, COLORS.purple],
    ['Unclassified', unclassifiedOnlyVisits, COLORS.gray]
  ].forEach((metric, index) => metricCard(MARGIN + index * (networkMetricWidth + networkMetricGap), y, networkMetricWidth, metric[0], metric[1], metric[2]));
  y += 72;
  y = heading('IPinfo lookup coverage', MARGIN, y);
  const lookupRows = [
    ['Completed with ASN', networkCheckCounts.checked],
    ['Completed without ASN', networkCheckCounts['no-asn']],
    ['Unavailable / retry later', networkCheckCounts.unavailable],
    ['Pending', networkCheckCounts.pending],
    ['Private IP or no IP', networkCheckCounts['private-ip'] + networkCheckCounts['no-ip']],
    ['Lookup status not recorded', networkCheckCounts.unrecorded]
  ];
  const lookupColumnGap = 12;
  const lookupColumnWidth = (CONTENT_WIDTH - lookupColumnGap) / 2;
  lookupRows.forEach(([label, count], index) => {
    const column = index % 2;
    const row = Math.floor(index / 2);
    const x = MARGIN + column * (lookupColumnWidth + lookupColumnGap);
    const rowY = y + row * 25;
    rect(x, rowY, lookupColumnWidth, 20, row % 2 ? '#f7f9fc' : '#f0f6fb');
    text(x + 7, rowY + 5, label, 7.5, COLORS.ink);
    text(x + lookupColumnWidth - 35, rowY + 5, number(count), 8, COLORS.navy, 'F2');
  });
  y += Math.ceil(lookupRows.length / 2) * 25 + 15;
  y = heading('Network signal totals', MARGIN, y);
  drawWrapped(
    'Hosting/cloud network signal: ' + number(hostingNetworkVisits) + ' visits. Social-platform service network signal: ' + number(socialPlatformNetworkVisits) + ' visits. These network signal counts can overlap. Anonymous VPN, proxy, or relay signals: ' + number(anonymousNetworkVisits) + '. Infrastructure-associated city hints kept in Network Review: ' + number(infrastructureCityReviewVisits) + '.',
    MARGIN, y, CONTENT_WIDTH, 8, COLORS.ink, 12, 3
  );
  y += 48;
  y = heading('ASN organizations in this period', MARGIN, y);
  if (!asnOwnerRows.length) {
    text(MARGIN, y + 5, 'No ASN organization details are stored for visits in this period.', 8, COLORS.muted);
    y += 24;
  } else {
    const asnColumns = [
      { label: 'ASN / ORGANIZATION', width: 235 },
      { label: 'NETWORK TYPE', width: 83 },
      { label: 'CLASSIFICATION', width: 102 },
      { label: 'VISITS', width: CONTENT_WIDTH - 420 }
    ];
    rect(MARGIN, y - 2, CONTENT_WIDTH, 17, '#edf3f8');
    let columnX = MARGIN;
    asnColumns.forEach((column) => {
      text(columnX + 4, y + 1, column.label, 6.4, COLORS.navy, 'F2');
      columnX += column.width;
    });
    y += 20;
    asnOwnerRows.forEach((row, index) => {
      const ownerLabel = (row.asn ? row.asn + '  ' : '') + row.organization;
      drawWrapped(ownerLabel, MARGIN + 4, y, asnColumns[0].width - 8, 7, COLORS.ink, 8.5, 2);
      text(MARGIN + asnColumns[0].width + 4, y + 2, toAscii(row.networkType).slice(0, 18), 6.8, COLORS.ink);
      text(MARGIN + asnColumns[0].width + asnColumns[1].width + 4, y + 2, row.classification, 6.8, row.classification === 'Automated' ? COLORS.orange : COLORS.purple);
      text(MARGIN + CONTENT_WIDTH - 35, y + 2, number(row.visits), 7, COLORS.ink, 'F2');
      if (index % 2 === 1) rect(MARGIN, y + 16, CONTENT_WIDTH, 0.4, '#edf1f6');
      y += 21;
    });
  }
  const asnNoteY = Math.min(y + 8, PAGE_HEIGHT - 87);
  rect(MARGIN, asnNoteY, CONTENT_WIDTH, 58, '#f7f9fc');
  text(MARGIN + 10, asnNoteY + 8, 'Classification rules and limits', 8, COLORS.navy, 'F2');
  drawWrapped('ASN/IPinfo checks are performed by the backend and their results are stored on page_visits. Counts here are visit records, not unique IP lookups; one IP result may update multiple visit records. Hosting/cloud and identified social-platform service networks count as Automated. A generic ISP/business ASN does not prove automation. VPN/proxy/relay and infrastructure-city hints remain in Network Review unless stronger evidence identifies automation. Human-classified is an estimate from available browser and network signals, not a count of verified individuals. The table omits visitor IP addresses.', MARGIN + 10, asnNoteY + 23, CONTENT_WIDTH - 20, 7.2, COLORS.muted, 10, 4);

  // Network Review stays a distinct, auditable category and is never rolled into Automated here.
  y = beginPage('Network Review reasons', 'Review visits remain separate from Human and Automated classifications');
  const networkReviewReasonRows = [
    { label: 'Infrastructure-associated city hint', count: networkReviewReasonTotals.infrastructureCity, description: 'A city can host data-center infrastructure; the city alone does not establish automation.', color: COLORS.amber },
    { label: 'Anonymous network signal', count: networkReviewReasonTotals.anonymousNetwork, description: 'VPN, proxy, relay, or anonymous-network metadata is present, without proof of a bot.', color: COLORS.purple },
    { label: 'Unverified crawler identity', count: networkReviewReasonTotals.unverifiedCrawler, description: 'Pinterestbot-like user agent was not verified by reverse and forward DNS.', color: COLORS.orange },
    { label: 'Other review reason', count: networkReviewReasonTotals.other, description: 'Insufficient or other evidence keeps the visit outside Human and Automated.', color: COLORS.gray }
  ];
  metricCard(MARGIN, y, CONTENT_WIDTH, 'Network Review visits', networkReviewVisits, COLORS.purple);
  y += 64;
  y = heading('Primary reason per review visit', MARGIN, y);
  text(MARGIN, y, 'Reason', 7, COLORS.muted, 'F2');
  text(MARGIN + CONTENT_WIDTH - 56, y, 'VISITS', 7, COLORS.muted, 'F2');
  y += 15;
  networkReviewReasonRows.forEach((entry, index) => {
    rect(MARGIN, y, CONTENT_WIDTH, 48, index % 2 ? '#f7f9fc' : '#f0f6fb');
    rect(MARGIN, y, 3, 48, entry.color);
    text(MARGIN + 11, y + 6, entry.label, 8.5, COLORS.ink, 'F2');
    text(MARGIN + CONTENT_WIDTH - 45, y + 6, number(entry.count), 9, COLORS.navy, 'F2');
    drawWrapped(entry.description, MARGIN + 11, y + 23, CONTENT_WIDTH - 72, 7.2, COLORS.muted, 10, 2);
    y += 55;
  });
  const reviewTotalCheck = networkReviewReasonRows.reduce((total, item) => total + item.count, 0);
  drawWrapped(
    'The four primary-reason counts sum to ' + number(reviewTotalCheck) + ' of ' + number(networkReviewVisits) + ' Network Review visits. Each record is assigned to one primary reason in this table (anonymous network, then unverified crawler, then infrastructure city, then other). A record may still carry more than one underlying signal. These records are not counted as Automated unless stronger automation or service-network evidence exists.',
    MARGIN, Math.min(y + 4, PAGE_HEIGHT - 77), CONTENT_WIDTH, 7.5, COLORS.muted, 11, 5
  );

  // Traffic trend chart plus a compact, machine-readable exact-count table.
  y = beginPage('Website traffic over time', 'Distinct colors identify human-classified, automated, and review/unclassified visits');
  const classificationSeries = [
    { key: 'human', label: 'Human-classified', color: COLORS.blue },
    { key: 'automated', label: 'Automated', color: COLORS.orange },
    { key: 'unclassified', label: 'Unclassified / review', color: COLORS.gray }
  ];
  y = addGroupedChart('Visits by time interval', trend, classificationSeries, MARGIN, y, CONTENT_WIDTH, 167);
  y += 10;
  y = addIntervalTable('Exact values by interval', trend, [
    { key: 'human', label: 'Human-classified', color: COLORS.blue },
    { key: 'automated', label: 'Automated', color: COLORS.orange },
    { key: 'unclassified', label: 'Unclassified / review', color: COLORS.gray },
    { key: 'total', label: 'Total', color: COLORS.navy }
  ], MARGIN, y, CONTENT_WIDTH);
  const reviewCitySummary = infrastructureCityCounts.slice(0, 4)
    .map((entry) => entry.label + ' (' + number(entry.count) + ')')
    .join('; ');
  const reviewNote = [
    'Automated includes strong crawler/automation signatures, stored automation flags, webdriver signals, and high-rate sessions. Pinterestbot is automated only after reverse and forward DNS verification.',
    'Network Review includes anonymous-network signals, infrastructure-associated city hints, and unverified Pinterestbot matches. ASN-identified hosting/cloud and social-platform service networks move to Automated.',
    'Network-review visits: ' + number(networkReviewVisits) + '. Possible infrastructure city hints: ' + (reviewCitySummary || 'none') + '.',
    'City or ASN alone does not prove automation or identify a social platform; these visits remain outside Human until stronger evidence clears the review signal.'
  ].join(' ');
  drawWrapped(reviewNote, MARGIN, Math.min(y + 5, PAGE_HEIGHT - 58), CONTENT_WIDTH, 7.5, COLORS.muted, 11, 4);

  // Page 3: category chart uses the requested content colors and human-classified visits only.
  y = beginPage('Visits by category', 'Article, gallery, and video counts include human-classified traffic only');
  const categorySeries = [
    { key: 'article', label: 'Article', color: COLORS.amber },
    { key: 'gallery', label: 'Gallery', color: COLORS.orange },
    { key: 'video', label: 'Video', color: COLORS.red }
  ];
  y = addGroupedChart('Human-classified visits by category over time', trend, categorySeries, MARGIN, y, CONTENT_WIDTH, 185);
  y += 18;
  y = heading('Category totals', MARGIN, y);
  const catRows = [
    { label: 'Article', count: articleTotal, color: COLORS.amber },
    { label: 'Gallery', count: galleryTotal, color: COLORS.orange },
    { label: 'Video', count: videoTotal, color: COLORS.red }
  ];
  const catMax = Math.max(1, ...catRows.map((entry) => entry.count));
  catRows.forEach((entry) => {
    text(MARGIN, y, entry.label, 9, COLORS.ink, 'F2');
    rect(MARGIN + 82, y + 2, CONTENT_WIDTH - 143, 11, '#edf2f7');
    if (entry.count) rect(MARGIN + 82, y + 2, (CONTENT_WIDTH - 143) * entry.count / catMax, 11, entry.color);
    text(PAGE_WIDTH - MARGIN - 45, y, number(entry.count), 9, COLORS.ink, 'F2');
    y += 26;
  });
  y += 10;
  y = heading('Most visited pages', MARGIN, y);
  const topPages = pageCounts.slice(0, 8);
  if (!topPages.length) text(MARGIN, y, 'No page-path records in this period.', 8, COLORS.muted);
  topPages.forEach((entry, index) => {
    const path = entry.label.length > 66 ? entry.label.slice(0, 63) + '...' : entry.label;
    text(MARGIN, y, String(index + 1) + '.', 8, COLORS.muted);
    text(MARGIN + 20, y, path, 8, COLORS.ink);
    text(PAGE_WIDTH - MARGIN - 43, y, number(entry.count), 8, COLORS.ink, 'F2');
    y += 18;
  });
  drawWrapped('Category totals can be lower than total human-classified visits because only recognized content routes are included.', MARGIN, Math.min(y + 4, PAGE_HEIGHT - 54), CONTENT_WIDTH, 7.5, COLORS.muted, 11, 2);

  // QR performance combines the attribution source with the landing route so
  // the three QR entry points remain measurable in every report period.
  const qrTotal = [...qrTypeTotals.values()].reduce((sum, count) => sum + count, 0);
  const qrMetricCards = [
    ['QR scans', qrTotal, COLORS.blue],
    ['Main Page', qrTypeTotals.get('QR Scan - Main Page') || 0, COLORS.teal],
    ['Location Gallery', qrTypeTotals.get('QR Scan - Gallery') || 0, COLORS.orange],
    ['Random URL', qrTypeTotals.get('QR Scan - Random') || 0, COLORS.purple],
    ['Other QR landing', qrTypeTotals.get('QR Scan - Other') || 0, COLORS.gray]
  ];
  const qrRowsPerPage = 24;
  const qrPageCount = Math.max(1, Math.ceil(qrLandingRows.length / qrRowsPerPage));
  for (let pageIndex = 0; pageIndex < qrPageCount; pageIndex += 1) {
    y = beginPage(pageIndex ? 'QR scan performance - continued' : 'QR scan performance', 'Source and landing page identify each QR destination');
    if (pageIndex === 0) {
      const qrMetricGap = 6;
      const qrMetricWidth = (CONTENT_WIDTH - qrMetricGap * (qrMetricCards.length - 1)) / qrMetricCards.length;
      qrMetricCards.forEach((metric, index) => metricCard(MARGIN + index * (qrMetricWidth + qrMetricGap), y, qrMetricWidth, metric[0], metric[1], metric[2]));
      y += 70;
    }
    y = heading('Scans by QR type and landing page', MARGIN, y);
    if (!qrLandingRows.length) {
      text(MARGIN, y + 7, 'No QR-attributed visits were recorded in this period.', 8, COLORS.muted);
      y += 28;
    } else {
      const columns = [
        { label: 'QR TYPE', width: 122, key: 'type' },
        { label: 'LANDING PAGE / URL', width: 204, key: 'landingPage' },
        { label: 'HUMAN', width: 39, key: 'human' },
        { label: 'AUTO', width: 43, key: 'automated' },
        { label: 'UNCLASS.', width: 58, key: 'unclassified' },
        { label: 'TOTAL', width: CONTENT_WIDTH - 466, key: 'total' }
      ];
      rect(MARGIN, y - 2, CONTENT_WIDTH, 17, '#edf3f8');
      let columnX = MARGIN;
      columns.forEach((column) => {
        text(columnX + 3, y + 1, column.label, 6.4, COLORS.navy, 'F2');
        columnX += column.width;
      });
      y += 19;
      const rows = qrLandingRows.slice(pageIndex * qrRowsPerPage, (pageIndex + 1) * qrRowsPerPage);
      rows.forEach((row, rowIndex) => {
        columnX = MARGIN;
        columns.forEach((column) => {
          const value = row[column.key];
          if (column.key === 'landingPage') {
            const readablePath = toAscii(value).replace(/\//g, ' / ');
            drawWrapped(readablePath, columnX + 3, y, column.width - 7, 6.8, COLORS.ink, 8, 2);
          } else {
            const cell = column.key === 'type' ? toAscii(value) : number(value);
            text(columnX + 3, y + 2, cell, column.key === 'type' ? 6.8 : 7, COLORS.ink, column.key === 'total' ? 'F2' : 'F1');
          }
          columnX += column.width;
        });
        if (rowIndex % 2 === 1) rect(MARGIN, y + 15, CONTENT_WIDTH, 0.4, '#edf1f6');
        y += 22;
      });
    }
    const qrNoteY = Math.min(y + 6, PAGE_HEIGHT - 65);
    drawWrapped('Main Page means the Main Site QR landing on /. Gallery means a Location Gallery QR. Random URL is identified by utm_source=scan_qr_random. Other QR covers QR-attributed routes outside those groups. Counts include all visits and show Human-classified, Automated, and Unclassified/review splits.', MARGIN, qrNoteY, CONTENT_WIDTH, 7.2, COLORS.muted, 10, 4);
  }

  y = beginPage('QR follow-up engagement', 'Follow-up activity linked to a human-classified QR scan in this report period');
  const qrFollowUpCards = [
    ['Destination views', qrFollowUps.destinationViews, COLORS.amber],
    ['Gallery opens', qrFollowUps.galleryOpens, COLORS.orange],
    ['Location likes', qrFollowUps.locationLikes, COLORS.green],
    ['Location shares', qrFollowUps.locationShares, COLORS.blue],
    ['Route Planner visits', qrFollowUps.routePlannerVisits, COLORS.purple]
  ];
  const qrFollowUpGap = 6;
  const qrFollowUpWidth = (CONTENT_WIDTH - qrFollowUpGap * (qrFollowUpCards.length - 1)) / qrFollowUpCards.length;
  qrFollowUpCards.forEach((metric, index) => metricCard(MARGIN + index * (qrFollowUpWidth + qrFollowUpGap), y, qrFollowUpWidth, metric[0], metric[1], metric[2]));
  y += 78;
  y = heading('Attribution coverage', MARGIN, y);
  const correlatedTotal = qrFollowUps.sessionMatched + qrFollowUps.ipMatched;
  const attributionRows = [
    ['Events linked by shared session ID', qrFollowUps.sessionMatched],
    ['Events linked by same IP within 30 minutes', qrFollowUps.ipMatched],
    ['Total follow-up events linked', correlatedTotal]
  ];
  attributionRows.forEach(([label, count], index) => {
    rect(MARGIN, y, CONTENT_WIDTH, 23, index % 2 ? '#f7f9fc' : '#f0f6fb');
    text(MARGIN + 8, y + 6, label, 7.8, COLORS.ink, index === 2 ? 'F2' : 'F1');
    text(MARGIN + CONTENT_WIDTH - 45, y + 6, number(count), 8, COLORS.navy, 'F2');
    y += 27;
  });
  const qrAttributionNote = 'Counts show logged events after a QR scan, not unique people or proof that the scan caused the action. Session IDs are preferred when present. Current client event writes do not store a shared session ID, so same-IP matches within 30 minutes are estimates and may join different people on a shared network. No IP addresses are printed in this report.';
  drawWrapped(qrAttributionNote, MARGIN, Math.min(y + 8, PAGE_HEIGHT - 72), CONTENT_WIDTH, 7.5, COLORS.muted, 11, 5);

  // One combined table keeps location visits, galleries, interactions, and QR activity together.
  const destinationRowsPerPage = 25;
  const destinationPageCount = Math.max(1, Math.ceil(destinationPerformanceRows.length / destinationRowsPerPage));
  for (let pageIndex = 0; pageIndex < destinationPageCount; pageIndex += 1) {
    y = beginPage(pageIndex ? 'Destination performance - continued' : 'Destination performance', 'Human-classified visits and recorded engagement by destination');
    const columns = [
      { label: 'DESTINATION / CONTENT', key: 'name', width: 176 },
      { label: 'PLACE', key: 'placeVisits', width: 54 },
      { label: 'GALLERY', key: 'galleryVisits', width: 60 },
      { label: 'VIDEO', key: 'videoVisits', width: 52 },
      { label: 'LIKES', key: 'likes', width: 49 },
      { label: 'SHARES', key: 'shares', width: 54 },
      { label: 'QR SCANS', key: 'qrScans', width: CONTENT_WIDTH - 445 }
    ];
    rect(MARGIN, y - 2, CONTENT_WIDTH, 18, '#edf3f8');
    let columnX = MARGIN;
    columns.forEach((column) => {
      text(columnX + 3, y + 1, column.label, 6.1, COLORS.navy, 'F2');
      columnX += column.width;
    });
    y += 21;
    const pageRows = destinationPerformanceRows.slice(pageIndex * destinationRowsPerPage, (pageIndex + 1) * destinationRowsPerPage);
    if (!pageRows.length) {
      text(MARGIN + 4, y + 4, 'No destination or content activity was recorded in this period.', 8, COLORS.muted);
      y += 25;
    }
    pageRows.forEach((row, rowIndex) => {
      columnX = MARGIN;
      columns.forEach((column) => {
        const isName = column.key === 'name';
        const cell = isName ? toAscii(row.name).slice(0, 29) : number(row[column.key] || 0);
        text(columnX + 3, y + 4, cell, isName ? 6.8 : 7, isName ? COLORS.ink : COLORS.navy, isName ? 'F1' : 'F2');
        columnX += column.width;
      });
      line(MARGIN, y + 18, MARGIN + CONTENT_WIDTH, y + 18, rowIndex % 2 ? '#edf1f6' : '#dbe4ee', 0.35);
      y += 22;
    });
    const destinationNoteY = Math.min(y + 9, PAGE_HEIGHT - 75);
    drawWrapped('Place and gallery visits are assigned by saved destination slug or location ID. Video content without a stored place link appears in its own row. QR scans without a destination landing path are shown in an unassigned row. Visit columns include human-classified records only; likes and shares are counts from the saved interaction tables.', MARGIN, destinationNoteY, CONTENT_WIDTH, 7.4, COLORS.muted, 10.5, 5);
  }

  // Audience profile: ranked summaries are easier to scan than copying every dashboard row.
  y = beginPage('Audience and traffic profile', 'Geography and traffic-source counts use human-classified visits; device and operating-system counts include all visits');
  const gap = 24;
  const colWidth = (CONTENT_WIDTH - gap) / 2;
  let leftY = addRankList('Top countries', countryCounts, MARGIN, y, colWidth, { limit: 8, color: COLORS.orange, note: 'Human-classified visits only' });
  leftY = addRankList('Top cities', cityCounts, MARGIN, leftY + 5, colWidth, { limit: 8, color: COLORS.amber, note: 'Human-classified visits only; country shown with city' });
  let rightY = addRankList('Human-only traffic sources', reportSourceCounts, MARGIN + colWidth + gap, y, colWidth, { limit: 7, color: [COLORS.blue, COLORS.teal, COLORS.purple, COLORS.cyan, COLORS.green, COLORS.amber, COLORS.gray], note: 'Human only; includes QR. Media Partnership source is based on utm_source=media-partnership; landing labels stay in Visit History.' });
  rightY = addRankList('Devices', deviceCounts, MARGIN + colWidth + gap, rightY + 5, colWidth, { limit: 5, color: [COLORS.teal, COLORS.blue, COLORS.purple, COLORS.orange, COLORS.gray] });
  rightY = addRankList('Operating systems', osCounts, MARGIN + colWidth + gap, rightY + 5, colWidth, { limit: 5, color: [COLORS.purple, COLORS.blue, COLORS.green, COLORS.orange, COLORS.gray] });
  const profileBottom = Math.max(leftY, rightY);
  const definitionY = Math.min(profileBottom + 8, PAGE_HEIGHT - 93);
  rect(MARGIN, definitionY, CONTENT_WIDTH, 54, '#f7f9fc');
  text(MARGIN + 11, definitionY + 8, 'Classification note', 8, COLORS.navy, 'F2');
  drawWrapped('Traffic sources include human-classified Direct, search, partner, social, and QR campaign visits. Device and operating-system breakdowns include all logged visits. QR follow-up activity is summarized separately. Geography excludes automated, Network Review, and unclassified records.', MARGIN + 11, definitionY + 23, CONTENT_WIDTH - 22, 7.5, COLORS.muted, 11, 3);

  // Engagement charts and exact interval counts mirror the Dashboard's daily/monthly view.
  y = beginPage('Likes, shares & comments', 'Likes and comments plus Article, Gallery, and Video share counts');
  y = addEngagementChart('Engagement by time interval', engagementTrend.data, MARGIN, y, CONTENT_WIDTH, 145, engagementTrend.unclassifiedShares);
  y += 4;
  y = addEngagementIntervalTable('Exact values by interval', engagementTrend.data, MARGIN, y, CONTENT_WIDTH);

  // Engagement is aggregated by title/place; no individual personal data is included.
  y = beginPage('Engagement details', 'Counts are grouped by location or video title; ranked lists show up to six leading items');
  const twoCol = (CONTENT_WIDTH - 22) / 2;
  const rowHeight = 186;
  addRankList('Location likes', locationLikeRanks, MARGIN, y, twoCol, { limit: 6, color: COLORS.rose });
  addRankList('Location shares', locationShareRanks, MARGIN + twoCol + 22, y, twoCol, { limit: 6, color: COLORS.green });
  addRankList('Video likes', videoLikeRanks, MARGIN, y + rowHeight, twoCol, { limit: 6, color: COLORS.purple });
  addRankList('Video shares', videoShareRanks, MARGIN + twoCol + 22, y + rowHeight, twoCol, { limit: 6, color: COLORS.cyan });
  const interactionTotal = locationLikes.length + locationShares.length + videoLikes.length + videoShares.length;
  const engagementNoteY = y + rowHeight * 2 + 6;
  rect(MARGIN, engagementNoteY, CONTENT_WIDTH, 51, '#f7f9fc');
  text(MARGIN + 11, engagementNoteY + 8, 'Engagement total: ' + number(interactionTotal), 9, COLORS.navy, 'F2');
  drawWrapped('Location share counts group by location name; video clip shares are included under their saved video title when available. The report does not include IP addresses, emails, or raw share records.', MARGIN + 11, engagementNoteY + 25, CONTENT_WIDTH - 22, 7.5, COLORS.muted, 11, 2);

  // Operational queue is summarized by place and category, not raw comments.
  y = beginPage('Audience and pending activity', 'A compact operational snapshot for the selected period');
  const pendingCards = [
    ['Subscribers', subscribers.length, COLORS.blue],
    ['Active', activeSubscribers, COLORS.green],
    ['Pending comments', pendingComments.length, COLORS.orange],
    ['Suggestions', suggestions.length, COLORS.purple]
  ];
  pendingCards.forEach((metric, index) => metricCard(MARGIN + index * (cardWidth + cardGap), y, cardWidth, metric[0], metric[1], metric[2]));
  y += 82;
  const pendingColWidth = (CONTENT_WIDTH - 22) / 2;
  let pendingLeft = addRankList('Pending comments by location', commentRanks, MARGIN, y, pendingColWidth, { limit: 12, color: COLORS.orange, note: 'Comment text is omitted; counts represent unanswered comments' });
  let pendingRight = addRankList('Pending suggestions', suggestionRanks, MARGIN + pendingColWidth + 22, y, pendingColWidth, { limit: 12, color: COLORS.purple, note: 'Grouped by category and suggested place' });
  const pendingBottom = Math.max(pendingLeft, pendingRight);
  const closingY = Math.min(pendingBottom + 17, PAGE_HEIGHT - 103);
  line(MARGIN, closingY, PAGE_WIDTH - MARGIN, closingY, COLORS.grid, 0.7);
  drawWrapped('Report design: summarized counts, ranked highlights, and labeled chart values are kept as selectable text for screen readers, searching, copying, and AI-assisted review. Personal subscriber details and raw comment content are excluded.', MARGIN, closingY + 10, CONTENT_WIDTH, 7.5, COLORS.muted, 11, 4);

  // Partner status is a current directory snapshot, independent of the report period.
  const isAllLocationScope = (request) => (
    String(request.request_scope || '').toLowerCase() === 'all'
    || (Array.isArray(request.requested_locations) && request.requested_locations.some((name) => (
      reportSlug(name) === 'all-published-locations'
    )))
  );
  const allScopeCount = approvedPhotographyPartners.filter(isAllLocationScope).length;
  const shortText = (value, maxLength) => {
    const clean = toAscii(value);
    return clean.length > maxLength ? clean.slice(0, maxLength - 3) + '...' : clean;
  };
  const addPartnerDirectory = (records, approved) => {
    const pageSize = 7;
    const title = approved ? 'Active Media Partners' : 'Pending Photography Requests';
    const color = approved ? COLORS.green : COLORS.orange;
    for (let index = 0; index < Math.max(1, Math.ceil(records.length / pageSize)); index += 1) {
      y = beginPage(index ? title + ' - continued' : title);
      if (index === 0 && approved) {
        [
          ['Active partners', records.length, COLORS.green],
          ['All locations', allScopeCount, COLORS.blue],
          ['Selected locations', records.length - allScopeCount, COLORS.purple],
          ['Pending requests', pendingPhotographyRequests.length, COLORS.orange]
        ].forEach((metric, metricIndex) => metricCard(MARGIN + metricIndex * (cardWidth + cardGap), y, cardWidth, metric[0], metric[1], metric[2]));
        y += 75;
      }
      y = heading(approved ? 'Active partner directory' : 'Pending request directory', MARGIN, y);
      const pageRows = records.slice(index * pageSize, (index + 1) * pageSize);
      if (!pageRows.length) {
        drawWrapped(approved ? 'No approved media partners are currently recorded.' : 'No pending photography requests are currently recorded.', MARGIN, y + 6, CONTENT_WIDTH, 9, COLORS.muted, 13, 2);
      }
      pageRows.forEach((request, rowIndex) => {
        const rowTop = y + rowIndex * 76;
        rect(MARGIN, rowTop, CONTENT_WIDTH, 70, rowIndex % 2 ? '#f7f9fc' : '#f0f6fb');
        rect(MARGIN, rowTop, 3, 70, color);
        const names = Array.isArray(request.requested_locations) ? request.requested_locations : [];
        const scope = isAllLocationScope(request) ? 'All Published Locations' : `${names.length} selected${names.length ? ': ' + names.slice(0, 3).join(', ') : ''}${names.length > 3 ? ', ...' : ''}`;
        const dateValue = approved ? request.reviewed_at : request.created_at;
        const date = dateValue && Number.isFinite(Date.parse(dateValue)) ? new Date(dateValue).toLocaleDateString('en-US') : 'Date unavailable';
        drawWrapped(shortText(request.organisation || 'Unnamed organisation', 100), MARGIN + 11, rowTop + 5, CONTENT_WIDTH - 22, 10, COLORS.navy, 11, 1);
        text(MARGIN + 11, rowTop + 19, (approved ? 'APPROVED' : 'PENDING') + '  |  ' + date, 7, color, 'F2');
        drawWrapped('Website: ' + shortText(request.publication_url || 'Not provided', 84), MARGIN + 11, rowTop + 31, CONTENT_WIDTH - 22, 7.5, COLORS.ink, 10, 1);
        drawWrapped('Scope: ' + shortText(scope, 100), MARGIN + 11, rowTop + 44, CONTENT_WIDTH - 22, 7.5, COLORS.muted, 10, 1);
        drawWrapped('Intended use: ' + shortText(request.intended_use || 'Not provided', 100), MARGIN + 11, rowTop + 57, CONTENT_WIDTH - 22, 7.5, COLORS.muted, 10, 1);
      });
      drawWrapped('Current status snapshot; partner contact emails are omitted.', MARGIN, PAGE_HEIGHT - 57, CONTENT_WIDTH, 7, COLORS.muted, 10, 1);
    }
  };
  addPartnerDirectory(approvedPhotographyPartners, true);
  if (pendingPhotographyRequests.length) addPartnerDirectory(pendingPhotographyRequests, false);

  pages.push(operations.join('\n'));
  pages.forEach((page, index) => {
    const footerColor = rgb(COLORS.muted).join(' ');
    const footer = footerColor + ' rg BT /F1 7 Tf 1 0 0 1 ' + MARGIN + ' 19 Tm (My Journal View - ' + escapePdfText(reportLabel || 'Dashboard report') + ') Tj ET\n'
      + footerColor + ' rg BT /F1 7 Tf 1 0 0 1 ' + (PAGE_WIDTH - MARGIN - 58) + ' 19 Tm (Page ' + (index + 1) + ' of ' + pages.length + ') Tj ET';
    pages[index] = page + '\n' + footer;
  });

  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R /Lang (en-US) >>';
  const regularFontId = 3;
  const boldFontId = 4;
  objects[regularFontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[boldFontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
  const pageRefs = [];
  pages.forEach((content, index) => {
    const pageId = 5 + index * 2;
    const contentId = pageId + 1;
    pageRefs.push(pageId + ' 0 R');
    const stream = content + '\n';
    objects[pageId] = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + PAGE_WIDTH + ' ' + PAGE_HEIGHT + '] /Resources << /Font << /F1 ' + regularFontId + ' 0 R /F2 ' + boldFontId + ' 0 R >> >> /Contents ' + contentId + ' 0 R >>';
    objects[contentId] = '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream';
  });
  objects[2] = '<< /Type /Pages /Kids [' + pageRefs.join(' ') + '] /Count ' + pages.length + ' >>';
  objects[objects.length] = '<< /Title (' + escapePdfText('My Journal View Dashboard Report') + ') /Subject (' + escapePdfText(reportLabel || '') + ') /Creator (My Journal Admin) /Producer (My Journal Admin) >>';
  const infoId = objects.length - 1;

  let pdf = '%PDF-1.4\n%PDF-ASCII\n';
  const offsets = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = pdf.length;
    pdf += id + ' 0 obj\n' + objects[id] + '\nendobj\n';
  }
  const xrefOffset = pdf.length;
  pdf += 'xref\n0 ' + objects.length + '\n0000000000 65535 f \n';
  for (let id = 1; id < objects.length; id += 1) pdf += String(offsets[id]).padStart(10, '0') + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + objects.length + ' /Root 1 0 R /Info ' + infoId + ' 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
  return new Blob([pdf], { type: 'application/pdf' });
};

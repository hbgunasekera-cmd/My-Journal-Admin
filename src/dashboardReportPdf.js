const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 42;

const COLORS = {
  navy: '#172554',
  ink: '#1e293b',
  muted: '#64748b',
  grid: '#e2e8f0',
  blue: '#60a5fa',
  purple: '#c084fc',
  gray: '#94a3b8',
  gold: '#eab308',
  orange: '#f97316',
  red: '#ef4444',
  green: '#22c55e',
  cyan: '#06b6d4',
  rose: '#f43f5e'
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
  return [0, 2, 4].map((index) => (parseInt(value.slice(index, index + 2), 16) / 255).toFixed(3)).join(' ');
};

const makeCounts = (records, getter) => {
  const counts = new Map();
  records.forEach((record) => {
    const value = toAscii(getter(record) || 'Unknown') || 'Unknown';
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  return [...counts.entries()].map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const relatedRecord = (record, relation) => Array.isArray(record?.[relation])
  ? record[relation][0]
  : record?.[relation];

const aggregateInteractions = (records, nameGetter, detailGetter = () => '') => {
  const groups = new Map();
  records.forEach((record) => {
    const label = toAscii(nameGetter(record) || 'Unknown') || 'Unknown';
    const detail = toAscii(detailGetter(record) || '');
    const key = `${label}\u0000${detail}`;
    const current = groups.get(key) || { label, detail, count: 0 };
    current.count += 1;
    groups.set(key, current);
  });
  return [...groups.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

const formatDate = (date) => date instanceof Date && Number.isFinite(date.getTime())
  ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
  : '';

const buildTrend = (visits, periodType, rangeStart) => {
  const valid = visits.map((visit) => ({
    visit,
    date: new Date(visit.created_at)
  })).filter(({ date }) => Number.isFinite(date.getTime()));
  if (!valid.length) return [];

  const groups = new Map();
  const add = (key, label, visit) => {
    const value = groups.get(key) || { key, label, total: 0, human: 0, automated: 0, unclassified: 0, article: 0, gallery: 0, video: 0 };
    value.total += 1;
    if (visit.isHuman) {
      value.human += 1;
      if (['article', 'gallery', 'video'].includes(visit.category)) value[visit.category] += 1;
    }
    else if (visit.isBot) value.automated += 1;
    else value.unclassified += 1;
    groups.set(key, value);
  };

  const { firstYear, lastYear } = valid.reduce((years, { date }) => ({
    firstYear: Math.min(years.firstYear, date.getFullYear()),
    lastYear: Math.max(years.lastYear, date.getFullYear())
  }), { firstYear: Infinity, lastYear: -Infinity });

  valid.forEach(({ visit, date }) => {
    if (periodType === 'daily') {
      const hour = date.getHours();
      add(String(hour).padStart(2, '0'), `${String(hour).padStart(2, '0')}:00`, visit);
    } else if (periodType === 'monthly') {
      const day = date.getDate();
      add(String(day).padStart(2, '0'), String(day), visit);
    } else if (periodType === 'yearly') {
      const month = date.getMonth();
      add(String(month).padStart(2, '0'), date.toLocaleDateString(undefined, { month: 'short' }), visit);
    } else {
      const year = date.getFullYear();
      if (lastYear - firstYear >= 3) {
        add(String(year), String(year), visit);
      } else {
        const month = date.getMonth() + 1;
        const key = `${year}-${String(month).padStart(2, '0')}`;
        add(key, date.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }), visit);
      }
    }
  });

  const ensureBucket = (key, label) => {
    if (!groups.has(key)) groups.set(key, { key, label, total: 0, human: 0, automated: 0, unclassified: 0, article: 0, gallery: 0, video: 0 });
  };
  if (periodType === 'daily' && rangeStart) {
    for (let hour = 0; hour < 24; hour += 1) {
      const key = String(hour).padStart(2, '0');
      ensureBucket(key, `${key}:00`);
    }
  } else if (periodType === 'monthly' && rangeStart) {
    const monthDays = new Date(rangeStart.getFullYear(), rangeStart.getMonth() + 1, 0).getDate();
    for (let day = 1; day <= monthDays; day += 1) {
      const key = String(day).padStart(2, '0');
      ensureBucket(key, String(day));
    }
  } else if (periodType === 'yearly' && rangeStart) {
    for (let month = 0; month < 12; month += 1) {
      const key = String(month).padStart(2, '0');
      ensureBucket(key, new Date(rangeStart.getFullYear(), month, 1).toLocaleDateString(undefined, { month: 'short' }));
    }
  } else if (periodType === 'overall' && valid.length) {
    if (lastYear - firstYear >= 3) {
      for (let year = firstYear; year <= lastYear; year += 1) ensureBucket(String(year), String(year));
    } else {
      const { firstTimestamp, lastTimestamp } = valid.reduce((range, { date }) => ({
        firstTimestamp: Math.min(range.firstTimestamp, date.getTime()),
        lastTimestamp: Math.max(range.lastTimestamp, date.getTime())
      }), { firstTimestamp: Infinity, lastTimestamp: -Infinity });
      const firstDate = new Date(firstTimestamp);
      const lastDate = new Date(lastTimestamp);
      for (let date = new Date(firstDate.getFullYear(), firstDate.getMonth(), 1); date <= lastDate; date.setMonth(date.getMonth() + 1)) {
        const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
        ensureBucket(key, date.toLocaleDateString(undefined, { month: 'short', year: '2-digit' }));
      }
    }
  }

  return [...groups.values()].sort((a, b) => a.key.localeCompare(b.key));
};

export const createDashboardReportPdf = ({
  reportLabel,
  periodType,
  rangeStart,
  visits = [],
  locationLikes = [],
  locationShares = [],
  videoLikes = [],
  videoShares = [],
  subscribers = [],
  comments = [],
  suggestions = []
}) => {
  const pages = [];
  let operations = [];
  let cursorY = 0;

  const rect = (x, top, width, height, color) => {
    const [r, g, b] = rgb(color);
    const bottom = PAGE_HEIGHT - top - height;
    operations.push(`${r} ${g} ${b} rg ${x.toFixed(2)} ${bottom.toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`);
  };

  const line = (x1, top1, x2, top2, color = COLORS.grid, width = 0.7) => {
    const [r, g, b] = rgb(color);
    operations.push(`${r} ${g} ${b} RG ${width} w ${x1.toFixed(2)} ${(PAGE_HEIGHT - top1).toFixed(2)} m ${x2.toFixed(2)} ${(PAGE_HEIGHT - top2).toFixed(2)} l S`);
  };

  const text = (x, top, value, size = 9, color = COLORS.ink) => {
    const [r, g, b] = rgb(color);
    const y = PAGE_HEIGHT - top - size;
    operations.push(`BT /F1 ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfText(value)}) Tj ET`);
  };

  const wrap = (value, maxLength = 88) => {
    const words = toAscii(value).split(' ').filter(Boolean);
    const lines = [];
    let current = '';
    words.forEach((word) => {
      if (current && `${current} ${word}`.length > maxLength) {
        lines.push(current);
        current = word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    });
    if (current) lines.push(current);
    return lines.length ? lines : [''];
  };

  const startPage = () => {
    if (operations.length) pages.push(operations.join('\n'));
    operations = [];
    rect(0, 0, PAGE_WIDTH, 74, COLORS.navy);
    text(MARGIN, 17, 'MY JOURNAL VIEW  /  DASHBOARD REPORT', 10, '#bfdbfe');
    text(MARGIN, 36, reportLabel, 17, '#ffffff');
    cursorY = 96;
  };

  const ensureSpace = (needed = 20) => {
    if (cursorY + needed > PAGE_HEIGHT - 48) startPage();
  };

  const heading = (title, subtitle = '') => {
    ensureSpace(subtitle ? 42 : 30);
    text(MARGIN, cursorY, title, 13, COLORS.navy);
    cursorY += 20;
    if (subtitle) {
      wrap(subtitle, 100).forEach((lineText) => {
        text(MARGIN, cursorY, lineText, 8, COLORS.muted);
        cursorY += 11;
      });
      cursorY += 3;
    }
  };

  const paragraph = (value, color = COLORS.muted) => {
    const lines = wrap(value, 105);
    ensureSpace(lines.length * 12 + 4);
    lines.forEach((lineText) => {
      text(MARGIN, cursorY, lineText, 8.5, color);
      cursorY += 12;
    });
    cursorY += 3;
  };

  const addTable = (title, rows, { maxRows = Infinity, emptyText = 'No records for this period.' } = {}) => {
    ensureSpace(48);
    text(MARGIN, cursorY, title, 9.5, COLORS.ink);
    cursorY += 16;
    line(MARGIN, cursorY, PAGE_WIDTH - MARGIN, cursorY, COLORS.grid, 0.9);
    cursorY += 5;
    if (!rows.length) {
      paragraph(emptyText);
      cursorY += 2;
      return;
    }
    rows.slice(0, maxRows).forEach((row) => {
      const label = typeof row === 'string' ? row : row.label;
      const detail = typeof row === 'string' ? '' : row.detail;
      const count = typeof row === 'string' ? '' : row.count;
      const lines = wrap(label, 74);
      const detailLines = detail ? wrap(detail, 74) : [];
      const rowHeight = (lines.length + detailLines.length) * 10 + 7;
      ensureSpace(rowHeight);
      lines.forEach((lineText, index) => text(MARGIN, cursorY + index * 10, lineText, 8, COLORS.ink));
      detailLines.forEach((lineText, index) => text(MARGIN + 8, cursorY + (lines.length + index) * 10, lineText, 7, COLORS.muted));
      if (count !== '') text(PAGE_WIDTH - MARGIN - 36, cursorY, Number(count).toLocaleString(), 8.5, COLORS.ink);
      cursorY += rowHeight;
      line(MARGIN, cursorY - 3, PAGE_WIDTH - MARGIN, cursorY - 3, '#f1f5f9', 0.45);
    });
    if (rows.length > maxRows) paragraph(`Showing ${maxRows} of ${rows.length} entries.`);
    cursorY += 6;
  };

  const addBars = (title, rows, color, { limit = 8 } = {}) => {
    if (!rows.length) return;
    const shown = rows.slice(0, limit);
    ensureSpace(35 + shown.length * 18);
    text(MARGIN, cursorY, title, 9.5, COLORS.ink);
    cursorY += 17;
    const maxValue = Math.max(1, ...shown.map((row) => row.count));
    const labelWidth = 172;
    const barWidth = PAGE_WIDTH - MARGIN * 2 - labelWidth - 42;
    shown.forEach((row) => {
      const label = toAscii(row.label);
      text(MARGIN, cursorY + 2, label.length > 27 ? `${label.slice(0, 26)}...` : label, 7.5, COLORS.muted);
      rect(MARGIN + labelWidth, cursorY, barWidth * row.count / maxValue, 10, color);
      text(MARGIN + labelWidth + barWidth + 7, cursorY + 1, row.count.toLocaleString(), 7.5, COLORS.ink);
      cursorY += 18;
    });
    cursorY += 5;
  };

  const addGroupedChart = (title, data, series) => {
    ensureSpace(220);
    text(MARGIN, cursorY, title, 9.5, COLORS.ink);
    cursorY += 15;
    series.forEach((item, index) => {
      const legendX = MARGIN + index * 125;
      rect(legendX, cursorY, 8, 8, item.color);
      text(legendX + 12, cursorY - 1, item.label, 7, COLORS.muted);
    });
    cursorY += 16;
    const chartTop = cursorY;
    const chartHeight = 125;
    const chartWidth = PAGE_WIDTH - MARGIN * 2;
    const maxValue = Math.max(1, ...data.map((item) => series.reduce((sum, itemSeries) => sum + (item[itemSeries.key] || 0), 0)));
    const step = Math.max(1, Math.ceil(maxValue / 4));
    const axisMax = step * 4;
    [0, 1, 2, 3, 4].forEach((tick) => {
      const y = chartTop + chartHeight - (tick * step / axisMax) * chartHeight;
      line(MARGIN + 25, y, MARGIN + chartWidth, y, tick === 0 ? '#94a3b8' : COLORS.grid, tick === 0 ? 0.8 : 0.45);
      text(MARGIN, y - 4, String(tick * step), 6.5, COLORS.muted);
    });
    const plotLeft = MARGIN + 29;
    const plotWidth = chartWidth - 30;
    const slotWidth = plotWidth / Math.max(data.length, 1);
    const barWidth = Math.max(1.5, Math.min(9, slotWidth * 0.19));
    data.forEach((item, index) => {
      const center = plotLeft + (index + 0.5) * slotWidth;
      const groupWidth = series.length * barWidth + (series.length - 1) * 2;
      const startX = center - groupWidth / 2;
      series.forEach((itemSeries, seriesIndex) => {
        const value = item[itemSeries.key] || 0;
        const height = value / axisMax * chartHeight;
        rect(startX + seriesIndex * (barWidth + 2), chartTop + chartHeight - height, barWidth, height, itemSeries.color);
      });
      const interval = data.length > 24 ? 5 : data.length > 12 ? 3 : data.length > 8 ? 2 : 1;
      if (index % interval === 0 || index === data.length - 1) {
        const label = toAscii(item.label).slice(0, 8);
        text(center - Math.min(16, label.length * 2), chartTop + chartHeight + 5, label, 6.5, COLORS.muted);
      }
    });
    cursorY = chartTop + chartHeight + 23;
  };

  const totalVisits = visits.length;
  const humanVisits = visits.filter((visit) => visit.isHuman);
  const automatedVisits = visits.filter((visit) => visit.isBot);
  const unclassifiedVisits = totalVisits - humanVisits.length - automatedVisits.length;
  const categories = [
    { label: 'Article', count: humanVisits.filter((visit) => visit.category === 'article').length },
    { label: 'Gallery', count: humanVisits.filter((visit) => visit.category === 'gallery').length },
    { label: 'Video', count: humanVisits.filter((visit) => visit.category === 'video').length }
  ];
  const countryCounts = makeCounts(humanVisits, (visit) => visit.country || 'Unknown');
  const cityCounts = makeCounts(humanVisits.filter((visit) => visit.city), (visit) => `${visit.city}, ${visit.country || 'Unknown'}`);
  const sourceCounts = makeCounts(visits, (visit) => visit.source || 'Unclassified');
  const deviceCounts = makeCounts(visits, (visit) => visit.device || 'Unknown');
  const osCounts = makeCounts(visits, (visit) => visit.os || 'Unknown');
  const pageCounts = makeCounts(visits, (visit) => visit.normalizedPagePath || visit.page_path || 'Unknown');
  const trend = buildTrend(visits, periodType, rangeStart);

  startPage();
  paragraph(`Generated ${new Date().toLocaleString()}  |  ${visits.length.toLocaleString()} logged visits in scope`);
  const kpis = [
    ['Logged visits', totalVisits],
    ['Human visits', humanVisits.length],
    ['Automated visits', automatedVisits.length],
    ['Unclassified', unclassifiedVisits]
  ];
  const cardGap = 9;
  const cardWidth = (PAGE_WIDTH - MARGIN * 2 - cardGap * 3) / 4;
  kpis.forEach(([label, value], index) => {
    const x = MARGIN + index * (cardWidth + cardGap);
    rect(x, cursorY, cardWidth, 46, '#f1f5f9');
    text(x + 8, cursorY + 7, label, 7, COLORS.muted);
    text(x + 8, cursorY + 21, Number(value).toLocaleString(), 14, COLORS.navy);
  });
  cursorY += 62;

  heading('Traffic Intelligence', 'Traffic classification, source, device, platform, operating system, and page-path breakdowns.');
  addGroupedChart('Visit classification over time', trend, [
    { key: 'human', label: 'Human', color: COLORS.blue },
    { key: 'automated', label: 'Automated', color: COLORS.purple },
    { key: 'unclassified', label: 'Unclassified', color: COLORS.gray }
  ]);
  addTable('Visit chart data by time interval', trend.map((item) => ({
    label: item.label,
    detail: `Human ${item.human}; Automated ${item.automated}; Unclassified ${item.unclassified}`,
    count: item.total
  })));
  addBars('Top traffic sources', sourceCounts, COLORS.blue);
  addTable('Traffic sources (all)', sourceCounts);
  addTable('Device types', deviceCounts);
  addTable('Operating systems', osCounts);
  addTable('Page paths', pageCounts);

  heading('Visit Geography', 'Country and city counts include only visits classified as human.');
  addBars('Human visits by country', countryCounts, COLORS.orange);
  addTable('Countries', countryCounts);
  addTable('Cities', cityCounts);

  heading('Visits by category', 'Only human-classified visits to matching article, gallery, and video routes are included.');
  addGroupedChart('Human visits by content category', trend, [
    { key: 'article', label: 'Article', color: COLORS.gold },
    { key: 'gallery', label: 'Gallery', color: COLORS.orange },
    { key: 'video', label: 'Video', color: COLORS.red }
  ]);
  addTable('Category chart data by time interval', trend.map((item) => ({
    label: item.label,
    detail: `Article ${item.article}; Gallery ${item.gallery}; Video ${item.video}`,
    count: item.article + item.gallery + item.video
  })));
  addTable('Human visits by category', categories);

  const locationName = (record) => {
    if (String(record.type || '').trim().toLowerCase() === 'video') {
      return record.video_title || (record.video_id ? `Video clip ${record.video_id}` : 'Video clip');
    }
    return relatedRecord(record, 'travel_bucket_list')?.place_name || 'Unknown Location';
  };
  const videoName = (record) => relatedRecord(record, 'hub_videos')?.title || record.video_title || (record.video_id ? `Video ${record.video_id}` : 'Unknown Video');
  const locationLikesList = aggregateInteractions(locationLikes, locationName, (record) => relatedRecord(record, 'travel_bucket_list')?.category || '');
  const locationSharesList = aggregateInteractions(locationShares, locationName, (record) => `${String(record.type || '').trim().toLowerCase() === 'video' ? 'Video Clip' : relatedRecord(record, 'travel_bucket_list')?.category || 'Location'} | ${record.country || 'Unknown country'}`);
  const videoLikesList = aggregateInteractions(videoLikes, videoName);
  const videoSharesList = aggregateInteractions(videoShares, videoName);

  heading('Location Likes');
  addBars('Most liked locations', locationLikesList, COLORS.rose);
  addTable('Location likes by place', locationLikesList);
  heading('Location Shares');
  addBars('Most shared locations', locationSharesList, COLORS.green);
  addTable('Location shares by place and country', locationSharesList);
  heading('Video Likes');
  addBars('Most liked videos', videoLikesList, COLORS.purple);
  addTable('Video likes by title', videoLikesList);
  heading('Video Shares');
  addBars('Most shared videos', videoSharesList, COLORS.cyan);
  addTable('Video shares by title', videoSharesList);

  const activeSubscribers = subscribers.filter((item) => item.is_active !== false).length;
  const pendingComments = comments.filter((item) => !item.reply_text);
  const approvalRows = suggestions.map((item) => ({
    label: item.place_name || 'Unnamed suggestion',
    detail: item.category || 'New location',
    count: 1
  }));
  const commentRows = pendingComments.map((item) => ({
    label: relatedRecord(item, 'travel_bucket_list')?.place_name || 'General entry',
    detail: item.comment_text || '',
    count: 1
  }));
  const subscriberRows = subscribers.map((item) => ({
    label: item.is_active === false ? 'Inactive subscriber' : 'Active subscriber',
    detail: formatDate(new Date(item.subscribed_at)),
    count: 1
  }));
  heading('Audience and Pending Activity');
  paragraph(`Subscribers: ${subscribers.length.toLocaleString()} total (${activeSubscribers.toLocaleString()} active, ${(subscribers.length - activeSubscribers).toLocaleString()} inactive). Pending comments: ${pendingComments.length.toLocaleString()}. Pending suggestions: ${suggestions.length.toLocaleString()}.`);
  addTable('Subscriber records (email addresses omitted)', subscriberRows, { maxRows: 100 });
  addTable('Pending comments', commentRows, { maxRows: 100 });
  addTable('Pending suggestions', approvalRows, { maxRows: 100 });

  pages.push(operations.join('\n'));
  pages.forEach((page, index) => {
    pages[index] = `${page}\n${rgb(COLORS.muted)} rg BT /F1 7 Tf 1 0 0 1 ${MARGIN} 24 Tm (My Journal View - Dashboard report) Tj ET\n${rgb(COLORS.muted)} rg BT /F1 7 Tf 1 0 0 1 ${PAGE_WIDTH - MARGIN - 54} 24 Tm (Page ${index + 1} of ${pages.length}) Tj ET`;
  });

  const objects = [];
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  const fontId = 3;
  objects[fontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  const pageRefs = [];
  pages.forEach((content, index) => {
    const pageId = 4 + index * 2;
    const contentId = pageId + 1;
    pageRefs.push(`${pageId} 0 R`);
    const stream = `${content}\n`;
    objects[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${contentId} 0 R >>`;
    objects[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`;
  });
  objects[2] = `<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pages.length} >>`;

  let pdf = '%PDF-1.4\n%PDF-ASCII\n';
  const offsets = [0];
  for (let id = 1; id < objects.length; id += 1) {
    offsets[id] = pdf.length;
    pdf += `${id} 0 obj\n${objects[id]}\nendobj\n`;
  }
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objects.length; id += 1) {
    pdf += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return new Blob([pdf], { type: 'application/pdf' });
};

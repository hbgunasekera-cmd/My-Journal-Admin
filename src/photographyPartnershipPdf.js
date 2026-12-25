const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const MARGIN = 36;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

const COLORS = {
  navy: '#050918',
  navyLight: '#101c33',
  teal: '#20c7a1',
  blue: '#0d3150',
  ink: '#182335',
  muted: '#64748b',
  line: '#dbe4ee',
  paper: '#f5f8fc',
  white: '#ffffff'
};

const encoder = new TextEncoder();
const ascii = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\x20-\x7e]/g, '?')
  .replace(/\s+/g, ' ')
  .trim();
const escaped = (value) => ascii(value).replace(/[\\()]/g, '\\$&');
const hexRgb = (hex) => {
  const value = hex.replace('#', '');
  return [0, 2, 4].map((index) => (parseInt(value.slice(index, index + 2), 16) / 255).toFixed(3));
};
const gradientColorAt = (x, y) => {
  const base = [2, 7, 22];
  const tealDistance = ((x - 0.88) / 0.54) ** 2 + ((y - 0.13) / 0.62) ** 2;
  const blueDistance = ((x - 0.28) / 0.58) ** 2 + ((y - 0.9) / 0.68) ** 2;
  const tealWeight = 0.68 * Math.exp(-tealDistance * 1.05);
  const blueWeight = 0.58 * Math.exp(-blueDistance * 1.05);
  const targetTeal = [0, 61, 54];
  const targetBlue = [4, 62, 105];
  const channels = base.map((channel, index) => Math.min(255, Math.round(
    channel
      + (targetTeal[index] - channel) * tealWeight
      + (targetBlue[index] - channel) * blueWeight
  )));
  return `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
};
const drawGradientRect = (commands, x, top, width, height, columns = 54, rows = 24) => {
  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const cellX = x + (column * width) / columns;
      const cellTop = top + (row * height) / rows;
      const cellWidth = width / columns + 0.35;
      const cellHeight = height / rows + 0.35;
      const fill = hexRgb(gradientColorAt((column + 0.5) / columns, (row + 0.5) / rows));
      commands.push(`${fill[0]} ${fill[1]} ${fill[2]} rg ${cellX.toFixed(2)} ${PAGE_HEIGHT - cellTop - cellHeight} ${cellWidth.toFixed(2)} ${cellHeight.toFixed(2)} re f`);
    }
  }
};
const bytesOf = (value) => value instanceof Uint8Array ? value : encoder.encode(value);
const concatenate = (chunks) => {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const result = new Uint8Array(length);
  let offset = 0;
  chunks.forEach((chunk) => {
    result.set(chunk, offset);
    offset += chunk.length;
  });
  return result;
};

const getJpegDimensions = (bytes) => {
  if (!(bytes instanceof Uint8Array) || bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  const frameMarkers = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf]);
  let cursor = 2;
  while (cursor + 4 < bytes.length) {
    if (bytes[cursor] !== 0xff) {
      cursor += 1;
      continue;
    }
    while (bytes[cursor] === 0xff) cursor += 1;
    const marker = bytes[cursor];
    cursor += 1;
    if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (cursor + 1 >= bytes.length) return null;
    const segmentLength = bytes[cursor] * 256 + bytes[cursor + 1];
    if (frameMarkers.has(marker) && cursor + 7 < bytes.length) {
      return {
        height: bytes[cursor + 3] * 256 + bytes[cursor + 4],
        width: bytes[cursor + 5] * 256 + bytes[cursor + 6]
      };
    }
    if (segmentLength < 2) return null;
    cursor += segmentLength;
  }
  return null;
};

const wrapText = (value, maxChars) => {
  const lines = [];
  let line = '';
  const words = ascii(value).split(' ').filter(Boolean);
  words.forEach((word) => {
    if (word.length > maxChars) {
      if (line) lines.push(line);
      line = '';
      for (let cursor = 0; cursor < word.length; cursor += maxChars) lines.push(word.slice(cursor, cursor + maxChars));
      return;
    }
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
    } else line = next;
  });
  if (line) lines.push(line);
  return lines.length ? lines : [''];
};

const getPageGroups = (locations, count) => {
  const groups = [];
  for (let index = 0; index < locations.length; index += count) groups.push(locations.slice(index, index + count));
  return groups;
};

const drawHeroPage = (commands, locations, generatedAt) => {
  const rect = (x, top, width, height, color) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} rg ${x} ${PAGE_HEIGHT - top - height} ${width} ${height} re f`);
  };
  const text = (x, top, value, size, color, font = 'F1') => {
    const [r, g, b] = hexRgb(color);
    commands.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${PAGE_HEIGHT - top - size} Tm (${escaped(value)}) Tj ET`);
  };
  const wrapped = (value, x, top, width, size, color, leading, maxLines = 5) => {
    const maxChars = Math.max(16, Math.floor(width / (size * 0.53)));
    const lines = wrapText(value, maxChars).slice(0, maxLines);
    lines.forEach((line, index) => text(x, top + index * leading, line, size, color));
  };
  const rule = (x1, top, x2, color) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} RG 0.7 w ${x1} ${PAGE_HEIGHT - top} m ${x2} ${PAGE_HEIGHT - top} l S`);
  };

  drawGradientRect(commands, 0, 0, PAGE_WIDTH, 320, 54, 30);
  rect(36, 45, 260, 24, '#141c2f');
  text(49, 52, 'MEDIA & PHOTOGRAPHY PARTNERSHIPS', 7.2, '#84e9cb', 'F2');
  text(36, 96, 'Authentic Photography.', 29, COLORS.white, 'F2');
  text(36, 133, 'Personally Explored', 29, COLORS.white, 'F2');
  text(36, 170, 'Destinations.', 29, COLORS.white, 'F2');
  wrapped('My Journal documents Sri Lanka through personally explored destinations, original photography, destination guides and travel experiences.', 36, 226, 455, 9.5, '#c8d3e2', 15, 3);
  wrapped('We welcome collaborations with hotels, accommodation providers, travel websites, tour operators and tourism-related organisations interested in featuring destination photography and editorial content.', 36, 268, 485, 8, '#94a6bd', 14, 3);

  text(36, 350, 'Partner photo gallery collection', 17, '#11243b', 'F2');
  wrapped('Each gallery links to the My Journal destination photo gallery. Partners can browse the images and copy or download the individual image links for use on their own websites and platforms.', 36, 379, CONTENT_WIDTH, 9, '#475569', 14, 4);
  text(36, 442, 'HOW TO USE THE GALLERY', 8, '#12977f', 'F2');
  const steps = [
    ['01', 'Open the gallery link', 'Open the supplied My Journal Gallery link in a web browser.'],
    ['02', 'Choose the photos', 'The Partner Photo Gallery shows the location photos and a Copy links button.'],
    ['03', 'Download the link list', 'Use Copy links, then download the location photo links as a .txt file.'],
    ['04', 'Embed the photos', 'Use the individual shared photo links in your website or publishing platform.']
  ];
  let y = 466;
  steps.forEach(([number, title, detail]) => {
    rect(36, y, 34, 34, '#e8f6f3');
    text(44, y + 11, number, 9, '#108b75', 'F2');
    text(83, y + 1, title, 9, '#152238', 'F2');
    wrapped(detail, 83, y + 17, 440, 7.5, '#64748b', 11, 2);
    y += 61;
  });
  rule(36, 720, PAGE_WIDTH - 36, '#dbe4ee');
  text(36, 736, `${locations.length.toLocaleString('en-US')} completed location${locations.length === 1 ? '' : 's'} included`, 8.5, '#1e293b', 'F2');
  text(36, 753, `Prepared ${generatedAt}`, 7.5, '#64748b');
  text(36, 798, 'MY JOURNAL  /  AUTHENTIC PHOTOGRAPHY PARTNERSHIPS', 7, '#7b8798');
  text(512, 798, 'PAGE 1', 7, '#7b8798', 'F2');
};

const drawCatalogPage = (commands, locations, pageNumber, pageCount, firstLocationIndex) => {
  const rect = (x, top, width, height, color) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} rg ${x} ${PAGE_HEIGHT - top - height} ${width} ${height} re f`);
  };
  const line = (x1, top1, x2, top2, color = COLORS.line, width = 0.65) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} RG ${width} w ${x1} ${PAGE_HEIGHT - top1} m ${x2} ${PAGE_HEIGHT - top2} l S`);
  };
  const text = (x, top, value, size, color, font = 'F1') => {
    const [r, g, b] = hexRgb(color);
    commands.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${PAGE_HEIGHT - top - size} Tm (${escaped(value)}) Tj ET`);
  };
  const wrapped = (value, x, top, width, size, color, leading, maxLines = 4, font = 'F1') => {
    const maxChars = Math.max(12, Math.floor(width / (size * 0.53)));
    const lines = wrapText(value, maxChars).slice(0, maxLines);
    lines.forEach((lineText, index) => text(x, top + index * leading, lineText, size, color, font));
    return lines.length;
  };

  drawGradientRect(commands, 0, 0, PAGE_WIDTH, 104, 54, 12);
  text(MARGIN, 24, 'MY JOURNAL  /  PARTNER PHOTO GALLERIES', 7.5, '#84e9cb', 'F2');
  text(MARGIN, 44, 'Authentic Photography.', 19, COLORS.white, 'F2');
  text(MARGIN, 69, 'Personally Explored Destinations.', 13, '#dbe6f1', 'F1');

  const cardHeight = 218;
  const cardGap = 14;
  const cardTop = 124;
  locations.forEach((location, index) => {
    const top = cardTop + index * (cardHeight + cardGap);
    const coverName = `Im${index}`;
    rect(MARGIN, top, CONTENT_WIDTH, cardHeight, COLORS.white);
    rect(MARGIN, top, CONTENT_WIDTH, cardHeight, COLORS.paper);
    rect(MARGIN, top, CONTENT_WIDTH, 1, '#e5ebf2');
    rect(MARGIN, top + cardHeight - 1, CONTENT_WIDTH, 1, '#e5ebf2');
    rect(MARGIN, top, 1, cardHeight, '#e5ebf2');
    rect(PAGE_WIDTH - MARGIN - 1, top, 1, cardHeight, '#e5ebf2');

    const imageX = MARGIN + 13;
    const imageY = top + 16;
    const imageWidth = 156;
    const imageHeight = 156;
    const dimensions = getJpegDimensions(location.coverJpeg);
    if (dimensions) {
      const ratio = dimensions?.width && dimensions?.height ? dimensions.width / dimensions.height : 1.5;
      let drawWidth = imageWidth;
      let drawHeight = drawWidth / ratio;
      if (drawHeight > imageHeight) {
        drawHeight = imageHeight;
        drawWidth = drawHeight * ratio;
      }
      const drawX = imageX + (imageWidth - drawWidth) / 2;
      const drawY = imageY + (imageHeight - drawHeight) / 2;
      commands.push(`q ${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${drawX.toFixed(2)} ${PAGE_HEIGHT - drawY - drawHeight} cm /${coverName} Do Q`);
    } else {
      rect(imageX, imageY, imageWidth, imageHeight, '#e2e8f0');
      text(imageX + 31, imageY + 73, 'COVER PHOTO', 8, '#8290a2', 'F2');
    }
    const textX = MARGIN + 187;
    const textWidth = CONTENT_WIDTH - 208;
    wrapped(location.place_name, textX, top + 17, textWidth, 14, '#11243b', 17, 2, 'F2');
    text(textX, top + 53, `CATEGORY: ${ascii(location.category || 'Uncategorized').toUpperCase()}`, 7.2, '#128f78', 'F2');
    text(textX, top + 72, `GALLERY PHOTOS: ${Number(location.photoCount || 0).toLocaleString('en-US')}`, 8, '#334155', 'F2');
    line(textX, top + 94, PAGE_WIDTH - MARGIN - 14, top + 94, '#dce5ee');
    text(textX, top + 105, 'PARTNER GALLERY LINK', 7, '#64748b', 'F2');
    const urlLines = wrapped(location.galleryUrl, textX, top + 121, textWidth, 7.1, '#1468b2', 10, 4);
    const annotTop = top + 118;
    const annotHeight = Math.max(11, urlLines * 10 + 2);
    location._linkRect = [textX, PAGE_HEIGHT - annotTop - annotHeight, textX + textWidth, PAGE_HEIGHT - annotTop];
    text(textX, top + 178, 'Individual photo links are available from the gallery.', 6.7, '#6b7789');
  });

  line(MARGIN, 809, PAGE_WIDTH - MARGIN, 809, '#dbe4ee');
  text(MARGIN, 817, `Partner gallery list  /  locations ${firstLocationIndex + 1}-${firstLocationIndex + locations.length}`, 7, '#64748b');
  text(PAGE_WIDTH - MARGIN - 48, 817, `PAGE ${pageNumber} OF ${pageCount}`, 7, '#64748b', 'F2');
};

const drawLocationHeader = (commands, location, pageNumber, pageCount, continuation = false) => {
  const rect = (x, top, width, height, color) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} rg ${x} ${PAGE_HEIGHT - top - height} ${width} ${height} re f`);
  };
  const text = (x, top, value, size, color, font = 'F1') => {
    const [r, g, b] = hexRgb(color);
    commands.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${PAGE_HEIGHT - top - size} Tm (${escaped(value)}) Tj ET`);
  };
  const wrapped = (value, x, top, width, size, color, leading, maxLines = 2, font = 'F1') => {
    const maxChars = Math.max(12, Math.floor(width / (size * 0.53)));
    const lines = wrapText(value, maxChars).slice(0, maxLines);
    lines.forEach((lineText, index) => text(x, top + index * leading, lineText, size, color, font));
    return lines.length;
  };

  drawGradientRect(commands, 0, 0, PAGE_WIDTH, 104, 54, 12);
  text(MARGIN, 23, 'MY JOURNAL  /  PARTNER PHOTO GALLERIES', 7.5, '#84e9cb', 'F2');
  wrapped(location.place_name, MARGIN, 44, 382, 19, COLORS.white, 23, 2, 'F2');
  text(MARGIN, 82, continuation ? 'INDIVIDUAL PHOTO LINKS  /  CONTINUED' : 'PARTNER GALLERY DETAILS', 7, '#c7d4e3', 'F2');
  text(PAGE_WIDTH - MARGIN - 58, 82, `PAGE ${pageNumber} OF ${pageCount}`, 7, '#c7d4e3', 'F2');
};

const drawLocationDetailsPage = (location, pageNumber, pageCount, photoRows, imagesEnabled) => {
  const commands = [];
  const annotations = [];
  const images = [];
  const rect = (x, top, width, height, color) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} rg ${x} ${PAGE_HEIGHT - top - height} ${width} ${height} re f`);
  };
  const line = (x1, top1, x2, top2, color = COLORS.line, width = 0.65) => {
    const [r, g, b] = hexRgb(color);
    commands.push(`${r} ${g} ${b} RG ${width} w ${x1} ${PAGE_HEIGHT - top1} m ${x2} ${PAGE_HEIGHT - top2} l S`);
  };
  const text = (x, top, value, size, color, font = 'F1') => {
    const [r, g, b] = hexRgb(color);
    commands.push(`BT /${font} ${size} Tf ${r} ${g} ${b} rg 1 0 0 1 ${x} ${PAGE_HEIGHT - top - size} Tm (${escaped(value)}) Tj ET`);
  };
  const wrapped = (value, x, top, width, size, color, leading, maxLines = 3, font = 'F1') => {
    const maxChars = Math.max(12, Math.floor(width / (size * 0.53)));
    const lines = wrapText(value, maxChars).slice(0, maxLines);
    lines.forEach((lineText, index) => text(x, top + index * leading, lineText, size, color, font));
    return lines.length;
  };

  drawLocationHeader(commands, location, pageNumber, pageCount, pageNumber > 2 && photoRows.startIndex > 0);
  if (photoRows.startIndex === 0) {
    const cardTop = 124;
    const cardHeight = 137;
    rect(MARGIN, cardTop, CONTENT_WIDTH, cardHeight, COLORS.paper);
    rect(MARGIN, cardTop, CONTENT_WIDTH, 1, '#e5ebf2');
    rect(MARGIN, cardTop + cardHeight - 1, CONTENT_WIDTH, 1, '#e5ebf2');
    const imageX = MARGIN + 12;
    const imageY = cardTop + 12;
    const imageWidth = 164;
    const imageHeight = 103;
    const dimensions = getJpegDimensions(location.coverJpeg);
    if (imagesEnabled && dimensions) {
      let drawWidth = imageWidth;
      let drawHeight = imageWidth / (dimensions.width / dimensions.height);
      if (drawHeight > imageHeight) {
        drawHeight = imageHeight;
        drawWidth = drawHeight * dimensions.width / dimensions.height;
      }
      const drawX = imageX + (imageWidth - drawWidth) / 2;
      const drawY = imageY + (imageHeight - drawHeight) / 2;
      commands.push(`q ${drawWidth.toFixed(2)} 0 0 ${drawHeight.toFixed(2)} ${drawX.toFixed(2)} ${PAGE_HEIGHT - drawY - drawHeight} cm /Im0 Do Q`);
      images.push({ name: 'Im0', bytes: location.coverJpeg });
    } else {
      rect(imageX, imageY, imageWidth, imageHeight, '#e2e8f0');
      text(imageX + 40, imageY + 48, 'COVER PHOTO', 8, '#8290a2', 'F2');
    }
    const textX = MARGIN + 193;
    const textWidth = CONTENT_WIDTH - 209;
    wrapped(location.place_name, textX, cardTop + 11, textWidth, 13.5, '#11243b', 17, 2, 'F2');
    text(textX, cardTop + 47, `CATEGORY: ${ascii(location.category || 'Uncategorized').toUpperCase()}`, 7.2, '#128f78', 'F2');
    text(textX, cardTop + 65, `GALLERY PHOTOS: ${Number(location.photoCount || 0).toLocaleString('en-US')}`, 8, '#334155', 'F2');
    text(textX, cardTop + 86, 'PARTNER GALLERY LINK', 7, '#64748b', 'F2');
    const urlTop = cardTop + 101;
    const urlLines = wrapped(location.galleryUrl, textX, urlTop, textWidth, 6.6, '#1468b2', 8.5, 2);
    annotations.push({
      url: location.galleryUrl,
      rect: [textX, PAGE_HEIGHT - urlTop - urlLines * 8.5 - 1, textX + textWidth, PAGE_HEIGHT - urlTop + 2]
    });
  }

  const titleTop = photoRows.startIndex === 0 ? 281 : 137;
  if (photoRows.startIndex === 0) {
    text(MARGIN, titleTop, 'INDIVIDUAL PHOTO URLS', 8, '#128f78', 'F2');
    text(MARGIN, titleTop + 14, 'Each link opens a watermarked image from this destination gallery.', 7, '#64748b');
  } else {
    text(MARGIN, titleTop, 'CONTINUED PHOTO URL LIST', 8, '#128f78', 'F2');
    text(MARGIN, titleTop + 14, 'The numbered links below continue the location gallery list.', 7, '#64748b');
  }
  let y = titleTop + 35;
  const leading = 9.4;
  photoRows.rows.forEach((row, index) => {
    const rowHeight = Math.max(1, row.lines.length) * leading;
    if (index % 2 === 0) rect(MARGIN, y - 1, CONTENT_WIDTH, rowHeight + 1, '#f7f9fc');
    text(MARGIN + 4, y, String(row.index + 1).padStart(2, '0'), 5.8, '#8895a5', 'F2');
    row.lines.forEach((urlLine, lineIndex) => {
      text(MARGIN + 29, y + lineIndex * leading, urlLine, 5.6, '#245a8d');
    });
    annotations.push({
      url: row.url,
      rect: [MARGIN + 26, PAGE_HEIGHT - y - rowHeight, PAGE_WIDTH - MARGIN, PAGE_HEIGHT - y + 2]
    });
    y += rowHeight;
  });
  line(MARGIN, 809, PAGE_WIDTH - MARGIN, 809, '#dbe4ee');
  text(MARGIN, 817, `MY JOURNAL  /  ${ascii(location.place_name).toUpperCase()}`, 7, '#64748b');
  return { content: commands.join('\n'), images, links: annotations };
};

const makePhotoRows = (location) => (Array.isArray(location.photoUrls) ? location.photoUrls : [])
  .map((url, index) => ({
    index,
    url: String(url || '').trim(),
    lines: wrapText(String(url || '').trim(), 148)
  }))
  .filter((row) => /^https?:\/\//i.test(row.url));

const splitPhotoRows = (rows, capacity) => {
  const pages = [];
  let current = [];
  let lineCount = 0;
  rows.forEach((row) => {
    const rowLines = Math.max(1, row.lines.length);
    if (current.length && lineCount + rowLines > capacity) {
      pages.push(current);
      current = [];
      lineCount = 0;
    }
    current.push(row);
    lineCount += rowLines;
  });
  if (current.length) pages.push(current);
  return pages;
};

export const createPhotographyPartnershipPdf = ({ locations = [], generatedAt = new Date(), includePhotoUrls = false } = {}) => {
  const normalizedLocations = locations.map((location) => ({ ...location }));
  const dateLabel = generatedAt instanceof Date
    ? generatedAt.toLocaleDateString('en-US', { dateStyle: 'medium' })
    : String(generatedAt || '');
  const pageModels = [];
  const heroCommands = [];
  drawHeroPage(heroCommands, normalizedLocations, dateLabel);
  pageModels.push({ content: heroCommands.join('\n'), images: [], links: [] });

  if (includePhotoUrls) {
    const descriptors = [];
    normalizedLocations.forEach((location) => {
      const rows = makePhotoRows(location);
      const chunks = splitPhotoRows(rows, 45);
      const firstRows = chunks.shift() || [];
      descriptors.push({ location, rows: { rows: firstRows, startIndex: 0 } });
      let startIndex = firstRows.length;
      chunks.forEach((chunk) => {
        descriptors.push({ location, rows: { rows: chunk, startIndex } });
        startIndex += chunk.length;
      });
    });
    const pageCount = descriptors.length + 1;
    descriptors.forEach((descriptor, index) => {
      pageModels.push(drawLocationDetailsPage(descriptor.location, index + 2, pageCount, descriptor.rows, true));
    });
  } else {
    const groups = getPageGroups(normalizedLocations, 3);
    const pageCount = groups.length + 1;
    let locationOffset = 0;
    groups.forEach((group, groupIndex) => {
      const commands = [];
      drawCatalogPage(commands, group, groupIndex + 2, pageCount, locationOffset);
      const images = group.map((location, localIndex) => ({
        name: `Im${localIndex}`,
        bytes: location.coverJpeg
      })).filter((image) => image.bytes instanceof Uint8Array && getJpegDimensions(image.bytes));
      const links = group.map((location) => ({ url: location.galleryUrl, rect: location._linkRect })).filter((item) => item.rect);
      pageModels.push({ content: commands.join('\n'), images, links });
      locationOffset += group.length;
    });
  }

  const objects = [];
  let nextId = 1;
  const reserve = () => nextId++;
  const catalogId = reserve();
  const pagesId = reserve();
  const regularFontId = reserve();
  const boldFontId = reserve();
  objects[regularFontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[boldFontId] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  const pageSpecs = pageModels.map((model) => ({
    ...model,
    imageRefs: model.images.map((image) => ({ ...image, objectId: reserve() })),
    pageId: reserve(),
    contentId: reserve(),
    annotationIds: model.links.map(() => reserve())
  }));
  const infoId = reserve();
  objects[catalogId] = `<< /Type /Catalog /Pages ${pagesId} 0 R /Lang (en-US) >>`;

  pageSpecs.forEach((page) => {
    page.imageRefs.forEach((image) => {
      const dimensions = getJpegDimensions(image.bytes);
      const imageStream = concatenate([
        bytesOf(`<< /Type /XObject /Subtype /Image /Width ${dimensions.width} /Height ${dimensions.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${image.bytes.length} >>\nstream\n`),
        image.bytes,
        bytesOf('\nendstream')
      ]);
      objects[image.objectId] = imageStream;
    });
    const stream = `${page.content}\n`;
    const imageResources = page.imageRefs.map((image) => `/${image.name} ${image.objectId} 0 R`).join(' ');
    const annotations = page.annotationIds.map((annotationId) => `${annotationId} 0 R`).join(' ');
    objects[page.contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}endstream`;
    objects[page.pageId] = `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 ${regularFontId} 0 R /F2 ${boldFontId} 0 R >> /XObject << ${imageResources} >> >> /Contents ${page.contentId} 0 R${annotations ? ` /Annots [${annotations}]` : ''} >>`;
    page.links.forEach((item, index) => {
      const [left, bottom, right, top] = item.rect;
      objects[page.annotationIds[index]] = `<< /Type /Annot /Subtype /Link /Rect [${left.toFixed(2)} ${bottom.toFixed(2)} ${right.toFixed(2)} ${top.toFixed(2)}] /Border [0 0 0] /A << /S /URI /URI (${escaped(item.url)}) >> >>`;
    });
  });
  objects[pagesId] = `<< /Type /Pages /Kids [${pageSpecs.map((page) => `${page.pageId} 0 R`).join(' ')}] /Count ${pageSpecs.length} >>`;
  objects[infoId] = `<< /Title (${escaped('My Journal Photography Partnerships')}) /Subject (${escaped(includePhotoUrls ? 'Partner gallery and individual photo links for selected completed locations' : 'Partner Photo Gallery links for completed locations')}) /Creator (My Journal Admin) /Producer (My Journal Admin) >>`;

  const chunks = [bytesOf('%PDF-1.4\n')];
  const offsets = [0];
  let byteOffset = chunks[0].length;
  for (let objectId = 1; objectId < nextId; objectId += 1) {
    const objectBytes = objects[objectId] instanceof Uint8Array ? objects[objectId] : bytesOf(objects[objectId] || 'null');
    const prefix = bytesOf(`${objectId} 0 obj\n`);
    const suffix = bytesOf('\nendobj\n');
    offsets[objectId] = byteOffset;
    chunks.push(prefix, objectBytes, suffix);
    byteOffset += prefix.length + objectBytes.length + suffix.length;
  }
  const xrefOffset = byteOffset;
  let xref = `xref\n0 ${nextId}\n0000000000 65535 f \n`;
  for (let objectId = 1; objectId < nextId; objectId += 1) xref += `${String(offsets[objectId]).padStart(10, '0')} 00000 n \n`;
  xref += `trailer\n<< /Size ${nextId} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  chunks.push(bytesOf(xref));
  return new Blob([concatenate(chunks)], { type: 'application/pdf' });
};

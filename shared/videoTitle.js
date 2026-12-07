export const sanitizeVideoTitle = (value, fallback = 'Untitled Video') => {
  const title = String(value ?? '')
    .replace(/\p{Extended_Pictographic}/gu, '')
    .replace(/\p{Emoji_Modifier}/gu, '')
    .replace(/\p{Regional_Indicator}/gu, '')
    .replace(/[\uFE0E\uFE0F\u20E3\u{E0020}-\u{E007E}]/gu, '')
    .replace(/\u200D/gu, '')
    .replace(/\s+/g, ' ')
    .trim();

  return title || fallback;
};

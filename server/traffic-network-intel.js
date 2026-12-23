import { isIP } from 'node:net';
import dns from 'node:dns/promises';
import { writeAdminErrorLog } from './error-logger.js';
import { isPublicIp } from './ip-address.js';

const MAX_LOOKUPS_PER_REQUEST = 16;
const LOOKUP_CONCURRENCY = 4;
const LOOKUP_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const LOOKUP_CACHE_MAX_ENTRIES = 2_000;
const lookupCache = new Map();

const getToken = () => process.env.IPINFO_TOKEN || process.env.IPINFO_API_TOKEN || '';

const normalizeReferer = (value) => {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const referer = new URL(value.trim());
    if (!['http:', 'https:'].includes(referer.protocol)) return null;
    return `${referer.origin}/`;
  } catch {
    return null;
  }
};

const requestJson = async (url, token, referer) => {
  const response = await fetch(url, {
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      Accept: 'application/json',
      ...(referer ? { Referer: referer } : {})
    },
    signal: AbortSignal.timeout(8_000)
  });
  if (!response.ok) {
    const error = new Error(`IPinfo network lookup failed with HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
};

const lookupIpPublic = async (ip, referer) => {
  // IPinfo's legacy public endpoint returns basic ASN ownership without a
  // token. Its shared 1,000-request daily limit makes a configured token the
  // preferred path, while this fallback keeps review functional in Vercel.
  const data = await requestJson(`https://ipinfo.io/${encodeURIComponent(ip)}/json`, '', referer);
  const organization = typeof data?.org === 'string' ? data.org.trim() : '';
  const asn = organization.match(/\bAS\d+\b/i)?.[0]?.toUpperCase() || null;
  const name = organization.replace(/^AS\d+\s*/i, '').trim() || null;
  return {
    asn,
    asn_org: name,
    asn_domain: null,
    asn_type: null,
    as: asn ? { asn, name } : null,
    // The public response does not provide reliable hosting or privacy flags.
    is_hosting: null,
    is_anonymous: null,
    is_proxy: null,
    is_vpn: null,
    is_tor: null,
    is_relay: null,
    lookup_source: 'ipinfo-public'
  };
};

const isPinterestCrawlerDomain = (hostname) => {
  const normalized = String(hostname || '').trim().toLowerCase().replace(/\.$/, '');
  return ['pinterest.com', 'pinterestcrawler.com'].some((domain) => (
    normalized === domain || normalized.endsWith(`.${domain}`)
  ));
};

const withDnsTimeout = (promise) => new Promise((resolve) => {
  const timeout = setTimeout(() => resolve(null), 2_000);
  Promise.resolve(promise).then((value) => {
    clearTimeout(timeout);
    resolve(value);
  }, () => {
    clearTimeout(timeout);
    resolve(null);
  });
});

const verifyPinterestCrawlerIp = async (ip) => {
  try {
    const reverseNames = await withDnsTimeout(dns.reverse(ip));
    for (const hostname of Array.isArray(reverseNames) ? reverseNames : []) {
      if (!isPinterestCrawlerDomain(hostname)) continue;
      const forwardRecords = await withDnsTimeout(dns.lookup(hostname, { all: true, verbatim: true }));
      if (Array.isArray(forwardRecords) && forwardRecords.some((record) => (
        String(record?.address || '').toLowerCase() === String(ip).toLowerCase()
      ))) return hostname;
    }
  } catch {
    // DNS can be unavailable or slow. Missing verification remains a review case.
  }
  return null;
};

const lookupIp = async (ip, token, referer) => {
  if (!token) return lookupIpPublic(ip, referer);
  try {
    const data = await requestJson(`https://api.ipinfo.io/lookup/${encodeURIComponent(ip)}`, token, referer);
    const as = data?.as && typeof data.as === 'object' ? data.as : {};
    const privacy = data?.privacy && typeof data.privacy === 'object' ? data.privacy : {};
    return {
      asn: as.asn || data?.asn || null,
      asn_org: as.name || data?.name || null,
      asn_domain: as.domain || data?.domain || null,
      asn_type: as.type || data?.type || null,
      as,
      is_hosting: data?.is_hosting === true,
      is_proxy: data?.is_proxy === true || privacy.is_proxy === true,
      is_vpn: data?.is_vpn === true || privacy.is_vpn === true,
      is_tor: data?.is_tor === true || privacy.is_tor === true,
      is_relay: data?.is_relay === true || privacy.is_relay === true,
      is_anonymous: data?.is_anonymous === true
        || data?.is_proxy === true || privacy.is_proxy === true
        || data?.is_vpn === true || privacy.is_vpn === true
        || data?.is_tor === true || privacy.is_tor === true
        || data?.is_relay === true || privacy.is_relay === true,
      lookup_source: 'ipinfo-token'
    };
  } catch (coreError) {
    // Lite can still provide ASN owner/domain on tokens that do not include
    // Core hosting and privacy flags. The dashboard keeps unknowns in review.
    if (![401, 403].includes(Number(coreError?.status))) throw coreError;
    const data = await requestJson(`https://api.ipinfo.io/lite/${encodeURIComponent(ip)}`, token, referer);
    const asn = data?.asn || null;
    const name = data?.as_name || data?.name || null;
    const domain = data?.as_domain || data?.domain || null;
    const type = data?.as_type || data?.type || null;
    return {
      asn,
      asn_org: name,
      asn_domain: domain,
      asn_type: type,
      as: asn ? { asn, name, domain, ...(type ? { type } : {}) } : null,
      // Lite has no hosting or privacy flags. Keep them unknown so the client
      // does not mistake missing fields for a verified clean network.
      is_hosting: null,
      is_anonymous: null,
      is_proxy: null,
      is_vpn: null,
      is_tor: null,
      is_relay: null,
      lookup_source: 'ipinfo-token'
    };
  }
};

const lookupIpCached = async (ip, token, referer) => {
  const now = Date.now();
  const cached = lookupCache.get(ip);
  if (cached && cached.expiresAt > now) return cached.value;
  if (cached) lookupCache.delete(ip);

  const value = await lookupIp(ip, token, referer);
  if (value) {
    lookupCache.set(ip, { value, expiresAt: now + LOOKUP_CACHE_TTL_MS });
    if (lookupCache.size > LOOKUP_CACHE_MAX_ENTRIES) {
      const oldestKey = lookupCache.keys().next().value;
      if (oldestKey) lookupCache.delete(oldestKey);
    }
  }
  return value;
};

export async function lookupTrafficNetworkIntel(input, userAgent, origin, options = {}) {
  const token = getToken();
  const referer = normalizeReferer(origin)
    || normalizeReferer(process.env.IPINFO_REFERER)
    || normalizeReferer(process.env.PUBLIC_APP_URL)
    || 'https://my-journal-admin.vercel.app/';

  const submittedIps = [...new Set((Array.isArray(input) ? input : [])
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean))].slice(0, MAX_LOOKUPS_PER_REQUEST);
  const ips = submittedIps.filter((value) => isPublicIp(value));
  const invalidIps = submittedIps.filter((value) => isIP(value) === 0);
  const privateIps = submittedIps.filter((value) => isIP(value) !== 0 && !isPublicIp(value));
  const pinterestVerificationIps = new Set(Array.isArray(options?.verifyPinterestIps)
    ? options.verifyPinterestIps.filter((value) => typeof value === 'string' && ips.includes(value))
    : []);
  const results = Object.fromEntries(invalidIps.map((ip) => [ip, null]));
  let failedCount = invalidIps.length;
  const failureStatuses = new Map();
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < ips.length) {
      const index = nextIndex;
      nextIndex += 1;
      const ip = ips[index];
      let ipResult = null;
      try {
        ipResult = await lookupIpCached(ip, token, referer);
      } catch (error) {
        failedCount += 1;
        const status = Number.isInteger(error?.status) ? String(error.status) : 'network';
        failureStatuses.set(status, (failureStatuses.get(status) || 0) + 1);
      }
      const verifiedPinterestHostname = pinterestVerificationIps.has(ip)
        ? await verifyPinterestCrawlerIp(ip)
        : null;
      results[ip] = ipResult || (verifiedPinterestHostname ? {} : null);
      if (results[ip] && verifiedPinterestHostname) {
        results[ip] = {
          ...results[ip],
          verified_pinterest_crawler: true,
          verified_crawler_hostname: verifiedPinterestHostname
        };
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, ips.length) }, worker));
  if (failedCount > 0) {
    const statusSummary = [...failureStatuses.entries()]
      .map(([status, count]) => `${status}:${count}`)
      .join(', ');
    await writeAdminErrorLog(new Error(`IPinfo network lookup failed for ${failedCount} of ${submittedIps.length} dashboard addresses.${statusSummary ? ` Provider statuses: ${statusSummary}.` : ''}`), {
      errorType: 'Traffic ASN lookup',
      source: '/api/gemini-batch?task=network-intel',
      userAgent,
      context: {
        task: 'dashboard-traffic',
        action: 'asn-lookup',
        failed_count: failedCount,
        requested_count: submittedIps.length,
        provider_statuses: statusSummary || 'invalid IP address',
        provider: token ? 'ipinfo-token' : 'ipinfo-public'
      }
    });
  }

  return {
    configured: true,
    provider: token ? 'ipinfo-token' : 'ipinfo-public',
    results,
    private_ips: privateIps,
    failed_count: failedCount,
    failure_statuses: Object.fromEntries(failureStatuses),
    provider_blocked: failureStatuses.has('401') || failureStatuses.has('403') || failureStatuses.has('429')
  };
}

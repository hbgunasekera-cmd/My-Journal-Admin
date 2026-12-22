import { isIP } from 'node:net';
import { writeAdminErrorLog } from './error-logger.js';

const MAX_LOOKUPS_PER_REQUEST = 16;
const LOOKUP_CONCURRENCY = 4;

const getToken = () => process.env.IPINFO_TOKEN || process.env.IPINFO_API_TOKEN || '';

const requestJson = async (url, token) => {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    signal: AbortSignal.timeout(8_000)
  });
  if (!response.ok) {
    const error = new Error(`IPinfo network lookup failed with HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return response.json();
};

const lookupIp = async (ip, token) => {
  try {
    const data = await requestJson(`https://api.ipinfo.io/lookup/${encodeURIComponent(ip)}`, token);
    const as = data?.as && typeof data.as === 'object' ? data.as : {};
    const privacy = data?.privacy && typeof data.privacy === 'object' ? data.privacy : {};
    return {
      asn: as.asn || data?.asn || null,
      asn_org: as.name || data?.name || null,
      asn_domain: as.domain || data?.domain || null,
      asn_type: as.type || data?.type || null,
      as,
      is_hosting: data?.is_hosting === true,
      is_anonymous: data?.is_anonymous === true,
      is_proxy: data?.is_proxy === true || privacy.is_proxy === true,
      is_vpn: data?.is_vpn === true || privacy.is_vpn === true,
      is_tor: data?.is_tor === true || privacy.is_tor === true,
      is_relay: data?.is_relay === true || privacy.is_relay === true
    };
  } catch (coreError) {
    // Lite can still provide ASN owner/domain on tokens that do not include
    // Core hosting and privacy flags. The dashboard keeps unknowns in review.
    if (![401, 403].includes(Number(coreError?.status))) throw coreError;
    const data = await requestJson(`https://api.ipinfo.io/lite/${encodeURIComponent(ip)}`, token);
    return {
      asn: data?.asn || null,
      asn_org: data?.name || null,
      asn_domain: data?.domain || null,
      asn_type: data?.type || null,
      as: data?.asn ? { asn: data.asn, name: data.name || null, domain: data.domain || null, type: data.type || null } : null,
      is_hosting: false,
      is_anonymous: false,
      is_proxy: false,
      is_vpn: false,
      is_tor: false,
      is_relay: false
    };
  }
};

export async function lookupTrafficNetworkIntel(input, userAgent) {
  const token = getToken();
  if (!token) return { configured: false, results: {} };

  const submittedIps = [...new Set((Array.isArray(input) ? input : [])
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim())
    .filter(Boolean))].slice(0, MAX_LOOKUPS_PER_REQUEST);
  const ips = submittedIps.filter((value) => isIP(value) !== 0);
  const invalidIps = submittedIps.filter((value) => isIP(value) === 0);
  const results = Object.fromEntries(invalidIps.map((ip) => [ip, null]));
  let failedCount = invalidIps.length;
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < ips.length) {
      const index = nextIndex;
      nextIndex += 1;
      const ip = ips[index];
      try {
        results[ip] = await lookupIp(ip, token);
      } catch {
        failedCount += 1;
        results[ip] = null;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(LOOKUP_CONCURRENCY, ips.length) }, worker));
  if (failedCount > 0) {
    await writeAdminErrorLog(new Error(`IP network lookup failed for ${failedCount} of ${submittedIps.length} dashboard addresses.`), {
      errorType: 'Traffic ASN lookup',
      source: '/api/gemini-batch',
      userAgent,
      context: {
        task: 'dashboard-traffic',
        action: 'asn-lookup',
        failed_count: failedCount,
        requested_count: submittedIps.length
      }
    });
  }

  return { configured: true, results, failed_count: failedCount };
}

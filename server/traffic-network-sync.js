import { writeAdminErrorLog } from './error-logger.js';
import { isPublicIp, isValidIp } from './ip-address.js';
import { lookupTrafficNetworkIntel } from './traffic-network-intel.js';

const ASN_RETRY_INTERVAL_MS = 24 * 60 * 60 * 1000;
const MAX_LOOKUPS_PER_RUN = 32;
const LOOKUP_CHUNK_SIZE = 16;

const getRequestedBatchSize = () => {
  const configured = Number(process.env.TRAFFIC_ASN_LOOKUPS_PER_RUN);
  if (!Number.isFinite(configured)) return MAX_LOOKUPS_PER_RUN;
  return Math.max(1, Math.min(MAX_LOOKUPS_PER_RUN, Math.floor(configured)));
};

const mapLookupToColumns = (lookup, now) => ({
  asn: lookup?.asn || null,
  asn_org: lookup?.asn_org || null,
  asn_domain: lookup?.asn_domain || null,
  asn_type: lookup?.asn_type || null,
  is_hosting_network: typeof lookup?.is_hosting === 'boolean' ? lookup.is_hosting : null,
  is_anonymous_network: typeof lookup?.is_anonymous === 'boolean' ? lookup.is_anonymous : null,
  network_checked_at: now,
  network_check_status: lookup ? (lookup.asn ? 'checked' : 'no-asn') : 'unavailable'
});

async function runWithConcurrency(items, limit, worker) {
  let nextIndex = 0;
  const errors = [];
  const runWorker = async () => {
    while (nextIndex < items.length) {
      const item = items[nextIndex];
      nextIndex += 1;
      try {
        await worker(item);
      } catch (error) {
        errors.push(error);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  if (errors.length) throw errors[0];
}

async function updateVisitNetwork(supabase, ip, patch) {
  const { error } = await supabase
    .from('page_visits')
    .update(patch)
    .eq('ip_address', ip)
    .in('network_check_status', ['pending', 'unavailable']);
  if (error) throw error;
}

export async function persistTrafficNetworkResults(supabase, ips, results) {
  const checkedAt = new Date().toISOString();
  const uniqueIps = [...new Set(Array.isArray(ips) ? ips : [])];
  let persisted = 0;
  await runWithConcurrency(uniqueIps, 4, async (ip) => {
    if (!isValidIp(ip)) return;
    if (!isPublicIp(ip)) {
      const { error } = await supabase.from('page_visits')
        .update({
          network_check_status: 'private-ip',
          network_checked_at: checkedAt,
          asn: null,
          asn_org: null,
          asn_domain: null,
          asn_type: null,
          is_hosting_network: null,
          is_anonymous_network: null
        })
        .eq('ip_address', ip)
        .in('network_check_status', ['pending', 'unavailable']);
      if (error) throw error;
      persisted += 1;
      return;
    }
    await updateVisitNetwork(supabase, ip, mapLookupToColumns(results?.[ip] || null, checkedAt));
    persisted += 1;
  });
  return persisted;
}

async function findEligibleVisits(supabase, now) {
  const retryBefore = new Date(now.getTime() - ASN_RETRY_INTERVAL_MS).toISOString();
  const [pending, retryable] = await Promise.all([
    supabase.from('page_visits')
      .select('id,ip_address,created_at')
      .eq('network_check_status', 'pending')
      .order('created_at', { ascending: true })
      .limit(1_000),
    supabase.from('page_visits')
      .select('id,ip_address,created_at')
      .eq('network_check_status', 'unavailable')
      .lt('network_checked_at', retryBefore)
      .order('created_at', { ascending: true })
      .limit(1_000)
  ]);
  if (pending.error) throw pending.error;
  if (retryable.error) throw retryable.error;

  return [...(pending.data || []), ...(retryable.data || [])]
    .sort((left, right) => Date.parse(left.created_at || '') - Date.parse(right.created_at || ''));
}

export async function syncPendingTrafficAsn(supabase, { userAgent = 'Vercel Cron' } = {}) {
  const startedAt = new Date();
  const visits = await findEligibleVisits(supabase, startedAt);
  const noIpIds = visits.filter((visit) => !isValidIp(String(visit.ip_address || '').trim())).map((visit) => visit.id);
  if (noIpIds.length) {
    const { error } = await supabase.from('page_visits')
      .update({ network_check_status: 'no-ip', network_checked_at: startedAt.toISOString() })
      .in('id', noIpIds);
    if (error) throw error;
  }

  const byIp = new Map();
  for (const visit of visits) {
    const ip = String(visit.ip_address || '').trim();
    if (!isValidIp(ip)) continue;
    if (!isPublicIp(ip)) {
      byIp.set(ip, { privateAddress: true });
      continue;
    }
    if (!byIp.has(ip)) byIp.set(ip, { privateAddress: false });
  }

  const privateIps = [...byIp.entries()].filter(([, value]) => value.privateAddress).map(([ip]) => ip);
  await runWithConcurrency(privateIps, 16, async (ip) => {
    await updateVisitNetwork(supabase, ip, {
      network_check_status: 'private-ip',
      network_checked_at: startedAt.toISOString(),
      asn: null,
      asn_org: null,
      asn_domain: null,
      asn_type: null,
      is_hosting_network: null,
      is_anonymous_network: null
    });
  });

  const publicIps = [...byIp.entries()]
    .filter(([, value]) => !value.privateAddress)
    .map(([ip]) => ip)
    .slice(0, getRequestedBatchSize());
  let lookedUp = 0;
  let failed = 0;
  let noAsn = 0;
  let hosting = 0;
  let anonymous = 0;

  const lookupChunks = [];
  for (let index = 0; index < publicIps.length; index += LOOKUP_CHUNK_SIZE) {
    lookupChunks.push(publicIps.slice(index, index + LOOKUP_CHUNK_SIZE));
  }
  const lookupResults = await Promise.all(lookupChunks.map((chunk) => (
    lookupTrafficNetworkIntel(chunk, userAgent, process.env.PUBLIC_APP_URL)
  )));
  for (let chunkIndex = 0; chunkIndex < lookupChunks.length; chunkIndex += 1) {
    const chunk = lookupChunks[chunkIndex];
    const result = lookupResults[chunkIndex];
    const checkedAt = new Date().toISOString();
    await runWithConcurrency(chunk, 16, async (ip) => {
      const lookup = result.results?.[ip] || null;
      const patch = mapLookupToColumns(lookup, checkedAt);
      await updateVisitNetwork(supabase, ip, patch);
      lookedUp += 1;
      if (!lookup) failed += 1;
      else if (!lookup.asn) noAsn += 1;
      if (lookup?.is_hosting === true) hosting += 1;
      if (lookup?.is_anonymous === true) anonymous += 1;
    });
  }

  const summary = {
    scanned_visits: visits.length,
    missing_ip_records: noIpIds.length,
    private_ip_addresses: privateIps.length,
    looked_up_unique_ips: lookedUp,
    unavailable_lookups: failed,
    addresses_without_asn: noAsn,
    hosting_networks: hosting,
    anonymous_networks: anonymous,
    remaining_unique_ips: Math.max(0, [...byIp.keys()].filter((ip) => isPublicIp(ip)).length - publicIps.length)
  };
  if (failed > 0) {
    await writeAdminErrorLog(new Error(`ASN enrichment completed with ${failed} unavailable IPinfo lookup(s).`), {
      errorType: 'Traffic ASN background sync',
      source: '/api/cron-traffic-asn',
      userAgent,
      context: { task: 'dashboard-traffic', action: 'asn-background-sync', ...summary }
    });
  }
  return summary;
}

import { withApiErrorLogging, writeAdminErrorLog } from '../server/error-logger.js';
import { createSupabaseAdminClient } from '../server/supabase-admin.js';
import { syncPendingTrafficAsn } from '../server/traffic-network-sync.js';

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret || req.headers.authorization !== `Bearer ${cronSecret}`) {
    return res.status(cronSecret ? 401 : 503).json({
      error: cronSecret ? 'Unauthorized invocation.' : 'Cron authentication is not configured.'
    });
  }

  const supabase = createSupabaseAdminClient();
  if (!supabase) {
    const error = new Error('Traffic ASN sync requires SUPABASE_URL or VITE_SUPABASE_URL and a server-side Supabase service key.');
    await writeAdminErrorLog(error, {
      errorType: 'Traffic ASN background sync configuration',
      source: '/api/cron-traffic-asn',
      userAgent: req.headers['user-agent'],
      context: { task: 'dashboard-traffic', action: 'asn-background-sync' }
    });
    return res.status(503).json({ error: error.message });
  }

  try {
    const result = await syncPendingTrafficAsn(supabase, { userAgent: req.headers['user-agent'] || 'Vercel Cron' });
    return res.status(200).json({ ok: true, ...result });
  } catch (error) {
    await writeAdminErrorLog(error, {
      errorType: 'Traffic ASN background sync',
      source: '/api/cron-traffic-asn',
      userAgent: req.headers['user-agent'],
      context: { task: 'dashboard-traffic', action: 'asn-background-sync' }
    });
    return res.status(500).json({ error: error?.message || 'Traffic ASN sync failed.' });
  }
}

export default withApiErrorLogging(handler);

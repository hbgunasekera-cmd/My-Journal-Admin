import { requireTrustedMutation } from '../server/api-security.js';
import { createSupabaseAdminClient } from '../server/supabase-admin.js';
import { requireAdminSession } from '../server/admin-session.js';
import { withApiErrorLogging } from '../server/error-logger.js';

const TABLE = 'media_partner_requests';
const REQUEST_COLUMNS = 'id,created_at,organisation,contact_email,publication_url,request_scope,requested_locations,intended_use,additional_message,status';

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (req.method === 'POST' && !requireTrustedMutation(req, res)) return;
  const session = requireAdminSession(req, res);
  if (!session) return;

  const supabase = createSupabaseAdminClient();
  if (!supabase) return res.status(503).json({ error: 'Server-side Supabase credentials are not configured.' });

  if (req.method === 'GET') {
    const { data, error } = await supabase
      .from(TABLE)
      .select(REQUEST_COLUMNS)
      .eq('status', false)
      .order('created_at', { ascending: false })
      .limit(300);
    if (error) throw error;
    return res.status(200).json({ requests: data || [] });
  }

  const requestId = String(req.body?.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return res.status(400).json({ error: 'A valid photography request ID is required.' });
  }

  const { data, error } = await supabase
    .from(TABLE)
    .update({ status: true, reviewed_at: new Date().toISOString(), reviewed_by: 'Admin' })
    .eq('id', requestId)
    .eq('status', false)
    .select('id,status,reviewed_at,reviewed_by')
    .maybeSingle();
  if (error) throw error;
  if (!data) return res.status(409).json({ error: 'This photography request is no longer pending. Refresh the request list.' });

  return res.status(200).json({ success: true, request: data });
}

export default withApiErrorLogging(handler);

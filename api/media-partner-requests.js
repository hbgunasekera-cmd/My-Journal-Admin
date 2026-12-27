import { requireTrustedMutation } from '../server/api-security.js';
import { createSupabaseAdminClient } from '../server/supabase-admin.js';
import { requireAdminSession } from '../server/admin-session.js';
import { withApiErrorLogging } from '../server/error-logger.js';

const TABLE = 'media_partner_requests';
const REQUEST_COLUMNS = 'id,created_at,organisation,contact_email,publication_url,request_scope,requested_locations,intended_use,additional_message,status,reviewed_at,reviewed_by';

async function fetchRequestsByStatus(supabase, status) {
  const pageSize = 500;
  const requests = [];
  const dateColumn = status ? 'reviewed_at' : 'created_at';
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from(TABLE)
      .select(REQUEST_COLUMNS)
      .eq('status', status)
      .order(dateColumn, { ascending: false, nullsFirst: false })
      .order('id', { ascending: false })
      .range(offset, offset + pageSize - 1);
    if (error) throw error;
    requests.push(...(data || []));
    if (!data || data.length < pageSize) return requests;
  }
}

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
    const [requests, approvedPartners] = await Promise.all([
      fetchRequestsByStatus(supabase, false),
      fetchRequestsByStatus(supabase, true)
    ]);
    return res.status(200).json({ requests, approvedPartners });
  }

  const action = String(req.body?.action || 'approve').trim().toLowerCase();
  const requestId = String(req.body?.id || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    return res.status(400).json({ error: 'A valid photography request ID is required.' });
  }

  if (action !== 'approve' && action !== 'reject') {
    return res.status(400).json({ error: 'Action must be approve or reject.' });
  }

  const query = action === 'approve'
    ? supabase.from(TABLE)
      .update({ status: true, reviewed_at: new Date().toISOString(), reviewed_by: 'Admin' })
      .eq('id', requestId)
      .eq('status', false)
      .select(REQUEST_COLUMNS)
    : supabase.from(TABLE)
      .delete()
      .eq('id', requestId)
      .eq('status', false)
      .select('id');
  const { data, error } = await query.maybeSingle();
  if (error) throw error;
  if (!data) return res.status(409).json({ error: 'This photography request is no longer pending. Refresh the request list.' });

  return res.status(200).json({ success: true, action, request: data });
}

export default withApiErrorLogging(handler);

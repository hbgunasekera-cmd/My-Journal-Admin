import bcrypt from 'bcryptjs';
import { requireTrustedMutation } from '../server/api-security.js';
import { createSupabaseAdminClient } from '../server/supabase-admin.js';
import { clearAdminSessionCookie, setAdminSessionCookie } from '../server/admin-session.js';
import { withApiErrorLogging } from '../server/error-logger.js';

async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST' && req.method !== 'DELETE') {
    res.setHeader('Allow', 'POST, DELETE');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (!requireTrustedMutation(req, res)) return;

  if (req.method === 'DELETE') {
    clearAdminSessionCookie(res);
    return res.status(200).json({ success: true });
  }

  const userId = String(req.body?.userId || '').trim();
  const password = String(req.body?.password || '');
  if (!userId || userId.length > 160 || !password || password.length > 1024) {
    return res.status(400).json({ error: 'Enter a valid Admin username and password.' });
  }

  const supabase = createSupabaseAdminClient();
  if (!supabase) return res.status(503).json({ error: 'Server-side Supabase credentials are not configured.' });

  try {
    const { data, error } = await supabase
      .from('credentials')
      .select('user_id, password')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw error;

    const isValid = data?.password && await bcrypt.compare(password, data.password);
    if (!isValid) return res.status(401).json({ error: 'Access denied: invalid credentials.' });

    setAdminSessionCookie(res, data.user_id);
    return res.status(200).json({ success: true });
  } catch (error) {
    console.error('Admin session login failed:', error.message || error);
    return res.status(500).json({ error: 'Admin sign-in could not be completed.' });
  }
}

export default withApiErrorLogging(handler);

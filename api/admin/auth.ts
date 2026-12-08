/**
 * /api/admin/auth — GET: 로그인 여부, POST {action:'login', password} / {action:'logout'}.
 */
import { adminConfigured, checkPassword, clearCookie, isAdmin, issueCookie } from '../_lib/auth.js';
import { readJson, send, type Req, type Res } from '../_lib/http.js';

export default async function handler(req: Req, res: Res) {
  if (req.method === 'GET') return send(res, 200, { configured: adminConfigured(), authenticated: isAdmin(req) });
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  if (!adminConfigured()) return send(res, 503, { error: 'admin_not_configured' });
  let body: { action?: string; password?: unknown } = {};
  try { body = (await readJson(req, 4096)) as typeof body ?? {}; } catch { return send(res, 400, { error: 'bad_json' }); }
  if (body.action === 'logout') { clearCookie(res, req); return send(res, 200, { ok: true }); }
  const r = checkPassword(req, body.password);
  if (r === 'locked') return send(res, 429, { error: 'locked' });
  if (r === 'bad') { await new Promise(ok => setTimeout(ok, 400)); return send(res, 401, { error: 'bad_password' }); }
  issueCookie(res, req);
  return send(res, 200, { ok: true });
}

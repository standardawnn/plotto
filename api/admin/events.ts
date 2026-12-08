/**
 * GET /api/admin/events?from=ISO&after=ISO — 저장된 UT 이벤트(관리자 전용).
 * 백오피스는 after(마지막으로 받은 received_at)부터 겹치게 다시 받아 event_id 로 합친다(3~5초 간격 자동 갱신).
 */
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { query, send, type Req, type Res } from '../_lib/http.js';

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const store = getStore();
  if (!store) return send(res, 503, { error: 'store_not_configured' });
  const q = query(req);
  const from = q.get('from') && !Number.isNaN(Date.parse(q.get('from')!)) ? new Date(q.get('from')!).toISOString() : new Date(Date.now() - 30 * 86400_000).toISOString();
  const afterRaw = q.get('after');
  // 같은 시각에 늦게 커밋된 행을 놓치지 않도록 10초 겹쳐서 조회한다.
  const after = afterRaw && !Number.isNaN(Date.parse(afterRaw)) ? new Date(Date.parse(afterRaw) - 10_000).toISOString() : undefined;
  try {
    const events = await store.list({ from, afterReceived: after });
    return send(res, 200, { events, server_time: new Date().toISOString(), store: store.kind, from });
  } catch (err) {
    console.error('[ut] list failed', err);
    return send(res, 502, { error: 'store_failed' });
  }
}

/**
 * POST /api/admin/session-type — 참여 기록의 유형(Development/Pilot/Research/Excluded)을 바꾼다.
 * 원본 이벤트는 삭제·수정하지 않고 ut_admin_override 이벤트를 덧붙인다(가장 최근 것이 유효, 이력은 남는다).
 * 참여자는 이 API 를 호출할 수 없다(관리자 쿠키 필요). 변경 사유(reason)는 필수.
 */
import { randomUUID } from 'node:crypto';
import { PARTICIPANT_TYPES, type UtEventName } from '../../shared/ut/events.js';
import type { StoredEvent } from '../../shared/ut/aggregate.js';
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { readJson, send, type Req, type Res } from '../_lib/http.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const store = getStore();
  if (!store) return send(res, 503, { error: 'store_not_configured' });
  let b: { ut_session_id?: unknown; participant_type?: unknown; reason?: unknown };
  try { b = ((await readJson(req, 4096)) as typeof b) ?? {}; } catch { return send(res, 400, { error: 'bad_json' }); }
  const sid = String(b.ut_session_id ?? '');
  const type = String(b.participant_type ?? '');
  const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, 200) : '';
  if (!ID_RE.test(sid)) return send(res, 400, { error: 'bad_session' });
  if (!(PARTICIPANT_TYPES as readonly string[]).includes(type)) return send(res, 400, { error: 'bad_type' });
  if (!reason) return send(res, 400, { error: 'reason_required' });
  const session = (await store.session(sid)).filter(e => !['ut_task_verdict', 'ut_session_meta', 'ut_admin_override', 'ut_review'].includes(e.event));
  if (!session.length) return send(res, 404, { error: 'session_not_found' });
  const base = session[session.length - 1];
  const ev: StoredEvent = {
    event: 'ut_admin_override' as UtEventName, event_id: randomUUID(), participant_id: base.participant_id, ut_session_id: sid, test_mode: base.test_mode ?? null,
    task_set_version: base.task_set_version, task_id: null, task_version: null, build_version: base.build_version, occurred_at: new Date().toISOString(), seq: 0,
    screen: null, device: base.device, posthog_session_id: null, posthog_distinct_id: null,
    props: { participant_type: type, excluded: type === 'excluded', reason },
  };
  try { await store.insert([ev]); return send(res, 200, { ok: true }); }
  catch (err) { console.error('[ut] override failed', err); return send(res, 502, { error: 'store_failed' }); }
}

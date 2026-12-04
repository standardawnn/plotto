/**
 * GET /api/admin/export?kind=participants|attempts|events|responses|reviews|task_stats&set=<task_set_version>&types=research,pilot&basis=auto|researcher&from=ISO
 * CSV 내보내기(관리자 인증 필수). UTF-8 BOM 포함, 참여자 입력값의 수식 삽입 방지 처리. 비밀값·서명 URL 은 포함하지 않는다.
 */
import { summarizeSessions } from '../../shared/ut/aggregate.js';
import { attemptsCsv, eventsCsv, participantsCsv, responsesCsv, reviewsCsv, taskStatsCsv, type CsvKind } from '../../shared/ut/csv.js';
import { PARTICIPANT_TYPES, type ParticipantType } from '../../shared/ut/events.js';
import { buildReport } from '../../shared/ut/metrics.js';
import { CURRENT_SET, SETS } from '../../shared/ut/registry.js';
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { query, send, type Req, type Res } from '../_lib/http.js';

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const store = getStore();
  if (!store) return send(res, 503, { error: 'store_not_configured' });
  const q = query(req);
  const kind = q.get('kind') as CsvKind;
  if (!['participants', 'attempts', 'events', 'responses', 'reviews', 'task_stats'].includes(kind)) return send(res, 400, { error: 'bad_kind' });
  const set = SETS.find(s => s.setVersion === q.get('set')) ?? CURRENT_SET;
  const types = (q.get('types') || 'research').split(',').filter((x): x is ParticipantType => (PARTICIPANT_TYPES as readonly string[]).includes(x));
  const basis = q.get('basis') === 'researcher' ? 'researcher' : 'auto';
  const from = q.get('from') && !Number.isNaN(Date.parse(q.get('from')!)) ? new Date(q.get('from')!).toISOString() : new Date(Date.now() - 365 * 86400_000).toISOString();
  try {
    const events = await store.list({ from, limit: 200000 });
    const sessions = summarizeSessions(events).filter(s => s.task_set_version === set.setVersion && types.includes(s.participant_type));
    const ids = new Set(sessions.map(s => s.ut_session_id));
    let body: string;
    switch (kind) {
      case 'participants': body = participantsCsv(sessions); break;
      case 'attempts': body = attemptsCsv(sessions); break;
      case 'events': body = eventsCsv(events.filter(e => ids.has(e.ut_session_id))); break;
      case 'responses': body = responsesCsv(sessions); break;
      case 'reviews': body = reviewsCsv(sessions); break;
      default: body = taskStatsCsv(buildReport(summarizeSessions(events), { setVersion: set.setVersion, basis, types }));
    }
    res.statusCode = 200;
    res.setHeader('content-type', 'text/csv; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    res.setHeader('content-disposition', `attachment; filename="plotto-ut-${set.utVersion}-${kind}-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.end(body);
  } catch (err) { console.error('[ut] export failed', err); return send(res, 502, { error: 'store_failed' }); }
}

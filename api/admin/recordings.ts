/**
 * 관리자 녹화 관리(관리자 쿠키 필수, 공개 URL·영구 토큰 없음)
 *  GET  ?action=list[&session=<id>]      → 세션별 조각 목록(경로·서명 없이 메타만) + 사용량
 *  GET  ?action=url&id=<segment id>      → 짧은 유효기간 서명 읽기 URL (UT_RECORDING_URL_TTL, 기본 10분)
 *  POST {action:'delete', session|ids}   → 영상 파일 + 메타 삭제(되돌릴 수 없음)
 *  POST {action:'purge_expired'}         → 보관 기간(UT_RECORDING_RETENTION_DAYS, 기본 30일) 지난 조각 삭제. **자동 실행되지 않으며 관리자가 눌러야 한다.**
 *  GET  ?action=local-file&path&exp&sig  → 로컬 개발 전용 서명 읽기
 */
import { promises as fs } from 'node:fs';
import { requireAdmin } from '../_lib/auth.js';
import { checkLocal, getObjStorage, getRecStore, localFile, recordingConfig } from '../_lib/recordings.js';
import { getStore } from '../_lib/store.js';
import { randomUUID } from 'node:crypto';
import { query, readJson, send, type Req, type Res } from '../_lib/http.js';
import type { StoredEvent } from '../../shared/ut/aggregate.js';
import type { UtEventName } from '../../shared/ut/events.js';

export default async function handler(req: Req, res: Res) {
  const q = query(req);
  if (q.get('action') === 'local-file') {   // 서명 자체가 인증이며 관리자 서명 읽기 URL 로만 발급된다
    if (process.env.UT_STORE !== 'file') return send(res, 404, { error: 'not_found' });
    const path = q.get('path') || '';
    if (!checkLocal(path, Number(q.get('exp')), 'down', q.get('sig') || '')) return send(res, 403, { error: 'bad_signature' });
    try { const buf = await fs.readFile(localFile(path)); res.statusCode = 200; res.setHeader('content-type', 'video/webm'); res.setHeader('cache-control', 'no-store'); return void res.end(buf); } catch { return send(res, 404, { error: 'not_found' }); }
  }
  if (!requireAdmin(req, res)) return;
  const cfg = recordingConfig(), meta = getRecStore(), obj = getObjStorage();
  if (!cfg.enabled || !meta || !obj) return send(res, 503, { error: 'recording_disabled' });
  try {
    if (req.method === 'GET') {
      const action = q.get('action');
      if (action === 'list') {
        const segs = q.get('session') ? await meta.bySession(q.get('session')!) : await meta.all();
        return send(res, 200, { usage: await meta.usage(), config: cfg, segments: segs.map(({ path: _p, ...s }) => s) });
      }
      if (action === 'url') {
        const seg = (await meta.all()).find(x => x.id === q.get('id'));
        if (!seg || seg.status !== 'uploaded') return send(res, 404, { error: 'not_found' });
        void audit('recording_view', seg.ut_session_id);
        return send(res, 200, { url: await obj.signRead(seg.path, cfg.url_ttl_seconds), expires_in: cfg.url_ttl_seconds });
      }
      return send(res, 400, { error: 'bad_action' });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'method' });
    const b = ((await readJson(req, 8192)) as { action?: string; session?: string; ids?: string[] }) ?? {};
    let victims;
    if (b.action === 'delete') {
      const all = await meta.all();
      victims = b.session ? all.filter(x => x.ut_session_id === b.session) : all.filter(x => (b.ids ?? []).includes(x.id));
    } else if (b.action === 'purge_expired') {
      const cutoff = Date.now() - cfg.retention_days * 86400_000;
      victims = (await meta.all()).filter(x => Date.parse(x.created_at) < cutoff);
    } else return send(res, 400, { error: 'bad_action' });
    await obj.remove(victims.map(x => x.path));      // 파일을 먼저 지우고, 성공했을 때만 메타를 지운다
    await meta.remove(victims.map(x => x.id));
    for (const sid of new Set(victims.map(x => x.ut_session_id))) void audit('recording_deleted', sid, victims.filter(x => x.ut_session_id === sid).length);
    return send(res, 200, { ok: true, deleted: victims.length });
  } catch (err) { console.error('[ut] recordings admin failed', (err as Error).message); return send(res, 502, { error: 'store_failed' }); }
}

/** 열람·삭제 기록(감사). 영상 접근 URL 은 기록하지 않는다. */
async function audit(kind: string, sid: string, n?: number) {
  try {
    const store = getStore(); if (!store) return;
    const last = (await store.session(sid)).filter(e => !['ut_task_verdict', 'ut_session_meta', 'ut_admin_override', 'ut_review'].includes(e.event)).pop(); if (!last) return;
    const ev: StoredEvent = { event: 'ut_admin_override' as UtEventName, event_id: randomUUID(), participant_id: last.participant_id, ut_session_id: sid, test_mode: last.test_mode ?? null, task_set_version: last.task_set_version, task_id: null, task_version: null, build_version: last.build_version, occurred_at: new Date().toISOString(), seq: 0, screen: null, device: last.device, posthog_session_id: null, posthog_distinct_id: null, props: { audit: kind, count: n ?? 1 } };
    await store.insert([ev]);
  } catch { /* 감사 기록 실패가 관리 동작을 막지 않는다 */ }
}

/**
 * POST /api/admin/review — 연구자 평가 저장(자동 판정 원본은 그대로 두고 ut_review 이벤트를 덧붙인다. 수정·삭제 없음).
 * body: { ut_session_id, task_id?, attempt_no?, final_verdict?, answer_status?, note?, tags?, severity?, exclude_reason?, reason? }
 * 한 (태스크, 시도)의 가장 최근 평가가 유효하고, 이전 평가는 변경 이력으로 남는다. 판정·정확도를 바꿀 때는 변경 사유(reason)가 필요하다.
 */
import { randomUUID } from 'node:crypto';
import { PROBLEM_TAGS, SEVERITIES, byteLength, MAX_PROPS_BYTES, type UtEventName } from '../../shared/ut/events.js';
import { VERDICTS } from '../../shared/ut/judge.js';
import type { StoredEvent } from '../../shared/ut/aggregate.js';
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { readJson, send, type Req, type Res } from '../_lib/http.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ANSWER = ['correct', 'partial', 'incorrect', 'empty', 'declined'];
const FINAL = VERDICTS.filter(v => v !== 'in_progress' && v !== 'not_started');
const clip = (v: unknown, n: number) => (typeof v === 'string' ? v.trim().slice(0, n) : '');

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const store = getStore();
  if (!store) return send(res, 503, { error: 'store_not_configured' });
  let b: Record<string, unknown>;
  try { b = ((await readJson(req, 16384)) as Record<string, unknown>) ?? {}; } catch { return send(res, 400, { error: 'bad_json' }); }
  const sid = String(b.ut_session_id ?? '');
  if (!ID_RE.test(sid)) return send(res, 400, { error: 'bad_session' });
  const taskId = b.task_id === undefined || b.task_id === null || b.task_id === '' ? null : String(b.task_id);
  if (taskId !== null && !/^T\d{2}$/.test(taskId)) return send(res, 400, { error: 'bad_task' });
  const attempt = b.attempt_no === undefined || b.attempt_no === null ? 1 : Number(b.attempt_no);
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 20) return send(res, 400, { error: 'bad_attempt' });
  const finalVerdict = b.final_verdict ? String(b.final_verdict) : null;
  if (finalVerdict && !(FINAL as readonly string[]).includes(finalVerdict)) return send(res, 400, { error: 'bad_verdict' });
  const answerStatus = b.answer_status ? String(b.answer_status) : null;
  if (answerStatus && !ANSWER.includes(answerStatus)) return send(res, 400, { error: 'bad_answer_status' });
  const severity = b.severity ? String(b.severity) : null;
  if (severity && !(SEVERITIES as readonly string[]).includes(severity)) return send(res, 400, { error: 'bad_severity' });
  const tags = (Array.isArray(b.tags) ? b.tags : []).map(x => clip(x, 20)).filter(Boolean).slice(0, 8);
  const unknownTags = tags.filter(x => !(PROBLEM_TAGS as readonly string[]).includes(x));
  void unknownTags; // 새 문제 유형은 허용(자유 입력 20자)하고 집계에 별도 표시된다
  const reason = clip(b.reason, 200);
  if ((finalVerdict || answerStatus) && !reason) return send(res, 400, { error: 'reason_required' });

  const session = (await store.session(sid)).filter(e => !['ut_task_verdict', 'ut_session_meta', 'ut_admin_override', 'ut_review'].includes(e.event));
  if (!session.length) return send(res, 404, { error: 'session_not_found' });
  const base = session[session.length - 1];
  const props = { attempt_no: taskId ? attempt : null, final_verdict: finalVerdict, answer_status: answerStatus, note: clip(b.note, 500), tags, severity, exclude_reason: clip(b.exclude_reason, 200) || null, reason };
  if (byteLength(props) > MAX_PROPS_BYTES) return send(res, 413, { error: 'too_long' });
  const ev: StoredEvent = {
    event: 'ut_review' as UtEventName, event_id: randomUUID(), participant_id: base.participant_id, ut_session_id: sid, test_mode: base.test_mode ?? null,
    task_set_version: base.task_set_version, task_id: taskId, task_version: null, build_version: base.build_version, occurred_at: new Date().toISOString(), seq: 0,
    screen: null, device: base.device, posthog_session_id: null, posthog_distinct_id: null, props,
  };
  try { await store.insert([ev]); return send(res, 200, { ok: true, event_id: ev.event_id }); }
  catch (err) { console.error('[ut] review failed', err); return send(res, 502, { error: 'store_failed' }); }
}

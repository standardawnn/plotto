/**
 * 서버가 계산하는 태스크 판정 이벤트(ut_task_verdict).
 * 참여자 화면은 정답·성공 조건을 모르므로(번들에 없음) 판정과 서술형 답변 정확도는 서버에서만 계산한다.
 * 계산 결과는 UT 저장소에 저장하고(백오피스·CSV의 근거), 설정돼 있으면 PostHog 로도 같은 event_id 로 보낸다.
 * 판정 규칙은 shared/ut/judge.ts, 답변 평가는 shared/ut/answerCheck.ts. 백오피스 집계(shared/ut/aggregate.ts)도 같은 함수를 쓴다.
 *
 * 한계: 같은 (세션, 태스크, 시도)는 항상 같은 event_id 라서 한 번 저장된 판정은 바뀌지 않는다(이벤트가 늦게 도착해도 덮어쓰지 않음).
 * 최신 판정은 백오피스가 원본 이벤트로 항상 다시 계산해 보여 주며, 연구자 평가는 ut_review 로 따로 쌓인다.
 */
import { createHash } from 'node:crypto';
import { summarizeSessions, type StoredEvent, type TaskResult } from '../../shared/ut/aggregate.js';
import { byteLength, MAX_PROPS_BYTES } from '../../shared/ut/events.js';
import { setDef } from '../../shared/ut/registry.js';
import type { Store } from './store.js';

const uuidFrom = (seed: string) => {
  const h = createHash('sha1').update(seed).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};
/** 같은 (세션, 태스크, 시도)는 항상 같은 UUID 라서 여러 번 계산해도 한 번만 저장된다. */
export const verdictEventId = (sessionId: string, taskId: string, attemptNo = 1) => uuidFrom(`ut-verdict:${sessionId}:${taskId}:${attemptNo}`);
/** 세션 메타(참여 유형)는 세션당 한 번만 저장된다. */
export const sessionMetaEventId = (sessionId: string) => uuidFrom(`ut-session-meta:${sessionId}`);

/** props 가 한도(UTF-8 바이트)를 넘지 않도록 긴 배열·문자열을 줄인다. */
export function fitProps(props: Record<string, unknown>): Record<string, unknown> {
  let p = { ...props };
  const shrink = (n: number) => { for (const [k, v] of Object.entries(p)) { if (Array.isArray(v) && v.length > n) p[k] = v.slice(0, n); else if (typeof v === 'string' && v.length > 120) p[k] = v.slice(0, 120); } };
  for (const n of [6, 4, 2, 1, 0]) { if (byteLength(p) <= MAX_PROPS_BYTES) break; shrink(n); }
  if (byteLength(p) > MAX_PROPS_BYTES) p = { verdict: p.verdict, success_level: p.success_level, claim: p.claim, attempt_no: p.attempt_no, truncated: true };
  return p;
}

function build(session: StoredEvent[], r: TaskResult, now: string, setVersion: string | null): StoredEvent {
  const last = session[session.length - 1];
  const withPh = [...session].reverse().find(e => e.posthog_session_id);
  const def = setDef(setVersion);
  const task = def.tasks.find(x => x.id === r.task_id);
  const maxSeq = Math.max(...session.map(e => e.seq));
  return {
    event: 'ut_task_verdict', event_id: verdictEventId(last.ut_session_id, r.task_id, r.attempt_no),
    participant_id: last.participant_id, ut_session_id: last.ut_session_id, test_mode: 'task',
    task_set_version: def.setVersion, task_id: r.task_id, task_version: task?.version ?? r.task_version,
    build_version: last.build_version, occurred_at: now, seq: Number.isFinite(maxSeq) ? maxSeq + 1 : 0,
    screen: null, device: last.device, posthog_session_id: withPh?.posthog_session_id ?? null, posthog_distinct_id: withPh?.posthog_distinct_id ?? null,
    props: fitProps({
      ut_version: def.utVersion, attempt_no: r.attempt_no, attempt_id: `${last.ut_session_id}:${r.task_id}:${r.attempt_no}`, is_retry: r.is_retry,
      verdict: r.verdict, verdict_label: r.verdict_label, success_level: r.success_level, recovered: r.recovered, overclaim: r.overclaim, system_error: r.system_error,
      claim: r.claim, claim_reason: r.claim_reason, goal_reached: r.goal_reached, goal_met_at_claim: r.goal_met_at_claim, pre_satisfied: r.pre_satisfied,
      parts_met: Object.keys(r.parts_met), parts_total: r.parts_total,
      reasons: r.verdict_reasons, evidence: r.evidence,
      wrong_targets: r.wrong_targets.map(w => w.kind),
      last_location: r.last_location, claim_location: r.claim_location_label,
      path: r.path.slice(-8).map(p => p.key),
      answer_status: r.answer_check.status, answer_matched: r.answer_check.matched, answer_missing: r.answer_check.missing,
      difficulty: r.difficulty, duration_ms: r.duration_ms, active_ms: r.active_ms, hints: r.hints,
      basis: 'auto', limits: '자동 판정은 앱 상태·화면 신호 기반이며 행동을 완벽히 증명하지 않음',
    }),
  };
}

/** 방금 저장된 이벤트로 판정이 확정되는 (세션, 태스크, 시도)를 찾아 판정 이벤트를 저장·전송한다. 실패해도 참여자 진행은 막지 않는다. */
export async function deriveVerdicts(store: Store, fresh: StoredEvent[]): Promise<number> {
  const targets = new Map<string, { sessionId: string; keys: Set<string> | 'all' }>();
  for (const e of fresh) {
    if (e.event === 'ut_task_feedback' && e.task_id) {
      const t = targets.get(e.ut_session_id) ?? { sessionId: e.ut_session_id, keys: new Set<string>() };
      const no = Number((e.props as Record<string, unknown>)?.attempt_no) || 1;
      if (t.keys !== 'all') t.keys.add(`${e.task_id}#${no}`);
      targets.set(e.ut_session_id, t);
    } else if (e.event === 'ut_completed') targets.set(e.ut_session_id, { sessionId: e.ut_session_id, keys: 'all' });
  }
  let made = 0;
  for (const { sessionId, keys } of targets.values()) {
    try {
      const session = (await store.session(sessionId)).filter(e => !['ut_task_verdict', 'ut_session_meta', 'ut_admin_override', 'ut_review'].includes(e.event));
      if (!session.length) continue;
      const [summary] = summarizeSessions(session);
      if (!summary) continue;
      const now = new Date().toISOString();
      const rows = [...summary.tasks, ...summary.retries]
        .filter(r => r.attempts > 0 && !r.voided && (keys === 'all' || keys.has(`${r.task_id}#${r.attempt_no}`)))
        .filter(r => r.verdict !== 'in_progress' && r.verdict !== 'not_started')
        .map(r => build(session, r, now, summary.task_set_version));
      if (!rows.length) continue;
      const { inserted } = await store.insert(rows);
      made += inserted;
      // 참여 유형이 research 가 아니면(개발·파일럿·제외) 분석 오염을 막기 위해 PostHog 로 보내지 않는다.
      void forwardToPostHog(rows, summary.participant_type);
    } catch (err) { console.error('[ut] verdict failed', err); }
  }
  return made;
}

/** PostHog 로 같은 이벤트(같은 ut_event_id)를 서버에서 보낸다. 키가 없으면 보내지 않는다(저장소에는 이미 있다). */
export async function forwardToPostHog(rows: StoredEvent[], participantType = 'research'): Promise<void> {
  const key = process.env.POSTHOG_PROJECT_KEY || process.env.VITE_POSTHOG_KEY;
  if (!key || !rows.length) return;
  const host = (process.env.POSTHOG_INGEST_HOST || process.env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com').replace(/\/$/, '');
  try {
    await fetch(`${host}/batch/`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({
        api_key: key,
        batch: rows.map(e => ({
          event: e.event, distinct_id: e.posthog_distinct_id || e.participant_id, timestamp: e.occurred_at,
          properties: {
            ...e.props, environment: 'ut', source: 'server', participant_type: participantType, ut_event_id: e.event_id, ut_session_id: e.ut_session_id, participant_id: e.participant_id,
            task_id: e.task_id, task_version: e.task_version, task_set_version: e.task_set_version, build_version: e.build_version,
            ...(e.posthog_session_id ? { $session_id: e.posthog_session_id } : {}), $process_person_profile: false,
          },
        })),
      }),
    });
  } catch (err) { console.error('[ut] posthog forward failed', (err as Error).message); }
}

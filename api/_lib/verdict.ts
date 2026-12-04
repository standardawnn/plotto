/**
 * 서버가 계산하는 태스크 판정 이벤트(ut_task_verdict).
 * 참여자 화면은 정답·성공 조건을 모르므로(번들에 없음) 판정과 서술형 답변 정확도는 서버에서만 계산한다.
 * 계산 결과는 UT 저장소에 저장하고(백오피스·CSV의 근거), 설정돼 있으면 PostHog 로도 같은 event_id 로 보낸다.
 * 판정 규칙은 shared/ut/judge.ts, 답변 평가는 shared/ut/answerCheck.ts. 백오피스 집계(shared/ut/aggregate.ts)도 같은 함수를 쓴다.
 */
import { createHash } from 'node:crypto';
import { summarizeSessions, type StoredEvent, type TaskResult } from '../../shared/ut/aggregate.js';
import { taskById } from '../../shared/ut/tasks.js';
import type { Store } from './store.js';

/** 같은 (세션, 태스크)는 항상 같은 UUID 라서 여러 번 계산해도 한 번만 저장된다. */
export function verdictEventId(sessionId: string, taskId: string): string {
  const h = createHash('sha1').update(`ut-verdict:${sessionId}:${taskId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function build(session: StoredEvent[], r: TaskResult, now: string): StoredEvent {
  const last = session[session.length - 1];
  const withPh = [...session].reverse().find(e => e.posthog_session_id);
  const task = taskById(r.task_id);
  return {
    event: 'ut_task_verdict', event_id: verdictEventId(last.ut_session_id, r.task_id),
    participant_id: last.participant_id, ut_session_id: last.ut_session_id, test_mode: 'task',
    task_set_version: last.task_set_version, task_id: r.task_id, task_version: task?.version ?? r.task_version,
    build_version: last.build_version, occurred_at: now, seq: Math.max(...session.map(e => e.seq)) + 1,
    screen: null, device: last.device, posthog_session_id: withPh?.posthog_session_id ?? null, posthog_distinct_id: withPh?.posthog_distinct_id ?? null,
    props: {
      verdict: r.verdict, verdict_label: r.verdict_label, recovered: r.recovered,
      claim: r.claim, goal_reached: r.goal_reached, goal_met_at_claim: r.goal_met_at_claim, pre_satisfied: r.pre_satisfied,
      reasons: r.verdict_reasons.slice(0, 6), evidence: r.evidence.slice(0, 6),
      wrong_targets: r.wrong_targets.slice(0, 6).map(w => w.kind),
      last_location: r.last_location, claim_location: r.claim_location_label,
      path: r.path.slice(-10).map(p => p.key),
      answer_status: r.answer_check.status, answer_matched: r.answer_check.matched, answer_missing: r.answer_check.missing,
      difficulty: r.difficulty, duration_ms: r.duration_ms, hints: r.hints,
    },
  };
}

/** 방금 저장된 이벤트로 판정이 확정되는 (세션, 태스크)를 찾아 판정 이벤트를 저장·전송한다. 실패해도 참여자 진행은 막지 않는다. */
export async function deriveVerdicts(store: Store, fresh: StoredEvent[]): Promise<number> {
  const targets = new Map<string, { sessionId: string; tasks: Set<string> | 'all' }>();
  for (const e of fresh) {
    if (e.event === 'ut_task_feedback' && e.task_id) {
      const t = targets.get(e.ut_session_id) ?? { sessionId: e.ut_session_id, tasks: new Set<string>() };
      if (t.tasks !== 'all') t.tasks.add(e.task_id);
      targets.set(e.ut_session_id, t);
    } else if (e.event === 'ut_completed') targets.set(e.ut_session_id, { sessionId: e.ut_session_id, tasks: 'all' });
  }
  let made = 0;
  for (const { sessionId, tasks } of targets.values()) {
    try {
      const session = (await store.session(sessionId)).filter(e => e.event !== 'ut_task_verdict');
      if (!session.length) continue;
      // 완료된 세션 기준으로 상태를 계산해야 "응답 없이 끝남"이 반영된다. 태스크별 확정은 피드백 제출 시점 기준.
      const [summary] = summarizeSessions(session);
      if (!summary) continue;
      const now = new Date().toISOString();
      const rows = summary.tasks
        .filter(r => r.attempts > 0 && (tasks === 'all' || tasks.has(r.task_id)))
        .filter(r => r.verdict !== 'in_progress' && r.verdict !== 'not_started')
        .map(r => build(session, r, now));
      if (!rows.length) continue;
      const { inserted } = await store.insert(rows);
      made += inserted;
      void forwardToPostHog(rows);
    } catch (err) { console.error('[ut] verdict failed', err); }
  }
  return made;
}

/** PostHog 로 같은 이벤트(같은 ut_event_id)를 서버에서 보낸다. 키가 없으면 보내지 않는다(저장소에는 이미 있다). */
export async function forwardToPostHog(rows: StoredEvent[]): Promise<void> {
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
            ...e.props, environment: 'ut', source: 'server', ut_event_id: e.event_id, ut_session_id: e.ut_session_id, participant_id: e.participant_id,
            task_id: e.task_id, task_version: e.task_version, task_set_version: e.task_set_version, build_version: e.build_version,
            ...(e.posthog_session_id ? { $session_id: e.posthog_session_id } : {}), $process_person_profile: false,
          },
        })),
      }),
    });
  } catch (err) { console.error('[ut] posthog forward failed', (err as Error).message); }
}

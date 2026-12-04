/**
 * 저장된 UT 이벤트 → 참여자별 진행 상태·태스크 결과·전체 지표.
 * 서버(api/admin/live)에서 실행하고, 결과만 백오피스로 보낸다. 실제 기록이 없으면 빈 값을 돌려준다(가상 수치 없음).
 */
import { UT_TASKS, type UtTask } from './tasks.js';
import type { UtEvent } from './events.js';
import { judgeRun, VERDICT_LABEL, type Verdict, type WrongTarget } from './judge.js';
import { checkAnswer, type AnswerCheck } from './answerCheck.js';

export type StoredEvent = UtEvent & { received_at?: string };

export type TaskResult = {
  task_id: string;
  task_version: number | null;
  attempts: number;
  started_at: string | null;
  ended_at: string | null;
  outcome: 'not_started' | 'in_progress' | 'submitted' | 'skipped';
  goal_reached: boolean;
  goal_reached_at: string | null;
  pre_satisfied: boolean;
  /** 참여자가 완료 버튼을 눌렀는지(실제 성공과 별개) */
  self_reported_done: boolean;
  duration_ms: number | null;
  hints: number;
  resets: number;
  forced_resets: number;
  difficulty: number | null;
  answer: string | null;
  clicks: number;
  rage_clicks: number;
  first_click: string | null;
  screens: string[];
  app_events: { name: string; props: Record<string, unknown> }[];
  // ---- 판정(참여자의 완료 응답과 실제 성공을 분리) ----
  verdict: Verdict;
  verdict_label: string;
  verdict_reasons: string[];
  /** 잘못된 화면·대상에 접근한 뒤 정답 경로로 복귀해 성공한 경우 */
  recovered: boolean;
  /** 참여자의 응답: 완료 버튼 / 건너뛰기 / 응답 없음 */
  claim: 'submitted' | 'skipped' | 'none';
  claimed_at: string | null;
  /** 완료 응답 시점에 실제로 성공 조건이 충족돼 있었는지(앱 상태 기준) */
  goal_met_at_claim: boolean;
  wrong_targets: WrongTarget[];
  /** 이동 경로(앱 안의 세부 위치) */
  path: { at: string; key: string; label: string }[];
  last_location: string | null;
  /** 완료 응답 시점의 위치와 판정 근거 */
  claim_location: string | null;
  claim_location_label: string | null;
  evidence: string[];
  state_at_claim: Record<string, unknown> | null;
  /** 응답 시점에 앱 상태로 다시 확인한 성공 조건(없으면 null) */
  check_goal_met: boolean | null;
  answer_check: AnswerCheck;
};

export type SessionState = 'active' | 'idle' | 'completed' | 'abandoned';

export type SessionSummary = {
  ut_session_id: string;
  participant_id: string;
  test_mode: string | null;
  device: string | null;
  build_version: string | null;
  task_set_version: string | null;
  consent_at: string | null;
  started_at: string | null;
  last_activity_at: string;
  completed_at: string | null;
  abandoned_at: string | null;
  status: SessionState;
  current_task_id: string | null;
  current_task_started_at: string | null;
  current_screen: string | null;
  tasks_done: number;   // 제출 또는 건너뛴 태스크 수
  tasks_total: number;
  goals_reached: number;
  verdicts: Record<Verdict, number>;
  recovered_count: number;
  posthog_session_ids: string[];
  recent: { at: string; event: string; label: string; task_id: string | null }[];
  tasks: TaskResult[];
  survey: Record<string, unknown> | null;
  event_count: number;
};

export type TaskStats = {
  task_id: string;
  title: string;
  version: number;
  started: number;
  goal_reached: number;
  submitted: number;
  skipped: number;
  submitted_without_goal: number;
  /** 판정 집계(태스크를 끝낸 실행 기준). success_rate 는 실제 성공 조건 충족 비율이고, 판정은 응답과 실제를 비교한 것 */
  verdicts: Record<Verdict, number>;
  recovered: number;
  false_success_rate: number | null;
  answers: { correct: number; partial: number; incorrect: number; empty: number };
  success_rate: number | null;     // goal_reached / started
  avg_ms: number | null;
  median_ms: number | null;
  avg_difficulty: number | null;
  hints: number;
  forced_resets: number;
  rage_clicks: number;
  dropped_here: number;            // 이 태스크에서 이탈한 세션 수
  first_clicks: { label: string; count: number }[];
  top_paths: { path: string; count: number }[];
};

export type Overview = {
  participants: number;
  sessions: number;
  started: number;
  completed: number;
  completion_rate: number | null;
  active_now: number;
  tasks: TaskStats[];
  difficulty_avg: number | null;
};

const ACTIVE_MS = 60_000;
const IDLE_MS = 10 * 60_000;

const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);
const median = (xs: number[]) => {
  if (!xs.length) return null;
  const a = [...xs].sort((x, y) => x - y), m = a.length >> 1;
  return a.length % 2 ? a[m] : Math.round((a[m - 1] + a[m]) / 2);
};
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function label(e: StoredEvent): string {
  const p = e.props || {};
  switch (e.event) {
    case 'ut_click': return `클릭 · ${String(p.label || '(이름 없음)')}`;
    case 'ut_rage_click': return `반복 클릭 · ${String(p.label || '')}`;
    case 'ut_screen_viewed': return `화면 · ${String(p.screen || e.screen || '')}`;
    case 'ut_task_started': return `${e.task_id} 시작`;
    case 'ut_task_goal_reached': return `${e.task_id} 성공 조건 충족${p.pre_satisfied ? '(시작 시 이미 충족)' : ''}`;
    case 'ut_task_submitted': return `${e.task_id} 완료 버튼`;
    case 'ut_task_skipped': return `${e.task_id} 건너뛰기`;
    case 'ut_hint_requested': return `${e.task_id} 도움 요청`;
    case 'ut_state_reset': return `${e.task_id ?? ''} 시작 상태 ${p.forced ? '강제 복구' : '확인'}`;
    case 'ut_task_feedback': return `${e.task_id} 평가 제출`;
    case 'ut_app_event': return `앱 · ${String(p.name || '')}`;
    case 'ut_location': return `위치 · ${String(p.label || p.key || '')}`;
    case 'ut_wrong_target': return `${e.task_id ?? ''} 유사·잘못된 대상 · ${String(p.label || p.kind || '')}`;
    case 'ut_task_check': return `${e.task_id ?? ''} 응답 시점 확인 · 성공 조건 ${p.goal_met ? '충족' : '미충족'}`;
    case 'ut_task_verdict': return `${e.task_id ?? ''} 판정 · ${VERDICT_LABEL[(p.verdict as Verdict) ?? 'failure'] ?? String(p.verdict)}`;
    case 'ut_consent_given': return '참여 동의';
    case 'ut_started': return `테스트 시작(${e.test_mode === 'free' ? '자유 사용' : '태스크'})`;
    case 'ut_survey_submitted': return '사후 설문 제출';
    case 'ut_completed': return '테스트 종료';
    case 'ut_abandoned': return '페이지 이탈';
    default: return e.event;
  }
}

function emptyTask(task: UtTask): TaskResult {
  return {
    task_id: task.id, task_version: null, attempts: 0, started_at: null, ended_at: null, outcome: 'not_started',
    goal_reached: false, goal_reached_at: null, pre_satisfied: false, self_reported_done: false, duration_ms: null,
    hints: 0, resets: 0, forced_resets: 0, difficulty: null, answer: null, clicks: 0, rage_clicks: 0, first_click: null,
    screens: [], app_events: [],
    verdict: 'not_started', verdict_label: VERDICT_LABEL.not_started, verdict_reasons: [], recovered: false, claim: 'none', claimed_at: null,
    goal_met_at_claim: false, wrong_targets: [], path: [], last_location: null, claim_location: null, claim_location_label: null,
    evidence: [], state_at_claim: null, check_goal_met: null, answer_check: checkAnswer('', null),
  };
}

function countVerdicts(tasks: TaskResult[]): Record<Verdict, number> {
  const out: Record<Verdict, number> = { success: 0, false_success: 0, unaware_success: 0, failure: 0, in_progress: 0, not_started: 0 };
  for (const t of tasks) out[t.verdict]++;
  return out;
}

export function summarizeSessions(events: StoredEvent[], now = Date.now()): SessionSummary[] {
  const bySession = new Map<string, StoredEvent[]>();
  for (const e of events) {
    const list = bySession.get(e.ut_session_id) ?? [];
    list.push(e);
    bySession.set(e.ut_session_id, list);
  }
  const out: SessionSummary[] = [];
  for (const [sid, list] of bySession) {
    list.sort((a, b) => (t(a.occurred_at) - t(b.occurred_at)) || (a.seq - b.seq));
    const tasks = new Map(UT_TASKS.map(task => [task.id, emptyTask(task)]));
    const s: SessionSummary = {
      ut_session_id: sid, participant_id: list[0].participant_id, test_mode: null, device: list[0].device ?? null,
      build_version: list[0].build_version ?? null, task_set_version: list[0].task_set_version ?? null,
      consent_at: null, started_at: null, last_activity_at: list[list.length - 1].occurred_at, completed_at: null, abandoned_at: null,
      status: 'idle', current_task_id: null, current_task_started_at: null, current_screen: null,
      tasks_done: 0, tasks_total: UT_TASKS.length, goals_reached: 0, verdicts: countVerdicts([]), recovered_count: 0, posthog_session_ids: [], recent: [], tasks: [], survey: null,
      event_count: list.length,
    };
    const phIds = new Set<string>();
    let current: string | null = null;
    let lastNonHeartbeat: StoredEvent | null = null;
    for (const e of list) {
      if (e.posthog_session_id) phIds.add(e.posthog_session_id);
      if (e.test_mode) s.test_mode = e.test_mode;
      if (e.screen) s.current_screen = e.screen;
      if (e.event !== 'ut_heartbeat') lastNonHeartbeat = e;
      const p = (e.props || {}) as Record<string, unknown>;
      const task = e.task_id ? tasks.get(e.task_id) : undefined;
      switch (e.event) {
        case 'ut_consent_given': s.consent_at ??= e.occurred_at; break;
        case 'ut_started': s.started_at ??= e.occurred_at; break;
        case 'ut_completed': s.completed_at = e.occurred_at; current = null; break;
        case 'ut_abandoned': s.abandoned_at = e.occurred_at; break;
        case 'ut_survey_submitted': s.survey = (p.answers as Record<string, unknown>) ?? p; break;
        case 'ut_task_started':
          if (task) {
            task.attempts++; task.task_version = e.task_version;
            task.started_at ??= e.occurred_at;
            if (task.outcome === 'not_started' || task.outcome === 'in_progress') task.outcome = 'in_progress';
            current = task.task_id; s.current_task_started_at = e.occurred_at;
          }
          break;
        case 'ut_task_goal_reached':
          if (task && !task.goal_reached) {
            task.goal_reached = true; task.goal_reached_at = e.occurred_at; task.pre_satisfied = !!p.pre_satisfied;
            const f = (p.detail as { facts?: unknown } | undefined)?.facts;
            if (Array.isArray(f) && !task.evidence.length) task.evidence = f.map(String);
          }
          break;
        case 'ut_location':
          if (task) {
            const key = String(p.key || ''), lab = String(p.label || key);
            task.path.push({ at: e.occurred_at, key, label: lab }); task.last_location = lab;
          }
          break;
        case 'ut_wrong_target':
          if (task) task.wrong_targets.push({ kind: String(p.kind || ''), label: String(p.label || p.kind || ''), at: e.occurred_at, location: typeof p.location === 'string' ? p.location : undefined });
          break;
        case 'ut_task_check':
          if (task) {
            task.claim_location = typeof p.location === 'string' ? p.location : null;
            task.claim_location_label = typeof p.location_label === 'string' ? p.location_label : null;
            if (Array.isArray(p.facts)) task.evidence = (p.facts as unknown[]).map(String);
            task.state_at_claim = (p.state as Record<string, unknown>) ?? null;
            task.check_goal_met = typeof p.goal_met === 'boolean' ? p.goal_met : null;
          }
          break;
        case 'ut_task_submitted':
        case 'ut_task_skipped':
          if (task) {
            task.outcome = e.event === 'ut_task_submitted' ? 'submitted' : 'skipped';
            task.claim = e.event === 'ut_task_submitted' ? 'submitted' : 'skipped'; task.claimed_at = e.occurred_at;
            task.self_reported_done = e.event === 'ut_task_submitted';
            task.ended_at = e.occurred_at;
            if (typeof p.duration_ms === 'number') task.duration_ms = p.duration_ms;
            else if (task.started_at) task.duration_ms = t(e.occurred_at) - t(task.started_at);
            if (current === task.task_id) current = null;
          }
          break;
        case 'ut_hint_requested': if (task && !p.follow_up) task.hints++; break;
        case 'ut_state_reset': if (task) { task.resets++; if (p.forced) task.forced_resets++; } break;
        case 'ut_task_feedback':
          if (task) {
            if (typeof p.difficulty === 'number') task.difficulty = p.difficulty;
            if (typeof p.answer === 'string' && p.answer.trim()) task.answer = p.answer;
          }
          break;
        case 'ut_click':
          if (task) { task.clicks++; task.first_click ??= String(p.label || '(이름 없음)'); }
          break;
        case 'ut_rage_click': if (task) task.rage_clicks++; break;
        case 'ut_screen_viewed':
          if (task) { const sc = String(p.screen || e.screen || ''); if (sc && task.screens[task.screens.length - 1] !== sc) task.screens.push(sc); }
          break;
        case 'ut_app_event': if (task) task.app_events.push({ name: String(p.name || ''), props: (p.props as Record<string, unknown>) || {} }); break;
      }
    }
    s.current_task_id = current;
    if (!current) s.current_task_started_at = null;
    s.tasks = [...tasks.values()];
    s.tasks_done = s.tasks.filter(x => x.outcome === 'submitted' || x.outcome === 'skipped').length;
    s.goals_reached = s.tasks.filter(x => x.goal_reached).length;
    if (s.test_mode === 'free') s.tasks_total = 0;
    s.posthog_session_ids = [...phIds];
    const last = t(s.last_activity_at);
    if (s.completed_at) s.status = 'completed';
    else if (s.abandoned_at && t(s.abandoned_at) >= t(lastNonHeartbeat?.occurred_at ?? s.abandoned_at)) s.status = now - last < ACTIVE_MS ? 'active' : 'abandoned';
    else s.status = now - last < ACTIVE_MS ? 'active' : now - last < IDLE_MS ? 'idle' : 'abandoned';
    // 판정: 응답과 실제 성공을 비교. 세션이 끝났거나 이탈한 뒤에도 끝나지 않은 태스크는 "완료로 응답하지 않고 끝남"으로 본다.
    const sessionOver = s.status === 'abandoned' || s.status === 'completed';
    for (const r of s.tasks) {
      if (r.attempts === 0) continue;
      const ended = r.claim !== 'none' || sessionOver;
      const v = judgeRun({ started: true, ended, claim: r.claim, claimAt: r.claimed_at, goalAt: r.goal_reached_at, preSatisfied: r.pre_satisfied, wrong: r.wrong_targets, checkGoalMet: r.check_goal_met });
      r.verdict = v.verdict; r.verdict_label = VERDICT_LABEL[v.verdict]; r.verdict_reasons = v.reasons; r.recovered = v.recovered; r.goal_met_at_claim = v.goal_met_at_claim;
      const st = r.state_at_claim as { session_time?: unknown } | null;
      r.answer_check = checkAnswer(r.task_id, r.answer, { session_time: typeof st?.session_time === 'string' ? st.session_time : null });
    }
    s.verdicts = countVerdicts(s.tasks);
    s.recovered_count = s.tasks.filter(x => x.recovered).length;
    s.recent = list.filter(e => e.event !== 'ut_heartbeat').slice(-12).reverse()
      .map(e => ({ at: e.occurred_at, event: e.event, label: label(e), task_id: e.task_id }));
    out.push(s);
  }
  return out.sort((a, b) => t(b.last_activity_at) - t(a.last_activity_at));
}

export function overview(sessions: SessionSummary[]): Overview {
  const taskSessions = sessions.filter(s => s.test_mode !== 'free');
  const started = sessions.filter(s => s.started_at).length;
  const completed = sessions.filter(s => s.completed_at).length;
  const diffs: number[] = [];
  const stats: TaskStats[] = UT_TASKS.map(task => {
    const rs = taskSessions.map(s => ({ s, r: s.tasks.find(x => x.task_id === task.id)! })).filter(x => x.r.attempts > 0);
    const ended = rs.filter(x => x.r.duration_ms !== null).map(x => x.r.duration_ms!);
    const d = rs.map(x => x.r.difficulty).filter((x): x is number => x !== null);
    diffs.push(...d);
    const fc = new Map<string, number>();
    const paths = new Map<string, number>();
    for (const { r } of rs) {
      if (r.first_click) fc.set(r.first_click, (fc.get(r.first_click) ?? 0) + 1);
      if (r.screens.length) { const k = r.screens.slice(0, 5).join(' → '); paths.set(k, (paths.get(k) ?? 0) + 1); }
    }
    const goal = rs.filter(x => x.r.goal_reached).length;
    return {
      task_id: task.id, title: task.title, version: task.version,
      started: rs.length, goal_reached: goal,
      submitted: rs.filter(x => x.r.outcome === 'submitted').length,
      skipped: rs.filter(x => x.r.outcome === 'skipped').length,
      submitted_without_goal: rs.filter(x => x.r.outcome === 'submitted' && !x.r.goal_reached).length,
      verdicts: countVerdicts(rs.map(x => x.r)),
      recovered: rs.filter(x => x.r.recovered).length,
      false_success_rate: (() => { const j = rs.filter(x => ['success', 'false_success', 'unaware_success', 'failure'].includes(x.r.verdict)); return j.length ? j.filter(x => x.r.verdict === 'false_success').length / j.length : null; })(),
      answers: { correct: rs.filter(x => x.r.answer_check.status === 'correct').length, partial: rs.filter(x => x.r.answer_check.status === 'partial').length, incorrect: rs.filter(x => x.r.answer_check.status === 'incorrect').length, empty: rs.filter(x => x.r.answer_check.status === 'empty').length },
      success_rate: rs.length ? goal / rs.length : null,
      avg_ms: ended.length ? Math.round(avg(ended)!) : null,
      median_ms: median(ended),
      avg_difficulty: d.length ? Math.round(avg(d)! * 10) / 10 : null,
      hints: rs.reduce((n, x) => n + x.r.hints, 0),
      forced_resets: rs.reduce((n, x) => n + x.r.forced_resets, 0),
      rage_clicks: rs.reduce((n, x) => n + x.r.rage_clicks, 0),
      dropped_here: rs.filter(x => x.r.outcome === 'in_progress' && x.s.status === 'abandoned').length,
      first_clicks: [...fc].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, count]) => ({ label, count })),
      top_paths: [...paths].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([path, count]) => ({ path, count })),
    };
  });
  return {
    participants: new Set(sessions.map(s => s.participant_id)).size,
    sessions: sessions.length,
    started, completed,
    completion_rate: started ? completed / started : null,
    active_now: sessions.filter(s => s.status === 'active').length,
    tasks: stats,
    difficulty_avg: diffs.length ? Math.round(avg(diffs)! * 10) / 10 : null,
  };
}

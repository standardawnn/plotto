/**
 * 저장된 UT 이벤트 → 참여자별 진행 상태·태스크 결과·전체 지표.
 * 서버(api/admin/live)에서 실행하고, 결과만 백오피스로 보낸다. 실제 기록이 없으면 빈 값을 돌려준다(가상 수치 없음).
 */
import { UT_TASKS, type UtTask } from './tasks.js';
import type { UtEvent } from './events.js';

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
  };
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
      tasks_done: 0, tasks_total: UT_TASKS.length, goals_reached: 0, posthog_session_ids: [], recent: [], tasks: [], survey: null,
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
          if (task && !task.goal_reached) { task.goal_reached = true; task.goal_reached_at = e.occurred_at; task.pre_satisfied = !!p.pre_satisfied; }
          break;
        case 'ut_task_submitted':
        case 'ut_task_skipped':
          if (task) {
            task.outcome = e.event === 'ut_task_submitted' ? 'submitted' : 'skipped';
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

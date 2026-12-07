/**
 * 저장된 UT 이벤트 → 참여자별 진행 상태·태스크 시도 결과. (전체 지표는 metrics.ts)
 * 서버(api/admin/*, 판정 이벤트 생성)와 백오피스가 같은 함수를 쓴다. 기록이 없으면 빈 값을 돌려준다(가상 수치 없음).
 *
 * v1(8개)·v2(6개) 구분: 세션의 task_set_version 으로 정의를 고른다. 같은 T01 이어도 세트가 다르면 절대 합치지 않는다.
 * 시도(attempt): 한 태스크를 다시 시도하면 attempt_no 가 올라간다. 최초 기록은 덮어쓰지 않고 따로 저장한다.
 */
import type { UtEvent, ParticipantType } from './events.js';
import { judgeRun, VERDICT_LABEL, VERDICTS, type SuccessLevel, type Verdict, type WrongTarget } from './judge.js';
import { checkAnswer, isDontKnow, type AnswerCheck } from './answerCheck.js';
import { setDef, type SetDef } from './registry.js';

export type StoredEvent = UtEvent & { received_at?: string };

export type Review = {
  at: string;
  task_id: string | null;
  attempt_no: number | null;
  final_verdict: Verdict | null;
  answer_status: string | null;
  note: string;
  tags: string[];
  severity: string | null;
  exclude_reason: string | null;
  reason: string;
};

export type TaskResult = {
  task_id: string;
  attempt_no: number;
  is_retry: boolean;
  /** 재시도 대체·되돌리기로 무효 처리된 시도(원본 이벤트는 그대로 남아 있다) */
  voided: boolean;
  voided_reason: string | null;
  task_version: number | null;
  attempts: number;                 // (호환) 이 태스크의 시작 횟수
  started_at: string | null;
  ended_at: string | null;
  outcome: 'not_started' | 'in_progress' | 'submitted' | 'skipped';
  goal_reached: boolean;
  goal_reached_at: string | null;
  pre_satisfied: boolean;
  self_reported_done: boolean;
  duration_ms: number | null;
  hidden_ms: number;                // 화면 숨김(앱 전환·탭 전환) 시간
  quiet_ms: number;                 // 60초 이상 입력이 없던 구간 합(집중 여부를 뜻하지 않는다)
  active_ms: number | null;         // duration - hidden
  read_ms: number | null;           // 시작 후 첫 행동까지(안내 읽기 시간 추정)
  writing_ms: number | null;        // 서술형 응답 작성 시간
  first_discovery_ms: number | null;// 올바른 기능 최초 발견(첫 부분 조건 충족)까지
  hints: number;
  resets: number;
  forced_resets: number;
  difficulty: number | null;
  answer: string | null;
  answer_kind: 'typed' | 'dont_know' | null;
  clicks: number;
  rage_clicks: number;
  back_count: number;
  repeat_nav: number;               // A→B→A 되돌아간 이동 횟수
  first_click: string | null;
  screens: string[];
  app_events: { name: string; props: Record<string, unknown> }[];
  // ---- 판정(참여자의 완료 응답과 실제 성공을 분리) ----
  verdict: Verdict;
  verdict_label: string;
  verdict_reasons: string[];
  success_level: SuccessLevel;
  parts_total: string[];
  parts_met: Record<string, { at: string; pre: boolean }>;
  recovered: boolean;
  overclaim: boolean;
  system_error: boolean;
  data_gap: boolean;
  errors: { at: string; source: string; message: string; blocking: boolean }[];
  claim: 'submitted' | 'skipped' | 'none';
  claim_reason: string | null;
  claimed_at: string | null;
  goal_met_at_claim: boolean;
  wrong_targets: WrongTarget[];
  path: { at: string; key: string; label: string }[];
  last_location: string | null;
  claim_location: string | null;
  claim_location_label: string | null;
  evidence: string[];
  state_at_claim: Record<string, unknown> | null;
  check_goal_met: boolean | null;
  answer_check: AnswerCheck;
  /** 연구자 평가(자동 판정 원본은 위 필드에 그대로 있다) */
  review: Review | null;
  review_history: Review[];
  /** 연구자 최종 판정이 있으면 그것, 없으면 자동 판정 */
  final_verdict: Verdict;
};

export type SessionState = 'active' | 'idle' | 'completed' | 'abandoned';

export type AiStage = 'condition' | 'proposal_generated' | 'proposal_opened' | 'proposal_viewed' | 'proposal_accepted' | 'schedule_set' | 'session_entered' | 'result_checked' | 'followup_checked';
export const AI_STAGES: { id: AiStage; label: string; simulated: boolean; note: string }[] = [
  { id: 'condition', label: '1. AI 개입 조건 발생', simulated: true, note: '시나리오상 조건(앱에 자동 감지 기능 없음). T04 시작 시점을 조건 발생으로 기록' },
  { id: 'proposal_generated', label: '2. AI 제안 생성(시나리오상 노출)', simulated: true, note: 'AI 대화가 제안 단계에 도달(미리 정한 응답). 실제 AI 추론 아님' },
  { id: 'proposal_opened', label: '3. 참여자의 제안 발견', simulated: false, note: '제안 시트를 직접 열었음(화면에 나타났다는 이유만으로는 발견으로 보지 않음)' },
  { id: 'proposal_viewed', label: '4. 제안 내용 확인', simulated: false, note: '제안 시트를 3초 이상 열어 둠' },
  { id: 'proposal_accepted', label: '5. 제안 수용', simulated: false, note: '제안 확정 이벤트(session_suggestion_confirmed). 열어 보고 확정하지 않은 경우는 거절·보류를 구분할 수 없음' },
  { id: 'schedule_set', label: '6. 일정 설정', simulated: false, note: '공동세션 일정이 앱에 기록됨' },
  { id: 'session_entered', label: '7. 공동세션 참여', simulated: false, note: '공동세션 화면에 진입' },
  { id: 'result_checked', label: '8. 협업 결과 확인', simulated: false, note: 'Extra 카드 브리핑 보기' },
  { id: 'followup_checked', label: '9. 후속 업무 확인', simulated: false, note: '협업 결과 활용 태스크(v2 T06·v3 T05) 서술형 답변에 후속 업무가 맞게 포함됨(활용 여부는 사후 설문·관찰로 보완)' },
];

export type SessionSummary = {
  ut_session_id: string;
  participant_id: string;
  ut_version: 'v1' | 'v2' | 'v3';
  task_set_version: string | null;
  /** 효과적 참여 유형(관리자 변경이 있으면 그것, 없으면 서버가 링크 키로 정한 값, 둘 다 없으면 research) */
  participant_type: ParticipantType;
  type_source: 'link' | 'admin' | 'default';
  derived_type: ParticipantType | null;
  excluded: boolean;
  exclude_reason: string | null;
  type_history: { at: string; type: ParticipantType; reason: string; source: 'link' | 'admin' }[];
  test_mode: string | null;
  device: string | null;
  device_info: { browser?: string; os?: string; viewport?: string } | null;
  build_version: string | null;
  consent_at: string | null;
  consent: { version: string | null; replay: boolean | null; recording: boolean | null } | null;
  started_at: string | null;
  last_activity_at: string;
  completed_at: string | null;
  abandoned_at: string | null;
  status: SessionState;
  current_task_id: string | null;
  current_task_started_at: string | null;
  current_screen: string | null;
  tasks_done: number;
  tasks_total: number;
  goals_reached: number;
  /** 최초 시도 기준 판정 집계 */
  verdicts: Record<Verdict, number>;
  recovered_count: number;
  resumes: number;
  prep: { started_at: string | null; completed_at: string | null; forced: boolean; issues: string[]; duration_ms: number | null } | null;
  has_system_error: boolean;
  posthog_session_ids: string[];
  recent: { at: string; event: string; label: string; task_id: string | null }[];
  /** 태스크별 최초 시도(번호순). 시도가 없으면 not_started */
  tasks: TaskResult[];
  /** 재시도·다시 시작한 시도(최초 시도와 따로) */
  retries: TaskResult[];
  /** 무효 처리된 시도 */
  voided: TaskResult[];
  survey: Record<string, unknown> | null;
  survey_version: number | null;
  survey_at: string | null;
  ai_stages: Partial<Record<AiStage, string>>;
  recording: { consented: boolean | null; state: string | null; supported: boolean | null; failures: string[]; segments: number };
  session_notes: Review[];
  event_count: number;
};

const ACTIVE_MS = 60_000;
const IDLE_MS = 10 * 60_000;
const QUIET_GAP_MS = 60_000;

const t = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

export function emptyVerdictCounts(): Record<Verdict, number> {
  return Object.fromEntries(VERDICTS.map(v => [v, 0])) as Record<Verdict, number>;
}

function label(e: StoredEvent): string {
  const p = e.props || {};
  switch (e.event) {
    case 'ut_click': return `클릭 · ${String(p.label || '(이름 없음)')}`;
    case 'ut_rage_click': return `반복 클릭 · ${String(p.label || '')}`;
    case 'ut_screen_viewed': return `화면 · ${String(p.screen || e.screen || '')}`;
    case 'ut_task_started': return `${e.task_id} 시작${Number(p.attempt_no) > 1 ? ` (시도 ${p.attempt_no})` : ''}`;
    case 'ut_task_goal_reached': return `${e.task_id} 성공 조건 충족${p.pre_satisfied ? '(시작 시 이미 충족)' : ''}`;
    case 'ut_task_part': return `${e.task_id} 부분 조건 · ${String(p.part || '')}${p.pre_satisfied ? '(시작 시 이미 충족)' : ''}`;
    case 'ut_task_submitted': return `${e.task_id} 완료 버튼`;
    case 'ut_task_skipped': return `${e.task_id} ${p.reason === 'test_ended' ? '테스트 종료' : '건너뛰기'}`;
    case 'ut_hint_requested': return `${e.task_id} 도움 요청`;
    case 'ut_state_reset': return `${e.task_id ?? ''} 시작 상태 ${p.forced ? '강제 복구' : '확인'}`;
    case 'ut_task_feedback': return `${e.task_id} 평가 제출`;
    case 'ut_app_event': return `앱 · ${String(p.name || '')}`;
    case 'ut_location': return `위치 · ${String(p.label || p.key || '')}`;
    case 'ut_wrong_target': return `${e.task_id ?? ''} 유사·잘못된 대상 · ${String(p.label || p.kind || '')}`;
    case 'ut_task_check': return `${e.task_id ?? ''} 응답 시점 확인 · 성공 조건 ${p.goal_met ? '충족' : '미충족'}`;
    case 'ut_task_verdict': return `${e.task_id ?? ''} 판정 · ${VERDICT_LABEL[(p.verdict as Verdict) ?? 'failure'] ?? String(p.verdict)}`;
    case 'ut_consent_given': return '참여 동의';
    case 'ut_consent_changed': return `동의 변경 · ${JSON.stringify(p.changes ?? {})}`;
    case 'ut_prep_started': return '준비 단계 시작';
    case 'ut_prep_completed': return `준비 단계 완료${p.forced ? '(자동 준비)' : ''}`;
    case 'ut_prep_issue': return `준비 단계 문제 · ${String(p.message || '')}`;
    case 'ut_started': return `테스트 시작(${e.test_mode === 'free' ? '자유 사용' : '태스크'})`;
    case 'ut_survey_submitted': return '사후 설문 제출';
    case 'ut_completed': return '테스트 종료';
    case 'ut_abandoned': return '페이지 이탈';
    case 'ut_resumed': return '재접속·새로고침 후 세션 복구';
    case 'ut_visibility': return `화면 ${p.state === 'hidden' ? '숨김(앱 전환)' : '복귀'}`;
    case 'ut_back': return '뒤로/앞으로가기';
    case 'ut_system_error': return `시스템 오류 · ${String(p.message || p.source || '')}`;
    case 'ut_attempt_closed': return `${e.task_id ?? ''} 시도 종료(${String(p.reason || '')})`;
    case 'ut_ai_stage': return `AI 단계 · ${String(p.stage || '')}`;
    case 'ut_recording_state': return `화면 녹화 · ${String(p.state || '')}`;
    case 'ut_recording_segment': return `녹화 구간 업로드 · ${String(p.status || '')}`;
    case 'ut_session_meta': return `참여 유형 지정 · ${String(p.participant_type || '')}`;
    case 'ut_admin_override': return `관리자 변경 · ${String(p.participant_type || (p.excluded ? '분석 제외' : ''))}`;
    case 'ut_review': return `연구자 평가 · ${e.task_id ?? '세션'}`;
    default: return e.event;
  }
}

function emptyAttempt(taskId: string, def: SetDef, attemptNo = 1): TaskResult {
  return {
    task_id: taskId, attempt_no: attemptNo, is_retry: false, voided: false, voided_reason: null, task_version: null, attempts: 0,
    started_at: null, ended_at: null, outcome: 'not_started', goal_reached: false, goal_reached_at: null, pre_satisfied: false,
    self_reported_done: false, duration_ms: null, hidden_ms: 0, quiet_ms: 0, active_ms: null, read_ms: null, writing_ms: null, first_discovery_ms: null,
    hints: 0, resets: 0, forced_resets: 0, difficulty: null, answer: null, answer_kind: null,
    clicks: 0, rage_clicks: 0, back_count: 0, repeat_nav: 0, first_click: null, screens: [], app_events: [],
    verdict: 'not_started', verdict_label: VERDICT_LABEL.not_started, verdict_reasons: [], success_level: 'none',
    parts_total: def.partsOf(taskId), parts_met: {}, recovered: false, overclaim: false, system_error: false, data_gap: false, errors: [],
    claim: 'none', claim_reason: null, claimed_at: null, goal_met_at_claim: false, wrong_targets: [], path: [], last_location: null,
    claim_location: null, claim_location_label: null, evidence: [], state_at_claim: null, check_goal_met: null,
    answer_check: checkAnswer('', null, {}, def.setVersion), review: null, review_history: [], final_verdict: 'not_started',
  };
}

export function countVerdicts(tasks: TaskResult[], basis: 'auto' | 'researcher' = 'auto'): Record<Verdict, number> {
  const out = emptyVerdictCounts();
  for (const r of tasks) out[basis === 'researcher' ? r.final_verdict : r.verdict]++;
  return out;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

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
    const clientList = list.filter(e => !['ut_task_verdict', 'ut_session_meta', 'ut_admin_override', 'ut_review'].includes(e.event));
    const setVersion = clientList.find(e => e.task_set_version)?.task_set_version ?? null;
    const def = setDef(setVersion);
    const first = clientList[0] ?? list[0];
    const s: SessionSummary = {
      ut_session_id: sid, participant_id: first.participant_id, ut_version: def.utVersion, task_set_version: def.setVersion,
      participant_type: 'research', type_source: 'default', derived_type: null, excluded: false, exclude_reason: null, type_history: [],
      test_mode: null, device: first.device ?? null, device_info: null, build_version: first.build_version ?? null,
      consent_at: null, consent: null, started_at: null, last_activity_at: clientList.length ? clientList[clientList.length - 1].occurred_at : list[list.length - 1].occurred_at,
      completed_at: null, abandoned_at: null, status: 'idle', current_task_id: null, current_task_started_at: null, current_screen: null,
      tasks_done: 0, tasks_total: def.tasks.length, goals_reached: 0, verdicts: emptyVerdictCounts(), recovered_count: 0, resumes: 0, prep: null,
      has_system_error: false, posthog_session_ids: [], recent: [], tasks: [], retries: [], voided: [], survey: null, survey_version: null, survey_at: null,
      ai_stages: {}, recording: { consented: null, state: null, supported: null, failures: [], segments: 0 }, session_notes: [], event_count: list.length,
    };

    // ---- 서버가 덧붙인 이벤트: 참여 유형·관리자 변경·연구자 평가 ----
    const reviews: Review[] = [];
    for (const e of list) {
      const p = (e.props || {}) as Record<string, unknown>;
      if (e.event === 'ut_session_meta') {
        const ty = str(p.participant_type) as ParticipantType;
        s.derived_type = ty; s.type_history.push({ at: e.occurred_at, type: ty, reason: '링크 키로 지정', source: 'link' });
      } else if (e.event === 'ut_admin_override') {
        s.type_history.push({ at: e.occurred_at, type: (str(p.participant_type) || (p.excluded ? 'excluded' : s.participant_type)) as ParticipantType, reason: str(p.reason), source: 'admin' });
      } else if (e.event === 'ut_review') {
        reviews.push({
          at: e.occurred_at, task_id: e.task_id ?? null, attempt_no: typeof p.attempt_no === 'number' ? p.attempt_no : null,
          final_verdict: (VERDICTS as readonly string[]).includes(str(p.final_verdict)) ? (p.final_verdict as Verdict) : null,
          answer_status: str(p.answer_status) || null, note: str(p.note), tags: Array.isArray(p.tags) ? p.tags.map(String) : [],
          severity: str(p.severity) || null, exclude_reason: str(p.exclude_reason) || null, reason: str(p.reason),
        });
      }
    }
    const last = [...s.type_history].reverse();
    const adminLast = last.find(x => x.source === 'admin');
    if (adminLast) { s.participant_type = adminLast.type; s.type_source = 'admin'; s.exclude_reason = adminLast.reason || null; }
    else if (s.derived_type) { s.participant_type = s.derived_type; s.type_source = 'link'; }
    s.excluded = s.participant_type === 'excluded';
    s.session_notes = reviews.filter(r => !r.task_id);

    // ---- 시도 맵 ----
    const attemptsOf = new Map<string, TaskResult[]>();
    const attemptFor = (taskId: string, no: number): TaskResult => {
      const arr = attemptsOf.get(taskId) ?? [];
      attemptsOf.set(taskId, arr);
      let a = arr.find(x => x.attempt_no === no);
      if (!a) { a = emptyAttempt(taskId, def, no); arr.push(a); }
      return a;
    };
    const attemptNoOf = (e: StoredEvent) => { const n = (e.props as Record<string, unknown>)?.attempt_no; return typeof n === 'number' && n >= 1 ? n : 1; };
    const seqs = new Set<number>(clientList.map(e => e.seq));
    const startSeq = new Map<string, number>(), endSeq = new Map<string, number>(), lastActionAt = new Map<string, number>();
    const hiddenSince: { at: number | null } = { at: null };
    const hiddenIntervals: [number, number][] = [];
    const actionTimes = new Map<string, number[]>();
    const phIds = new Set<string>();
    const aiFirst: Partial<Record<AiStage, string>> = {};
    let current: string | null = null, currentNo = 1;
    let lastNonHeartbeat: StoredEvent | null = null;
    let prevAt = 0;
    const firstActionAt = new Map<string, number>();

    for (const e of clientList) {
      if (e.posthog_session_id) phIds.add(e.posthog_session_id);
      if (e.test_mode) s.test_mode = e.test_mode;
      if (e.screen) s.current_screen = e.screen;
      if (e.event !== 'ut_heartbeat') lastNonHeartbeat = e;
      const p = (e.props || {}) as Record<string, unknown>;
      const at = t(e.occurred_at);
      const task = e.task_id ? attemptFor(e.task_id, attemptNoOf(e)) : undefined;
      if (task && e.task_id && !startSeq.has(`${task.task_id}#${task.attempt_no}`) && e.event === 'ut_task_started') startSeq.set(`${task.task_id}#${task.attempt_no}`, e.seq);
      if (task && e.task_id) endSeq.set(`${task.task_id}#${task.attempt_no}`, Math.max(endSeq.get(`${task.task_id}#${task.attempt_no}`) ?? 0, e.seq));
      switch (e.event) {
        case 'ut_consent_given':
          s.consent_at ??= e.occurred_at;
          s.consent = { version: str(p.consent_version) || null, replay: typeof p.replay === 'boolean' ? p.replay : null, recording: typeof p.recording === 'boolean' ? p.recording : null };
          s.recording.consented = s.consent.recording;
          if (p.device_info && typeof p.device_info === 'object') s.device_info = p.device_info as SessionSummary['device_info'];
          break;
        case 'ut_consent_changed': {
          const ch = (p.changes ?? {}) as Record<string, unknown>;
          s.consent = { version: s.consent?.version ?? null, replay: s.consent?.replay ?? null, recording: s.consent?.recording ?? null };
          if (typeof ch.replay === 'boolean') s.consent.replay = ch.replay;
          if (typeof ch.recording === 'boolean') { s.consent.recording = ch.recording; s.recording.consented = ch.recording; }
          break;
        }
        case 'ut_prep_started': s.prep = { started_at: e.occurred_at, completed_at: null, forced: false, issues: [], duration_ms: null }; break;
        case 'ut_prep_completed':
          s.prep ??= { started_at: null, completed_at: null, forced: false, issues: [], duration_ms: null };
          s.prep.completed_at = e.occurred_at; s.prep.forced = !!p.forced;
          s.prep.duration_ms = s.prep.started_at ? at - t(s.prep.started_at) : null;
          break;
        case 'ut_prep_issue': s.prep ??= { started_at: null, completed_at: null, forced: false, issues: [], duration_ms: null }; s.prep.issues.push(str(p.message).slice(0, 200)); break;
        case 'ut_started': s.started_at ??= e.occurred_at; break;
        case 'ut_completed': s.completed_at = e.occurred_at; current = null; break;
        case 'ut_abandoned': s.abandoned_at = e.occurred_at; break;
        case 'ut_resumed': s.resumes++; break;
        case 'ut_survey_submitted': s.survey = (p.answers as Record<string, unknown>) ?? p; s.survey_version = typeof p.survey_version === 'number' ? p.survey_version : null; s.survey_at = e.occurred_at; break;
        case 'ut_visibility':
          if (p.state === 'hidden') hiddenSince.at = at;
          else if (hiddenSince.at !== null) { hiddenIntervals.push([hiddenSince.at, at]); hiddenSince.at = null; }
          break;
        case 'ut_ai_stage': { const st = str(p.stage) as AiStage; if (st && !aiFirst[st]) aiFirst[st] = e.occurred_at; break; }
        case 'ut_recording_state':
          s.recording.state = str(p.state) || s.recording.state;
          if (typeof p.supported === 'boolean') s.recording.supported = p.supported;
          if (p.state === 'failed' || p.state === 'stopped_by_system') s.recording.failures.push(`${str(p.reason) || str(p.state)}`.slice(0, 120));
          break;
        case 'ut_recording_segment': if (p.status === 'uploaded') s.recording.segments++; break;
        case 'ut_system_error':
          s.has_system_error = true;
          if (task) task.errors.push({ at: e.occurred_at, source: str(p.source), message: str(p.message).slice(0, 200), blocking: !!p.blocking });
          break;
        case 'ut_task_started':
          if (task) {
            task.attempts++; task.task_version = e.task_version;
            task.started_at ??= e.occurred_at; task.is_retry = !!p.is_retry;
            if (task.outcome === 'not_started') task.outcome = 'in_progress';
            current = task.task_id; currentNo = task.attempt_no; s.current_task_started_at = e.occurred_at;
          }
          break;
        case 'ut_attempt_closed':
          if (task) { task.voided = !!p.void; task.voided_reason = task.voided ? str(p.reason) || 'closed' : null; task.ended_at ??= e.occurred_at; if (current === task.task_id && currentNo === task.attempt_no) current = null; }
          break;
        case 'ut_task_part':
          if (task && p.part && !task.parts_met[String(p.part)]) task.parts_met[String(p.part)] = { at: e.occurred_at, pre: !!p.pre_satisfied };
          break;
        case 'ut_task_goal_reached':
          if (task && !task.goal_reached) {
            task.goal_reached = true; task.goal_reached_at = e.occurred_at; task.pre_satisfied = !!p.pre_satisfied;
            for (const pid of task.parts_total) if (!task.parts_met[pid]) task.parts_met[pid] = { at: e.occurred_at, pre: !!p.pre_satisfied };
            const f = (p.detail as { facts?: unknown } | undefined)?.facts;
            if (Array.isArray(f) && !task.evidence.length) task.evidence = f.map(String);
          }
          break;
        case 'ut_location':
          if (task) {
            const key = String(p.key || ''), lab = String(p.label || key);
            const prev2 = task.path[task.path.length - 2];
            if (prev2 && prev2.key === key && task.path[task.path.length - 1].key !== key) task.repeat_nav++;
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
            if (Array.isArray(p.parts)) for (const x of p.parts as { id?: string; met?: boolean }[]) if (x?.met && x.id && !task.parts_met[x.id]) task.parts_met[x.id] = { at: e.occurred_at, pre: false };
          }
          break;
        case 'ut_task_submitted':
        case 'ut_task_skipped':
          if (task) {
            task.outcome = e.event === 'ut_task_submitted' ? 'submitted' : 'skipped';
            task.claim = e.event === 'ut_task_submitted' ? 'submitted' : 'skipped'; task.claimed_at = e.occurred_at;
            task.claim_reason = str(p.reason) || null;
            task.self_reported_done = e.event === 'ut_task_submitted';
            task.ended_at = e.occurred_at;
            if (typeof p.duration_ms === 'number') task.duration_ms = p.duration_ms;
            else if (task.started_at) task.duration_ms = at - t(task.started_at);
            if (current === task.task_id && currentNo === task.attempt_no) current = null;
          }
          break;
        case 'ut_hint_requested': if (task && !p.follow_up) task.hints++; break;
        case 'ut_state_reset': if (task) { task.resets++; if (p.forced) task.forced_resets++; } break;
        case 'ut_task_feedback':
          if (task) {
            if (typeof p.difficulty === 'number') task.difficulty = p.difficulty;
            if (typeof p.answer === 'string' && p.answer.trim() && task.answer === null) { task.answer = p.answer; task.answer_kind = p.answer_kind === 'dont_know' || isDontKnow(p.answer) ? 'dont_know' : 'typed'; }
            if (typeof p.writing_ms === 'number') task.writing_ms = p.writing_ms;
          }
          break;
        case 'ut_click':
          if (task) { task.clicks++; task.first_click ??= String(p.label || '(이름 없음)'); }
          break;
        case 'ut_rage_click': if (task) task.rage_clicks++; break;
        case 'ut_back': if (task) task.back_count++; break;
        case 'ut_screen_viewed':
          if (task) { const sc = String(p.screen || e.screen || ''); if (sc && task.screens[task.screens.length - 1] !== sc) task.screens.push(sc); }
          break;
        case 'ut_app_event': if (task) task.app_events.push({ name: String(p.name || ''), props: (p.props as Record<string, unknown>) || {} }); break;
      }
      // 사용자 행동 시각(조용한 구간 계산·첫 행동 시각)
      if (task && ['ut_click', 'ut_location', 'ut_screen_viewed', 'ut_back'].includes(e.event)) {
        const k = `${task.task_id}#${task.attempt_no}`;
        const arr = actionTimes.get(k) ?? []; arr.push(at); actionTimes.set(k, arr);
        if (!firstActionAt.has(k) && ['ut_click', 'ut_back'].includes(e.event)) firstActionAt.set(k, at);
      }
      prevAt = at;
    }
    void prevAt; void lastActionAt;
    if (hiddenSince.at !== null) hiddenIntervals.push([hiddenSince.at, now]);

    s.ai_stages = aiFirst;
    s.current_task_id = current;
    if (!current) s.current_task_started_at = null;
    s.posthog_session_ids = [...phIds];

    // 세션 상태
    const lastAct = t(s.last_activity_at);
    if (s.completed_at) s.status = 'completed';
    else if (s.abandoned_at && t(s.abandoned_at) >= t(lastNonHeartbeat?.occurred_at ?? s.abandoned_at)) s.status = now - lastAct < ACTIVE_MS ? 'active' : 'abandoned';
    else s.status = now - lastAct < ACTIVE_MS ? 'active' : now - lastAct < IDLE_MS ? 'idle' : 'abandoned';
    const sessionOver = s.status === 'abandoned' || s.status === 'completed';

    // ---- 시도별 판정 ----
    const all: TaskResult[] = [...attemptsOf.values()].flat().sort((a, b) => a.task_id.localeCompare(b.task_id) || a.attempt_no - b.attempt_no);
    for (const r of all) {
      const key = `${r.task_id}#${r.attempt_no}`;
      if (r.attempts === 0) continue;
      const sa = t(r.started_at), ea = t(r.ended_at ?? r.claimed_at);
      const end = Number.isFinite(ea) ? ea : sessionOver ? lastAct : now;
      // 시간: 화면 숨김·조용한 구간
      let hidden = 0;
      for (const [a, b] of hiddenIntervals) { const x = Math.max(a, sa), y = Math.min(b, end); if (y > x) hidden += y - x; }
      r.hidden_ms = hidden;
      const acts = (actionTimes.get(key) ?? []).filter(x => x >= sa && x <= end).sort((a, b) => a - b);
      let quiet = 0, prev = sa;
      for (const x of [...acts, end]) { if (x - prev > QUIET_GAP_MS) quiet += x - prev; prev = x; }
      r.quiet_ms = Math.max(0, quiet - hidden);
      r.active_ms = r.duration_ms !== null ? Math.max(0, r.duration_ms - hidden) : null;
      const fa = firstActionAt.get(key);
      r.read_ms = fa && fa >= sa ? fa - sa : null;
      const partTimes = Object.values(r.parts_met).filter(x => !x.pre).map(x => t(x.at)).sort((a, b) => a - b);
      r.first_discovery_ms = partTimes.length ? Math.max(0, partTimes[0] - sa) : null;
      r.goal_reached = r.parts_total.length ? r.parts_total.every(pid => r.parts_met[pid]) : r.goal_reached;
      if (r.parts_total.length && r.goal_reached && !r.goal_reached_at) r.goal_reached_at = Object.values(r.parts_met).map(x => x.at).sort().pop() ?? null;
      // 이벤트 유실: 이 시도 구간의 순번 공백
      const a0 = startSeq.get(key), a1 = endSeq.get(key);
      let gap = false;
      if (a0 !== undefined && a1 !== undefined) for (let q = a0; q <= a1; q++) if (!seqs.has(q)) { gap = true; break; }
      r.data_gap = gap;
      r.system_error = gap || r.errors.some(x => x.blocking);
      const ended = r.claim !== 'none' || sessionOver || r.voided;
      const parts = r.parts_total.length ? { total: r.parts_total, metAt: Object.fromEntries(Object.entries(r.parts_met).map(([k, v]) => [k, v.at])) } : undefined;
      const v = judgeRun({
        started: true, ended, claim: r.claim, claimReason: r.claim_reason, claimAt: r.claimed_at, goalAt: r.goal_reached_at, preSatisfied: r.pre_satisfied,
        wrong: r.wrong_targets, checkGoalMet: r.check_goal_met, holdAtClaim: def.holdAtClaim(r.task_id), parts,
        systemError: r.errors.some(x => x.blocking), dataGap: gap, sessionOver,
      });
      Object.assign(r, {
        verdict: v.verdict, verdict_label: VERDICT_LABEL[v.verdict], verdict_reasons: v.reasons, success_level: v.success_level,
        recovered: v.recovered, overclaim: v.overclaim, goal_met_at_claim: v.goal_met_at_claim,
      });
      const st = r.state_at_claim as { session_time?: unknown } | null;
      r.answer_check = checkAnswer(r.task_id, r.answer, { session_time: typeof st?.session_time === 'string' ? st.session_time : null }, def.setVersion);
      // 연구자 평가(최신 것이 유효, 이력은 모두 보관)
      const mine = reviews.filter(x => x.task_id === r.task_id && (x.attempt_no ?? 1) === r.attempt_no);
      r.review_history = mine;
      r.review = mine[mine.length - 1] ?? null;
      r.final_verdict = r.review?.final_verdict ?? r.verdict;
      if (r.review?.answer_status) r.answer_check = { ...r.answer_check, status: r.review.answer_status as AnswerCheck['status'], note: `${r.answer_check.note} (연구자 수정: ${r.review.answer_status})` };
    }

    // 최초 시도 = 재시도가 아니고 무효가 아닌 가장 이른 시도
    const firstOf = (taskId: string) => {
      const arr = attemptsOf.get(taskId) ?? [];
      return arr.filter(x => x.attempts > 0 && !x.voided && !x.is_retry).sort((a, b) => a.attempt_no - b.attempt_no)[0] ?? null;
    };
    s.tasks = def.tasks.map(td => firstOf(td.id) ?? emptyAttempt(td.id, def));
    s.retries = all.filter(x => x.attempts > 0 && !x.voided && !s.tasks.includes(x));
    s.voided = all.filter(x => x.voided);
    s.tasks_done = s.tasks.filter(x => x.outcome === 'submitted' || x.outcome === 'skipped').length;
    s.goals_reached = s.tasks.filter(x => x.goal_reached).length;
    if (s.test_mode === 'free') s.tasks_total = 0;
    s.verdicts = countVerdicts(s.tasks);
    s.recovered_count = s.tasks.filter(x => x.recovered).length;
    s.has_system_error = s.has_system_error || s.tasks.some(x => x.system_error);
    // 후속 업무 확인(AI 단계 9): 협업 결과 활용 태스크(v2 의 T06, v3 의 T05) 답변에 후속 업무가 맞게 포함됨
    if (def.utVersion !== 'v1') {
      const resultTaskId = def.tasks.find(x => x.goal === 'session_result_checked')?.id;
      const t6 = s.tasks.find(x => x.task_id === resultTaskId);
      if (t6 && t6.answer_check.matched.includes('후속 업무') && !s.ai_stages.followup_checked) s.ai_stages.followup_checked = t6.claimed_at ?? t6.ended_at ?? s.last_activity_at;
    }
    s.recent = clientList.filter(e => e.event !== 'ut_heartbeat').slice(-12).reverse().map(e => ({ at: e.occurred_at, event: e.event, label: label(e), task_id: e.task_id }));
    out.push(s);
  }
  return out.sort((a, b) => t(b.last_activity_at) - t(a.last_activity_at));
}

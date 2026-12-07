/**
 * 결과 집계(졸업 프로젝트 보고서용). 모든 수치는 저장된 실제 기록에서 계산하고, 기록이 없으면 null/0 을 돌려준다(예시 수치 없음).
 *
 * 집계 원칙
 *  - 한 번에 하나의 태스크 세트(v1 또는 v2)만 집계한다. 같은 T01 이라도 세트가 다르면 의미가 다르다.
 *  - 기본 모수: 참여 유형이 Research 이고 분석 제외(Excluded)가 아닌, 동의한 태스크 모드 참여자. Pilot·Development·Excluded 는 따로 센다.
 *  - 태스크 지표는 "최초 시도" 기준. 재시도(retries)는 별도 블록으로만 집계하고 최초 시도와 섞지 않는다.
 *  - 판정 불가·중단·진행 중·미응답·해당 없음은 성공이나 실패로 환산하지 않고 분모에서 빼서 따로 센다.
 *  - basis: 'auto'(자동 판정) / 'researcher'(연구자 최종 판정이 있으면 그것, 없으면 자동 판정). 두 기준을 구분해 볼 수 있다.
 */
import type { ParticipantType } from './events.js';
import { isJudged, VERDICTS, type Verdict } from './judge.js';
import { AI_STAGES, countVerdicts, emptyVerdictCounts, type AiStage, type SessionSummary, type TaskResult } from './aggregate.js';
import { setDef } from './registry.js';
import { NA_VALUE, SCALE_LABELS } from './tasks.js';
import { PROBLEM_TAGS } from './events.js';

export type Ratio = { n: number; d: number; rate: number | null };
export type Dist = { n: number; mean: number | null; median: number | null; min: number | null; max: number | null };
export type Basis = 'auto' | 'researcher';

export const ratio = (n: number, d: number): Ratio => ({ n, d, rate: d ? n / d : null });
const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
export function dist(xs: number[]): Dist {
  if (!xs.length) return { n: 0, mean: null, median: null, min: null, max: null };
  const a = sorted(xs), m = a.length >> 1;
  return { n: a.length, mean: Math.round((xs.reduce((x, y) => x + y, 0) / xs.length) * 10) / 10, median: a.length % 2 ? a[m] : Math.round(((a[m - 1] + a[m]) / 2) * 10) / 10, min: a[0], max: a[a.length - 1] };
}

export type TaskStat = {
  task_id: string; title: string; version: number;
  started: number; ended: number; judged: number;
  verdicts: Record<Verdict, number>;
  actual_success: Ratio;            // (정상 성공 + 성공 미인지) / 판정된 시도
  strict_success: Ratio;            // 정상 성공 / 판정된 시도
  subjective_completion: Ratio;     // 완료로 응답 / 응답한 시도(응답 없이 끝난 시도 제외)
  false_success: Ratio;             // 오인 성공 / 판정된 시도
  overclaim: Ratio;                 // 완료로 응답했지만 전부 충족은 아님 / 판정된 시도
  partial_success: Ratio;           // 부분 성공 / 판정된 시도
  unaware_success: Ratio;           // 성공 미인지 / 판정된 시도
  giveup: Ratio;                    // 건너뛰기(찾지 못함) / 끝난 시도(판정 불가 제외)
  abort: Ratio;                     // 응답 없이 이탈·테스트 종료 / 끝난 시도(판정 불가 제외)
  system_error: Ratio;              // 시스템 오류·이벤트 유실이 있는 시도 / 시작한 시도
  recovery: Ratio;                  // 잘못된 대상 접근 후 최종 전부 충족 / 잘못된 대상에 접근한 판정 시도
  first_click: Ratio | null;        // 첫 클릭이 목표 경로 후보였던 비율(기준이 정의된 태스크만)
  duration: Dist;                   // 끝난 시도의 수행 시간(초)
  duration_success: Dist;           // 전부 충족한 시도의 수행 시간(초)
  active: Dist;                     // 수행 시간 - 화면 숨김 시간(초)
  read: Dist;                       // 첫 행동까지(안내 읽기 추정, 초)
  writing: Dist;                    // 서술형 작성 시간(초)
  first_discovery: Dist;            // 올바른 기능 최초 발견까지(초)
  difficulty: Dist;                 // 체감 난이도 1~5(5 = 매우 쉬움)
  explore_errors: { attempts_with: Ratio; total: number; mean: number | null; kinds: { kind: string; label: string; count: number }[] };
  navigation: { back: number; repeat_nav: number; rage_clicks: number };
  hints: number; forced_resets: number;
  answers: { required: boolean; correct: number; partial: number; incorrect: number; declined: number; empty: number; accuracy: Ratio };
  parts: { id: string; met: Ratio }[];
};

export type Report = {
  set: { set_version: string; ut_version: 'v1' | 'v2' | 'v3'; label: string };
  basis: Basis;
  population: {
    total_sessions: number; by_type: Record<ParticipantType, number>;
    research_valid: number; completed: number; in_progress: number; abandoned: number; with_system_error: number; with_recording: number;
    note: string;
  };
  tasks: TaskStat[];
  retries: { task_id: string; attempts: number; actual_success: Ratio; verdicts: Record<Verdict, number> }[];
  overall: { actual_success: Ratio; subjective_completion: Ratio; false_success: Ratio; partial_success: Ratio; recovery: Ratio; participants_all_success: Ratio; difficulty: Dist };
  prep: { participants: number; completed: Ratio; forced: number; with_issues: number; duration: Dist };
  ai_funnel: { stage: AiStage; label: string; simulated: boolean; note: string; reached: number; of_previous: Ratio | null; of_start: Ratio }[];
  ai_rates: { discovery: Ratio; view: Ratio; acceptance: Ratio; collaboration: Ratio; not_discovered: number; opened_not_accepted: number };
  survey: { id: string; question: string; kind: string; n: number; na: number; mean: number | null; top2: Ratio | null; distribution: Record<string, number>; texts?: { participant_id: string; text: string }[] }[];
  intent: { trust: Dist; usefulness: Dist; partner_fit: Dist; usage_intent: Dist };
  qualitative: {
    problem_tags: { tag: string; sessions: number; count: number; by_severity: Record<string, number> }[];
    notes: { participant_id: string; task_id: string | null; attempt_no: number | null; note: string; tags: string[]; severity: string | null; at: string }[];
    cases: { participant_id: string; ut_session_id: string; task_id: string; kind: string; verdict: Verdict; claim: string; reasons: string[]; wrong: string[]; last_location: string | null }[];
    ai_issues: { participant_id: string; ut_session_id: string; issue: string }[];
    reviewed_count: number;
  };
};

const FIRST_OK: Record<string, string[]> = {};
export function registerFirstClick(map: Record<string, string[]>) { Object.assign(FIRST_OK, map); }

export function buildReport(allSessions: SessionSummary[], opts: { setVersion: string; basis?: Basis; types?: ParticipantType[] }): Report {
  const def = setDef(opts.setVersion);
  const basis = opts.basis ?? 'auto';
  const types = opts.types ?? ['research'];
  const inSet = allSessions.filter(s => s.task_set_version === def.setVersion);
  const byType = { development: 0, pilot: 0, research: 0, excluded: 0 } as Record<ParticipantType, number>;
  for (const s of inSet) byType[s.participant_type]++;
  const pop = inSet.filter(s => types.includes(s.participant_type) && s.test_mode !== 'free' && !!s.consent_at);
  const valid = pop.filter(s => s.tasks.some(x => x.attempts > 0));
  const vOf = (r: TaskResult): Verdict => (basis === 'researcher' ? r.final_verdict : r.verdict);
  const sec = (ms: number | null) => (ms === null ? null : Math.round(ms / 100) / 10);
  const nums = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null).map(x => x);

  const tasks: TaskStat[] = def.tasks.map(td => {
    const rs = valid.map(s => s.tasks.find(x => x.task_id === td.id)!).filter(r => r && r.attempts > 0);
    const judged = rs.filter(r => isJudged(vOf(r)));
    const endedAll = rs.filter(r => !['in_progress', 'not_started'].includes(vOf(r)));
    const endedOk = endedAll.filter(r => vOf(r) !== 'indeterminate');
    const v = (x: Verdict) => judged.filter(r => vOf(r) === x).length;
    const counts = countVerdicts(rs, basis);
    const responded = rs.filter(r => r.claim !== 'none');
    const wrongAttempts = judged.filter(r => r.wrong_targets.length > 0);
    const kinds = new Map<string, { label: string; count: number }>();
    for (const r of rs) for (const w of r.wrong_targets) { const k = kinds.get(w.kind) ?? { label: w.label, count: 0 }; k.count++; kinds.set(w.kind, k); }
    const fcKeys = FIRST_OK[td.id];
    const withClick = rs.filter(r => r.first_click);
    const answered = rs.filter(r => r.answer_check.status !== 'not_required');
    const st = (x: string) => answered.filter(r => r.answer_check.status === x).length;
    const answeredReal = st('correct') + st('partial') + st('incorrect') + st('declined');
    return {
      task_id: td.id, title: td.title, version: td.version,
      started: rs.length, ended: endedAll.length, judged: judged.length, verdicts: counts,
      actual_success: ratio(v('success') + v('unaware_success'), judged.length),
      strict_success: ratio(v('success'), judged.length),
      subjective_completion: ratio(responded.filter(r => r.claim === 'submitted').length, responded.length),
      false_success: ratio(v('false_success'), judged.length),
      overclaim: ratio(judged.filter(r => r.claim === 'submitted' && vOf(r) !== 'success').length, judged.length),
      partial_success: ratio(v('partial_success'), judged.length),
      unaware_success: ratio(v('unaware_success'), judged.length),
      giveup: ratio(endedOk.filter(r => r.claim === 'skipped' && r.claim_reason !== 'test_ended').length, endedOk.length),
      abort: ratio(endedOk.filter(r => vOf(r) === 'aborted').length, endedOk.length),
      system_error: ratio(rs.filter(r => r.system_error).length, rs.length),
      recovery: ratio(wrongAttempts.filter(r => r.success_level === 'full').length, wrongAttempts.length),
      first_click: fcKeys ? ratio(withClick.filter(r => fcKeys.some(k => (r.first_click ?? '').includes(k))).length, withClick.length) : null,
      duration: dist(nums(endedAll.map(r => sec(r.duration_ms)))),
      duration_success: dist(nums(judged.filter(r => r.success_level === 'full').map(r => sec(r.duration_ms)))),
      active: dist(nums(endedAll.map(r => sec(r.active_ms)))),
      read: dist(nums(rs.map(r => sec(r.read_ms)))),
      writing: dist(nums(rs.map(r => sec(r.writing_ms)))),
      first_discovery: dist(nums(rs.map(r => sec(r.first_discovery_ms)))),
      difficulty: dist(nums(rs.map(r => r.difficulty))),
      explore_errors: {
        attempts_with: ratio(rs.filter(r => r.wrong_targets.length).length, rs.length),
        total: rs.reduce((n, r) => n + r.wrong_targets.length, 0),
        mean: rs.length ? Math.round((rs.reduce((n, r) => n + r.wrong_targets.length, 0) / rs.length) * 100) / 100 : null,
        kinds: [...kinds].map(([kind, x]) => ({ kind, label: x.label, count: x.count })).sort((a, b) => b.count - a.count),
      },
      navigation: { back: rs.reduce((n, r) => n + r.back_count, 0), repeat_nav: rs.reduce((n, r) => n + r.repeat_nav, 0), rage_clicks: rs.reduce((n, r) => n + r.rage_clicks, 0) },
      hints: rs.reduce((n, r) => n + r.hints, 0), forced_resets: rs.reduce((n, r) => n + r.forced_resets, 0),
      answers: { required: !!td.followUp?.required, correct: st('correct'), partial: st('partial'), incorrect: st('incorrect'), declined: st('declined'), empty: st('empty'), accuracy: ratio(st('correct'), answeredReal) },
      parts: def.partsOf(td.id).map(id => ({ id, met: ratio(rs.filter(r => r.parts_met[id]).length, rs.length) })),
    };
  });

  const retryRows = def.tasks.map(td => {
    const rs = valid.flatMap(s => s.retries.filter(r => r.task_id === td.id));
    const judged = rs.filter(r => isJudged(vOf(r)));
    return { task_id: td.id, attempts: rs.length, actual_success: ratio(judged.filter(r => ['success', 'unaware_success'].includes(vOf(r))).length, judged.length), verdicts: countVerdicts(rs, basis) };
  });

  const allFirst = valid.flatMap(s => s.tasks.filter(r => r.attempts > 0));
  const judgedAll = allFirst.filter(r => isJudged(vOf(r)));
  const respondedAll = allFirst.filter(r => r.claim !== 'none');
  const wrongAll = judgedAll.filter(r => r.wrong_targets.length > 0);
  const allSuccess = valid.filter(s => s.status === 'completed' && s.tasks.every(r => r.attempts > 0 && ['success', 'unaware_success'].includes(vOf(r))));

  const prep = valid.filter(s => s.prep);
  const stageReached = (id: AiStage) => valid.filter(s => !!s.ai_stages[id]).length;
  const start = stageReached('condition');
  const funnel = AI_STAGES.map((st, i) => {
    const reached = stageReached(st.id);
    return { stage: st.id, label: st.label, simulated: st.simulated, note: st.note, reached, of_previous: i ? ratio(reached, stageReached(AI_STAGES[i - 1].id)) : null, of_start: ratio(reached, start) };
  });
  const gen = stageReached('proposal_generated'), opened = stageReached('proposal_opened'), acc = stageReached('proposal_accepted');

  // 사후 설문(v2)
  const surveyed = valid.filter(s => s.survey);
  const survey = def.survey.map(q => {
    const vals = surveyed.map(s => ({ s, v: (s.survey as Record<string, unknown>)[q.id] }));
    if (q.kind === 'scale') {
      const nums2 = vals.map(x => x.v).filter((x): x is number => typeof x === 'number');
      const na = vals.filter(x => x.v === NA_VALUE).length;
      const d: Record<string, number> = { [NA_VALUE]: na };
      for (let i = 1; i <= 5; i++) d[String(i)] = nums2.filter(x => x === i).length;
      return { id: q.id, question: q.question, kind: q.kind, n: nums2.length, na, mean: nums2.length ? Math.round((nums2.reduce((a, b) => a + b, 0) / nums2.length) * 100) / 100 : null, top2: nums2.length ? ratio(nums2.filter(x => x >= 4).length, nums2.length) : null, distribution: d };
    }
    const texts = vals.filter(x => typeof x.v === 'string' && x.v.trim()).map(x => ({ participant_id: x.s.participant_id, text: String(x.v) }));
    return { id: q.id, question: q.question, kind: q.kind, n: texts.length, na: 0, mean: null, top2: null, distribution: {}, texts };
  });
  const scaleVals = (id: string) => nums(surveyed.map(s => { const x = (s.survey as Record<string, unknown>)[id]; return typeof x === 'number' ? x : null; }));

  // 정성
  const tagStats = new Map<string, { sessions: Set<string>; count: number; sev: Record<string, number> }>();
  const notes: Report['qualitative']['notes'] = [];
  let reviewed = 0;
  for (const s of valid) {
    const allReviews = [...s.session_notes, ...[...s.tasks, ...s.retries].flatMap(r => (r.review ? [r.review] : []))];
    if (allReviews.length) reviewed++;
    for (const r of allReviews) {
      if (r.note) notes.push({ participant_id: s.participant_id, task_id: r.task_id, attempt_no: r.attempt_no, note: r.note, tags: r.tags, severity: r.severity, at: r.at });
      for (const tag of r.tags) {
        const x = tagStats.get(tag) ?? { sessions: new Set<string>(), count: 0, sev: {} };
        x.sessions.add(s.ut_session_id); x.count++; if (r.severity) x.sev[r.severity] = (x.sev[r.severity] ?? 0) + 1;
        tagStats.set(tag, x);
      }
    }
  }
  const cases: Report['qualitative']['cases'] = [];
  for (const s of valid) for (const r of s.tasks) {
    const vd = vOf(r);
    if (['false_success', 'partial_success', 'failure', 'aborted'].includes(vd)) cases.push({ participant_id: s.participant_id, ut_session_id: s.ut_session_id, task_id: r.task_id, kind: vd, verdict: vd, claim: r.claim, reasons: r.verdict_reasons, wrong: [...new Set(r.wrong_targets.map(w => w.label))], last_location: r.last_location });
  }
  const aiIssues: Report['qualitative']['ai_issues'] = [];
  for (const s of valid) {
    if (s.ai_stages.proposal_generated && !s.ai_stages.proposal_opened) aiIssues.push({ participant_id: s.participant_id, ut_session_id: s.ut_session_id, issue: 'AI 제안이 생성됐지만 제안 시트를 열지 않음(미발견)' });
    else if (s.ai_stages.proposal_opened && !s.ai_stages.proposal_accepted) aiIssues.push({ participant_id: s.participant_id, ut_session_id: s.ut_session_id, issue: '제안 시트를 열었지만 수용하지 않음(거절·보류 구분 불가 → 관찰·설문으로 보완)' });
  }

  return {
    set: { set_version: def.setVersion, ut_version: def.utVersion, label: def.label },
    basis,
    population: {
      total_sessions: inSet.length, by_type: byType, research_valid: valid.length,
      completed: valid.filter(s => s.status === 'completed').length,
      in_progress: valid.filter(s => s.status === 'active' || s.status === 'idle').length,
      abandoned: valid.filter(s => s.status === 'abandoned').length,
      with_system_error: valid.filter(s => s.has_system_error).length,
      with_recording: valid.filter(s => s.recording.segments > 0).length,
      note: `집계 대상 유형: ${types.join(', ')} · 동의한 태스크 모드 참여자 중 태스크를 1개 이상 시작한 참여자(유효 참여자)`,
    },
    tasks, retries: retryRows,
    overall: {
      actual_success: ratio(judgedAll.filter(r => ['success', 'unaware_success'].includes(vOf(r))).length, judgedAll.length),
      subjective_completion: ratio(respondedAll.filter(r => r.claim === 'submitted').length, respondedAll.length),
      false_success: ratio(judgedAll.filter(r => vOf(r) === 'false_success').length, judgedAll.length),
      partial_success: ratio(judgedAll.filter(r => vOf(r) === 'partial_success').length, judgedAll.length),
      recovery: ratio(wrongAll.filter(r => r.success_level === 'full').length, wrongAll.length),
      participants_all_success: ratio(allSuccess.length, valid.filter(s => s.status === 'completed').length),
      difficulty: dist(nums(allFirst.map(r => r.difficulty))),
    },
    prep: {
      participants: prep.length, completed: ratio(prep.filter(s => s.prep!.completed_at).length, prep.length), forced: prep.filter(s => s.prep!.forced).length,
      with_issues: prep.filter(s => s.prep!.issues.length).length, duration: dist(nums(prep.map(s => sec(s.prep!.duration_ms)))),
    },
    ai_funnel: funnel,
    ai_rates: { discovery: ratio(opened, gen), view: ratio(stageReached('proposal_viewed'), opened), acceptance: ratio(acc, opened), collaboration: ratio(stageReached('session_entered'), gen), not_discovered: gen - opened, opened_not_accepted: opened - acc },
    survey,
    intent: { trust: dist(scaleVals('S4')), usefulness: dist(scaleVals('S2')), partner_fit: dist(scaleVals('S3')), usage_intent: dist(scaleVals('S5')) },
    qualitative: {
      problem_tags: [...PROBLEM_TAGS, ...[...tagStats.keys()].filter(k => !(PROBLEM_TAGS as readonly string[]).includes(k))].map(tag => ({ tag, sessions: tagStats.get(tag)?.sessions.size ?? 0, count: tagStats.get(tag)?.count ?? 0, by_severity: tagStats.get(tag)?.sev ?? {} })).filter(x => x.count > 0).sort((a, b) => b.count - a.count),
      notes: notes.sort((a, b) => a.at.localeCompare(b.at)),
      cases, ai_issues: aiIssues, reviewed_count: reviewed,
    },
  };
}

/** 정의서(문서·백오피스 공통). 분자·분모·제외 기준. */
export const METRIC_DEFINITIONS: { metric: string; numerator: string; denominator: string; excluded: string }[] = [
  { metric: '유효 참여자 수', numerator: '참여 유형 Research(분석 제외 아님), 동의, 태스크 모드, 태스크를 1개 이상 시작한 참여자', denominator: '-', excluded: 'Development·Pilot·Excluded, 동의 이전, 자유 사용 모드, 준비 단계만 하고 떠난 참여자' },
  { metric: '실제 성공률(태스크별)', numerator: '정상 성공 + 성공 미인지(성공 수준 전부 충족)', denominator: '판정된 최초 시도(정상 성공·부분 성공·오인 성공·성공 미인지·실패)', excluded: '중단·판정 불가·진행 중은 분모에서 제외하고 따로 표시. 재시도는 별도 블록' },
  { metric: '정상 성공률', numerator: '정상 성공(전부 충족 + 완료로 응답)', denominator: '판정된 최초 시도', excluded: '위와 동일' },
  { metric: '주관적 완료율', numerator: '"완료했어요"로 응답한 시도', denominator: '완료 또는 건너뛰기로 응답한 시도', excluded: '응답 없이 끝난 시도(중단) 제외' },
  { metric: '오인 성공률', numerator: '오인 성공(미충족인데 완료로 응답)', denominator: '판정된 최초 시도', excluded: '판정 불가·중단 제외' },
  { metric: '완료 응답 중 미충족 비율(overclaim)', numerator: '완료로 응답했지만 전부 충족이 아닌 시도(오인 성공 + 일부만 하고 완료)', denominator: '판정된 최초 시도', excluded: '위와 동일' },
  { metric: '부분 성공률', numerator: '부분 성공(일부 조건만 충족)', denominator: '판정된 최초 시도', excluded: '위와 동일' },
  { metric: '태스크 포기율', numerator: '건너뛰기(찾지 못했어요)로 끝낸 시도(테스트 종료 제외)', denominator: '끝난 시도(판정 불가 제외)', excluded: '진행 중·판정 불가' },
  { metric: '태스크 중단율', numerator: '응답 없이 이탈·테스트 종료로 끝난 시도(중단)', denominator: '끝난 시도(판정 불가 제외)', excluded: '진행 중·판정 불가' },
  { metric: '시스템 오류 발생률', numerator: '참여자가 진행을 막는 오류를 신고했거나 이벤트 순번 공백이 있는 시도', denominator: '시작한 최초 시도', excluded: '-' },
  { metric: '복귀 성공률', numerator: '잘못된 대상에 접근한 뒤 최종적으로 전부 충족한 시도', denominator: '잘못된 대상에 접근한 판정된 시도', excluded: '잘못된 대상 접근이 없는 시도' },
  { metric: '최초 클릭 정확도', numerator: '첫 클릭이 목표 경로 후보 라벨이었던 시도', denominator: '클릭 기록이 있는 시도', excluded: '목표 경로 후보가 정의되지 않은 태스크(표시 안 함). 후보에 없는 유효한 대체 경로의 첫 클릭은 오답으로 셈 → 참고용' },
  { metric: '탐색 오류 횟수', numerator: '유사·잘못된 대상 접근(ut_wrong_target) 기록 수(종류당 시도마다 1회)', denominator: '시도 수(평균)', excluded: '유효한 대체 경로·단순 탐색은 오류로 세지 않음' },
  { metric: '올바른 기능 최초 발견 시간', numerator: '태스크 시작부터 첫 부분 조건 충족까지(초)', denominator: '-(분포: n·평균·중앙값)', excluded: '시작 전에 이미 충족된 부분 조건(pre_satisfied)은 제외' },
  { metric: '수행 시간', numerator: '시작부터 완료·건너뛰기 응답까지(초). 화면 숨김 시간을 뺀 값은 활성 시간으로 별도', denominator: '-(분포)', excluded: '진행 중. 안내 읽기(첫 행동까지)·응답 작성·재접속 시간은 별도 지표. 브라우저가 활성이라고 집중했다고 단정하지 않음' },
  { metric: '체감 난이도', numerator: '1(매우 어려움)~5(매우 쉬움) 응답 평균·중앙값', denominator: '난이도에 응답한 시도 수', excluded: '미응답' },
  { metric: '서술형 응답 정확도', numerator: '자동 판정 정확(또는 연구자 수정 값)', denominator: '정확·일부 정확·부정확·모르겠다고 응답한 답변', excluded: '무응답·평가 없음은 분모에서 제외하고 따로 센다. 모르겠다고 응답한 답변은 부정확으로 바꾸지 않고 별도 표시' },
  { metric: 'AI 제안 발견율', numerator: '제안 시트를 직접 연 참여자', denominator: 'AI 제안이 생성된 참여자', excluded: '제안이 화면에 나타났다는 이유만으로 발견으로 세지 않음' },
  { metric: 'AI 제안 수용률', numerator: '제안을 확정한 참여자', denominator: '제안 시트를 연 참여자', excluded: '열고 확정하지 않은 경우의 이유(거절·보류·불필요 판단)는 이벤트로 구분 불가 → 설문·관찰로 보완' },
  { metric: '협업 참여율', numerator: '공동세션 화면에 들어간 참여자', denominator: 'AI 제안이 생성된 참여자', excluded: '-' },
  { metric: 'AI 협업 제안 신뢰도 / 서비스 사용 의향', numerator: '사후 설문 S4 / S5 평균(1~5)과 상위 2점수 비율', denominator: '해당 문항에 1~5로 응답한 참여자', excluded: '판단하기 어려움·해당 없음, 미응답은 분모에서 제외하고 개수만 표시' },
  { metric: '최초 시도 vs 재시도', numerator: '재시도 시도는 최초 시도와 별도 블록으로 집계', denominator: '-', excluded: '무효 처리된 시도는 어느 쪽에도 포함하지 않음' },
  { metric: '자동 판정 vs 연구자 최종 판정', numerator: '집계 기준(basis)을 auto / researcher 로 선택', denominator: '-', excluded: '연구자 평가가 없는 시도는 researcher 기준에서도 자동 판정 값을 사용(평가된 시도 수를 함께 표시)' },
];

export { SCALE_LABELS, VERDICTS, emptyVerdictCounts };

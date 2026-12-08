/**
 * 태스크 실행 판정. 참여자가 "완료했어요"를 눌렀는지(주관)와 앱 상태로 확인한 성공 수준(객관)을 분리해서 저장한다.
 *
 * 저장하는 값(서로 독립):
 *  - success_level : 실제 성공 수준 full(모든 부분 조건 충족) / partial(일부만) / none / unknown(판단할 근거 부족)
 *  - claim         : 참여자 응답 submitted(완료했어요) / skipped(건너뛰기·찾지 못했어요) / none(응답 없이 끝남)
 *  - recovered     : 잘못된 화면·대상에 접근한 뒤 정답 경로로 돌아와 성공 조건을 충족함(독립 속성)
 *  - system_error  : 참여자가 신고했거나 시스템이 감지한 기술적 문제(네트워크 유실·이벤트 누락 포함)
 *  - verdict       : 위 값들을 요약한 대표 판정
 *
 * 대표 판정(verdict)
 *  success          정상 성공     — 성공 수준 full + 완료로 응답
 *  partial_success  부분 성공     — 성공 수준 partial(응답은 claim 에 따로 기록. 완료로 응답했다면 overclaim=true)
 *  false_success    오인 성공     — 성공 수준 none 인데 완료로 응답
 *  unaware_success  성공 미인지   — 성공 수준 full 인데 완료로 응답하지 않음
 *  failure          실패         — 성공 수준 none + 건너뛰기(포기) 응답
 *  aborted          중단         — 성공 수준 none + 응답 없이 이탈·테스트 종료
 *  indeterminate    판정 불가     — 시스템 오류·이벤트 유실로 확인할 수 없음(참여자의 실패로 처리하지 않는다)
 *
 * 완료 시점 규칙: 마지막 화면을 절대 조건으로 쓰지 않는다. 한 번 충족한 상태·행동은 다른 화면에서 응답해도 유효하다.
 * 응답 시점에 조건이 풀렸는지(holdAtClaim)는 화면 유지가 목적인 태스크에만 쓴다(v1 T01).
 * 서버(집계)와 PostHog 로 보내는 판정이 같은 함수를 쓴다.
 */

export type Verdict =
  | 'success' | 'partial_success' | 'false_success' | 'unaware_success' | 'failure' | 'aborted' | 'indeterminate'
  | 'in_progress' | 'not_started';

export const VERDICTS: readonly Verdict[] = ['success', 'partial_success', 'false_success', 'unaware_success', 'failure', 'aborted', 'indeterminate', 'in_progress', 'not_started'];

export const VERDICT_LABEL: Record<Verdict, string> = {
  success: '정상 성공',
  partial_success: '부분 성공',
  false_success: '오인 성공',
  unaware_success: '성공 미인지',
  failure: '실패',
  aborted: '중단',
  indeterminate: '판정 불가',
  in_progress: '진행 중',
  not_started: '시작 전',
};

export type SuccessLevel = 'full' | 'partial' | 'none' | 'unknown';
export const LEVEL_LABEL: Record<SuccessLevel, string> = { full: '전부 충족', partial: '일부 충족', none: '미충족', unknown: '확인 불가' };

export type WrongTarget = { kind: string; label: string; at: string; location?: string };

export type RunEvidence = {
  started: boolean;
  /** 참여자가 이 태스크를 끝냈는지(완료 버튼·건너뛰기·테스트 종료·이탈) */
  ended: boolean;
  claim: 'submitted' | 'skipped' | 'none';
  /** 건너뛰기 사유(test_ended = 테스트 종료 버튼) */
  claimReason?: string | null;
  claimAt: string | null;
  /** 모든 부분 조건을 충족한 시각(v1 은 성공 조건 충족 시각) */
  goalAt: string | null;
  preSatisfied: boolean;
  wrong: WrongTarget[];
  /** 응답 시점에 앱 상태로 다시 확인한 성공 조건. 없으면 null. holdAtClaim 인 태스크에서만 판정에 쓴다 */
  checkGoalMet?: boolean | null;
  holdAtClaim?: boolean;
  /** 부분 조건(v2). 없으면 이분 판정(v1) */
  parts?: { total: string[]; metAt: Record<string, string> };
  /** 참여자가 신고했거나 시스템이 감지한 오류(진행을 막은 것) */
  systemError?: boolean;
  /** 이 태스크 구간에서 이벤트가 유실된 흔적(seq 공백) */
  dataGap?: boolean;
  /** 세션이 끝났거나 이탈로 정리된 뒤인지 */
  sessionOver?: boolean;
};

export type RunVerdict = {
  verdict: Verdict;
  success_level: SuccessLevel;
  /** 응답 시점의 성공 수준이 full 이었는지(호환용) */
  goal_met_at_claim: boolean;
  recovered: boolean;
  /** 완료로 응답했지만 성공 수준이 full 이 아님(오인 성공 + 일부만 하고 완료) */
  overclaim: boolean;
  system_error: boolean;
  parts_met: string[];
  parts_total: string[];
  reasons: string[];
};

const ms = (s: string | null | undefined) => (s ? Date.parse(s) : NaN);

export function judgeRun(ev: RunEvidence): RunVerdict {
  const total = ev.parts?.total ?? [];
  const base: RunVerdict = { verdict: 'not_started', success_level: 'none', goal_met_at_claim: false, recovered: false, overclaim: false, system_error: !!(ev.systemError || ev.dataGap), parts_met: [], parts_total: total, reasons: [] };
  if (!ev.started) return base;
  const claimed = ev.claim === 'submitted';
  const claimMs = ms(ev.claimAt);
  // 완료 응답 이후에 뒤늦게 충족된 조건은 응답 시점의 성공으로 보지 않는다(1초 여유)
  const lateOf = (at: string | undefined | null) => claimed && !!at && Number.isFinite(claimMs) && ms(at) > claimMs + 1000;

  let level: SuccessLevel;
  let metParts: string[] = [];
  let finalAt: string | null = ev.goalAt;
  let late = false, lost = false;
  if (total.length) {
    const entries = total.map(p => [p, ev.parts!.metAt[p] ?? null] as const);
    const metNow = entries.filter(([, at]) => at && !lateOf(at));
    late = entries.some(([, at]) => lateOf(at));
    metParts = metNow.map(([p]) => p);
    level = metParts.length === total.length ? 'full' : metParts.length ? 'partial' : 'none';
    finalAt = metParts.length === total.length ? metNow.map(([, at]) => at!).sort().pop() ?? null : null;
  } else {
    late = !!ev.goalAt && lateOf(ev.goalAt);
    lost = !!ev.holdAtClaim && !!ev.goalAt && ev.checkGoalMet === false;
    level = !!ev.goalAt && !late && !lost ? 'full' : 'none';
    metParts = level === 'full' ? ['goal'] : [];
  }
  // 화면 유지가 목적인 태스크: 응답 시점에 조건이 풀려 있으면 일부 충족으로 두지 않고 미충족
  if (total.length && ev.holdAtClaim && ev.checkGoalMet === false && level === 'full') { level = 'none'; lost = true; metParts = []; }

  const wrongBeforeGoal = level === 'full' && !ev.preSatisfied && !!finalAt && ev.wrong.some(w => ms(w.at) < ms(finalAt));
  const wrongLabels = [...new Set(ev.wrong.map(w => w.label))];
  const reasons: string[] = [];
  const sysErr = !!ev.systemError;
  const gap = !!ev.dataGap;
  const out = (verdict: Verdict, extra: Partial<RunVerdict> = {}): RunVerdict => ({ ...base, verdict, success_level: level, goal_met_at_claim: level === 'full', recovered: wrongBeforeGoal && level === 'full', parts_met: metParts, reasons, ...extra });

  if (total.length) reasons.push(`부분 조건 ${metParts.length}/${total.length} 충족${metParts.length ? `(${metParts.join(', ')})` : ''}`);

  if (!ev.ended) {
    if (level === 'full') reasons.push('성공 조건 충족(아직 완료 응답 전)');
    return out('in_progress');
  }

  // 시스템 오류·이벤트 유실로 확인할 수 없는 경우는 참여자의 실패·오인으로 단정하지 않는다
  if (level !== 'full' && (sysErr || gap)) {
    reasons.push(sysErr ? '참여자가 기술적 문제를 신고했거나 시스템 오류가 감지돼 성공 여부를 단정할 수 없음' : '이 구간의 이벤트 일부가 저장되지 않아(순번 공백) 성공 여부를 단정할 수 없음');
    return out('indeterminate', { success_level: 'unknown', overclaim: false });
  }

  const testEnded = ev.claim === 'skipped' && ev.claimReason === 'test_ended';
  let v: Verdict;
  if (level === 'full') {
    if (claimed) {
      v = 'success'; reasons.push('성공 조건 충족 + 완료로 응답');
      if (ev.preSatisfied) reasons.push('시작 전에 이미 충족된 부분이 있음(앞 태스크에서 수행)');
      if (wrongBeforeGoal) reasons.push(`잘못된 화면·대상(${wrongLabels.join(', ')}) 접근 후 정답 경로로 복귀해 성공`);
    } else {
      v = 'unaware_success';
      reasons.push(ev.claim === 'skipped' ? (testEnded ? '성공 조건은 충족했지만 테스트 종료로 끝냄' : '성공 조건은 충족했지만 건너뛰기를 선택함') : '성공 조건은 충족했지만 완료로 응답하지 않고 끝남');
      if (wrongBeforeGoal) reasons.push(`잘못된 화면·대상(${wrongLabels.join(', ')}) 접근 후 복귀`);
    }
  } else if (level === 'partial') {
    v = 'partial_success';
    reasons.push(claimed ? '일부 조건만 충족했는데 완료로 응답함' : ev.claim === 'skipped' ? '일부 조건만 충족하고 건너뛰기' : '일부 조건만 충족하고 응답 없이 끝남');
    if (wrongLabels.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongLabels.join(', ')}`);
  } else if (claimed) {
    v = 'false_success';
    reasons.push(late ? '완료로 응답한 뒤에야 성공 조건이 충족됨' : lost ? '성공 조건을 한 번 충족했지만 완료로 응답한 시점에는 벗어나 있음(예: 다른 프로젝트로 이동)' : '완료로 응답했지만 성공 조건은 충족되지 않음');
    if (wrongLabels.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongLabels.join(', ')}`);
  } else if (ev.claim === 'skipped' && !testEnded) {
    v = 'failure';
    reasons.push(lost ? '성공 조건을 한 번 충족했지만 끝낼 때는 벗어나 있음' : '성공 조건 미충족, 건너뛰기(찾지 못함)');
    if (wrongLabels.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongLabels.join(', ')}`);
  } else {
    v = 'aborted';
    reasons.push(testEnded ? '성공 조건 미충족, 테스트 종료로 중단' : '성공 조건 미충족, 응답 없이 이탈(중단)');
    if (wrongLabels.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongLabels.join(', ')}`);
  }
  return out(v, { overclaim: claimed && level !== 'full' });
}

/** 실제 성공(정상 성공 + 성공 미인지)과 완료 응답 기준 집계에 쓰는 보조 분류. 판정 불가·중단·진행 중은 어느 쪽에도 넣지 않는다. */
export const isJudged = (v: Verdict) => ['success', 'partial_success', 'false_success', 'unaware_success', 'failure'].includes(v);

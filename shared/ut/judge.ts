/**
 * 태스크 실행 판정. 참여자가 "완료했어요"를 눌렀는지(주관)와 앱 상태로 확인한 성공 조건(객관)을 분리해 4가지로 나눈다.
 *
 *  success          정상 성공   — 성공 조건 충족 + 완료로 응답
 *  false_success    오인 성공   — 성공 조건은 미충족인데 완료로 응답(잘못된 화면·유사 기능·일부만 수행 등)
 *  unaware_success  성공 미인지 — 성공 조건은 충족했는데 완료로 응답하지 않음(건너뛰기·종료·이탈)
 *  failure          실패       — 성공 조건 미충족 + 완료로 응답하지 않음
 *
 * recovered(복귀 성공): 잘못된 화면·대상에 접근한 뒤 정답 경로로 돌아와 성공 조건을 충족한 경우. verdict 와 별도 표시.
 * 서버(집계)와 PostHog 로 보내는 판정이 같은 함수를 쓴다.
 */

export type Verdict = 'success' | 'false_success' | 'unaware_success' | 'failure' | 'in_progress' | 'not_started';

export const VERDICT_LABEL: Record<Verdict, string> = {
  success: '정상 성공',
  false_success: '오인 성공',
  unaware_success: '성공 미인지',
  failure: '실패',
  in_progress: '진행 중',
  not_started: '시작 전',
};

export type WrongTarget = { kind: string; label: string; at: string; location?: string };

export type RunEvidence = {
  started: boolean;
  /** 참여자가 이 태스크를 끝냈는지(완료 버튼·건너뛰기·테스트 종료·이탈) */
  ended: boolean;
  claim: 'submitted' | 'skipped' | 'none';
  claimAt: string | null;
  goalAt: string | null;
  preSatisfied: boolean;
  wrong: WrongTarget[];
  /** 응답(완료·건너뛰기·종료) 시점에 앱 상태로 다시 확인한 성공 조건. 없으면 null(이탈 등). 충족했다가 벗어난 경우(다른 프로젝트 홈으로 이동 등)를 가른다. */
  checkGoalMet?: boolean | null;
};

export type RunVerdict = {
  verdict: Verdict;
  /** 성공 조건을 충족한 시각이 완료 응답보다 늦은 경우 등을 반영한 "응답 시점의 실제 성공" */
  goal_met_at_claim: boolean;
  recovered: boolean;
  reasons: string[];
};

const ms = (s: string | null) => (s ? Date.parse(s) : NaN);

export function judgeRun(ev: RunEvidence): RunVerdict {
  if (!ev.started) return { verdict: 'not_started', goal_met_at_claim: false, recovered: false, reasons: [] };
  const claimed = ev.claim === 'submitted';
  // 완료 응답 이후에 뒤늦게 충족된 조건은 응답 시점의 성공으로 보지 않는다(1초 여유)
  const lateGoal = claimed && ev.goalAt && ev.claimAt && ms(ev.goalAt) > ms(ev.claimAt) + 1000;
  const lost = !!ev.goalAt && ev.checkGoalMet === false;
  const goalMet = !!ev.goalAt && !lateGoal && !lost;
  const wrongBeforeGoal = goalMet && !ev.preSatisfied && ev.wrong.some(w => ms(w.at) < ms(ev.goalAt));
  const wrongKinds = [...new Set(ev.wrong.map(w => w.label))];
  const reasons: string[] = [];

  if (!ev.ended) {
    return { verdict: 'in_progress', goal_met_at_claim: goalMet, recovered: wrongBeforeGoal, reasons: goalMet ? ['성공 조건 충족(아직 완료 응답 전)'] : [] };
  }
  let verdict: Verdict;
  if (goalMet && claimed) {
    verdict = 'success';
    reasons.push('성공 조건 충족 + 완료로 응답');
    if (ev.preSatisfied) reasons.push('시작 전에 이미 충족된 상태(앞 태스크에서 수행)');
    if (wrongBeforeGoal) reasons.push(`잘못된 화면·대상(${wrongKinds.join(', ')}) 접근 후 정답 경로로 복귀해 성공`);
  } else if (!goalMet && claimed) {
    verdict = 'false_success';
    reasons.push(lateGoal ? '완료로 응답한 뒤에야 성공 조건이 충족됨' : lost ? '성공 조건을 한 번 충족했지만 완료로 응답한 시점에는 벗어나 있음(예: 다른 프로젝트로 이동)' : '완료로 응답했지만 성공 조건은 충족되지 않음');
    if (wrongKinds.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongKinds.join(', ')}`);
  } else if (goalMet) {
    verdict = 'unaware_success';
    reasons.push(ev.claim === 'skipped' ? '성공 조건은 충족했지만 건너뛰기를 선택함' : '성공 조건은 충족했지만 완료로 응답하지 않고 끝남');
    if (wrongBeforeGoal) reasons.push(`잘못된 화면·대상(${wrongKinds.join(', ')}) 접근 후 복귀`);
  } else {
    verdict = 'failure';
    reasons.push(lost ? '성공 조건을 한 번 충족했지만 끝낼 때는 벗어나 있음' : ev.claim === 'skipped' ? '성공 조건 미충족, 건너뛰기' : '성공 조건 미충족, 완료로 응답하지 않고 끝남');
    if (wrongKinds.length) reasons.push(`접근한 유사·잘못된 화면/대상: ${wrongKinds.join(', ')}`);
  }
  return { verdict, goal_met_at_claim: goalMet, recovered: wrongBeforeGoal && goalMet, reasons };
}

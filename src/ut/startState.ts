/**
 * 태스크 시작 상태 확인·복구. 앞 태스크에서 실패·일부 진행했어도 다음 태스크를 같은 조건에서 시작할 수 있게 한다.
 * 현재 앱 상태가 시작 상태와 다르면(참여자가 앞 태스크에서 바꾼 경우 포함) 앱의 UT 관련 저장값을 비우고 시작 상태로 다시 쓴다.
 * 이렇게 참여자 상태를 강제로 바꾼 경우 forced=true 로 ut_state_reset 에 무엇을 바꿨는지 기록한다(분석에서 구분 가능).
 * 시작 상태 복구는 UT 빌드에서만 호출되며 실제 사용자 데이터가 아니라 데모 시나리오의 저장값만 다룬다.
 */
import type { StartStateId } from '../../shared/ut/tasks.js';
import { clearAppStorage, clearWorkState, snapshot, writeOnboarded, writeReviewDoneNotCompleted, writeRevisionCompleted, writeSessionFinished, writeSessionProposed, writeShared, type AppSnapshot } from './appState';

export const ONBOARDING_URL = './onboarding/launch.html';
export const HOME_URL = './mobile.html?flow=briefing';

export type StartResult = { forced: boolean; changes: string[]; navigate: string | null };

type Want = { review: 'none' | 'done' | 'completed'; shared: boolean; proposed: boolean; session: 'none' | 'finished' };
const WANT: Record<Exclude<StartStateId, 'fresh_install'>, Want> = {
  home_after_onboarding: { review: 'none', shared: false, proposed: false, session: 'none' },
  plan_reviewable: { review: 'done', shared: false, proposed: false, session: 'none' },
  report_resumable: { review: 'completed', shared: true, proposed: false, session: 'none' },
  session_proposed: { review: 'completed', shared: true, proposed: true, session: 'none' },
  session_finished: { review: 'completed', shared: true, proposed: true, session: 'finished' },
};

function matches(w: Want, s: AppSnapshot): string[] {
  const diff: string[] = [];
  const all = s.reviewed.length > 0 && s.reviewed.every(Boolean) && s.applied.every(Boolean);
  if (w.review === 'none' && (s.reviewedCount > 0 || s.completedAt)) diff.push('기획안 검토 기록 있음');
  if (w.review === 'done' && !(all && !s.completedAt)) diff.push('기획안 검토 완료·수정 끝내기 전 상태가 아님');
  if (w.review === 'completed' && !(all && s.completedAt)) diff.push('수정 끝내기 완료 상태가 아님');
  if (w.shared !== (s.sharedWith.length > 0 || s.shares.length > 0)) diff.push(w.shared ? '공유 기록 없음' : '공유 기록 있음');
  if (w.proposed !== s.sessionProposed) diff.push(w.proposed ? 'AI 공동세션 제안 상태 아님' : 'AI 공동세션 제안 기록 있음');
  if (w.session === 'none' && (s.sessionTime || s.sessionFinished || s.briefingChecked || s.sessions.length)) diff.push('공동세션 기록 있음');
  if (w.session === 'finished' && !(s.sessionFinished && !s.briefingChecked)) diff.push('공동세션 종료·브리핑 확인 전 상태가 아님');
  return diff;
}

/**
 * @param inApp 앱(mobile.html)이 이미 열려 있는지. 열려 있고 상태를 바꿀 필요가 없으면 화면을 다시 불러오지 않는다(태스크 간 연속성).
 *        앱은 상태를 메모리에도 들고 있으므로 저장값을 실제로 바꿨을 때만(forced) 앱을 다시 연다.
 */
export function applyStartState(id: StartStateId, inApp = false): StartResult {
  const before = snapshot();
  if (id === 'fresh_install') {
    const had = before.onboarded || before.reviewedCount > 0 || before.sharedWith.length > 0 || before.sessionProposed || !!before.sessionTime;
    clearAppStorage();
    try { localStorage.removeItem('plotto-last-login'); } catch { /* ignore */ }
    return { forced: had, changes: had ? ['앱 기록 초기화'] : [], navigate: ONBOARDING_URL };
  }
  const want = WANT[id];
  const changes: string[] = [];
  if (!before.onboarded) { writeOnboarded(); changes.push('온보딩 완료 상태로 설정'); }
  const diff = matches(want, snapshot());
  if (diff.length) {
    clearWorkState();
    if (want.review === 'done') writeReviewDoneNotCompleted();
    if (want.review === 'completed') writeRevisionCompleted();
    if (want.shared) writeShared(['유진', '태훈']);
    if (want.proposed) writeSessionProposed();
    if (want.session === 'finished') writeSessionFinished();
    changes.push(...diff.map(d => `${d} → 시작 상태로 복구`));
  }
  // 저장값을 바꾼 경우에만(앱이 메모리 상태를 들고 있어 다시 읽어야 함) 홈을 다시 연다. 바꿀 것이 없으면 지금 화면을 그대로 둔다.
  const reopen = changes.length > 0 || !inApp;
  return { forced: changes.length > 0, changes, navigate: reopen ? HOME_URL : null };
}

/** 시작 상태 변경 없이 현재 상태가 시작 상태와 같은지만 확인(재접속 복구용). */
export const startStateDiff = (id: Exclude<StartStateId, 'fresh_install'>) => matches(WANT[id], snapshot());

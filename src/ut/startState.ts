/**
 * 태스크 시작 상태 확인·복구. 앞 태스크에서 실패해도 다음 태스크를 수행할 수 있게 한다.
 * 참여자의 앱 상태를 바꾼 경우(forced) ut_state_reset 으로 무엇을 바꿨는지 기록한다.
 */
import type { StartStateId } from '../../shared/ut/tasks.js';
import { clearAppStorage, snapshot, writeOnboarded, writeRevisionCompleted, writeSessionFinished, writeSessionProposed, writeShared } from './appState';

export const ONBOARDING_URL = './onboarding/launch.html';
export const HOME_URL = './mobile.html?flow=briefing';

export type StartResult = { forced: boolean; changes: string[]; navigate: string | null };

const rank: Record<StartStateId, number> = {
  fresh_install: 0, home_after_onboarding: 1, plan_reviewable: 2, plan_completed: 3, plan_shared: 4,
  report_resumable: 4, session_proposed: 5, session_finished: 6,
};

/** screen: 현재 앱 화면 이름(onboarding/... 또는 flow). */
export function applyStartState(id: StartStateId, screen: string | null): StartResult {
  const before = snapshot();
  const changes: string[] = [];
  let navigate: string | null = null;

  if (id === 'fresh_install') {
    const had = before.onboarded || before.reviewedCount > 0 || before.sharedWith.length > 0 || before.sessionProposed || !!before.sessionTime;
    clearAppStorage();
    try { localStorage.removeItem('plotto-last-login'); } catch { /* ignore */ }
    if (had) changes.push('앱 기록 초기화');
    return { forced: had, changes, navigate: ONBOARDING_URL };
  }

  const need = rank[id];
  if (!before.onboarded) { writeOnboarded(); changes.push('온보딩 완료 상태로 설정'); }
  if (need >= 3 && !before.revisionCompleted) { writeRevisionCompleted(); changes.push('기획안 수정 완료로 설정'); }
  if (need >= 4 && before.sharedWith.length === 0) { writeShared(['유진', '태훈']); changes.push('기획안 공유(유진·태훈) 완료로 설정'); }
  if (need >= 5 && !before.sessionProposed) { writeSessionProposed(); changes.push('공동세션 제안 상태로 설정'); }
  if (need >= 6 && !before.sessionFinished) { writeSessionFinished(); changes.push('공동세션 종료 상태로 설정'); }

  const inOnboarding = !screen || screen.startsWith('onboarding');
  // 앱 화면은 상태를 메모리에도 들고 있으므로, 저장 값을 바꿨다면 홈을 다시 연다.
  if (changes.length || inOnboarding) navigate = HOME_URL;
  // T08: 세션 결과는 홈(브리핑)에서 확인한다. 세션 화면에 남아 있으면 홈으로.
  if (id === 'session_finished' && screen === 'session') navigate = HOME_URL;
  return { forced: changes.length > 0, changes, navigate };
}

/**
 * 태스크 시작 상태 확인·복구.
 *
 * 한 UT 는 "한 사람이 이어서 하는 하나의 업무 시나리오"다. 그래서 태스크가 바뀌어도 앱 화면·열어 둔 문서·검토 상태·AI 대화·업무 완료 상태를
 * 지우거나 다시 쓰지 않고, 안내 문항만 바꾼다. 시작 상태를 강제로 맞추는 경우는 아래 세 가지뿐이다.
 *
 *  strict    : 처음 시작(홈, 검토 기록 없음)이거나 참여자가 "다시 시도"를 눌렀을 때. 시작 상태와 다르면 앱의 UT 관련 저장값을 비우고
 *              시작 상태로 다시 쓴다(공정한 재시도). 이때만 앱 상태를 통째로 되돌린다.
 *  continue  : 앞 태스크에서 이어지는 구간(기획안 공유 → 중단 업무 재개 → 도움 요청·세션). 앞 태스크를 실패·일부만 해도 다음 태스크를
 *              그대로 할 수 있으므로(앱의 "저장하기"는 검토를 덜 해도 눌리고, AI 대화·제안·예약은 앞 상태와 무관) 아무것도 바꾸지 않는다.
 *  scenario  : 시나리오가 바뀌는 구간(공동세션이 끝나고 다시 업무를 시작). 세션 종료 상태 하나만 시뮬레이션하고 참여자의 나머지 기록은 그대로 둔 채
 *              홈에서 시작한다. 참여자가 세션을 실제로 마쳐서 이미 종료 상태이면 시뮬레이션 없이 홈으로만 이동한다.
 *
 * 앱 상태를 바꾼 경우 forced=true 로 ut_state_reset 에 무엇을 바꿨는지 기록한다(분석에서 정상 행동과 구분 가능).
 * 시작 상태 복구는 UT 빌드에서만 호출되며 실제 사용자 데이터가 아니라 데모 시나리오의 저장값만 다룬다.
 */
import type { StartStateId } from '../../shared/ut/tasks.js';
import { clearAppStorage, clearWorkState, snapshot, writeOnboarded, writeReviewDoneNotCompleted, writeRevisionCompleted, writeSessionFinished, writeSessionProposed, writeShared, type AppSnapshot } from './appState';

export const ONBOARDING_URL = './onboarding/launch.html';
export const HOME_URL = './mobile.html?flow=briefing';

export type StartMode = 'strict' | 'continue' | 'scenario';
export type StartResult = {
  forced: boolean; changes: string[]; navigate: string | null;
  /** 어떤 방식으로 시작했는지(이벤트 기록용) */
  mode: StartMode | 'retry' | 'fresh';
  /** 시나리오상 가정하려고 만든 상태(참여자가 하지 않은 일). 비어 있으면 앱 상태를 만들지 않았다. */
  simulated: string[];
  /** 이어서 시작할 때 그대로 둔 앱 상태 요약 */
  kept: Record<string, unknown>;
};
export type StartOpts = {
  /** 앱(mobile.html)이 이미 열려 있는지 */
  inApp?: boolean;
  /** 참여자가 다시 시도를 눌렀는지 */
  retry?: boolean;
  /** 지금 앱 홈 화면에 있는지(시나리오 구간에서 이미 홈이면 다시 열지 않기 위해) */
  atHome?: boolean;
};
const MODE: Record<StartStateId, StartMode> = {
  fresh_install: 'strict', home_after_onboarding: 'strict',
  plan_reviewable: 'continue', report_resumable: 'continue', session_proposed: 'continue',
  session_finished: 'scenario',
};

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

const keptOf = (b: AppSnapshot) => ({
  reviewed: b.reviewedCount, review_completed: !!b.completedAt, shared: b.sharedWith.length > 0 || b.shares.length > 0,
  proposed: b.sessionProposed, session_time: b.sessionTime, session_finished: b.sessionFinished, briefing_checked: b.briefingChecked,
});

/** 이전 호출 형태(inApp 불리언)도 받는다. */
export function applyStartState(id: StartStateId, opts: StartOpts | boolean = {}): StartResult {
  const o: StartOpts = typeof opts === 'boolean' ? { inApp: opts } : opts;
  const inApp = !!o.inApp;
  const before = snapshot();
  if (id === 'fresh_install') {
    const had = before.onboarded || before.reviewedCount > 0 || before.sharedWith.length > 0 || before.sessionProposed || !!before.sessionTime;
    clearAppStorage();
    try { localStorage.removeItem('plotto-last-login'); } catch { /* ignore */ }
    return { forced: had, changes: had ? ['앱 기록 초기화'] : [], navigate: ONBOARDING_URL, mode: 'fresh', simulated: [], kept: {} };
  }
  const mode = o.retry ? 'strict' : MODE[id];

  // ---- 이어서 시작: 앱 화면·상태를 그대로 둔다. 온보딩 정보가 없을 때만 채운다 ----
  if (mode === 'continue') {
    const changes: string[] = [];
    if (!before.onboarded) { writeOnboarded(); changes.push('온보딩 완료 상태로 설정'); }
    // 앱이 열려 있지 않을 때(재접속 등)만 홈을 연다. 열려 있으면 지금 화면을 그대로 둔다.
    return { forced: changes.length > 0, changes, navigate: changes.length > 0 || !inApp ? HOME_URL : null, mode, simulated: [], kept: keptOf(before) };
  }

  // ---- 시나리오 전환(공동세션 종료 후 업무 재개): 세션 종료 상태만 가정하고 홈에서 시작 ----
  if (mode === 'scenario') {
    const changes: string[] = [];
    const simulated: string[] = [];
    if (!before.onboarded) { writeOnboarded(); changes.push('온보딩 완료 상태로 설정'); }
    if (!before.sessionFinished) {
      writeSessionFinished();   // 참여자가 정한 세션 주제·시간은 그대로 두고 비어 있는 값만 채운다
      simulated.push('공동세션 종료 상태(시나리오상 가정: 세션 논의를 마침)');
    }
    const reopen = simulated.length > 0 || changes.length > 0 || !inApp || !o.atHome;
    return { forced: simulated.length > 0 || changes.length > 0, changes: [...changes, ...simulated], navigate: reopen ? HOME_URL : null, mode, simulated, kept: keptOf(before) };
  }

  // ---- strict: 처음 시작(홈) 또는 다시 시도 — 시작 상태와 다르면 시작 상태로 되돌린다 ----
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
  // 저장값을 바꾼 경우에만(앱이 메모리 상태를 들고 있어 다시 읽어야 함) 홈을 다시 연다. 다시 시도는 항상 깨끗한 홈에서 시작한다.
  const reopen = changes.length > 0 || !inApp || !!o.retry;
  return { forced: changes.length > 0, changes, navigate: reopen ? HOME_URL : null, mode: o.retry ? 'retry' : 'strict', simulated: [], kept: {} };
}

/** 시작 상태 변경 없이 현재 상태가 시작 상태와 같은지만 확인(재접속 복구용). */
export const startStateDiff = (id: Exclude<StartStateId, 'fresh_install'>) => matches(WANT[id], snapshot());

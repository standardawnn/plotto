/**
 * 태스크별 실제 성공 조건과 "유사·잘못된 대상" 판정. 참여자의 완료 버튼과 무관하게 앱 상태, 대상(문서·팀원·AI 대화),
 * 필요한 행동, 화면 위치로만 판단한다. 정답·판정 결과는 참여자 화면에 보여 주지 않고 이벤트로만 기록한다.
 * (서술형 답변 정확도는 서버에서 따로 평가하므로 이 파일에 정답 키워드가 없다.)
 *
 * 성공 조건은 "화면에 들어갔다"가 아니라 태스크 목적에 맞는 상태 변화·행동까지 포함한다:
 *  T01 마케팅 공모전 프로젝트의 앱 홈에 들어감(다른 프로젝트 홈·프로젝트 미선택은 성공 아님)
 *  T02 문서 검토에서 수정 의견을 1개 이상 실제로 확인함(Before 카드·유사한 AI 대화·팀 대화를 본 것은 성공 아님)
 *  T03 "수정 끝내기"로 완료 시각을 기록하고, 그 뒤 남은 업무(공유 화면·Next 카드)를 확인함
 *  T04 유진·태훈 둘 다에게 공유를 확정함(일부 팀원·수정 전 파일 공유는 성공 아님)
 *  T05 "AI 서비스 시장 현황 분석" 대화를 다시 엶(다른 AI 대화는 성공 아님)
 *  T06 시장 현황 분석 대화가 공동세션 제안에 도달하고 제안 시트(도움받을 팀원)를 확인함
 *  T07 태훈과 일정을 예약하고 공동세션 화면에 들어감(알림 화면만·유진 선택은 성공 아님)
 *  T08 Extra 카드의 브리핑을 열어 세션 결과를 확인함(Before/Now/Next 카드는 성공 아님)
 */
import type { GoalId } from '../../shared/ut/tasks.js';
import type { AppSnapshot } from './appState';
import type { Loc } from './location';

export type RunLog = {
  startedAt: string;
  locs: { k: string; at: string }[];
  marks: { name: string; at: string; props: Record<string, unknown> }[];
};
export type Ctx = { snap: AppSnapshot; base: AppSnapshot; log: RunLog; chip: string | null; loc: Loc | null; seen: string[]; appFlow: boolean };
export type Evaluation = { met: boolean; facts: string[]; detail: Record<string, unknown> };
export type Wrong = { kind: string; label: string };

const NAMES: Record<string, string> = { yujin: '유진', taehun: '태훈' };
const nm = (ids: string[]) => ids.map(i => NAMES[i] ?? i).join('·');
const MARKETING = '마케팅 프로젝트';
const visited = (c: Ctx, test: (k: string) => boolean) => c.log.locs.some(l => test(l.k));
const OTHER_AI = ['review', 'target', 'direction'];

/** 성공 조건 평가. met 이 아니어도 facts 에 현재까지의 근거를 담는다(완료 시점 기록용). */
export function evaluate(goal: GoalId, c: Ctx): Evaluation {
  const { snap: s, base: b, log } = c;
  switch (goal) {
    case 'app_home_entered': {
      const selected = s.projects.includes(MARKETING);
      const chipOk = c.chip === null || c.chip.startsWith('마케팅');
      const facts = [`앱 홈 진입: ${c.appFlow ? '예' : '아니오'}`, `온보딩에서 선택한 프로젝트: ${s.projects.join(', ') || '없음'}`, `홈 프로젝트 칩: ${c.chip ?? '(홈 아님)'}`];
      return { met: c.appFlow && selected && chipOk, facts, detail: { projects: s.projects, chip: c.chip } };
    }
    case 'meeting_changes_viewed': {
      const n = s.reviewed.filter(Boolean).length;
      return { met: n > 0, facts: [`문서 검토에서 확인한 수정 의견: ${n}/${s.reviewed.length || 3}개`], detail: { reviewed_count: n, reviewed: s.reviewed } };
    }
    case 'revision_completed': {
      const doneAt = s.completedAt && s.completedAt >= log.startedAt ? s.completedAt : log.startedAt;
      const next = log.locs.some(l => ['doc:share', 'dial:next'].includes(l.k) && l.at >= doneAt) || log.locs.some(l => l.k.startsWith('home:task') && l.at >= doneAt);
      const facts = [`수정 끝내기 완료 시각 기록: ${s.completedAt ? '예' : '아니오'}`, `완료 후 남은 업무(공유 화면·Next 카드) 확인: ${next ? '예' : '아니오'}`];
      return { met: !!s.completedAt && next, facts, detail: { completed: !!s.completedAt, next_viewed: next, applied: s.applied.filter(Boolean).length } };
    }
    case 'plan_shared': {
      const want = ['taehun', 'yujin'];
      const latest = s.savedVersionIds[s.savedVersionIds.length - 1] ?? null;
      const right = s.shares.filter(x => [...new Set(x.recipientIds)].sort().join() === want.join());
      const okFile = right.filter(x => !latest || s.savedVersionIds.includes(x.fileId));
      const last = s.shares[s.shares.length - 1];
      const facts = last
        ? [`공유 확정: ${nm(last.recipientIds)} / 파일 ${last.fileId}`, `공유 대상이 유진·태훈과 일치: ${right.length ? '예' : '아니오'}`, `수정 저장본 공유: ${latest ? (okFile.length ? '예' : '아니오(수정 전 파일)') : '저장본 없음'}`]
        : ['공유 확정 기록 없음'];
      return { met: okFile.length > 0, facts, detail: { shares: s.shares.map(x => ({ file: x.fileId, to: nm(x.recipientIds) })), latest_saved: latest } };
    }
    case 'report_resumed': {
      const ok = visited(c, k => k === 'ai:market' || k.startsWith('ai:market:'));
      return { met: ok, facts: [`'AI 서비스 시장 현황 분석' 대화 열기: ${ok ? '예' : '아니오'}`], detail: { via: log.marks.some(m => m.name === 'ai_task_opened') ? 'ai_chat' : 'location' } };
    }
    case 'session_proposed': {
      const sheet = visited(c, k => k === 'ai:market:proposal') || c.seen.includes('ai:market:proposal');
      const facts = [`AI 대화가 공동세션 제안에 도달: ${s.sessionProposed ? '예' : '아니오'}`, `제안 시트(도움받을 팀원) 확인: ${sheet ? '예' : '아니오'}`];
      return { met: s.sessionProposed && sheet, facts, detail: { proposed: s.sessionProposed, sheet_viewed: sheet } };
    }
    case 'session_room_entered': {
      const room = log.marks.some(m => m.name === 'session_room_opened');
      const ids = s.participants;
      const partOk = !!ids && ids.includes('tae') && !ids.includes('yu');
      const facts = [`예약한 일정: ${s.sessionTime ?? '없음'}`, `함께할 팀원: ${ids ? ids.map(i => (i === 'tae' ? '태훈' : '유진')).join('·') : '기록 없음'}`, `공동세션 화면 진입: ${room ? '예' : '아니오'}`];
      return { met: !!s.sessionTime && room && partOk, facts, detail: { session_time: s.sessionTime, participants: ids, room_opened: room } };
    }
    case 'session_briefing_checked': {
      const ok = s.briefingChecked && s.sessionFinished;
      return { met: ok, facts: [`세션 종료 상태: ${s.sessionFinished ? '예' : '아니오'}`, `Extra 카드 브리핑 확인: ${s.briefingChecked ? '예' : '아니오'}`], detail: { briefing_checked: s.briefingChecked } };
    }
  }
}

/** 시작 시점에 이미 충족돼 있어도 되는 조건(앞 태스크에서 같은 행동을 이미 한 경우). 위치·진입형 행동은 태스크 안에서 다시 해야 한다. */
export const PRE_SATISFIABLE: GoalId[] = ['meeting_changes_viewed', 'plan_shared', 'session_proposed', 'session_briefing_checked'];

/** 지금 있는 위치가 이 태스크에서 혼동하기 쉬운 유사·잘못된 화면인지. */
export function similarVisit(goal: GoalId, loc: Loc, c: Ctx): Wrong | null {
  const k = loc.key;
  const aiId = k.startsWith('ai:') ? k.split(':')[1] : null;
  const team = k.startsWith('chat:');
  switch (goal) {
    case 'app_home_entered':
      if (k === 'home' && c.chip && !c.chip.startsWith('마케팅')) return { kind: 'other_project_home', label: `다른 프로젝트 홈(${c.chip})` };
      return null;
    case 'meeting_changes_viewed':
      if (aiId === 'review') return { kind: 'similar_ai_review_chat', label: "'수정 기획안 검토' AI 대화(9월 25일 회의를 언급하지만 변경 내용 확인 화면이 아님)" };
      if (aiId && OTHER_AI.includes(aiId)) return { kind: 'other_ai_task', label: `다른 AI 대화(${loc.label})` };
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(회의 이야기만 있고 변경 비교 화면이 아님)' };
      if (k === 'dial:before') return { kind: 'before_card', label: 'Before 카드(회의 전 상황, 기획안 변경 내용 확인 화면이 아님)' };
      return null;
    case 'revision_completed':
      if (aiId === 'review') return { kind: 'similar_ai_review_chat', label: "'수정 기획안 검토' AI 대화(업무 상태를 바꾸는 화면이 아님)" };
      return null;
    case 'plan_shared':
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(메시지 전달이지 기획안 공유가 아님)' };
      return null;
    case 'report_resumed':
    case 'session_proposed':
      if (aiId && OTHER_AI.includes(aiId)) return { kind: 'other_ai_task', label: `다른 AI 대화(${loc.label})` };
      return null;
    case 'session_room_entered':
      if (k === 'flow:session' && !c.snap.sessionTime) return { kind: 'session_notice_without_booking', label: '공동세션 알림 화면(예약 없이 진입)' };
      return null;
    case 'session_briefing_checked':
      if (['dial:before', 'dial:now', 'dial:next'].includes(k) && !c.snap.briefingChecked) return { kind: 'similar_dial_card', label: `${loc.label}(세션 브리핑이 아님)` };
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(세션 결과 브리핑이 아님)' };
      if (aiId === 'market') return { kind: 'ai_chat_instead_of_briefing', label: 'AI 대화(브리핑 보기가 아님)' };
      return null;
  }
}

/** 앱 상태가 만든 잘못된 대상(일부 팀원 공유·수정 전 파일·유진 선택·다른 프로젝트 등). 상태가 유지되는 동안 한 번만 기록한다. */
export function stateWrongs(goal: GoalId, c: Ctx): Wrong[] {
  const { snap: s } = c;
  const out: Wrong[] = [];
  if (goal === 'app_home_entered' && c.appFlow && !s.projects.includes(MARKETING)) out.push({ kind: 'marketing_not_selected', label: '마케팅 프로젝트를 선택하지 않고 앱에 진입' });
  if (goal === 'plan_shared') {
    const latest = s.savedVersionIds[s.savedVersionIds.length - 1] ?? null;
    for (const x of s.shares) {
      const set = [...new Set(x.recipientIds)].sort().join();
      if (set !== 'taehun,yujin') out.push({ kind: 'wrong_recipients', label: `공유 대상 불일치(${nm(x.recipientIds)})` });
      else if (latest && !s.savedVersionIds.includes(x.fileId)) out.push({ kind: 'unrevised_file_shared', label: `수정 저장본이 아닌 파일 공유(${x.fileId})` });
    }
  }
  if (goal === 'session_room_entered' && s.participants && (!s.participants.includes('tae') || s.participants.includes('yu'))) {
    out.push({ kind: 'wrong_participant', label: `자료를 조사한 팀원(태훈)이 아닌 상대 선택(${s.participants.map(i => (i === 'tae' ? '태훈' : '유진')).join('·')})` });
  }
  return out;
}

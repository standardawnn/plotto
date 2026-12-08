/**
 * v2 태스크별 실제 성공 조건과 "유사·잘못된 대상" 판정. 참여자의 완료 버튼과 무관하게 앱 상태, 대상(문서·팀원·AI 대화),
 * 필요한 행동, 화면 위치로만 판단한다. 정답·판정 결과는 참여자 화면에 보이지 않고 이벤트로만 기록된다.
 * 서술형 답변의 정확도는 서버에서 따로 평가하므로 이 파일에 정답 키워드가 없다(참여자 번들에 들어가는 파일이다).
 *
 * 부분 조건(GOAL_PARTS)을 각각 평가한다. 모두 충족하면 목표 도달, 일부만 충족하면 서버가 부분 성공으로 판정한다.
 *  T01 changes_viewed          문서 검토(수정 제안 비교)에서 수정 의견을 1개 이상 확인
 *  T02 status_completed        "수정 끝내기"로 완료 시각 기록
 *      plan_shared             유진·태훈 모두에게 수정 저장본 공유 확정
 *  T03 report_opened           'AI 서비스 시장 현황 분석' 대화(기업분석 보고서 작업)를 엶
 *  T04 support_discovered      AI 대화가 공동세션 제안에 도달하고 제안 시트를 직접 엶(화면에 떠 있었다는 이유만으로는 발견 아님)
 *      support_viewed          제안 시트를 3초 이상 열어 둠
 *  T05 partner_selected        세션 상대로 태훈만 선택(유진 포함은 잘못된 대상)
 *      schedule_set            일정 예약
 *      session_entered         공동세션 화면 진입
 *  T06 result_checked          세션 종료 상태에서 Extra 카드 브리핑을 확인
 *  (위 번호는 v2 기준. v3(5개)에서는 T04 = 위 T04 + T05 의 다섯 조건(support_to_session), T05 = 위 T06)
 */
import type { GoalId } from '../../shared/ut/tasks.js';
import type { AppSnapshot } from './appState';
import type { Loc } from './location';

export type RunLog = {
  startedAt: string;
  locs: { k: string; at: string }[];
  marks: { name: string; at: string; props: Record<string, unknown> }[];
};
export type Ctx = { snap: AppSnapshot; base: AppSnapshot; log: RunLog; chip: string | null; loc: Loc | null; seen: string[]; now: number };
export type Evaluation = { met: boolean; parts: Record<string, boolean>; facts: string[]; detail: Record<string, unknown> };
export type Wrong = { kind: string; label: string };

const NAMES: Record<string, string> = { yujin: '유진', taehun: '태훈' };
const nm = (ids: string[]) => ids.map(i => NAMES[i] ?? i).join('·');
const visited = (c: Ctx, test: (k: string) => boolean) => c.log.locs.some(l => test(l.k));
const OTHER_AI = ['review', 'target', 'direction'];
const PROPOSAL = 'ai:market:proposal';       // 경로 A: 브리핑 > AI 대화(AI 서비스 시장 현황 분석)에서 열리는 제안 시트
const PROPOSAL_FLOW = 'flow:proposal';       // 경로 B: 프로젝트 화면 > AI 개입 > 공동세션 제안(같은 제안 내용, 별도 화면)
const VIEW_MS = 3000;

/** 경로 A: 제안 시트를 열어 둔 가장 긴 연속 시간(ms). 시트를 연 뒤 다음 위치로 바뀐 시각(없으면 지금)까지. */
function proposalDwell(c: Ctx): number {
  let best = 0;
  const l = c.log.locs;
  for (let i = 0; i < l.length; i++) if (l[i].k === PROPOSAL) {
    const end = i + 1 < l.length ? Date.parse(l[i + 1].at) : c.now;
    best = Math.max(best, end - Date.parse(l[i].at));
  }
  return best;
}

/** 경로 B: 제안 패널이 실제로 펼쳐져 보인 가장 긴 연속 시간(ms). 앱이 보낸 proposal_revealed 신호부터 proposal_hidden·화면 이동·지금 중 먼저 오는 때까지.
 *  화면에 도착했거나 자동으로 이동해 왔더라도 패널이 펼쳐지기 전·닫은 뒤·탭이 가려진 동안은 세지 않는다. */
function flowDwell(c: Ctx): number {
  let best = 0;
  const { marks, locs } = c.log;
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].name !== 'proposal_revealed') continue;
    const start = Date.parse(marks[i].at);
    const hide = marks.slice(i + 1).find(m => m.name === 'proposal_hidden');
    const left = locs.find(l => Date.parse(l.at) > start && l.k !== PROPOSAL_FLOW);
    const ends = [hide ? Date.parse(hide.at) : c.now, left ? Date.parse(left.at) : c.now, c.now];
    best = Math.max(best, Math.min(...ends) - start);
  }
  return best;
}

/** 성공 조건 평가. met 이 아니어도 parts·facts 에 현재까지의 근거를 담는다(응답 시점 기록용). */
export function evaluate(goal: GoalId, c: Ctx): Evaluation {
  const { snap: s, log } = c;
  switch (goal) {
    case 'meeting_changes_viewed': {
      const n = s.reviewed.filter(Boolean).length;
      const l = log.locs; let dwell = 0;
      for (let i = 0; i < l.length; i++) if (l[i].k === 'doc:review') dwell = Math.max(dwell, (i + 1 < l.length ? Date.parse(l[i + 1].at) : c.now) - Date.parse(l[i].at));
      const reached = l.some(x => x.k === 'doc:review');
      return { met: n > 0, parts: { changes_viewed: n > 0 }, facts: [`문서 검토에서 확인한 수정 의견: ${n}/${s.reviewed.length || 3}개`, `수정 제안 비교 화면 도착: ${reached ? `예(체류 ${Math.round(dwell / 1000)}초, 의견은 열지 않음 = 읽음 표시 없음)` : '아니오'}`], detail: { reviewed_count: n, reviewed: s.reviewed, compare_screen_reached: reached, compare_dwell_ms: dwell } };
    }
    case 'status_and_share': {
      const latest = s.savedVersionIds[s.savedVersionIds.length - 1] ?? null;
      const right = s.shares.filter(x => [...new Set(x.recipientIds)].sort().join() === 'taehun,yujin');
      const okFile = right.filter(x => !latest || s.savedVersionIds.includes(x.fileId));
      const completed = !!s.completedAt && s.completedAt >= (c.base.completedAt ?? '') ;
      const shared = okFile.length > 0;
      const last = s.shares[s.shares.length - 1];
      const facts = [
        `수정 끝내기 완료 시각 기록: ${s.completedAt ? '예' : '아니오'}`,
        last ? `공유 확정: ${nm(last.recipientIds)} / 파일 ${last.fileId}` : '공유 확정 기록 없음',
        `공유 대상이 유진·태훈과 일치: ${right.length ? '예' : '아니오'}`,
        `수정 저장본 공유: ${latest ? (okFile.length ? '예' : '아니오(수정 전 파일)') : '저장본 없음'}`,
      ];
      return { met: completed && shared, parts: { status_completed: !!s.completedAt, plan_shared: shared }, facts, detail: { completed: !!s.completedAt, shares: s.shares.map(x => ({ file: x.fileId, to: nm(x.recipientIds) })), latest_saved: latest } };
    }
    case 'report_resumed': {
      const ok = visited(c, k => k === 'ai:market' || k.startsWith('ai:market:'));
      return { met: ok, parts: { report_opened: ok }, facts: [`'AI 서비스 시장 현황 분석' 대화 열기: ${ok ? '예' : '아니오'}`], detail: { via: log.marks.some(m => m.name === 'ai_task_opened') ? 'ai_chat' : 'location' } };
    }
    case 'support_found': {
      // 경로 A 는 앱이 저장하는 제안 상태(sessionProposed)와 시트 열림을 함께 요구한다. 경로 B 의 화면은 제안 화면 자체라 제안 상태를 저장하지 않는다.
      // 대신 앱이 보내는 proposal_revealed(패널이 실제로 펼쳐짐) 신호를 요구한다. 어느 쪽이든 제안을 3초 이상 보고 있어야 확인으로 본다.
      const viaChat = s.sessionProposed && visited(c, k => k === PROPOSAL);
      // 경로 B 는 제안 패널이 실제로 펼쳐진(proposal_revealed) 뒤에만 발견으로 인정한다. 자동 이동으로 도착만 한 것은 발견이 아니다.
      const viaFlow = visited(c, k => k === PROPOSAL_FLOW) && log.marks.some(m => m.name === 'proposal_revealed');
      const opened = viaChat || viaFlow;
      const dwellA = viaChat ? proposalDwell(c) : 0, dwellB = viaFlow ? flowDwell(c) : 0;
      const viewed = Math.max(dwellA, dwellB) >= VIEW_MS;
      return {
        met: opened && viewed,
        parts: { support_discovered: opened, support_viewed: viewed },
        facts: [`AI 대화가 공동세션 제안에 도달: ${s.sessionProposed ? '예' : '아니오'}`, `제안 시트를 직접 열어 확인: ${opened ? '예' : '아니오'}`, `제안 시트를 3초 이상 확인: ${viewed ? '예' : '아니오'}`],
        detail: { proposed: s.sessionProposed, sheet_opened: opened, dwell_ms: Math.max(dwellA, dwellB), route: viaChat ? 'ai_chat' : viaFlow ? 'project_ai_intervention' : null },
      };
    }
    case 'session_booked_and_entered': {
      const room = log.marks.some(m => m.name === 'session_room_opened');
      const ids = s.participants;
      const booked = !!s.sessionTime;
      // 참여자 선택값(participants)은 메시지 화면(프로필·단체방·AI 대화 제안 시트)에서 들어올 때만 저장된다. 제안 화면(AI 개입)에서 들어온 예약은
      // 저장값이 없으므로, 그 예약으로 앱이 실제로 만든 세션 기록(activity.sessions)의 참여자를 근거로 본다:
      // 가장 최근 세션이 존재하고 태훈을 포함하며 유진을 포함하지 않을 때만 인정(세션 기록이 없으면 인정하지 않는다).
      const last = s.sessions.length ? s.sessions[s.sessions.length - 1].participantIds : null;
      const viaSession = !!last && last.includes('taehun') && !last.includes('yujin');
      const partner = ids ? ids.includes('tae') && !ids.includes('yu') : booked && viaSession;
      return {
        met: partner && booked && room,
        parts: { partner_selected: partner, schedule_set: booked, session_entered: room },
        facts: [`예약한 일정: ${s.sessionTime ?? '없음'}`, `함께할 팀원: ${ids ? ids.map(i => (i === 'tae' ? '태훈' : '유진')).join('·') : '기록 없음'}`, `공동세션 화면 진입: ${room ? '예' : '아니오'}`],
        detail: { session_time: s.sessionTime, participants: ids, room_opened: room, partner_basis: ids ? 'saved_selection' : (viaSession ? 'session_record_taehun' : 'none'), session_participants: last },
      };
    }
    case 'support_to_session': {
      // v3 TASK 04: 제안 발견·확인(support_found) + 태훈과 예약·세션 진입(session_booked_and_entered)을 같은 규칙으로 함께 본다
      const a = evaluate('support_found', c), b = evaluate('session_booked_and_entered', c);
      return { met: a.met && b.met, parts: { ...a.parts, ...b.parts }, facts: [...a.facts, ...b.facts], detail: { support: a.detail, session: b.detail } };
    }
    case 'session_result_checked': {
      const ok = s.briefingChecked && s.sessionFinished;
      return { met: ok, parts: { result_checked: ok }, facts: [`세션 종료 상태: ${s.sessionFinished ? '예' : '아니오'}`, `Extra 카드 브리핑 확인: ${s.briefingChecked ? '예' : '아니오'}`], detail: { briefing_checked: s.briefingChecked, session_time: s.sessionTime } };
    }
  }
}

/** 지금 있는 위치가 이 태스크에서 혼동하기 쉬운 유사·잘못된 화면인지. */
export function similarVisit(goal: GoalId, loc: Loc, c: Ctx): Wrong | null {
  const k = loc.key;
  const aiId = k.startsWith('ai:') ? k.split(':')[1] : null;
  const team = k.startsWith('chat:');
  switch (goal) {
    case 'meeting_changes_viewed':
      if (aiId === 'review') return { kind: 'similar_ai_review_chat', label: "'수정 기획안 검토' AI 대화(9월 25일 회의를 언급하지만 변경 내용 확인 화면이 아님)" };
      if (aiId && OTHER_AI.includes(aiId)) return { kind: 'other_ai_task', label: `다른 AI 대화(${loc.label})` };
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(회의 이야기만 있고 변경 비교 화면이 아님)' };
      if (k === 'dial:before') return { kind: 'before_card', label: 'Before 카드(회의 전 상황, 기획안 변경 내용 확인 화면이 아님)' };
      return null;
    case 'status_and_share':
      if (aiId === 'review') return { kind: 'similar_ai_review_chat', label: "'수정 기획안 검토' AI 대화(업무 상태를 바꾸는 화면이 아님)" };
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(메시지 전달이지 기획안 공유가 아님)' };
      return null;
    case 'report_resumed':
    case 'support_found':
      if (goal === 'report_resumed' && k.startsWith('home:sheet:plan')) return { kind: 'similar_plan_sheet', label: "홈의 '기획안 수정하기' 업무 시트(기획안 작업이지 기업분석 보고서 작업이 아님)" };
      if (aiId && OTHER_AI.includes(aiId)) return { kind: 'other_ai_task', label: `다른 AI 대화(${loc.label})` };
      if (goal === 'support_found' && team) return { kind: 'team_chat_instead_of_ai', label: '팀 대화방에서 직접 문의(AI 제안을 찾는 경로가 아님)' };
      return null;
    case 'session_booked_and_entered':
      if (k === 'flow:session' && !c.snap.sessionTime) return { kind: 'session_notice_without_booking', label: '공동세션 알림 화면(예약 없이 진입)' };
      return null;
    case 'support_to_session':
      return similarVisit('support_found', loc, c) ?? similarVisit('session_booked_and_entered', loc, c);
    case 'session_result_checked':
      if (['dial:before', 'dial:now', 'dial:next'].includes(k) && !c.snap.briefingChecked) return { kind: 'similar_dial_card', label: `${loc.label}(세션 결과 브리핑이 아님)` };
      if (team) return { kind: 'similar_team_chat', label: '팀 대화방(세션 결과 브리핑이 아님)' };
      if (aiId === 'market') return { kind: 'ai_chat_instead_of_briefing', label: 'AI 대화(브리핑 보기가 아님)' };
      return null;
  }
}

/** 앱 상태가 만든 잘못된 대상(일부 팀원 공유·수정 전 파일·유진 선택 등). 같은 종류는 한 번만 기록된다. */
export function stateWrongs(goal: GoalId, c: Ctx): Wrong[] {
  const { snap: s } = c;
  const out: Wrong[] = [];
  if (goal === 'status_and_share') {
    const latest = s.savedVersionIds[s.savedVersionIds.length - 1] ?? null;
    for (const x of s.shares) {
      const set = [...new Set(x.recipientIds)].sort().join();
      if (set !== 'taehun,yujin') out.push({ kind: 'wrong_recipients', label: `공유 대상 불일치(${nm(x.recipientIds)})` });
      else if (latest && !s.savedVersionIds.includes(x.fileId)) out.push({ kind: 'unrevised_file_shared', label: `수정 저장본이 아닌 파일 공유(${x.fileId})` });
    }
  }
  if ((goal === 'session_booked_and_entered' || goal === 'support_to_session') && s.participants?.includes('yu')) out.push({ kind: 'wrong_partner', label: '세션 상대로 유진을 선택(자료를 조사한 팀원은 태훈)' });
  return out;
}

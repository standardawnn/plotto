/**
 * 앱 안의 현재 위치(어느 화면·카드·대화에 있는지). 앱 코드는 바꾸지 않고, 같은 출처 iframe 의
 *  - 주소(flow, entry)
 *  - 뒤로가기 기록 상태(history.state.plottoNav: 화면, 다이얼 카드, 메시지 경로, 시트)
 *  - 화면에 보이는 고정 문구·요소(문서 검토/완료/공유 단계처럼 React 내부 상태인 화면)
 * 를 읽기만 한다. 성공 조건 판정과 "유사·잘못된 화면 접근" 판정, 백오피스의 이동 경로에 쓴다.
 */

export type Loc = { flow: string; key: string; label: string };

const DIAL_LABEL: Record<string, string> = {
  dial: '브리핑 다이얼', before: '다이얼 · Before 카드', now: '다이얼 · Now 카드', next: '다이얼 · Next 카드', extra: '다이얼 · Extra 카드',
};
const AI_TITLE: Record<string, string> = {
  market: 'AI 서비스 시장 현황 분석', review: '수정 기획안 검토', target: '공모전 타깃 분석', direction: '서비스 방향 설정',
};
const FLOW_LABEL: Record<string, string> = {
  project: '프로젝트 화면', proposal: '공동세션 제안', booking: '공동세션 예약', session: '공동세션', feedback: '피드백', opinion: '피드백',
  intervention: 'AI 개입', classification: '분류',
};

type Nav = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v : '');

export function readLoc(win: Window | null, doc: Document | null): Loc | null {
  if (!win || !doc) return null;
  let url: URL;
  try { url = new URL(win.location.href); } catch { return null; }
  if (url.pathname.includes('/onboarding/')) return null;
  const flow = url.searchParams.get('flow');
  if (!flow) return null;
  const entry = url.searchParams.get('entry') || '';
  let nav: Nav = {};
  try { nav = ((win.history.state as { plottoNav?: Nav } | null)?.plottoNav) ?? {}; } catch { nav = {}; }

  if (flow !== 'briefing') {
    return { flow, key: `flow:${flow}`, label: FLOW_LABEL[flow] ?? flow };
  }
  const screen = str(nav.screen) || (entry === 'messages' ? 'messages' : entry === 'briefing' ? 'briefing' : 'home');

  if (screen === 'messages') {
    const route = nav.msgRoute as { kind?: string; id?: string } | undefined;
    if (route?.kind === 'ai' && route.id) {
      const id = String(route.id);
      if (nav.aiSheet) return { flow, key: `ai:${id}:proposal`, label: `AI 대화 · ${AI_TITLE[id] ?? id} · 공동세션 제안` };
      return { flow, key: `ai:${id}`, label: `AI 대화 · ${AI_TITLE[id] ?? id}` };
    }
    if (route?.kind && route.id) return { flow, key: `chat:${route.id}`, label: `메시지 · 대화방(${route.id})` };
    return { flow, key: 'messages:list', label: '메시지 목록' };
  }

  if (screen === 'briefing') {
    const text = (() => { try { return doc.body?.innerText ?? ''; } catch { return ''; } })();
    const has = (s: string) => text.includes(s);
    if (nav.docOpen || nav.shareOpen) {
      if (doc.querySelector('.revision-finish')) return { flow, key: 'doc:review', label: '문서 검토(수정 제안)' };
      if (has('기획안 정리가 완료되었어요')) return { flow, key: 'doc:done', label: '문서 정리 완료' };
      if (has('팀원에게 전달해요') || has('공유 추천 팀원')) return { flow, key: 'doc:share', label: '기획안 공유 화면' };
      return { flow, key: 'doc:open', label: '문서 화면' };
    }
    const view = str(nav.dialView) || 'dial';
    return { flow, key: `dial:${view}`, label: DIAL_LABEL[view] ?? `다이얼 · ${view}` };
  }

  // 앱 홈
  if (nav.homeSheet) return { flow, key: `home:sheet:${str(nav.homeSheet)}`, label: `홈 · 업무 시트(${str(nav.homeSheet)})` };
  if (nav.homeTask) return { flow, key: `home:task:${str(nav.homeTask)}`, label: `홈 · 업무 상세(${str(nav.homeTask)})` };
  if (nav.homeFile) return { flow, key: `home:file:${str(nav.homeFile)}`, label: '홈 · 파일 열람' };
  return { flow, key: 'home', label: '앱 홈' };
}

/** 앱 홈의 프로젝트 칩 중 선택된 것(홈이 아니면 null). */
export function homeChip(doc: Document | null): string | null {
  try {
    const el = doc?.querySelector('.home-chip[aria-pressed="true"]');
    return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null;
  } catch { return null; }
}

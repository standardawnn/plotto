/**
 * 앱이 이미 저장하는 상태를 읽기만 한다(같은 출처의 iframe 과 셸은 저장소를 공유한다).
 * 성공 조건은 이 값과 화면 이동으로만 판정한다. 앱 화면 코드나 디자인은 바꾸지 않는다.
 * 읽는 규칙은 src/workStatus.ts 와 같다(부작용 없이 읽도록 따로 구현).
 */
export const REVIEW_KEY = 'plotto-demo:v1:marketing:seoyeon:review:plan-v1:plan-v2';
const LEGACY_REVIEW_KEY = 'plotto-document-revision-v2';
const WORK_KEY = 'plotto-work-status-v1';
const JOURNEY_KEY = 'plotto-journey';
const MESSAGES_KEY = 'plotto-messages-v1';
const PARTICIPANTS_KEY = 'plotto-session-participants-v1';
/** 시나리오의 UT 대상 프로젝트(마케팅 공모전)·참여자(서연)의 앱 저장 키 */
const DEMO_PREFIX = 'plotto-demo:v1:marketing:seoyeon:';

export type Review = { reviewed: boolean[]; applied: boolean[]; completedAt?: string };
export type AppSnapshot = {
  onboarded: boolean;
  projects: string[];
  reviewedCount: number;
  revisionCompleted: boolean;
  sharedWith: string[];
  marketChatTouchedAt: string | null;
  sessionProposed: boolean;
  sessionTime: string | null;
  sessionFinished: boolean;
  briefingChecked: boolean;
  // ---- 판정용 세부 상태 ----
  reviewed: boolean[];
  applied: boolean[];
  completedAt: string | null;
  /** 마케팅 공모전 프로젝트에서 확정한 공유 기록 */
  shares: { id: string; fileId: string; recipientIds: string[]; sharedAt: string }[];
  /** 저장한 기획안 버전 ID(마케팅 기획안) */
  savedVersionIds: string[];
  /** 확정한 공동세션 기록 */
  sessions: { title: string; slotStart: string | null; participantIds: string[] }[];
  /** 공동세션 상대 선택(tae=태훈, yu=유진) */
  participants: string[] | null;
  sessionTopic: string | null;
  /** AI 대화별 마지막 대화 시각 */
  aiTouched: Record<string, string>;
};

const json = <T,>(s: string | null, fallback: T): T => { try { return (JSON.parse(s || 'null') as T) ?? fallback; } catch { return fallback; } };
const ls = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const ss = (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } };

export function readReview(): Review | null {
  let best: Review | null = null;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i) || '';
      if (!k.startsWith('plotto-demo:v1:') || !k.includes(':review:')) continue;
      const v = json<Review | null>(localStorage.getItem(k), null);
      if (!v || !Array.isArray(v.reviewed)) continue;
      if (!best || (v.completedAt || '') > (best.completedAt || '')) best = v;
    }
  } catch { /* unavailable */ }
  return best ?? json<Review | null>(ls(LEGACY_REVIEW_KEY), null);
}

export function snapshot(): AppSnapshot {
  const review = readReview();
  const journey = json<Record<string, unknown>>(ss(JOURNEY_KEY), {});
  const work = json<Record<string, unknown>>(ss(WORK_KEY), {});
  const messages = json<{ ai?: Record<string, { lastAt?: string }> }>(ls(MESSAGES_KEY), {});
  return {
    onboarded: !!ls('plotto-nickname') || !!ls('plotto-projects'),
    projects: json<string[]>(ls('plotto-projects'), []),
    reviewedCount: review?.reviewed.filter(Boolean).length ?? 0,
    revisionCompleted: !!review?.completedAt,
    sharedWith: Array.isArray(journey.sharedWith) ? (journey.sharedWith as string[]) : [],
    marketChatTouchedAt: messages.ai?.market?.lastAt ?? null,
    sessionProposed: !!work.sessionProposed,
    sessionTime: typeof journey.sessionTime === 'string' ? journey.sessionTime : null,
    sessionFinished: !!journey.sessionFinished,
    briefingChecked: !!work.briefingChecked,
    reviewed: review?.reviewed ?? [],
    applied: review?.applied ?? [],
    completedAt: review?.completedAt ?? null,
    shares: demoActivity().shares,
    savedVersionIds: demoVersions().map(v => v.id),
    sessions: demoActivity().sessions,
    participants: (() => { const p = json<{ ids?: string[] } | null>(ss(PARTICIPANTS_KEY), null); return Array.isArray(p?.ids) ? p!.ids! : null; })(),
    sessionTopic: typeof journey.sessionTopic === 'string' ? journey.sessionTopic : null,
    aiTouched: Object.fromEntries(Object.entries(messages.ai ?? {}).filter(([, v]) => v?.lastAt).map(([k, v]) => [k, v.lastAt as string])),
  };
}

function demoActivity() {
  const a = json<{ shares?: unknown[]; sessions?: unknown[] }>(ls(`${DEMO_PREFIX}activity`), {});
  const shares = (Array.isArray(a.shares) ? a.shares : []) as { id: string; fileId: string; recipientIds: string[]; sharedAt: string }[];
  const sessions = (Array.isArray(a.sessions) ? a.sessions : []) as { title?: string; slot?: { startAt?: string } | null; participantIds?: string[] }[];
  return {
    shares: shares.filter(x => x && typeof x.id === 'string').map(x => ({ id: x.id, fileId: x.fileId, recipientIds: Array.isArray(x.recipientIds) ? x.recipientIds : [], sharedAt: x.sharedAt })),
    sessions: sessions.map(x => ({ title: String(x.title ?? ''), slotStart: x.slot?.startAt ?? null, participantIds: Array.isArray(x.participantIds) ? x.participantIds : [] })),
  };
}
function demoVersions() {
  const v = json<{ id?: string }[]>(ls(`${DEMO_PREFIX}doc:marketing-plan`), []);
  return (Array.isArray(v) ? v : []).filter(x => x && typeof x.id === 'string') as { id: string }[];
}

// ---- 시작 상태 복구에 쓰는 쓰기 함수 (앱이 쓰는 형식 그대로) ----
export function clearAppStorage() {
  const keep = (k: string) => k === 'plotto-view' || k === 'plotto-onb-reset' || k === 'plotto-hb';
  for (const store of [localStorage, sessionStorage]) {
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith('plotto') && !keep(k)) keys.push(k); }
      keys.forEach(k => store.removeItem(k));
    } catch { /* unavailable */ }
  }
}
export function writeOnboarded() {
  try {
    if (!localStorage.getItem('plotto-nickname')) localStorage.setItem('plotto-nickname', '서연');
    if (!localStorage.getItem('plotto-projects')) localStorage.setItem('plotto-projects', JSON.stringify(['마케팅 프로젝트', '청년 도움 프로젝트', '자원순환프로젝트', '아동자립캠프']));
  } catch { /* ignore */ }
}
export function writeRevisionCompleted() {
  const now = new Date().toISOString();
  const done = (v: Review | null): Review => {
    const n = Math.max(v?.reviewed.length ?? 0, 3);
    return { reviewed: Array(n).fill(true), applied: Array(n).fill(true), completedAt: v?.completedAt ?? now };
  };
  try {
    const keys = [REVIEW_KEY];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('plotto-demo:v1:') && k.includes(':review:') && !keys.includes(k)) keys.push(k); }
    keys.forEach(k => localStorage.setItem(k, JSON.stringify(done(json<Review | null>(localStorage.getItem(k), null)))));
  } catch { /* ignore */ }
}
function patchJourney(patch: Record<string, unknown>) {
  try { sessionStorage.setItem(JOURNEY_KEY, JSON.stringify({ ...json<Record<string, unknown>>(ss(JOURNEY_KEY), {}), ...patch })); } catch { /* ignore */ }
}
function patchWork(patch: Record<string, unknown>) {
  try { sessionStorage.setItem(WORK_KEY, JSON.stringify({ ...json<Record<string, unknown>>(ss(WORK_KEY), {}), ...patch })); } catch { /* ignore */ }
}
export const writeShared = (names: string[]) => patchJourney({ sharedWith: names });
export const writeSessionProposed = () => patchWork({ sessionProposed: true });
export const writeSessionFinished = () => {
  const j = json<Record<string, unknown>>(ss(JOURNEY_KEY), {});
  patchJourney({ sessionTopic: j.sessionTopic ?? 'AI 서비스 사례와 원문 출처 검토', sessionTime: j.sessionTime ?? '오후 7:00', sessionFinished: true });
};

/** 기획안 검토·수정 제안 적용은 모두 끝났지만 "수정 끝내기"는 누르지 않은 상태(T02 시작 상태). */
export function writeReviewDoneNotCompleted() {
  const done = (v: Review | null): Review => {
    const n = Math.max(v?.reviewed.length ?? 0, 3);
    return { reviewed: Array(n).fill(true), applied: Array(n).fill(true) };
  };
  try {
    const keys = [REVIEW_KEY];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('plotto-demo:v1:') && k.includes(':review:') && !keys.includes(k)) keys.push(k); }
    keys.forEach(k => localStorage.setItem(k, JSON.stringify(done(null))));
  } catch { /* ignore */ }
}
/** 시작 상태를 만들기 위해 앱의 검토·공유·세션 기록을 모두 지운다(온보딩 정보는 유지). */
export function clearWorkState() {
  try {
    const rm: string[] = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i) || ''; if (k.startsWith('plotto-demo:v1:') && (k.includes(':review:') || k.endsWith(':activity') || k.includes(':doc:'))) rm.push(k); }
    rm.forEach(k => localStorage.removeItem(k));
    localStorage.removeItem('plotto-document-revision-v2');
    for (let i = sessionStorage.length - 1; i >= 0; i--) { const k = sessionStorage.key(i) || ''; if (k.startsWith('plotto-ai-proposal-unseen:')) sessionStorage.removeItem(k); }
    for (const k of ['plotto-journey', 'plotto-work-status-v1', 'plotto-session-participants-v1', 'plotto-intervention-progress-v1']) sessionStorage.removeItem(k);
  } catch { /* ignore */ }
}
export function writeSessionProposedChat() { patchWork({ sessionProposed: true }); }

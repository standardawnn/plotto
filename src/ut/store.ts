/**
 * 참여자 쪽 UT 진행 상태. localStorage 에 두어 새로고침·연결이 끊긴 뒤에도 같은 세션으로 이어진다.
 * 앱 화면의 저장 키(plotto*)와 섞이지 않도록 ut.plotto. 접두사를 쓴다(앱의 초기화·시작 상태 복구가 지우지 않는다).
 */
import type { TestMode } from '../../shared/ut/events.js';

export type TaskRun = {
  status: 'pending' | 'active' | 'feedback' | 'submitted' | 'skipped';
  attemptNo: number;
  isRetry: boolean;
  startedAt?: string;
  goalAt?: string;
  preSatisfied?: boolean;
  hints?: number;
  endedAt?: string;
  skipped?: boolean;
  /** 시작 시점의 앱 상태(판정에서 이번 태스크 중의 변화를 구분) */
  base?: unknown;
  /** 이번 시도 중 방문한 위치·앱 신호(판정 근거) */
  locs?: { k: string; at: string }[];
  marks?: { name: string; at: string; props: Record<string, unknown> }[];
  /** 이미 기록한 유사·잘못된 대상 종류(중복 기록 방지) */
  wrongKinds?: string[];
  /** 이미 기록한 부분 조건 */
  partsMet?: string[];
  /** 서술형·난이도 입력 초안(새로고침해도 남도록 저장) */
  draft?: { difficulty: number | null; answer: string; kind?: 'typed' | 'dont_know'; openedAt?: string };
};

export type UtPhase = 'consent' | 'declined' | 'intro' | 'prep' | 'task' | 'feedback' | 'survey' | 'verify' | 'done';

/** 참여자가 고른 동의 항목. 데이터 수집 동의는 필수이고 Session Replay·화면 녹화는 각각 선택이다. */
export type ConsentFlags = { replay: boolean; recording: boolean };

export type UtState = {
  utSessionId: string;
  linkKey: string;
  consentAt?: string;
  consent?: ConsentFlags;
  consentStep?: 'data' | 'replay' | 'recording';
  mode?: TestMode;
  phase: UtPhase;
  taskIndex: number;
  /** 태스크별 현재(마지막) 시도 */
  runs: Record<string, TaskRun>;
  /** 태스크별 지금까지 시작한 시도 수(재시도하면 증가) */
  attempts: Record<string, number>;
  /** 제출한 응답 요약(이전 태스크 다시 보기용, 읽기 전용) */
  answered: Record<string, { difficulty: number | null; answer: string; outcome: 'submitted' | 'skipped' }>;
  seq: number;
  completedAt?: string;
  /** 지금까지 방문한 앱 위치(태스크가 바뀌어도 유지) */
  seen?: string[];
  prepStartedAt?: string;
  prepDone?: boolean;
  /** 서버 저장을 확인해야 하는 중요 이벤트 ID(응답·설문·종료) */
  critical?: string[];
  surveyDraft?: Record<string, string | number>;
  lastActiveAt?: string;
  recordingId?: string;
};

const PARTICIPANT_KEY = 'ut.plotto.participant'; // 'plotto' 로 시작하지 않게: public/host.js 의 1회 초기화가 plotto* 키를 지운다
const STATE_KEY = 'ut.plotto.state.v2';
const LAST_KEY = 'ut.plotto.linkkey.v1';
const OLD_STATE_KEYS = ['ut.plotto.state.v1']; // v1(8개 태스크) 진행 상태는 이어받지 않는다. 이미 서버에 저장된 v1 기록은 그대로 남는다

const memory: Record<string, string> = {};
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return memory[k] ?? null; } };
const set = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { memory[k] = v; } };

export function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function participantId(): string {
  let id = get(PARTICIPANT_KEY);
  if (!id || !/^P-[A-Z0-9]{8}$/.test(id)) {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const r = crypto.getRandomValues(new Uint8Array(8));
    id = 'P-' + [...r].map(x => alphabet[x % alphabet.length]).join('');
    set(PARTICIPANT_KEY, id);
  }
  return id;
}

function linkKeyFromUrl(): string | null {
  const q = new URLSearchParams(location.search);
  return q.get('k') || q.get('ut') || null;
}

export function freshState(linkKey = ''): UtState {
  return { utSessionId: uuid(), linkKey, phase: 'consent', consentStep: 'data', taskIndex: 0, runs: {}, attempts: {}, answered: {}, seq: 0 };
}

export function loadState(): UtState {
  const urlKey = linkKeyFromUrl() ?? resetKey;
  let s: UtState | null = null;
  try { s = JSON.parse(get(STATE_KEY) || 'null'); } catch { s = null; }
  for (const k of OLD_STATE_KEYS) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
  // 새 링크 키로 들어오면(다른 회차) 새 세션으로 시작한다.
  if (!s || !s.utSessionId || (urlKey && s.linkKey && urlKey !== s.linkKey)) s = freshState(urlKey ?? '');
  if (urlKey && !s.linkKey) s.linkKey = urlKey;
  // 이 기기에서 마지막으로 쓴 링크 키를 기억해 둔다. 주소에 키 없이 다시 열어도(새 세션 포함) 응답이 저장되게 한다.
  if (s.linkKey) set(LAST_KEY, s.linkKey);
  else { const last = get(LAST_KEY); if (last) s.linkKey = last; }
  if (urlKey) {
    const q = new URLSearchParams(location.search); q.delete('k'); q.delete('ut');
    history.replaceState(history.state, '', `${location.pathname}${q.size ? '?' + q : ''}${location.hash}`);
  }
  saveState(s);
  return s;
}

/** 읽기만 한다(상태·주소를 바꾸지 않음): 주소의 링크 키, 없으면 저장된 세션의 링크 키. 진단 패널이 서버에 허용 여부를 물을 때 쓴다. */
export function peekLinkKey(): string {
  const url = linkKeyFromUrl(); if (url) return url;
  try { return (JSON.parse(get(STATE_KEY) || 'null') as UtState | null)?.linkKey || ''; } catch { return ''; }
}

export function saveState(s: UtState) { set(STATE_KEY, JSON.stringify(s)); }

let resetKey: string | null = null;
/** 운영자용: 같은 기기에서 새 참여자로 다시 시작(?ut-reset=1). */
export function consumeResetParam(): boolean {
  const q = new URLSearchParams(location.search);
  if (!q.has('ut-reset')) return false;
  try {
    // 주소에 링크 키가 없으면 지우기 전 세션의 링크 키를 이어 쓴다(키가 사라지면 응답이 저장되지 않는다).
    if (!linkKeyFromUrl()) resetKey = (JSON.parse(localStorage.getItem(STATE_KEY) || 'null') as UtState | null)?.linkKey || null;
    localStorage.removeItem(STATE_KEY); localStorage.removeItem(PARTICIPANT_KEY); localStorage.removeItem('ut.plotto.outbox.v1');
  } catch { /* ignore */ }
  q.delete('ut-reset');
  history.replaceState(history.state, '', `${location.pathname}${q.size ? '?' + q : ''}${location.hash}`);
  return true;
}

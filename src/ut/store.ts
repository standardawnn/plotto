/**
 * 참여자 쪽 UT 진행 상태. localStorage 에 두어 새로고침·연결이 끊긴 뒤에도 같은 세션으로 이어진다.
 * 앱 화면의 저장 키(plotto*)와 섞이지 않도록 ut.plotto. 접두사를 쓴다(앱의 초기화·시작 상태 복구가 지우지 않는다).
 */
import type { TestMode } from '../../shared/ut/events.js';

export type TaskRun = {
  status: 'pending' | 'active' | 'feedback' | 'submitted' | 'skipped';
  startedAt?: string;
  goalAt?: string;
  preSatisfied?: boolean;
  hints?: number;
  endedAt?: string;
  skipped?: boolean;
  /** 시작 시점의 앱 상태(판정에서 이번 태스크 중의 변화를 구분) */
  base?: unknown;
  /** 이번 태스크 중 방문한 위치·앱 신호(판정 근거) */
  locs?: { k: string; at: string }[];
  marks?: { name: string; at: string; props: Record<string, unknown> }[];
  /** 이미 기록한 유사·잘못된 대상 종류(중복 기록 방지) */
  wrongKinds?: string[];
};

export type UtPhase = 'consent' | 'declined' | 'intro' | 'task' | 'feedback' | 'survey' | 'done';

export type UtState = {
  utSessionId: string;
  linkKey: string;
  consentAt?: string;
  mode?: TestMode;
  phase: UtPhase;
  taskIndex: number;
  runs: Record<string, TaskRun>;
  seq: number;
  completedAt?: string;
  /** 지금까지 방문한 앱 위치(태스크가 바뀌어도 유지) */
  seen?: string[];
};

const PARTICIPANT_KEY = 'ut.plotto.participant'; // 'plotto' 로 시작하지 않게: public/host.js 의 1회 초기화가 plotto* 키를 지운다
const STATE_KEY = 'ut.plotto.state.v1';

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
  return { utSessionId: uuid(), linkKey, phase: 'consent', taskIndex: 0, runs: {}, seq: 0 };
}

export function loadState(): UtState {
  const urlKey = linkKeyFromUrl();
  let s: UtState | null = null;
  try { s = JSON.parse(get(STATE_KEY) || 'null'); } catch { s = null; }
  // 새 링크 키로 들어오면(다른 회차) 새 세션으로 시작한다.
  if (!s || !s.utSessionId || (urlKey && s.linkKey && urlKey !== s.linkKey)) s = freshState(urlKey ?? '');
  if (urlKey && !s.linkKey) s.linkKey = urlKey;
  if (urlKey) {
    const q = new URLSearchParams(location.search); q.delete('k'); q.delete('ut');
    history.replaceState(history.state, '', `${location.pathname}${q.size ? '?' + q : ''}${location.hash}`);
  }
  saveState(s);
  return s;
}

export function saveState(s: UtState) { set(STATE_KEY, JSON.stringify(s)); }

/** 운영자용: 같은 기기에서 새 참여자로 다시 시작(?ut-reset=1). */
export function consumeResetParam(): boolean {
  const q = new URLSearchParams(location.search);
  if (!q.has('ut-reset')) return false;
  try {
    localStorage.removeItem(STATE_KEY); localStorage.removeItem(PARTICIPANT_KEY);
  } catch { /* ignore */ }
  q.delete('ut-reset');
  history.replaceState(history.state, '', `${location.pathname}${q.size ? '?' + q : ''}${location.hash}`);
  return true;
}

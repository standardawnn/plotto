/**
 * UT 이벤트 전송. 하나의 이벤트를 만들고(같은 event_id), PostHog 와 UT 저장소(서버 API)로 각각 보낸다.
 *
 * - 동의 이전에는 아무것도 만들지 않는다(consentAt 이 없으면 emit 이 무시된다).
 * - 저장소 전송은 localStorage 대기열(outbox)을 거친다. 실패하면 지수 백오프로 다시 보내고, 서버는 event_id 로 중복을 무시한다.
 *   전송 실패는 태스크 진행을 막지 않는다.
 * - PostHog 는 SDK 자체 대기열·재시도를 쓴다. PostHog 쪽 event_id 는 ut_event_id 속성이다.
 */
import posthog from 'posthog-js';
import { STORE_ONLY_EVENTS, type UtEvent, type UtEventName } from '../../shared/ut/events.js';
import { TASK_SET_VERSION, taskById } from '../../shared/ut/tasks.js';
import { BUILD_VERSION, POSTHOG_HOST, POSTHOG_KEY, UT_API } from './env';
import { participantId, saveState, uuid, type UtState } from './store';

const OUTBOX_KEY = 'ut.plotto.outbox.v1';
const MAX_OUTBOX = 2000;
const device: 'mobile' | 'desktop' = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ? 'mobile' : 'desktop';

let state: UtState | null = null;
let screen: string | null = null;
let posthogReady = false;
let flushing = false;
let backoff = 0;
let timer: number | undefined;
let lastError = '';
const listeners = new Set<() => void>();

export type SyncStatus = { pending: number; lastError: string; posthog: boolean; lastSentAt: string | null };
let lastSentAt: string | null = null;

export function bindState(s: UtState) { state = s; }
export function setScreen(name: string | null) { screen = name; }
export function getScreen() { return screen; }
export function onSync(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }
export function syncStatus(): SyncStatus { return { pending: readOutbox().length, lastError, posthog: posthogReady, lastSentAt }; }
const notify = () => listeners.forEach(fn => fn());

function readOutbox(): UtEvent[] {
  try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; }
}
function writeOutbox(list: UtEvent[]) {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list.slice(-MAX_OUTBOX))); } catch { /* storage full: newest events kept in memory only */ }
}

/** 동의 뒤에만 호출한다. 기존 Wizard 설정(VITE_POSTHOG_KEY/HOST)을 재사용하고, 이 페이지(셸)에서 한 번만 초기화한다. */
export function initPosthog(s: UtState) {
  if (posthogReady || !POSTHOG_KEY || !s.consentAt) return;
  posthog.init(POSTHOG_KEY, {
    api_host: POSTHOG_HOST,
    person_profiles: 'identified_only',
    capture_pageview: false,          // 앱 화면 이동은 ut_screen_viewed 로 기록
    capture_pageleave: false,
    autocapture: false,               // 앱 클릭은 ut_click 으로 한 번만 기록(중복 방지)
    disable_session_recording: false,
    session_recording: { maskAllInputs: true, maskTextSelector: '[data-ut-mask]' },
    persistence: 'localStorage',
    capture_exceptions: { capture_unhandled_errors: true, capture_unhandled_rejections: true, capture_console_errors: false },
    loaded: ph => {
      // 일반 서비스 데이터와 구분: 모든 이벤트에 UT 표식을 붙인다.
      ph.register({ environment: 'ut', ut_participant_id: participantId(), ut_session_id: s.utSessionId, task_set_version: TASK_SET_VERSION, build_version: BUILD_VERSION });
      ph.identify(participantId(), { ut_participant: true });
    },
  });
  posthogReady = true;
  notify();
}

export function emit(event: UtEventName, props: Record<string, unknown> = {}, taskId: string | null = null): UtEvent | null {
  const s = state;
  if (!s || !s.consentAt) return null;
  s.seq += 1;
  saveState(s);
  const task = taskById(taskId);
  const e: UtEvent = {
    event,
    event_id: uuid(),
    participant_id: participantId(),
    ut_session_id: s.utSessionId,
    test_mode: s.mode ?? null,
    task_set_version: TASK_SET_VERSION,
    task_id: task?.id ?? null,
    task_version: task?.version ?? null,
    build_version: BUILD_VERSION,
    occurred_at: new Date().toISOString(),
    seq: s.seq,
    screen,
    device,
    posthog_session_id: posthogReady ? (posthog.get_session_id?.() ?? null) : null,
    posthog_distinct_id: posthogReady ? (posthog.get_distinct_id?.() ?? null) : null,
    props,
  };
  if (posthogReady && !STORE_ONLY_EVENTS.includes(event)) {
    try {
      posthog.capture(event, {
        ...props,
        ut_event_id: e.event_id, participant_id: e.participant_id, ut_session_id: e.ut_session_id,
        task_id: e.task_id, task_version: e.task_version, task_set_version: e.task_set_version,
        test_mode: e.test_mode, build_version: e.build_version, screen: e.screen, device, seq: e.seq,
      }, { timestamp: new Date(e.occurred_at) });
    } catch { /* PostHog 실패가 진행을 막지 않게 */ }
  }
  const box = readOutbox(); box.push(e); writeOutbox(box);
  schedule(0);
  notify();
  return e;
}

function schedule(ms: number) {
  if (timer !== undefined) return;
  timer = window.setTimeout(() => { timer = undefined; void flush(); }, ms);
}

export async function flush(): Promise<void> {
  if (flushing || !state) return;
  const box = readOutbox();
  if (!box.length) return;
  flushing = true;
  const batch = box.slice(0, 50);
  try {
    const res = await fetch(UT_API, {
      method: 'POST', keepalive: true,
      headers: { 'content-type': 'application/json', 'x-ut-key': state.linkKey || '' },
      body: JSON.stringify({ events: batch }),
    });
    if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429)) {
      // 4xx(형식·키 오류)는 다시 보내도 같은 결과라 대기열에서 뺀다.
      const sent = new Set(batch.map(x => x.event_id));
      writeOutbox(readOutbox().filter(x => !sent.has(x.event_id)));
      lastError = res.ok ? '' : `저장소 거부 ${res.status}`;
      if (res.ok) lastSentAt = new Date().toISOString();
      backoff = 0;
    } else throw new Error(`HTTP ${res.status}`);
  } catch (err) {
    lastError = err instanceof Error ? err.message : 'network';
    backoff = Math.min(backoff ? backoff * 2 : 1000, 30_000);
  } finally {
    flushing = false;
    notify();
  }
  if (readOutbox().length) schedule(backoff || 200);
}

/** 페이지를 떠날 때 남은 이벤트를 sendBeacon 으로 보낸다(최선 노력). 서버는 중복을 무시하므로 다음 접속 때 다시 보내도 된다. */
export function flushOnExit() {
  if (!state) return;
  const box = readOutbox();
  if (!box.length || !navigator.sendBeacon) return;
  const url = `${UT_API}?k=${encodeURIComponent(state.linkKey || '')}`;
  navigator.sendBeacon(url, new Blob([JSON.stringify({ events: box.slice(0, 50) })], { type: 'application/json' }));
}

window.addEventListener('online', () => { backoff = 0; void flush(); });
window.setInterval(() => { if (readOutbox().length) void flush(); }, 15_000);

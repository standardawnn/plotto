/**
 * 원격 UT 진행 화면(셸 위에 겹치는 안내 패널). 기존 UT 퀘스트 패널(ut-quest/ut-card)의 모양을 그대로 쓴다.
 * 앱 화면(iframe)의 디자인·인터랙션은 바꾸지 않고, 클릭·화면 이동·저장 상태만 읽는다.
 *
 * 흐름: 데이터 수집 동의 → Session Replay 동의 → (지원 시) 화면 녹화 동의 → 안내 → 준비 단계(테스트 로그인·프로젝트 진입, 지표 제외)
 *       → T01~T05(현재 세트 ut-2026-12-v3) → 사후 설문 → 서버 저장 확인 → 종료
 * 참여자 화면에는 정답·성공 조건·판정 결과가 없다(번들에도 서술형 정답 키워드가 없다).
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DIFFICULTY_LABELS, DIFFICULTY_QUESTION, DONT_KNOW_ANSWER, CONSENT_VERSION, NA_LABEL, NA_VALUE, RECORDING_RETENTION_DAYS_DEFAULT, SCENARIO_INTRO, SURVEY, SURVEY_VERSION, UT_TASKS, type UtTask } from '../../shared/ut/tasks.js';
import { maskPersonalInfo } from '../../shared/ut/events.js';
import { snapshot, type AppSnapshot } from './appState';
import { HOME_URL, ONBOARDING_URL, applyStartState } from './startState';
import { evaluate, similarVisit, stateWrongs, type Ctx } from './criteria';
import { homeChip, readLoc, type Loc } from './location';
import { bindState, emit, flush, flushOnExit, getScreen, initPosthog, lastSyncError, onSync, pendingCount, setScreen, stopReplay, syncStatus, verifySaved } from './tracker';
import { consumeResetParam, loadState, saveState, uuid, type TaskRun, type UtState } from './store';
import { onRec, recInfo, recordingSupported, resumeUploads, startRecording, stopRecording } from './recorder';
import { POSTHOG_KEY } from './env';
import './ut.css';

consumeResetParam();
const linkMode = (() => { const m = new URLSearchParams(location.search).get('mode'); return m === 'free' ? 'free' : m === 'task' ? 'task' : null; })();
const initial = loadState();
bindState(initial);
if (initial.consentAt && initial.phase !== 'consent' && initial.phase !== 'declined') initPosthog(initial);

// ---- 재접속: 탭을 닫았다 다시 열면 sessionStorage(앱 진행 상태)가 비므로 백업에서 복원한다(새로고침만 한 경우는 그대로) ----
const BACKUP_KEYS = ['plotto-journey', 'plotto-work-status-v1', 'plotto-session-participants-v1'] as const;
const BACKUP_LS = 'ut.plotto.appbackup.v1';
function readBackup(): Record<string, string> { try { return JSON.parse(localStorage.getItem(BACKUP_LS) || '{}'); } catch { return {}; } }
function saveBackup() {
  try {
    const b: Record<string, string> = {};
    for (const k of BACKUP_KEYS) { const v = sessionStorage.getItem(k); if (v) b[k] = v; }
    const next = JSON.stringify(b);
    if (next !== (localStorage.getItem(BACKUP_LS) || '{}')) localStorage.setItem(BACKUP_LS, next);
  } catch { /* ignore */ }
}
const restored: string[] = [];
if (initial.consentAt && ['prep', 'task', 'feedback'].includes(initial.phase)) {
  const b = readBackup();
  for (const k of BACKUP_KEYS) { try { if (b[k] && !sessionStorage.getItem(k)) { sessionStorage.setItem(k, b[k]); restored.push(k); } } catch { /* ignore */ } }
}

type Draft = { difficulty: number | null; answer: string; kind?: 'typed' | 'dont_know'; openedAt?: string };
const MARKETING = '마케팅 프로젝트';
const MAX_ATTEMPTS = 3;
const PREP_STEPS = [
  "로그인 화면에서 '테스트용 로그인'을 눌러 주세요.",
  '이름은 그대로 두거나 바꾸고 다음으로 넘어가 주세요.',
  "프로젝트 출처는 '예시 프로젝트'를 선택해 주세요.",
  "프로젝트 목록에서 '마케팅 프로젝트'가 선택된 것을 확인하고 홈 화면까지 이동해 주세요.",
];

function clickLabel(el: Element): string {
  const h = el as HTMLElement;
  if (h.closest('input,textarea,select,[contenteditable="true"]')) return `입력란(${h.tagName.toLowerCase()})`;
  const own = h.getAttribute('aria-label') || h.getAttribute('title') || (h as HTMLImageElement).alt || '';
  const text = (own || h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
  return (text || h.tagName.toLowerCase()).slice(0, 40);
}
function deviceInfo() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : /Firefox\//.test(ua) ? 'Firefox' : 'other';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : 'other';
  return { browser, os, viewport: `${innerWidth}x${innerHeight}` };
}

export function UtHost({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) {
  const [ut, setUt] = useState<UtState>(initial);
  const utRef = useRef(ut);
  const [open, setOpen] = useState(true);
  // 패널을 접으면 참여자가 다시 열 수 있다는 걸 놓치기 쉬워서(UT 관찰), 접은 직후 몇 초간 탭 옆에 안내를 띄우고 탭을 강조한다(처음 3번만).
  const [nudge, setNudge] = useState(false);
  const nudgeCount = useRef(0);
  useEffect(() => {
    if (open) { setNudge(false); return; }
    if (nudgeCount.current >= 3) return;
    nudgeCount.current += 1; setNudge(true);
    const id = window.setTimeout(() => setNudge(false), 5000);
    return () => clearTimeout(id);
  }, [open]);
  const [draft, setDraftState] = useState<Draft>({ difficulty: null, answer: '' });
  const [survey, setSurveyState] = useState<Record<string, string | number>>(initial.surveyDraft ?? {});
  const [hintOpen, setHintOpen] = useState(false);
  const [hintNote, setHintNote] = useState('');
  const [notice, setNotice] = useState('');
  const [errorOpen, setErrorOpen] = useState(false);
  const [errorNote, setErrorNote] = useState('');
  const [errorBlocking, setErrorBlocking] = useState(false);
  const [prevOpen, setPrevOpen] = useState(false);
  /** 서술형 문항 단계에서 방금 한 태스크 내용을 다시 펼쳐 보기(읽기 전용, 태스크 상태·시간은 바꾸지 않음) */
  const [taskView, setTaskView] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  // ---- 모바일 오버레이 배치: 접은 태스크 알림은 오른쪽 가장자리 탭으로 두고(앱 터치 영역 확보), 키보드가 올라오면 보이는 영역 안에서만 배치한다 ----
  const tabRef = useRef<HTMLButtonElement | null>(null);
  const drag = useRef<{ y: number; top: number; moved: boolean } | null>(null);
  const tapAt = useRef(0); // 탭(포인터)으로 이미 열고 닫았으면 뒤따르는 click은 무시한다
  useEffect(() => {
    const root = document.documentElement;
    const vv = window.visualViewport;
    const apply = () => {
      root.style.setProperty('--ut-vh', `${Math.round(vv?.height ?? innerHeight)}px`);
      root.style.setProperty('--ut-vtop', `${Math.round(vv?.offsetTop ?? 0)}px`);
      root.style.setProperty('--ut-kb', `${vv ? Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)) : 0}px`);
    };
    apply();
    vv?.addEventListener('resize', apply); vv?.addEventListener('scroll', apply); addEventListener('resize', apply);
    try { const y = Number(localStorage.getItem('ut_tab_y')); if (y > 0) root.style.setProperty('--ut-tab-y', `${y}px`); } catch { /* 저장소를 못 써도 기본 위치 */ }
    return () => { vv?.removeEventListener('resize', apply); vv?.removeEventListener('scroll', apply); removeEventListener('resize', apply); };
  }, []);
  const tabDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    drag.current = { y: e.clientY, top: r.top - (window.visualViewport?.offsetTop ?? 0), moved: false };
  };
  const tabMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current; if (!d) return;
    if (!d.moved && Math.abs(e.clientY - d.y) < 12) return;
    if (!d.moved) { d.moved = true; e.currentTarget.setPointerCapture?.(e.pointerId); }
    const vh = window.visualViewport?.height ?? innerHeight;
    const y = Math.max(8, Math.min(vh - 110, d.top + e.clientY - d.y));
    document.documentElement.style.setProperty('--ut-tab-y', `${Math.round(y)}px`);
  };
  // 탭 판정은 pointerup에서 직접 한다. 폭이 좁은 가장자리 탭은 손가락이 조금만 옆으로 밀려도 브라우저(iOS)가 click을 취소해서
  // '눌러도 안 열리는' 경우가 있었다. 드래그(세로 12px 이상)가 아니면 여기서 바로 열고 닫는다.
  const tabUp = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current; drag.current = null;
    if (d && !d.moved && e.type === 'pointerup' && e.pointerType !== 'mouse') { tapAt.current = Date.now(); togglePanel(); }
    if (d?.moved) { try { localStorage.setItem('ut_tab_y', String(parseInt(getComputedStyle(document.documentElement).getPropertyValue('--ut-tab-y')) || 0)); } catch { /* ignore */ } }
  };
  const [prepReady, setPrepReady] = useState(!!initial.prepDone);
  const [verify, setVerify] = useState<{ status: 'idle' | 'checking' | 'ok' | 'fail'; found: number; total: number; error?: string }>({ status: 'idle', found: 0, total: 0 });
  const [online, setOnline] = useState(navigator.onLine);
  const [, setTick] = useState(0);

  const update = useCallback((fn: (s: UtState) => UtState) => {
    const next = fn({ ...utRef.current, runs: { ...utRef.current.runs }, attempts: { ...utRef.current.attempts }, answered: { ...utRef.current.answered } });
    next.lastActiveAt = new Date().toISOString();
    utRef.current = next; bindState(next); saveState(next); setUt(next);
  }, []);
  useEffect(() => onSync(() => setTick(n => n + 1)), []);
  useEffect(() => onRec(() => setTick(n => n + 1)), []);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);

  const active = () => { const s = utRef.current; return !!s.consentAt && s.phase !== 'consent' && s.phase !== 'declined'; };
  const task: UtTask | null = ut.mode === 'task' && (ut.phase === 'task' || ut.phase === 'feedback') ? UT_TASKS[ut.taskIndex] ?? null : null;
  const run: TaskRun | undefined = task ? ut.runs[task.id] : undefined;
  const currentTaskId = () => { const s = utRef.current; return s.mode === 'task' && (s.phase === 'task' || s.phase === 'feedback') ? UT_TASKS[s.taskIndex]?.id ?? null : null; };
  /** 앱 iframe 을 다시 연다(셸·UT 패널·녹화·세션은 그대로). 깜빡임을 줄이려고 잠깐 흐리게 했다가 로드되면 복귀한다. */
  const navigate = useCallback((src: string) => {
    const f = frame.current; if (!f) return;
    f.style.transition = 'opacity .18s'; f.style.opacity = '0.0';
    const show = () => { f.style.opacity = '1'; };
    f.addEventListener('load', show, { once: true }); window.setTimeout(show, 3500);
    // 같은 주소로 src 만 다시 쓰면 앱이 이전 화면 기록(history.state)을 그대로 복원해 직전 화면(예: 문서 검토)으로 돌아간다.
    // replace 로 이동하면 기록이 새로 시작되어 시작 상태의 홈에서 열린다.
    try { const w = f.contentWindow; if (w) { const u = new URL(src, location.href); u.searchParams.set('ut_fresh', String(Date.now())); w.location.replace(u.href); } else f.src = src; } catch { f.src = src; }
  }, [frame]);
  /** 앱(mobile.html)이 이미 열려 있는지 */
  const appOpen = () => { try { return !!frame.current?.contentWindow?.location.pathname.includes('mobile.html'); } catch { return false; } };

  const setDraft = (d: Draft) => {
    setDraftState(d);
    const t = currentTaskId();
    if (t) update(s => ({ ...s, runs: { ...s.runs, [t]: { ...s.runs[t], draft: d } } }));
  };
  const setSurvey = (v: Record<string, string | number>) => { setSurveyState(v); update(s => ({ ...s, surveyDraft: v })); };

  // ---- Agentic AI 단계 신호(세션에서 한 번씩) ----
  const stage = useCallback((name: string, simulated: boolean, extra: Record<string, unknown> = {}) => {
    const sent = (utRef.current as UtState & { stages?: string[] }).stages ?? [];
    if (sent.includes(name)) return;
    update(s => ({ ...s, ...({ stages: [...sent, name] } as object) }));
    emit('ut_ai_stage', { stage: name, simulated, ...extra }, currentTaskId());
  }, [update]);

  // ---- 부분 조건·목표 도달 기록 (한 번만) ----
  const recordPart = useCallback((t: UtTask, part: string, pre: boolean) => {
    const r = utRef.current.runs[t.id];
    if (!r || r.status !== 'active' || (r.partsMet ?? []).includes(part)) return;
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], partsMet: [...(s.runs[t.id].partsMet ?? []), part] } } }));
    emit('ut_task_part', { part, goal: t.goal, pre_satisfied: pre }, t.id);
    const map: Record<string, [string, boolean]> = { support_discovered: ['proposal_opened', false], support_viewed: ['proposal_viewed', false], schedule_set: ['schedule_set', false], session_entered: ['session_entered', false], result_checked: ['result_checked', false] };
    if (map[part] && !pre) stage(map[part][0], map[part][1]);
  }, [stage, update]);
  const reachGoal = useCallback((t: UtTask, detail: Record<string, unknown>, pre = false) => {
    const r = utRef.current.runs[t.id];
    if (!r || r.goalAt || !(r.status === 'active' || r.status === 'feedback')) return;
    const at = new Date().toISOString();
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], goalAt: at, preSatisfied: pre } } }));
    emit('ut_task_goal_reached', { goal: t.goal, pre_satisfied: pre, elapsed_ms: r.startedAt ? Date.parse(at) - Date.parse(r.startedAt) : null, detail }, t.id);
  }, [update]);

  // ---- 판정용 문맥: 앱 상태 + 이번 시도 중의 위치·신호 ----
  const locRef = useRef<Loc | null>(null);
  const badTicks = useRef(0);
  const recoverUntil = useRef(0);
  const buildCtx = (r: TaskRun, loc: Loc | null, chip: string | null): Ctx => ({
    snap: snapshot(), base: (r.base as AppSnapshot) ?? snapshot(),
    log: { startedAt: r.startedAt ?? new Date(0).toISOString(), locs: r.locs ?? [], marks: r.marks ?? [] },
    chip, loc, seen: utRef.current.seen ?? [], now: Date.now(),
  });
  const frameParts = () => {
    let win: Window | null = null, doc: Document | null = null;
    try { win = frame.current?.contentWindow ?? null; doc = frame.current?.contentDocument ?? null; } catch { /* cross-origin */ }
    return { win, doc };
  };
  const evalNow = (t: UtTask, r: TaskRun, loc: Loc | null, doc: Document | null) => evaluate(t.goal, buildCtx(r, loc, loc ? homeChip(doc) : null));
  const recordWrong = useCallback((t: UtTask, kind: string, label: string, location: string | null) => {
    const r = utRef.current.runs[t.id];
    if (!r || r.status !== 'active' || (r.wrongKinds ?? []).includes(kind)) return;
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], wrongKinds: [...(s.runs[t.id].wrongKinds ?? []), kind] } } }));
    emit('ut_wrong_target', { kind, label, location }, t.id);
  }, [update]);
  const addMark = useCallback((name: string, props: Record<string, unknown>) => {
    const t = currentTaskId() ? UT_TASKS.find(x => x.id === currentTaskId()) : null;
    if (!t || utRef.current.runs[t.id]?.status !== 'active') return;
    const at = new Date().toISOString();
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], marks: [...(s.runs[t.id].marks ?? []).slice(-99), { name, at, props }] } } }));
  }, [update]);

  // ---- 태스크(시도) 시작: 시작 상태 확인·복구 → ut_task_started ----
  const startTask = useCallback((index: number, retry = false) => {
    const t = UT_TASKS[index];
    if (!t) return;
    const attemptNo = (utRef.current.attempts[t.id] ?? 0) + 1;
    const inApp = appOpen();
    const { win: w0, doc: d0 } = frameParts();
    const startLoc = inApp ? readLoc(w0, d0) : null;
    const startScreen = (() => { try { return frame.current?.contentWindow?.location.search ?? ''; } catch { return ''; } })();
    // 앞 태스크에서 이어서 시작하는지(안내 문항만 바뀌고 앱은 그대로) / 다시 시도 / 시나리오 전환(홈에서 시작)
    const res = applyStartState(t.startState, { inApp, retry, atHome: startLoc?.key === 'home' });
    const at = new Date().toISOString();
    const base = snapshot();
    const fresh: TaskRun = { status: 'active', attemptNo, isRetry: retry, startedAt: at, hints: 0, base, locs: [], marks: [], wrongKinds: [], partsMet: [] };
    update(s => ({ ...s, phase: 'task', taskIndex: index, attempts: { ...s.attempts, [t.id]: attemptNo }, runs: { ...s.runs, [t.id]: fresh } }));
    emit('ut_task_started', {
      order: t.order, start_state: t.startState, required: t.required, is_retry: retry, attempt_no: attemptNo, app_reopened: !!res.navigate, start_screen: startScreen.slice(0, 60),
      // 화면 유지 여부: continue(이어서, 앱 그대로) / scenario(세션 종료 후 홈에서 재시작) / strict(첫 시작) / retry. carried_loc 는 이어받은 앱 화면
      start_mode: res.mode, carried_loc: res.navigate ? null : startLoc?.key ?? null, simulated: res.simulated, kept: res.kept,
    }, t.id);
    if (res.forced || res.changes.length || retry) emit('ut_state_reset', { start_state: t.startState, forced: res.forced, changes: res.changes, simulated: res.simulated, navigated: !!res.navigate, reason: retry ? 'retry' : res.mode === 'scenario' ? 'scenario_transition' : 'task_start', start_mode: res.mode }, t.id);
    if (res.navigate) { locRef.current = null; navigate(res.navigate); }
    else if (startLoc) {
      // 이어받은 화면은 이번 태스크에서 "방문"한 것으로 세지 않는다(예: 앞 태스크에서 열어 둔 AI 제안 시트가 떠 있었다는 이유로 발견으로 판정하지 않는다).
      // 경로 기록에는 시작 위치로만 남긴다.
      locRef.current = startLoc;
      emit('ut_location', { key: startLoc.key, label: startLoc.label, flow: startLoc.flow, carried: true }, t.id);
    } else locRef.current = null;
    setDraftState({ difficulty: null, answer: '' }); setHintOpen(false); setHintNote('');
    setNotice(res.mode === 'scenario' && res.navigate ? '공동세션을 마친 상황으로 이어서 시작해요. 앱이 홈 화면으로 새로 열려요.' : res.forced ? '이 태스크를 시작할 수 있도록 앱 상태를 맞췄어요. 화면이 잠시 새로 열려요.' : '');
    setOpen(true); setPrevOpen(false); setTaskView(false);
    if (t.id === 'T04') stage('condition', true, { note: '시나리오상 조건(앱의 자동 감지가 아님)' });
    // 시작 시 이미 충족된 부분 조건이 있으면 그 사실을 따로 남긴다(시작 상태 복구가 정확하면 없어야 한다)
    setTimeout(() => {
      const r = utRef.current.runs[t.id];
      if (!r || r.attemptNo !== attemptNo) return;
      const ev = evalNow(t, r, null, null);
      for (const [p, met] of Object.entries(ev.parts)) if (met) recordPart(t, p, true);
      if (ev.met) reachGoal(t, { ...ev.detail, facts: ev.facts }, true);
    }, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, reachGoal, recordPart, stage, update]);

  // ---- 앱 안 위치 추적(0.5초) + 성공 조건·잘못된 대상 감시 ----
  useEffect(() => {
    let lastBackup = 0;
    const id = window.setInterval(() => {
      if (!active()) return;
      const { win, doc } = frameParts();
      const loc = readLoc(win, doc);
      const prev = locRef.current;
      const s0 = utRef.current;
      // 잘못된 경로 복구: 태스크 중 앱 화면이 온보딩·빈 화면·다른 주소에 4초 넘게 머물면(탭 재접속, 로그아웃, 오류 화면 등) 홈으로 돌려보내고
      // 정상 행동과 구분되게 기록한다. 앱 안의 화면(mobile.html)은 어디에 있든 건드리지 않는다.
      if (s0.mode === 'task' && (s0.phase === 'task' || s0.phase === 'feedback') && Date.now() > recoverUntil.current) {
        let p = '';
        try { p = win?.location.pathname ?? ''; } catch { p = '(다른 출처)'; }
        if (!p.includes('mobile.html') && snapshot().onboarded) {
          badTicks.current += 1;
          if (badTicks.current >= 8) {
            badTicks.current = 0; recoverUntil.current = Date.now() + 10_000;
            emit('ut_state_reset', { forced: false, reason: 'route_recovery', changes: [`앱 화면이 ${(p || '빈 화면').slice(0, 60)} 에 머물러 홈으로 복귀`], navigated: true }, currentTaskId());
            navigate(HOME_URL);
          }
        } else badTicks.current = 0;
      }
      const t = s0.mode === 'task' && s0.phase === 'task' ? UT_TASKS[s0.taskIndex] : null;
      if (Date.now() - lastBackup > 2000) { lastBackup = Date.now(); if (['prep', 'task', 'feedback'].includes(s0.phase)) saveBackup(); }
      // 준비 단계: 마케팅 프로젝트로 앱 홈까지 들어왔는지 자동으로 감지
      if (s0.phase === 'prep' && !s0.prepDone && loc?.key === 'home') {
        const snap = snapshot(), chip = homeChip(doc);
        if (snap.projects.includes(MARKETING) && (chip === null || chip.startsWith('마케팅'))) {
          update(s => ({ ...s, prepDone: true })); setPrepReady(true);
          emit('ut_prep_completed', { forced: false });
          setOpen(true);   // 홈에 들어오면 접어 둔 패널을 펼쳐 태스크 1 안내를 바로 보여 준다
        }
      }
      if (snapshot().sessionProposed) stage('proposal_generated', true, { note: '미리 정한 응답이 제안 단계에 도달(실제 AI 추론 아님)' });
      if (loc && loc.key !== prev?.key) {
        locRef.current = loc;
        const at = new Date().toISOString();
        emit('ut_location', { key: loc.key, label: loc.label, flow: loc.flow }, currentTaskId());
        update(s => {
          const seen = s.seen ?? [];
          const runs = { ...s.runs };
          if (t && runs[t.id]?.status === 'active') runs[t.id] = { ...runs[t.id], locs: [...(runs[t.id].locs ?? []).slice(-199), { k: loc.key, at }] };
          return { ...s, runs, seen: seen.includes(loc.key) ? seen : [...seen, loc.key].slice(-80) };
        });
      } else if (!loc) locRef.current = null;
      const r = t ? utRef.current.runs[t.id] : undefined;
      if (!t || !r || r.status !== 'active') return;
      const ctx = buildCtx(r, loc ?? locRef.current, loc ? homeChip(doc) : null);
      if (loc) { const w = similarVisit(t.goal, loc, ctx); if (w) recordWrong(t, w.kind, w.label, loc.key); }
      for (const w of stateWrongs(t.goal, ctx)) recordWrong(t, w.kind, w.label, loc?.key ?? null);
      const ev = evaluate(t.goal, ctx);
      for (const [p, met] of Object.entries(ev.parts)) if (met) recordPart(t, p, false);
      if (!r.goalAt && ev.met) reachGoal(t, { ...ev.detail, facts: ev.facts });
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, reachGoal, recordPart, recordWrong, stage, update]);

  // ---- 앱 화면 신호: 화면 이동, 앱 이벤트 ----
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (!active() || e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      const d = e.data;
      if (d?.type === 'plotto:route' && typeof d.flow === 'string') {
        if (getScreen() !== d.flow) { setScreen(d.flow); emit('ut_screen_viewed', { screen: d.flow, entry: d.entry || '' }, currentTaskId()); }
      } else if (d?.type === 'plotto:ut-mark' && typeof d.name === 'string') {
        const props = (d.props && typeof d.props === 'object') ? d.props : {};
        if (d.name === 'app_event') {
          emit('ut_app_event', { name: String(props.app_event || ''), props }, currentTaskId());
          if (props.app_event === 'session_suggestion_confirmed') stage('proposal_accepted', false);
        } else emit('ut_app_event', { name: d.name, props }, currentTaskId());
        addMark(d.name, props);
      }
    };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [frame, addMark, stage]);

  // ---- 앱 화면 클릭·뒤로가기·온보딩 화면 이동 (iframe 문서에 붙인다) ----
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let pageTimer: number | undefined;
    const recent: { label: string; at: number; x: number; y: number }[] = [];
    const onClick = (d: Document, ev: MouseEvent) => {
      const target = (ev.target as Element | null)?.closest?.('button,a,[role="button"],[role="tab"],[tabindex],label,input,select,textarea,[onclick]') ?? (ev.target as Element | null);
      if (!target || !active()) return;
      const label = clickLabel(target);
      const w = d.documentElement.clientWidth || 1, h = d.documentElement.clientHeight || 1;
      const x = Math.round((ev.clientX / w) * 1000) / 1000, y = Math.round((ev.clientY / h) * 1000) / 1000;
      emit('ut_click', { label, tag: target.tagName.toLowerCase(), x, y, screen: getScreen() }, currentTaskId());
      const now = Date.now();
      recent.push({ label, at: now, x, y });
      while (recent.length && now - recent[0].at > 1000) recent.shift();
      const same = recent.filter(r => r.label === label && Math.abs(r.x - x) < 0.05 && Math.abs(r.y - y) < 0.05);
      if (same.length === 3) emit('ut_rage_click', { label, count: same.length, x, y, screen: getScreen() }, currentTaskId());
    };
    const attach = () => {
      clearInterval(pageTimer);
      let doc: Document | null = null, win: Window | null = null;
      try { doc = el.contentDocument; win = el.contentWindow; } catch { doc = null; }
      if (!doc || !win) return;
      const path = (() => { try { return win!.location.pathname; } catch { return ''; } })();
      if (path.includes('/onboarding/')) {
        let last = '';
        const poll = () => {
          const page = doc!.body?.dataset.page || 'launcher';
          if (page !== last) { last = page; const name = `onboarding/${page}`; setScreen(name); if (active()) emit('ut_screen_viewed', { screen: name }, currentTaskId()); addMark('onboarding_seen', { page }); }
        };
        poll(); pageTimer = window.setInterval(poll, 700);
      }
      // 뒤로가기/앞으로가기(앱 화면의 popstate)
      const w2 = win as Window & { __utPop?: boolean };
      if (!w2.__utPop) { w2.__utPop = true; win.addEventListener('popstate', () => { if (active()) emit('ut_back', { screen: getScreen() }, currentTaskId()); }); }
      const bind = (d: Document) => {
        if ((d as Document & { __utBound?: boolean }).__utBound) return;
        (d as Document & { __utBound?: boolean }).__utBound = true;
        d.addEventListener('click', ev => onClick(d, ev), true);
        const sub = (f: HTMLIFrameElement) => { const go = () => { try { if (f.contentDocument) bind(f.contentDocument); } catch { /* cross-origin */ } }; f.addEventListener('load', () => { go(); }); go(); };
        d.querySelectorAll('iframe').forEach(f => sub(f as HTMLIFrameElement));
      };
      bind(doc);
    };
    el.addEventListener('load', attach);
    attach();
    return () => { el.removeEventListener('load', attach); clearInterval(pageTimer); };
  }, [frame, addMark]);

  // ---- 접속 중 표시·화면 숨김/복귀·이탈 기록·재접속 복구 ----
  useEffect(() => {
    const beat = window.setInterval(() => {
      const s = utRef.current;
      if (active() && s.phase !== 'done' && document.visibilityState === 'visible') { emit('ut_heartbeat', {}, currentTaskId()); saveState({ ...s, lastActiveAt: new Date().toISOString() }); }
    }, 20_000);
    const vis = () => { if (active() && utRef.current.phase !== 'done') emit('ut_visibility', { state: document.visibilityState === 'hidden' ? 'hidden' : 'visible' }, currentTaskId()); };
    const leave = () => {
      const s = utRef.current;
      if (active() && s.phase !== 'done') emit('ut_abandoned', { reason: 'pagehide', phase: s.phase }, s.mode === 'task' ? currentTaskId() : null);
      flushOnExit();
    };
    document.addEventListener('visibilitychange', vis);
    addEventListener('pagehide', leave);
    // 이전에 진행하던 세션을 이어서 열었다
    const s0 = utRef.current;
    if (active() && s0.phase !== 'done') {
      const gap = s0.lastActiveAt ? Date.now() - Date.parse(s0.lastActiveAt) : null;
      emit('ut_resumed', { gap_ms: gap, phase: s0.phase, task_id: currentTaskId(), restored_state: restored.length ? restored.length : 0 }, currentTaskId());
      if (restored.length) emit('ut_state_reset', { forced: false, reason: 'restored_app_state', changes: [`앱 진행 상태 ${restored.length}건 복원`], navigated: false }, currentTaskId());
      if (s0.consent?.recording && s0.recordingId) resumeUploads(s0.utSessionId, s0.linkKey, s0.recordingId);
      const t = currentTaskId() ? UT_TASKS.find(x => x.id === currentTaskId()) : null;
      if (t) { const r = s0.runs[t.id]; if (r?.draft) setDraftState(r.draft); }
      // 앱 화면이 온보딩 화면(새로 열린 탭)이면 홈으로 보낸다(진행 중이던 태스크·화면 위치는 이벤트에 남아 있다)
      if (['task', 'feedback'].includes(s0.phase)) window.setTimeout(() => {
        const { win } = frameParts(); let p = ''; try { p = win?.location.pathname ?? ''; } catch { p = ''; }
        if (snapshot().onboarded && (p.includes('/onboarding/') || !readLoc(win, frameParts().doc))) navigate(HOME_URL);
      }, 1800);
    }
    void flush();
    return () => { clearInterval(beat); document.removeEventListener('visibilitychange', vis); removeEventListener('pagehide', leave); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- 동의 ----
  const consentData = (allow: boolean) => {
    if (!allow) { update(s => ({ ...s, phase: 'declined' })); return; }
    update(s => ({ ...s, consentAt: new Date().toISOString(), consent: { replay: false, recording: false }, consentStep: 'replay' }));
  };
  const finishConsent = (replay: boolean, recording: boolean) => {
    update(s => ({ ...s, consent: { replay, recording }, consentStep: undefined, phase: 'intro', recordingId: recording ? (s.recordingId ?? uuid()) : s.recordingId }));
    initPosthog(utRef.current);
    emit('ut_consent_given', { consent_version: CONSENT_VERSION, replay, recording, link_mode: linkMode, has_link_key: !!utRef.current.linkKey, viewport: `${innerWidth}x${innerHeight}`, device_info: deviceInfo() });
  };
  const consentReplay = (allow: boolean) => {
    if (recordingSupported()) update(s => ({ ...s, consent: { replay: allow, recording: false }, consentStep: 'recording' }));
    else finishConsent(allow, false);
  };
  const consentRecording = async (allow: boolean) => {
    const replay = !!utRef.current.consent?.replay;
    finishConsent(replay, allow);
    if (allow) { const s = utRef.current; await startRecording(s.utSessionId, s.linkKey, s.recordingId); }   // 클릭 직후에 호출해야 브라우저가 화면 공유 선택창을 띄운다
  };
  const withdraw = (what: 'replay' | 'recording') => {
    if (what === 'recording') stopRecording('consent_withdrawn'); else stopReplay();
    update(s => ({ ...s, consent: { replay: what === 'replay' ? false : !!s.consent?.replay, recording: what === 'recording' ? false : !!s.consent?.recording } }));
    emit('ut_consent_changed', { changes: { [what]: false } }, currentTaskId());
  };
  const restartRecording = async () => {
    const s = utRef.current;
    emit('ut_consent_changed', { changes: { recording: true } }, currentTaskId());
    update(x => ({ ...x, consent: { replay: !!x.consent?.replay, recording: true }, recordingId: x.recordingId ?? uuid() }));
    await startRecording(s.utSessionId, s.linkKey, utRef.current.recordingId);
  };

  // ---- 시작·준비 단계 ----
  const begin = () => {
    const mode = linkMode ?? 'task';
    update(s => ({ ...s, mode }));
    emit('ut_started', { mode, tasks: mode === 'task' ? UT_TASKS.map(t => `${t.id}@v${t.version}`) : [] });
    if (mode === 'free') { update(s => ({ ...s, phase: 'task' })); return; }
    // 준비 단계: 앱 기록을 처음 상태로 돌리고 온보딩부터 시작한다(지표에 포함하지 않는다)
    // 동의 화면 뒤에서 이미 온보딩이 열려 있고 앱 기록이 비어 있으면 다시 열지 않는다(다시 열면 온보딩이 처음부터 재시작돼 보였다).
    // 테스트용 로그인만 지금 열린 화면에 적용한다. 그 외(기록이 남아 있거나 다른 화면)에는 기존처럼 초기화하고 온보딩을 새로 연다.
    if (!keepOpenOnboarding()) { applyStartState('fresh_install'); navigate(ONBOARDING_URL); }
    setPrepReady(false);
    update(s => ({ ...s, phase: 'prep', prepStartedAt: new Date().toISOString(), prepDone: false }));
    emit('ut_prep_started', { steps: PREP_STEPS.length });
  };
  const keepOpenOnboarding = () => {
    const snap = snapshot();
    if (snap.onboarded || snap.reviewedCount > 0 || snap.sharedWith.length > 0 || snap.sessionProposed || snap.sessionTime) return false;
    try {
      const w = frame.current?.contentWindow as (Window & { PLOTTO_UT_LOGIN?: () => void }) | null | undefined;
      if (!w || !w.location.pathname.includes('/onboarding/launch') || typeof w.PLOTTO_UT_LOGIN !== 'function') return false;
      w.PLOTTO_UT_LOGIN();
      return true;
    } catch { return false; }
  };
  const prepAssist = () => {
    // 막힌 참여자를 위해 앱을 "온보딩 완료" 상태로 만들어 준다. 자동 준비로 기록해 지표와 구분한다.
    const res = applyStartState('home_after_onboarding');
    emit('ut_prep_issue', { message: '참여자가 준비 단계에서 막혀 자동 준비를 요청' });
    emit('ut_prep_completed', { forced: true, changes: res.changes });
    update(s => ({ ...s, prepDone: true })); setPrepReady(true);
    navigate(HOME_URL);
  };
  const startFirstTask = () => startTask(0);

  // ---- 완료 응답·건너뛰기·종료 시점의 실제 상태 ----
  const checkAtClaim = (t: UtTask, how: 'submitted' | 'skipped' | 'test_ended') => {
    const r = utRef.current.runs[t.id];
    if (!r) return;
    const { win, doc } = frameParts();
    const loc = readLoc(win, doc) ?? locRef.current;
    const ev = evalNow(t, r, loc, doc);
    for (const [p, met] of Object.entries(ev.parts)) if (met) recordPart(t, p, false);
    if (ev.met && !r.goalAt) reachGoal(t, { ...ev.detail, facts: ev.facts });
    emit('ut_task_check', {
      how, goal_met: ev.met, parts: Object.entries(ev.parts).map(([id, met]) => ({ id, met })), facts: ev.facts, state: ev.detail,
      location: loc?.key ?? null, location_label: loc?.label ?? null,
      wrong_kinds: r.wrongKinds ?? [], last_locations: (r.locs ?? []).slice(-6).map(l => l.k),
    }, t.id);
  };
  const critical = (e: { event_id: string } | null) => { if (e) update(s => ({ ...s, critical: [...(s.critical ?? []), e.event_id] })); };
  const finishTask = (kind: 'submitted' | 'skipped') => {
    if (!task || !run) return;
    checkAtClaim(task, kind);
    const at = new Date().toISOString();
    const duration = run.startedAt ? Date.parse(at) - Date.parse(run.startedAt) : null;
    const goalNow = !!utRef.current.runs[task.id]?.goalAt;
    critical(emit(kind === 'submitted' ? 'ut_task_submitted' : 'ut_task_skipped', { duration_ms: duration, goal_reached: goalNow, hints: run.hints ?? 0 }, task.id));
    const d: Draft = { difficulty: null, answer: '', openedAt: at };
    setDraftState(d); setTaskView(false);
    update(s => ({ ...s, phase: 'feedback', runs: { ...s.runs, [task.id]: { ...s.runs[task.id], status: 'feedback', endedAt: at, draft: d, ...(kind === 'skipped' ? { skipped: true } : {}) } } }));
  };
  const retry = () => {
    if (!task || !run) return;
    if ((utRef.current.attempts[task.id] ?? 1) >= MAX_ATTEMPTS) { setNotice(`다시 시도는 ${MAX_ATTEMPTS}번까지 할 수 있어요.`); return; }
    // 이전 시도는 지우지 않고 "다시 시도로 닫음"으로 남긴다. 아직 응답하지 않았다면 건너뛰기(중단)로 기록해 판정이 끝나게 한다.
    if (run.status === 'active') { checkAtClaim(task, 'skipped'); emit('ut_task_skipped', { duration_ms: run.startedAt ? Date.now() - Date.parse(run.startedAt) : null, goal_reached: !!run.goalAt, reason: 'retry', hints: run.hints ?? 0 }, task.id); }
    emit('ut_attempt_closed', { reason: 'retry', void: false }, task.id);
    startTask(ut.taskIndex, true);
  };
  const submitFeedback = () => {
    if (!task || !run) return;
    const skipped = !!run.skipped;
    if (draft.difficulty === null) { setNotice('난이도를 골라 주세요.'); return; }
    if (!skipped && task.followUp?.required && !draft.answer.trim()) { setNotice('질문에 답을 적거나 "모르겠어요"를 골라 주세요.'); return; }
    setNotice('');
    const answer = maskPersonalInfo(draft.answer.trim());
    critical(emit('ut_task_feedback', {
      difficulty: draft.difficulty, question_id: task.followUp?.id ?? null, answer, answer_kind: draft.kind ?? 'typed', outcome: skipped ? 'skipped' : 'submitted',
      writing_ms: draft.openedAt ? Date.now() - Date.parse(draft.openedAt) : null,
    }, task.id));
    update(s => ({ ...s, answered: { ...s.answered, [task.id]: { difficulty: draft.difficulty, answer, outcome: skipped ? 'skipped' : 'submitted' } }, runs: { ...s.runs, [task.id]: { ...s.runs[task.id], status: skipped ? 'skipped' : 'submitted' } } }));
    const next = ut.taskIndex + 1;
    if (next < UT_TASKS.length) startTask(next); else update(s => ({ ...s, phase: 'survey' }));
  };
  const requestHint = () => {
    if (!task) return;
    update(s => ({ ...s, runs: { ...s.runs, [task.id]: { ...s.runs[task.id], hints: (s.runs[task.id]?.hints ?? 0) + 1 } } }));
    emit('ut_hint_requested', { count: (run?.hints ?? 0) + 1 }, task.id);
    setHintOpen(true);
  };
  const sendHintNote = () => {
    if (task && hintNote.trim()) emit('ut_hint_requested', { note: maskPersonalInfo(hintNote.trim()), follow_up: true }, task.id);
    setHintNote(''); setHintOpen(false);
  };
  const sendError = () => {
    emit('ut_system_error', { source: 'participant', message: maskPersonalInfo(errorNote.trim() || '(내용 없음)').slice(0, 300), blocking: errorBlocking }, currentTaskId());
    setErrorOpen(false); setErrorNote(''); setErrorBlocking(false);
    setNotice('문제를 기록했어요. 진행할 수 있으면 계속해 주세요.');
  };
  const endEarly = () => {
    if (task && run?.status === 'active') {
      checkAtClaim(task, 'test_ended');
      emit('ut_task_skipped', { duration_ms: run.startedAt ? Date.now() - Date.parse(run.startedAt) : null, goal_reached: !!run.goalAt, reason: 'test_ended' }, task.id);
    }
    update(s => ({ ...s, phase: 'survey' }));
  };
  const showPrevious = () => {
    setPrevOpen(!prevOpen);
    if (!prevOpen) emit('ut_previous_viewed', { task_ids: UT_TASKS.slice(0, ut.taskIndex).map(t => t.id) }, currentTaskId());
  };
  const toggleTaskView = () => {
    const next = !taskView; setTaskView(next);
    if (next && task) emit('ut_prompt_viewed', { reopened: true, phase: 'feedback' }, task.id);
  };
  const togglePanel = () => {
    const next = !open; setOpen(next);
    if (next && ut.phase === 'task' && task) emit('ut_prompt_viewed', { reopened: true }, task.id);
  };

  // ---- 설문 제출 → 서버 저장 확인 ----
  const submitSurvey = () => {
    const missing = SURVEY.filter(q => q.required && (survey[q.id] === undefined || survey[q.id] === ''));
    if (missing.length) { setNotice('필수 질문에 답해 주세요.'); return; }
    setNotice('');
    const answers = Object.fromEntries(SURVEY.map(q => [q.id, typeof survey[q.id] === 'string' ? maskPersonalInfo(String(survey[q.id])) : survey[q.id] ?? null]));
    critical(emit('ut_survey_submitted', { survey_version: SURVEY_VERSION, answers }));
    const at = new Date().toISOString();
    const runs = utRef.current.runs;
    critical(emit('ut_completed', { tasks_submitted: Object.values(runs).filter(r => r.status === 'submitted').length, tasks_skipped: Object.values(runs).filter(r => r.status === 'skipped').length, goals_reached: Object.values(runs).filter(r => r.goalAt).length }));
    stopRecording('survey_submitted');
    update(s => ({ ...s, phase: 'verify', completedAt: at }));
  };
  const runVerify = useCallback(async () => {
    const ids = utRef.current.critical ?? [];
    setVerify(v => ({ ...v, status: 'checking' }));
    await flush();
    let res = await verifySaved(ids);
    for (let i = 0; i < 2 && !res.ok; i++) { await new Promise(r => setTimeout(r, 1500)); await flush(); res = await verifySaved(ids); }
    setVerify({ status: res.ok ? 'ok' : 'fail', found: res.found, total: res.total, error: res.error });
    if (res.ok) update(s => ({ ...s, phase: 'done' }));
  }, [update]);
  useEffect(() => { if (ut.phase === 'verify' && verify.status === 'idle') void runVerify(); }, [ut.phase, verify.status, runVerify]);

  const sync = syncStatus();
  const recording = recInfo();

  // ---- 화면 ----
  if (ut.phase === 'consent') {
    const step = ut.consentStep ?? 'data';
    return <div className="ut-consent" role="dialog" aria-modal="true" aria-labelledby="ut-consent-title"><div>
      {step === 'data' && <>
        <h2 id="ut-consent-title">사용성 테스트 안내 (1/{recordingSupported() ? 3 : 2})</h2>
        <p>서비스 개선을 위해 익명 참여자 ID, 화면 이동, 버튼 클릭, 태스크 수행 시간과 결과, 난이도 평가와 서술형 응답, 설문 응답을 수집합니다. 이름·연락처 같은 개인정보는 수집하지 않으며, 응답에도 적지 말아 주세요.</p>
        <p>참여는 선택이에요. 동의하기 전에는 아무것도 기록하지 않아요.</p>
        {!ut.linkKey && <p className="ut-note" role="status">UT 전용 링크로 접속하지 않아 결과가 저장되지 않을 수 있어요. 진행자에게 받은 링크로 다시 접속해 주세요.</p>}
        <button className="ut-primary" onClick={() => consentData(true)}>동의하고 계속하기</button>
        <button className="ut-secondary" onClick={() => consentData(false)}>동의하지 않기</button>
      </>}
      {step === 'replay' && <>
        <h2 id="ut-consent-title">화면 재생 기록 (2/{recordingSupported() ? 3 : 2})</h2>
        <p>PostHog 의 Session Replay 로 앱 화면의 움직임을 기록할 수 있어요. 입력한 글자는 가려지고, 연구팀만 볼 수 있어요. <b>선택 항목</b>이며 동의하지 않아도 테스트에 참여할 수 있어요.</p>
        <button className="ut-primary" onClick={() => consentReplay(true)}>화면 재생 기록에 동의</button>
        <button className="ut-secondary" onClick={() => consentReplay(false)}>동의하지 않고 계속하기</button>
      </>}
      {step === 'recording' && <>
        <h2 id="ut-consent-title">화면 녹화 (3/3)</h2>
        <p>이 브라우저 탭·창의 화면을 녹화해서 연구팀에 전송합니다. <b>마이크·카메라·시스템 소리는 수집하지 않아요.</b> 동의하면 브라우저가 공유할 화면을 직접 고르는 창을 띄우고, 거기서 허용해야 녹화가 시작돼요. 브라우저의 "공유 중" 표시를 누르면 언제든 멈출 수 있어요.</p>
        <p>녹화본은 연구팀만 볼 수 있어요. 연구팀은 {RECORDING_RETENTION_DAYS_DEFAULT}일 안에 직접 삭제하는 것을 운영 기준으로 하며, 자동으로 삭제되지는 않아요. 앱에 개인정보를 입력하지 말아 주세요. <b>선택 항목</b>입니다.</p>
        <button className="ut-primary" onClick={() => void consentRecording(true)}>동의하고 화면 공유 선택하기</button>
        <button className="ut-secondary" onClick={() => void consentRecording(false)}>녹화하지 않고 계속하기</button>
      </>}
    </div></div>;
  }
  if (ut.phase === 'declined') return null;
  if (ut.phase === 'intro') {
    const mode = linkMode ?? 'task';
    return <div className="ut-consent" role="dialog" aria-modal="true" aria-labelledby="ut-intro-title"><div>
      <h2 id="ut-intro-title">{mode === 'task' ? '테스트를 시작할게요' : '자유롭게 사용해 보세요'}</h2>
      {mode === 'task' ? <>
        <p>{SCENARIO_INTRO}</p>
        <p>먼저 앱을 준비하는 단계(테스트용 로그인과 프로젝트 선택)가 있고, 이어서 {UT_TASKS.length}개의 태스크가 차례로 나와요. 화면 아래 패널에서 태스크를 확인하고, 직접 해 본 뒤 <b>완료했어요</b>를 눌러 주세요. 어려우면 건너뛰거나 도움을 요청할 수 있어요. 정답은 없으니 평소처럼 사용해 주세요.</p>
      </> : <p>정해진 순서 없이 Plotto를 둘러봐 주세요. 다 둘러봤다면 패널의 <b>테스트 마치기</b>를 눌러 설문에 답해 주세요.</p>}
      <button className="ut-primary" onClick={begin}>시작하기</button>
    </div></div>;
  }
  if (ut.phase === 'done') {
    return <aside className="ut-quest" aria-label="테스트 안내"><section className="ut-card ut-card-static"><h2>참여해 주셔서 감사해요!</h2><p>응답이 서버에 저장된 것을 확인했어요. 이 창은 닫으셔도 돼요.</p>{recording.pending > 0 && <p className="ut-note" role="status">녹화 파일 {recording.pending}개를 올리는 중이에요. 올릴 때까지 이 창을 열어 두세요.</p>}</section></aside>;
  }

  const count = ut.mode === 'task' ? `${Math.min(ut.taskIndex + 1, UT_TASKS.length)}/${UT_TASKS.length}` : '';
  const attemptNo = task ? ut.attempts[task.id] ?? 1 : 1;
  const heading = ut.phase === 'survey' ? '설문' : ut.phase === 'verify' ? '저장 확인' : ut.phase === 'prep' ? '준비 단계' : ut.mode === 'task' ? `태스크 ${count}` : '자유 사용';
  return <aside className="ut-quest" aria-label="테스트 태스크">
    <button ref={tabRef} className="ut-toggle" data-open={open ? '1' : '0'} data-nudge={nudge ? '1' : '0'} onClick={() => { if (drag.current?.moved || Date.now() - tapAt.current < 700) return; togglePanel(); }} onPointerDown={tabDown} onPointerMove={tabMove} onPointerUp={tabUp} onPointerCancel={tabUp} aria-expanded={open} aria-label={`${heading} ${open ? '안내 접기' : '안내 펼치기'}`}>
      <span className="ut-long">{heading} {open ? '×' : '⌃'}</span><span className="ut-short" aria-hidden="true">{count ? `태스크 ${count}` : heading.slice(0, 4)}</span></button>
    {!open && nudge && <div className="ut-tab-hint" aria-hidden="true">여기를 누르면 태스크를 다시 볼 수 있어요</div>}
    {open && <section className="ut-card">
      <div className="ut-heading"><strong>{ut.phase === 'survey' ? '마지막 설문' : ut.phase === 'verify' ? '응답 저장 확인' : ut.phase === 'prep' ? '앱 준비 (결과에 포함되지 않아요)' : ut.mode === 'task' ? '테스트 태스크' : '자유 사용 테스트'}</strong><button onClick={() => setOpen(false)} aria-label="패널 접기">×</button></div>

      {(!ut.linkKey || /403/.test(lastSyncError())) && <p className="ut-note ut-alert" role="alert">UT 전용 링크로 열지 않아 응답이 저장되지 않고 있어요. 진행자에게 받은 링크(주소에 k=가 있는 링크)로 다시 열어 주세요.</p>}
      {(!online || (sync.pending > 3 && lastSyncError())) && <p className="ut-note ut-alert" role="status">{!online ? '인터넷 연결이 끊겼어요. 테스트는 계속할 수 있고, 연결되면 기록이 자동으로 저장돼요.' : `기록 ${sync.pending}건을 아직 보내지 못했어요. 자동으로 다시 시도하고 있어요.`}</p>}

      {ut.phase === 'prep' && (prepReady ? <>
        {/* 홈에 도착: 준비 안내 대신 태스크 1로 바로 이어지게 안내한다. 태스크 내용은 시작을 누른 뒤에 보여 준다(그때부터 기록). */}
        <h2>홈 화면에 들어왔어요</h2>
        <p role="status">준비가 끝났어요. 이제 <b>첫 번째 태스크</b>를 진행할 차례예요.</p>
        <p className="ut-count">TASK 01 · {UT_TASKS[0].title}</p>
        <p className="ut-note">아래 버튼을 누르면 태스크 내용이 보이고, 그때부터 진행이 기록돼요.</p>
        <button className="ut-primary ut-pulse" autoFocus onClick={startFirstTask}>태스크 1 시작하기</button>
      </> : <>
        <h2>먼저 앱을 열어 둘게요</h2>
        <ol className="ut-steps">{PREP_STEPS.map(s => <li key={s}>{s}</li>)}</ol>
        <p className="ut-note">앱 홈 화면까지 오면 자동으로 태스크 1 안내가 열려요.</p>
        <button className="ut-primary" disabled onClick={startFirstTask}>첫 번째 태스크 시작</button>
        <div className="ut-actions"><button onClick={prepAssist}>막혔어요 · 자동으로 준비해 주세요</button></div>
      </>)}

      {ut.phase === 'task' && ut.mode === 'free' && <>
        <h2>자유롭게 둘러봐 주세요</h2><p>궁금한 기능을 눌러 보고, 다 둘러봤다면 마쳐 주세요.</p>
        <button className="ut-primary" onClick={() => update(s => ({ ...s, phase: 'survey' }))}>테스트 마치기</button>
      </>}

      {ut.phase === 'task' && task && <>
        <p className="ut-count">TASK {String(task.order).padStart(2, '0')} · {task.title}{attemptNo > 1 ? ` · 다시 시도 ${attemptNo}` : ''}</p>
        <h2 className="ut-prompt">{task.prompt}</h2>
        {hintOpen ? <>
          <p role="status">도움 요청을 기록했어요. 어디에서 막혔는지 적어 주시면 분석에 도움이 돼요. 계속 시도하거나 건너뛸 수 있어요.</p>
          <label htmlFor="ut-hint">어디에서 막혔나요? (선택)</label>
          <textarea id="ut-hint" data-ut-mask value={hintNote} onChange={e => setHintNote(e.target.value)} placeholder="예: 어떤 메뉴를 눌러야 할지 모르겠어요" />
          <button className="ut-secondary" onClick={sendHintNote}>{hintNote.trim() ? '보내고 계속하기' : '계속하기'}</button>
        </> : errorOpen ? <>
          <label htmlFor="ut-err">어떤 문제가 있었나요?</label>
          <textarea id="ut-err" data-ut-mask value={errorNote} onChange={e => setErrorNote(e.target.value)} placeholder="예: 버튼을 눌러도 반응이 없어요 / 화면이 멈췄어요" />
          <label className="ut-inline"><input type="checkbox" checked={errorBlocking} onChange={e => setErrorBlocking(e.target.checked)} /> 이 문제 때문에 더 진행할 수 없어요</label>
          <button className="ut-secondary" onClick={sendError}>문제 보내기</button>
          <div className="ut-actions"><button onClick={() => setErrorOpen(false)}>취소</button></div>
        </> : <>
          <button className="ut-primary" onClick={() => finishTask('submitted')}>완료했어요</button>
          <div className="ut-actions"><button onClick={() => finishTask('skipped')}>건너뛰기</button><button onClick={requestHint}>도움 요청</button><button onClick={endEarly}>테스트 종료</button></div>
          <div className="ut-actions"><button onClick={() => setErrorOpen(true)}>문제가 생겼어요</button>{ut.taskIndex > 0 && <button onClick={showPrevious}>이전 태스크 보기</button>}<button onClick={retry}>처음부터 다시</button></div>
          {prevOpen && <div className="ut-prev" role="region" aria-label="이전 태스크(읽기 전용)">{UT_TASKS.slice(0, ut.taskIndex).map(t => <div key={t.id}><b>TASK {String(t.order).padStart(2, '0')} · {t.title}</b><p>{t.prompt}</p>{ut.answered[t.id]?.answer && <p>내 답변: {ut.answered[t.id].answer}</p>}</div>)}<p className="ut-note">이전 태스크는 읽기만 할 수 있어요. 앱 상태는 현재 태스크 기준으로 유지돼요.</p></div>}
        </>}
        {notice && <p role="status" className="ut-note">{notice}</p>}
      </>}

      {ut.phase === 'feedback' && task && <>
        <p className="ut-count">TASK {String(task.order).padStart(2, '0')} · {task.title}</p>
        <label>{DIFFICULTY_QUESTION}</label>
        <div className="ut-scale" role="radiogroup" aria-label={DIFFICULTY_QUESTION}>{DIFFICULTY_LABELS.map((l, i) => <button key={l} role="radio" aria-checked={draft.difficulty === i + 1} className={draft.difficulty === i + 1 ? 'on' : ''} onClick={() => setDraft({ ...draft, difficulty: i + 1 })}><b>{i + 1}</b><small>{l}</small></button>)}</div>
        {task.followUp && <>
          {/* 서술형 문항은 방금 한 태스크 내용에 대해 묻기 때문에, 태스크를 다시 볼 수 있게 한다 */}
          <div className="ut-actions"><button onClick={toggleTaskView} aria-expanded={taskView}>{taskView ? '태스크 내용 접기' : '← 이전: 태스크 보기'}</button></div>
          {taskView && <div className="ut-prev" role="region" aria-label="방금 한 태스크(읽기 전용)"><div><b>TASK {String(task.order).padStart(2, '0')} · {task.title}</b><p>{task.prompt}</p></div><p className="ut-note">태스크 내용은 읽기만 할 수 있어요. 아래 질문에 답한 뒤 다음으로 넘어가 주세요.</p></div>}
          <label htmlFor="ut-answer">{task.followUp.question}{task.followUp.required && !run?.skipped ? '' : ' (선택)'}</label>
          <textarea id="ut-answer" data-ut-mask value={draft.kind === 'dont_know' ? '' : draft.answer} disabled={draft.kind === 'dont_know'} onChange={e => setDraft({ ...draft, answer: e.target.value, kind: 'typed' })} placeholder="자유롭게 적어 주세요. 개인정보는 적지 말아 주세요." />
          <label className="ut-inline"><input type="checkbox" checked={draft.kind === 'dont_know'} onChange={e => setDraft(e.target.checked ? { ...draft, answer: DONT_KNOW_ANSWER, kind: 'dont_know' } : { ...draft, answer: '', kind: 'typed' })} /> {DONT_KNOW_ANSWER}</label>
        </>}
        {notice && <p role="alert" className="ut-alert">{notice}</p>}
        <button className="ut-primary" onClick={submitFeedback}>{ut.taskIndex + 1 < UT_TASKS.length ? '다음 태스크' : '설문으로'}</button>
        <div className="ut-actions"><button onClick={retry}>처음부터 다시 시도</button></div>
      </>}

      {ut.phase === 'survey' && <>
        <h2>테스트가 어떠셨나요?</h2>
        {SURVEY.map(q => <div key={q.id}>
          <label htmlFor={`ut-${q.id}`}>{q.question}{q.required ? '' : ' (선택)'}</label>
          {q.kind === 'scale'
            ? <><div className="ut-scale" role="radiogroup" aria-label={q.question}>{[1, 2, 3, 4, 5].map(n => <button key={n} role="radio" aria-checked={survey[q.id] === n} className={survey[q.id] === n ? 'on' : ''} onClick={() => setSurvey({ ...survey, [q.id]: n })}><b>{n}</b><small>{n === 1 ? '전혀 아님' : n === 5 ? '매우 그렇다' : ''}</small></button>)}</div>
              {q.na && <button role="radio" aria-checked={survey[q.id] === NA_VALUE} className={`ut-na${survey[q.id] === NA_VALUE ? ' on' : ''}`} onClick={() => setSurvey({ ...survey, [q.id]: NA_VALUE })}>{NA_LABEL}</button>}</>
            : <textarea id={`ut-${q.id}`} data-ut-mask value={String(survey[q.id] ?? '')} onChange={e => setSurvey({ ...survey, [q.id]: e.target.value })} />}
        </div>)}
        <p className="ut-note">응답은 테스트 운영자에게 전달돼요. 개인정보는 입력하지 말아 주세요.</p>
        {notice && <p role="alert" className="ut-alert">{notice}</p>}
        <button className="ut-primary" onClick={submitSurvey}>테스트 마치기</button>
      </>}

      {ut.phase === 'verify' && <>
        {verify.status === 'checking' || verify.status === 'idle' ? <p role="status">응답이 서버에 저장됐는지 확인하는 중이에요…</p> : null}
        {verify.status === 'fail' && <>
          <p role="alert" className="ut-alert"><b>아직 서버에 저장된 것을 확인하지 못했어요</b> ({verify.found}/{verify.total}). 인터넷 연결을 확인하고 다시 확인해 주세요. 이 창을 닫지 말고, 계속 안 되면 진행자에게 알려 주세요. 응답은 이 기기에 남아 있어요.</p>
          <button className="ut-primary" onClick={() => setVerify({ status: 'idle', found: 0, total: 0 })}>다시 확인하기</button>
        </>}
      </>}

      {(ut.phase === 'task' || ut.phase === 'feedback' || ut.phase === 'prep') && ut.consent && <div className="ut-settings">
        <button className="ut-link" onClick={() => setSettingsOpen(!settingsOpen)} aria-expanded={settingsOpen}>동의·녹화 설정</button>
        {settingsOpen && <div>
          <p className="ut-note">Session Replay: {ut.consent.replay ? '동의함' : '동의하지 않음'}{ut.consent.replay && <> · <button className="ut-link" onClick={() => withdraw('replay')}>철회하기</button></>}</p>
          {recordingSupported() && <p className="ut-note">화면 녹화: {recording.state === 'recording' ? '녹화 중' : ut.consent.recording ? (recording.state === 'denied' ? '화면 공유를 허용하지 않아 녹화하지 않음' : recording.state === 'stopped_by_user' ? '공유를 멈춰 녹화 중단됨' : '중단됨') : '동의하지 않음'}
            {recording.state === 'recording' && <> · <button className="ut-link" onClick={() => withdraw('recording')}>녹화 중단·철회</button></>}
            {ut.consent.recording && recording.state !== 'recording' && recording.state !== 'requesting' && <> · <button className="ut-link" onClick={() => void restartRecording()}>다시 시작</button></>}
            {recording.pending > 0 && <> · 올리는 중 {recording.pending}개</>}</p>}
          <p className="ut-note">철회하면 그 시점부터 수집이 멈춰요. 이미 저장된 기록의 삭제는 진행자에게 요청해 주세요.</p>
        </div>}
      </div>}
      {!POSTHOG_KEY && import.meta.env.DEV && <p className="ut-note">개발 모드: PostHog 키 없음(저장소로만 기록)</p>}
    </section>}
  </aside>;
}

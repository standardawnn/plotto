/**
 * 원격 UT 진행 화면(셸 위에 겹치는 안내 패널). 기존 UT 퀘스트 패널(ut-quest/ut-card)의 모양을 그대로 쓴다.
 * 앱 화면(iframe)의 디자인·인터랙션은 바꾸지 않고, 클릭·화면 이동·저장 상태만 읽는다.
 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { DIFFICULTY_LABELS, DIFFICULTY_QUESTION, SCENARIO_INTRO, SURVEY, SURVEY_VERSION, UT_TASKS, type UtTask } from '../../shared/ut/tasks.js';
import { maskPersonalInfo } from '../../shared/ut/events.js';
import { snapshot, type AppSnapshot } from './appState';
import { applyStartState } from './startState';
import { PRE_SATISFIABLE, evaluate, similarVisit, stateWrongs, type Ctx } from './criteria';
import { homeChip, readLoc, type Loc } from './location';
import { bindState, emit, flush, flushOnExit, getScreen, initPosthog, onSync, setScreen, syncStatus } from './tracker';
import { consumeResetParam, loadState, saveState, type TaskRun, type UtState } from './store';
import { POSTHOG_KEY } from './env';
import './ut.css';

consumeResetParam();
const linkMode = (() => { const m = new URLSearchParams(location.search).get('mode'); return m === 'free' ? 'free' : m === 'task' ? 'task' : null; })();
const initial = loadState();
bindState(initial);
if (initial.consentAt) initPosthog(initial);

type Draft = { difficulty: number | null; answer: string };
type RunWithBase = TaskRun;

function clickLabel(el: Element): string {
  const h = el as HTMLElement;
  if (h.closest('input,textarea,select,[contenteditable="true"]')) return `입력란(${h.tagName.toLowerCase()})`;
  const own = h.getAttribute('aria-label') || h.getAttribute('title') || (h as HTMLImageElement).alt || '';
  const text = (own || h.innerText || h.textContent || '').replace(/\s+/g, ' ').trim();
  return (text || h.tagName.toLowerCase()).slice(0, 40);
}

export function UtHost({ frame }: { frame: RefObject<HTMLIFrameElement | null> }) {
  const [ut, setUt] = useState<UtState>(initial);
  const utRef = useRef(ut);
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState<Draft>({ difficulty: null, answer: '' });
  const [survey, setSurvey] = useState<Record<string, string | number>>({});
  const [hintOpen, setHintOpen] = useState(false);
  const [hintNote, setHintNote] = useState('');
  const [notice, setNotice] = useState('');
  const [, setSyncTick] = useState(0);

  const update = useCallback((fn: (s: UtState) => UtState) => {
    const next = fn({ ...utRef.current, runs: { ...utRef.current.runs } });
    utRef.current = next; bindState(next); saveState(next); setUt(next);
  }, []);
  useEffect(() => onSync(() => setSyncTick(n => n + 1)), []);

  const task: UtTask | null = ut.mode === 'task' && (ut.phase === 'task' || ut.phase === 'feedback') ? UT_TASKS[ut.taskIndex] ?? null : null;
  const run: RunWithBase | undefined = task ? ut.runs[task.id] : undefined;

  const navigate = useCallback((src: string) => { if (frame.current) frame.current.src = src; }, [frame]);

  // ---- 목표 도달 기록 (한 번만) ----
  const reachGoal = useCallback((t: UtTask, detail: Record<string, unknown>, pre = false) => {
    const r = utRef.current.runs[t.id];
    if (!r || r.goalAt || !(r.status === 'active' || r.status === 'feedback')) return;
    const at = new Date().toISOString();
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], goalAt: at, preSatisfied: pre } } }));
    emit('ut_task_goal_reached', { goal: t.goal, pre_satisfied: pre, elapsed_ms: r.startedAt ? Date.parse(at) - Date.parse(r.startedAt) : null, detail }, t.id);
  }, [update]);

  // ---- 태스크 시작: 시작 상태 확인·복구 → ut_task_started ----
  const startTask = useCallback((index: number) => {
    const t = UT_TASKS[index];
    if (!t) return;
    const res = applyStartState(t.startState, getScreen());
    const at = new Date().toISOString();
    const base = snapshot();
    update(s => ({ ...s, phase: 'task', taskIndex: index, runs: { ...s.runs, [t.id]: { status: 'active', startedAt: at, hints: 0, base, locs: [], marks: [], wrongKinds: [] } } }));
    emit('ut_task_started', { order: t.order, start_state: t.startState, required: t.required }, t.id);
    if (res.forced || res.changes.length || t.startState === 'fresh_install') emit('ut_state_reset', { start_state: t.startState, forced: res.forced, changes: res.changes, navigated: !!res.navigate }, t.id);
    if (res.navigate) navigate(res.navigate);
    setDraft({ difficulty: null, answer: '' }); setHintOpen(false); setHintNote(''); setOpen(true);
    if (PRE_SATISFIABLE.includes(t.goal)) {
      setTimeout(() => {
        const r = utRef.current.runs[t.id];
        if (!r) return;
        const ev = evaluate(t.goal, buildCtx(r, null, null));
        if (ev.met) reachGoal(t, { ...ev.detail, facts: ev.facts }, true);
      }, 0);
    }
  }, [navigate, reachGoal, update]);

  // ---- 판정용 문맥: 앱 상태 + 이번 태스크 중의 위치·신호 ----
  const locRef = useRef<Loc | null>(null);
  const buildCtx = (r: TaskRun, loc: Loc | null, chip: string | null): Ctx => {
    const locs = r.locs ?? [];
    const onb = (r.marks ?? []).find(m => m.name === 'onboarding_seen');
    return {
      snap: snapshot(), base: (r.base as AppSnapshot) ?? snapshot(),
      log: { startedAt: r.startedAt ?? new Date(0).toISOString(), locs, marks: r.marks ?? [] },
      chip, loc, seen: utRef.current.seen ?? [],
      // T01: 온보딩 화면을 거친 뒤 앱 화면에 들어간 경우만 "홈 진입"
      appFlow: onb ? locs.some(l => l.at >= onb.at) : false,
    };
  };
  const frameParts = () => {
    let win: Window | null = null, doc: Document | null = null;
    try { win = frame.current?.contentWindow ?? null; doc = frame.current?.contentDocument ?? null; } catch { /* cross-origin */ }
    return { win, doc };
  };
  const recordWrong = useCallback((t: UtTask, kind: string, label: string, location: string | null) => {
    const r = utRef.current.runs[t.id];
    if (!r || r.status !== 'active' || (r.wrongKinds ?? []).includes(kind)) return;
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], wrongKinds: [...(s.runs[t.id].wrongKinds ?? []), kind] } } }));
    emit('ut_wrong_target', { kind, label, location }, t.id);
  }, [update]);

  const addMark = useCallback((name: string, props: Record<string, unknown>) => {
    const s0 = utRef.current, t = s0.mode === 'task' && s0.phase === 'task' ? UT_TASKS[s0.taskIndex] : null;
    if (!t || s0.runs[t.id]?.status !== 'active') return;
    const at = new Date().toISOString();
    update(s => ({ ...s, runs: { ...s.runs, [t.id]: { ...s.runs[t.id], marks: [...(s.runs[t.id].marks ?? []).slice(-99), { name, at, props }] } } }));
  }, [update]);

  // ---- 앱 안 위치 추적(0.5초) + 성공 조건·잘못된 대상 감시 ----
  useEffect(() => {
    const id = window.setInterval(() => {
      if (!utRef.current.consentAt) return;
      const { win, doc } = frameParts();
      const loc = readLoc(win, doc);
      const prev = locRef.current;
      const s0 = utRef.current;
      const t = s0.mode === 'task' && s0.phase === 'task' ? UT_TASKS[s0.taskIndex] : null;
      if (loc && loc.key !== prev?.key) {
        locRef.current = loc;
        const at = new Date().toISOString();
        const cur = s0.mode === 'task' && (s0.phase === 'task' || s0.phase === 'feedback') ? UT_TASKS[s0.taskIndex]?.id ?? null : null;
        emit('ut_location', { key: loc.key, label: loc.label, flow: loc.flow }, cur);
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
      if (loc) { const w = similarVisit(t.goal, loc, ctx); if (w && loc.key !== prev?.key) recordWrong(t, w.kind, w.label, loc.key); else if (w && !(r.wrongKinds ?? []).includes(w.kind)) recordWrong(t, w.kind, w.label, loc.key); }
      for (const w of stateWrongs(t.goal, ctx)) recordWrong(t, w.kind, w.label, loc?.key ?? null);
      if (!r.goalAt) { const ev = evaluate(t.goal, ctx); if (ev.met) reachGoal(t, { ...ev.detail, facts: ev.facts }); }
    }, 500);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frame, reachGoal, recordWrong, update]);

  // ---- 앱 화면 신호: 화면 이동, 앱 이벤트 ----
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return;
      const d = e.data;
      if (d?.type === 'plotto:route' && typeof d.flow === 'string') {
        if (getScreen() !== d.flow) { setScreen(d.flow); emit('ut_screen_viewed', { screen: d.flow, entry: d.entry || '' }, currentTaskId()); }
      } else if (d?.type === 'plotto:ut-mark' && typeof d.name === 'string') {
        const props = (d.props && typeof d.props === 'object') ? d.props : {};
        if (d.name === 'app_event') emit('ut_app_event', { name: String(props.app_event || ''), props }, currentTaskId());
        else emit('ut_app_event', { name: d.name, props }, currentTaskId());
        addMark(d.name, props);
      }
    };
    const currentTaskId = () => { const s = utRef.current; return s.mode === 'task' && (s.phase === 'task' || s.phase === 'feedback') ? UT_TASKS[s.taskIndex]?.id ?? null : null; };
    addEventListener('message', onMessage);
    return () => removeEventListener('message', onMessage);
  }, [frame, addMark]);

  // ---- 앱 화면 클릭·온보딩 화면 이동 (iframe 문서에 붙인다) ----
  useEffect(() => {
    const el = frame.current;
    if (!el) return;
    let pageTimer: number | undefined;
    const recent: { label: string; at: number; x: number; y: number }[] = [];
    const taskId = () => { const s = utRef.current; return s.mode === 'task' && (s.phase === 'task' || s.phase === 'feedback') ? UT_TASKS[s.taskIndex]?.id ?? null : null; };
    const onClick = (d: Document, ev: MouseEvent) => {
      const target = (ev.target as Element | null)?.closest?.('button,a,[role="button"],[role="tab"],[tabindex],label,input,select,textarea,[onclick]') ?? (ev.target as Element | null);
      if (!target || !utRef.current.consentAt) return;
      const label = clickLabel(target);
      const w = d.documentElement.clientWidth || 1, h = d.documentElement.clientHeight || 1;
      const x = Math.round((ev.clientX / w) * 1000) / 1000, y = Math.round((ev.clientY / h) * 1000) / 1000;
      emit('ut_click', { label, tag: target.tagName.toLowerCase(), x, y, screen: getScreen() }, taskId());
      const now = Date.now();
      recent.push({ label, at: now, x, y });
      while (recent.length && now - recent[0].at > 1000) recent.shift();
      const same = recent.filter(r => r.label === label && Math.abs(r.x - x) < 0.05 && Math.abs(r.y - y) < 0.05);
      if (same.length === 3) emit('ut_rage_click', { label, count: same.length, x, y, screen: getScreen() }, taskId());
    };
    const attach = () => {
      clearInterval(pageTimer);
      let doc: Document | null = null;
      try { doc = el.contentDocument; } catch { doc = null; }
      if (!doc) return;
      const path = (() => { try { return el.contentWindow!.location.pathname; } catch { return ''; } })();
      if (path.includes('/onboarding/')) {
        let last = '';
        const poll = () => {
          const page = doc!.body?.dataset.page || 'launcher';
          if (page !== last) { last = page; const name = `onboarding/${page}`; setScreen(name); emit('ut_screen_viewed', { screen: name }, taskId()); addMark('onboarding_seen', { page }); }
        };
        poll(); pageTimer = window.setInterval(poll, 700);
      }
      const bind = (d: Document) => {
        if ((d as Document & { __utBound?: boolean }).__utBound) return;
        (d as Document & { __utBound?: boolean }).__utBound = true;
        d.addEventListener('click', ev => onClick(d, ev), true);
        // 온보딩 소개(tour)처럼 같은 출처의 하위 iframe 안 클릭도 기록한다.
        const sub = (f: HTMLIFrameElement) => { const go = () => { try { if (f.contentDocument) bind(f.contentDocument); } catch { /* cross-origin */ } }; f.addEventListener('load', () => { go(); }); go(); };
        d.querySelectorAll('iframe').forEach(f => sub(f as HTMLIFrameElement));
      };
      bind(doc);
    };
    el.addEventListener('load', attach);
    attach();
    return () => { el.removeEventListener('load', attach); clearInterval(pageTimer); };
  }, [frame, addMark]);

  // ---- 접속 중 표시, 이탈 기록 ----
  useEffect(() => {
    const beat = window.setInterval(() => {
      const s = utRef.current;
      if (s.consentAt && s.phase !== 'done' && document.visibilityState === 'visible') emit('ut_heartbeat', {}, s.mode === 'task' && s.phase === 'task' ? UT_TASKS[s.taskIndex]?.id ?? null : null);
    }, 20_000);
    const leave = () => {
      const s = utRef.current;
      if (s.consentAt && s.phase !== 'done' && s.phase !== 'declined') emit('ut_abandoned', { reason: 'pagehide', phase: s.phase }, s.mode === 'task' ? UT_TASKS[s.taskIndex]?.id ?? null : null);
      flushOnExit();
    };
    addEventListener('pagehide', leave);
    void flush();
    return () => { clearInterval(beat); removeEventListener('pagehide', leave); };
  }, []);

  // ---- 참여자 행동 ----
  const consent = (allow: boolean) => {
    if (!allow) { update(s => ({ ...s, phase: 'declined' })); return; }
    const at = new Date().toISOString();
    update(s => ({ ...s, consentAt: at, phase: 'intro' }));
    initPosthog(utRef.current);
    emit('ut_consent_given', { link_mode: linkMode, has_link_key: !!utRef.current.linkKey, viewport: `${innerWidth}x${innerHeight}` });
  };
  const begin = () => {
    const mode = linkMode ?? 'task';
    update(s => ({ ...s, mode }));
    emit('ut_started', { mode, tasks: mode === 'task' ? UT_TASKS.map(t => `${t.id}@v${t.version}`) : [] });
    if (mode === 'task') startTask(0); else update(s => ({ ...s, phase: 'task' }));
  };
  /** 완료 응답·건너뛰기·종료 시점의 실제 상태. 참여자의 응답과 별개로 "그 순간 정말 성공 조건이 충족돼 있었는지"를 남긴다. */
  const checkAtClaim = (t: UtTask, how: 'submitted' | 'skipped' | 'test_ended') => {
    const r = utRef.current.runs[t.id];
    if (!r) return;
    const { win, doc } = frameParts();
    const loc = readLoc(win, doc) ?? locRef.current;
    const ev = evaluate(t.goal, buildCtx(r, loc, loc ? homeChip(doc) : null));
    if (ev.met && !r.goalAt) reachGoal(t, { ...ev.detail, facts: ev.facts });
    emit('ut_task_check', {
      how, goal_met: ev.met, facts: ev.facts, state: ev.detail,
      location: loc?.key ?? null, location_label: loc?.label ?? null,
      wrong_kinds: r.wrongKinds ?? [], last_locations: (r.locs ?? []).slice(-6).map(l => l.k),
    }, t.id);
  };
  const finishTask = (kind: 'submitted' | 'skipped') => {
    if (!task || !run) return;
    checkAtClaim(task, kind);
    const at = new Date().toISOString();
    const duration = run.startedAt ? Date.parse(at) - Date.parse(run.startedAt) : null;
    const goalNow = !!utRef.current.runs[task.id]?.goalAt;
    emit(kind === 'submitted' ? 'ut_task_submitted' : 'ut_task_skipped', { duration_ms: duration, goal_reached: goalNow, hints: run.hints ?? 0 }, task.id);
    update(s => ({ ...s, phase: 'feedback', runs: { ...s.runs, [task.id]: { ...s.runs[task.id], status: 'feedback', endedAt: at, ...(kind === 'skipped' ? { skipped: true } : {}) } } }));
  };
  const submitFeedback = () => {
    if (!task || !run) return;
    const skipped = !!run.skipped;
    if (draft.difficulty === null) { setNotice('난이도를 골라 주세요.'); return; }
    if (!skipped && task.followUp.required && !draft.answer.trim()) { setNotice('질문에 답을 적어 주세요.'); return; }
    setNotice('');
    emit('ut_task_feedback', { difficulty: draft.difficulty, question_id: task.followUp.id, answer: maskPersonalInfo(draft.answer.trim()), outcome: skipped ? 'skipped' : 'submitted' }, task.id);
    update(s => ({ ...s, runs: { ...s.runs, [task.id]: { ...s.runs[task.id], status: skipped ? 'skipped' : 'submitted' } } }));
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
  const endEarly = () => {
    if (task && run?.status === 'active') checkAtClaim(task, 'test_ended');
    if (task && run?.status === 'active') emit('ut_task_skipped', { duration_ms: run.startedAt ? Date.now() - Date.parse(run.startedAt) : null, goal_reached: !!run.goalAt, reason: 'test_ended' }, task.id);
    update(s => ({ ...s, phase: 'survey' }));
  };
  const submitSurvey = () => {
    const missing = SURVEY.filter(q => q.required && (survey[q.id] === undefined || survey[q.id] === ''));
    if (missing.length) { setNotice('필수 질문에 답해 주세요.'); return; }
    setNotice('');
    const answers = Object.fromEntries(SURVEY.map(q => [q.id, typeof survey[q.id] === 'string' ? maskPersonalInfo(String(survey[q.id])) : survey[q.id] ?? null]));
    emit('ut_survey_submitted', { survey_version: SURVEY_VERSION, answers });
    const at = new Date().toISOString();
    const runs = utRef.current.runs;
    emit('ut_completed', { tasks_submitted: Object.values(runs).filter(r => r.status === 'submitted').length, tasks_skipped: Object.values(runs).filter(r => r.status === 'skipped').length, goals_reached: Object.values(runs).filter(r => r.goalAt).length });
    update(s => ({ ...s, phase: 'done', completedAt: at }));
    void flush();
  };

  const sync = syncStatus();

  // ---- 화면 ----
  if (ut.phase === 'consent') {
    return <div className="ut-consent" role="dialog" aria-modal="true" aria-labelledby="ut-consent-title"><div>
      <h2 id="ut-consent-title">사용성 테스트 안내</h2>
      <p>서비스 개선을 위해 익명 참여자 ID, 화면 이동, 버튼 클릭, 태스크 수행 시간과 결과, 난이도 평가와 서술형 응답, 화면 녹화(입력 내용은 가림)를 수집합니다. 이름·연락처 같은 개인정보는 수집하지 않으며, 응답에도 적지 말아 주세요.</p>
      <p>참여 동의는 선택이에요. 동의하기 전에는 아무것도 기록하지 않아요.</p>
      {!ut.linkKey && <p className="ut-note" role="status">UT 전용 링크로 접속하지 않아 결과가 저장되지 않을 수 있어요. 진행자에게 받은 링크로 다시 접속해 주세요.</p>}
      <button className="ut-primary" onClick={() => consent(true)}>동의하고 시작하기</button>
      <button className="ut-secondary" onClick={() => consent(false)}>동의하지 않기</button>
    </div></div>;
  }
  if (ut.phase === 'declined') return null;
  if (ut.phase === 'intro') {
    const mode = linkMode ?? 'task';
    return <div className="ut-consent" role="dialog" aria-modal="true" aria-labelledby="ut-intro-title"><div>
      <h2 id="ut-intro-title">{mode === 'task' ? '테스트를 시작할게요' : '자유롭게 사용해 보세요'}</h2>
      {mode === 'task' ? <>
        <p>{SCENARIO_INTRO}</p>
        <p>모두 {UT_TASKS.length}개의 태스크가 차례로 나와요. 화면 아래 패널에서 태스크를 확인하고, 직접 해 본 뒤 <b>완료했어요</b>를 눌러 주세요. 어려우면 건너뛰거나 도움을 요청할 수 있어요. 정답은 없으니 평소처럼 사용해 주세요.</p>
      </> : <p>정해진 순서 없이 Plotto를 둘러봐 주세요. 다 둘러봤다면 패널의 <b>테스트 마치기</b>를 눌러 설문에 답해 주세요.</p>}
      <button className="ut-primary" onClick={begin}>시작하기</button>
    </div></div>;
  }
  if (ut.phase === 'done') {
    return <aside className="ut-quest" aria-label="테스트 안내"><section className="ut-card ut-card-static"><h2>참여해 주셔서 감사해요!</h2><p>응답이 저장됐어요. 이 창은 닫으셔도 돼요.</p>{sync.pending > 0 && <p className="ut-note" role="status">기록 {sync.pending}건을 보내는 중이에요. 잠시 뒤 닫아 주세요.</p>}</section></aside>;
  }

  const count = ut.mode === 'task' ? `${Math.min(ut.taskIndex + 1, UT_TASKS.length)}/${UT_TASKS.length}` : '';
  return <aside className="ut-quest" aria-label="테스트 태스크">
    <button className="ut-toggle" onClick={() => setOpen(!open)} aria-expanded={open}>{ut.phase === 'survey' ? '설문' : ut.mode === 'task' ? `태스크 ${count}` : '자유 사용'} {open ? '×' : '⌃'}</button>
    {open && <section className="ut-card">
      <div className="ut-heading"><strong>{ut.phase === 'survey' ? '마지막 설문' : ut.mode === 'task' ? '테스트 태스크' : '자유 사용 테스트'}</strong><button onClick={() => setOpen(false)} aria-label="패널 접기">×</button></div>

      {ut.phase === 'task' && ut.mode === 'free' && <>
        <h2>자유롭게 둘러봐 주세요</h2><p>궁금한 기능을 눌러 보고, 다 둘러봤다면 마쳐 주세요.</p>
        <button className="ut-primary" onClick={() => update(s => ({ ...s, phase: 'survey' }))}>테스트 마치기</button>
      </>}

      {ut.phase === 'task' && task && <>
        <p className="ut-count">TASK {String(task.order).padStart(2, '0')} · {task.title}</p>
        <h2 className="ut-prompt">{task.prompt}</h2>
        {hintOpen ? <>
          <p role="status">도움 요청을 기록했어요. 어디에서 막혔는지 적어 주시면 분석에 도움이 돼요. 계속 시도하거나 건너뛸 수 있어요.</p>
          <label htmlFor="ut-hint">어디에서 막혔나요? (선택)</label>
          <textarea id="ut-hint" data-ut-mask value={hintNote} onChange={e => setHintNote(e.target.value)} placeholder="예: 어떤 메뉴를 눌러야 할지 모르겠어요" />
          <button className="ut-secondary" onClick={sendHintNote}>{hintNote.trim() ? '보내고 계속하기' : '계속하기'}</button>
        </> : <>
          <button className="ut-primary" onClick={() => finishTask('submitted')}>완료했어요</button>
          <div className="ut-actions"><button onClick={() => finishTask('skipped')}>건너뛰기</button><button onClick={requestHint}>도움 요청</button><button onClick={endEarly}>테스트 종료</button></div>
        </>}
      </>}

      {ut.phase === 'feedback' && task && <>
        <p className="ut-count">TASK {String(task.order).padStart(2, '0')} · {task.title}</p>
        <label>{DIFFICULTY_QUESTION}</label>
        <div className="ut-scale" role="radiogroup" aria-label={DIFFICULTY_QUESTION}>{DIFFICULTY_LABELS.map((l, i) => <button key={l} role="radio" aria-checked={draft.difficulty === i + 1} className={draft.difficulty === i + 1 ? 'on' : ''} onClick={() => setDraft({ ...draft, difficulty: i + 1 })}><b>{i + 1}</b><small>{l}</small></button>)}</div>
        <label htmlFor="ut-answer">{task.followUp.question}{task.followUp.required && !run?.skipped ? '' : ' (선택)'}</label>
        <textarea id="ut-answer" data-ut-mask value={draft.answer} onChange={e => setDraft({ ...draft, answer: e.target.value })} placeholder="자유롭게 적어 주세요. 개인정보는 적지 말아 주세요." />
        {notice && <p role="alert" className="ut-alert">{notice}</p>}
        <button className="ut-primary" onClick={submitFeedback}>{ut.taskIndex + 1 < UT_TASKS.length ? '다음 태스크' : '설문으로'}</button>
      </>}

      {ut.phase === 'survey' && <>
        <h2>테스트가 어떠셨나요?</h2>
        {SURVEY.map(q => <div key={q.id}>
          <label htmlFor={`ut-${q.id}`}>{q.question}{q.required ? '' : ' (선택)'}</label>
          {q.kind === 'scale'
            ? <div className="ut-scale" role="radiogroup" aria-label={q.question}>{[1, 2, 3, 4, 5].map(n => <button key={n} role="radio" aria-checked={survey[q.id] === n} className={survey[q.id] === n ? 'on' : ''} onClick={() => setSurvey({ ...survey, [q.id]: n })}><b>{n}</b><small>{n === 1 ? '전혀 아님' : n === 5 ? '매우 그렇다' : ''}</small></button>)}</div>
            : <textarea id={`ut-${q.id}`} data-ut-mask value={String(survey[q.id] ?? '')} onChange={e => setSurvey({ ...survey, [q.id]: e.target.value })} />}
        </div>)}
        <p className="ut-note">응답은 테스트 운영자에게 전달돼요. 개인정보는 입력하지 말아 주세요.</p>
        {notice && <p role="alert" className="ut-alert">{notice}</p>}
        <button className="ut-primary" onClick={submitSurvey}>테스트 마치기</button>
      </>}
      {!POSTHOG_KEY && import.meta.env.DEV && <p className="ut-note">개발 모드: PostHog 키 없음(저장소로만 기록)</p>}
    </section>}
  </aside>;
}

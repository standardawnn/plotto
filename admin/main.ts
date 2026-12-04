/**
 * Plotto UT 백오피스 (/admin). 기존 백오피스(plotto-admin-ut-demo)의 레이아웃·클래스를 그대로 쓰고, 예시 데이터를 실제 수집 데이터로 바꿨다.
 * - 데이터: /api/admin/events (관리자 쿠키 필요). 4초마다 마지막 수신 시각 이후만 받아 event_id 로 합친다.
 * - 계산: shared/ut/aggregate.ts (참여 화면·서버와 같은 정의)
 * - 기록이 없으면 빈 상태를 보여 준다. 가상의 수치를 만들지 않는다.
 */
import { overview, summarizeSessions, type SessionSummary, type StoredEvent, type TaskResult, type TaskStats } from '../shared/ut/aggregate';
import { VERDICT_LABEL, type Verdict } from '../shared/ut/judge';
import { ANSWER_LABEL } from '../shared/ut/answerCheck';

type Meta = { purpose: string; startStateDetail: string; successCriteria: string; wrongTargets: string[]; answerCriteria: string; metrics: string[]; mismatches: string[] } | null;
type TaskDef = { id: string; version: number; order: number; title: string; prompt: string; required: boolean; goal: string; followUp: { id: string; question: string }; meta: Meta };
type Config = { store: string | null; posthog_forward?: boolean; posthog_project_id: string | null; posthog_ui_host: string; posthog_query_enabled: boolean; link_keys: number };
type SurveyQ = { id: string; kind: 'scale' | 'text'; question: string };

const POLL_MS = 4000;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v * 100)}%`);
const dur = (ms: number | null | undefined) => { if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'; const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초` : `${s}초`; };
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const ago = (iso: string | null | undefined) => { if (!iso) return '—'; const s = Math.round((Date.now() - Date.parse(iso)) / 1000); return s < 60 ? `${Math.max(0, s)}초 전` : s < 3600 ? `${Math.floor(s / 60)}분 전` : `${Math.floor(s / 3600)}시간 전`; };
const STATUS: Record<string, string> = { active: '접속 중', idle: '멈춤', completed: '완료', abandoned: '중단·이탈' };

let tasks: TaskDef[] = [];
let survey: SurveyQ[] = [];
let config: Config | null = null;
const events = new Map<string, StoredEvent>();
let cursor: string | null = null;
let lastOk: string | null = null;
let lastError = '';
let posthogSync: { enabled: boolean; ok?: boolean; checked_at?: string; sessions?: { ut_session_id: string; count: number; last: string }[] } | null = null;
let sessions: SessionSummary[] = [];
let page = 'live';
let device = '전체 기기';
let verdictFilter = 'all';
let falseOnly = false;
let search = '';
let openSession: string | null = null;
let timer: number | undefined;
let from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin', ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  if (r.status === 401) { stop(); showLogin(); throw new Error('unauthorized'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as T;
}

function menus() {
  return [
    { id: 'live', label: '실시간 모니터링', icon: '◉' },
    { id: 'overview', label: '대시보드', icon: '▦' },
    { id: 'participants', label: '참여자', icon: '♙' },
    ...tasks.map(t => ({ id: t.id, label: `${t.id.replace('T', '')}. ${t.title}`, icon: '▤' })),
    { id: 'reviews', label: '피드백 · 설문', icon: '☷' },
    { id: 'tasks-def', label: '태스크 정의', icon: '☰' },
  ];
}

// ---------- 로그인 ----------
async function boot() {
  const st = await fetch('/api/admin/auth', { credentials: 'same-origin' }).then(r => r.json()).catch(() => ({ configured: false, authenticated: false }));
  if (!st.configured) { notice('🔒', '관리자 인증이 설정되지 않았어요', '서버 환경변수 UT_ADMIN_PASSWORD, UT_ADMIN_SECRET 를 설정한 뒤 다시 배포해 주세요.'); $('#page').innerHTML = ''; return; }
  if (!st.authenticated) { showLogin(); return; }
  await start();
}

function notice(icon: string, title: string, body: string, extra = '') {
  $('#notice').innerHTML = `<span>${icon}</span><div><strong>${esc(title)}</strong><p>${esc(body)}</p></div>${extra}`;
}

function showLogin() {
  $('#navigation').innerHTML = '';
  notice('🔒', '관리자 전용', '승인된 관리자만 UT 기록을 볼 수 있어요.');
  $('#page').innerHTML = `<div class="page-heading"><div><div class="eyebrow">PLOTTO RESEARCH</div><h1>관리자 로그인</h1><p>관리자 비밀번호가 필요해요.</p></div></div><section class="panel login-card" style="max-width:420px"><form id="login-form"><label>비밀번호<input required type="password" id="password" autocomplete="current-password" class="search" style="display:block;width:100%;margin:8px 0 18px"></label><button class="export" type="submit">로그인</button><p id="error" class="method" role="alert"></p></form></section>`;
  $('#login-form').onsubmit = async e => {
    e.preventDefault();
    const r = await fetch('/api/admin/auth', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'login', password: $<HTMLInputElement>('#password').value }) });
    if (r.ok) { await start(); return; }
    $('#error').textContent = r.status === 429 ? '시도가 많아 잠시 잠겼어요. 5분 뒤 다시 시도해 주세요.' : '로그인하지 못했어요. 비밀번호를 확인해 주세요.';
  };
}

async function start() {
  const def = await api<{ tasks: TaskDef[]; survey: SurveyQ[]; config: Config }>('/api/admin/tasks');
  tasks = def.tasks; survey = def.survey; config = def.config;
  events.clear(); cursor = null;
  await poll();
  void checkPosthog();
  stop();
  timer = window.setInterval(() => { void poll(); }, POLL_MS);
  window.setInterval(() => { void checkPosthog(); }, 30_000);
}
function stop() { if (timer !== undefined) clearInterval(timer); timer = undefined; }

// ---------- 데이터 ----------
async function poll() {
  try {
    const q = new URLSearchParams({ from: new Date(from).toISOString() });
    if (cursor) q.set('after', cursor);
    const data = await api<{ events: StoredEvent[]; server_time: string }>(`/api/admin/events?${q}`);
    for (const e of data.events) {
      events.set(e.event_id, e);
      if (e.received_at && (!cursor || e.received_at > cursor)) cursor = e.received_at;
    }
    lastOk = data.server_time; lastError = '';
  } catch (err) {
    if ((err as Error).message !== 'unauthorized') lastError = (err as Error).message;
  }
  sessions = summarizeSessions([...events.values()]);
  render();
}

async function checkPosthog() {
  try { posthogSync = await api('/api/admin/posthog?' + new URLSearchParams({ from: new Date(from).toISOString() })); } catch { posthogSync = { enabled: true, ok: false }; }
  render();
}

const filtered = () => sessions.filter(s => !falseOnly || s.verdicts.false_success > 0).filter(s => device === '전체 기기' || (device === '모바일' ? s.device === 'mobile' : s.device === 'desktop'))
  .filter(s => !search || s.participant_id.toLowerCase().includes(search.toLowerCase()) || s.ut_session_id.startsWith(search.toLowerCase()));

function replayLinks(s: SessionSummary) {
  if (!config?.posthog_project_id || !s.posthog_session_ids.length) return '<span class="method">녹화 없음</span>';
  return s.posthog_session_ids.map((id, i) => `<a target="_blank" rel="noopener" href="${esc(config!.posthog_ui_host)}/project/${esc(config!.posthog_project_id)}/replay/${encodeURIComponent(id)}">Replay${s.posthog_session_ids.length > 1 ? ' ' + (i + 1) : ''} ↗</a>`).join(' · ');
}

function syncBox() {
  const storeCount = [...events.values()].filter(e => e.event !== 'ut_heartbeat' && (config?.posthog_forward || e.event !== 'ut_task_verdict')).length;
  let ph = 'PostHog 조회 미설정';
  if (posthogSync?.enabled && posthogSync.ok) {
    const n = (posthogSync.sessions ?? []).reduce((a, s) => a + s.count, 0);
    ph = `PostHog <b>${n}</b> / 저장소 <b>${storeCount}</b> · ${time(posthogSync.checked_at)} 확인`;
  } else if (posthogSync?.enabled) ph = 'PostHog 조회 실패';
  return `<div class="sync"><span class="chip">${lastError ? `⚠ 갱신 실패(${esc(lastError)})` : `● 자동 갱신 ${POLL_MS / 1000}초`} · 마지막 갱신 <b>${time(lastOk)}</b></span><span class="chip" title="PostHog 는 수집·처리 지연으로 저장소보다 늦게 반영될 수 있어요(ut_heartbeat 제외).">${ph}</span><button id="refresh" class="export">새로고침</button><button id="logout" class="export">로그아웃</button></div>`;
}

// ---------- 공통 조각 ----------
const header = (eyebrow: string, title: string, description: string) => `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="heading-actions"><label class="select-wrap"><span>기간</span><input type="date" id="from" value="${from}" style="border:0;background:transparent;color:#4c5870;padding:9px 0"></label><label class="select-wrap"><span>기기</span><select id="device">${['전체 기기', '모바일', '데스크톱'].map(d => `<option ${device === d ? 'selected' : ''}>${d}</option>`).join('')}</select></label><button class="export" id="export">↓ <span>CSV 내보내기</span></button></div></div>`;
const metric = (label: string, value: string, sub: string, icon: string) => `<article class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon}</span></div><strong>${value}</strong><small>${sub}</small></article>`;
const empty = (msg: string, cols = 1) => (cols > 1 ? `<tr><td colspan="${cols}" class="empty">${esc(msg)}</td></tr>` : `<p class="empty">${esc(msg)}</p>`);
const taskTitle = (id: string | null) => { const t = tasks.find(x => x.id === id); return t ? `${t.id} ${t.title}` : '—'; };
function statusBadge(s: SessionSummary) {
  const cls = s.status === 'completed' ? 'success' : s.status === 'active' ? 'info' : s.status === 'idle' ? 'warn' : 'fail';
  return `<span class="badge ${cls}"><span class="dot ${s.status}"></span>${STATUS[s.status]}</span>`;
}
const VCLS: Record<Verdict, string> = { success: 'success', false_success: 'fake', unaware_success: 'warn', failure: 'fail', in_progress: 'info', not_started: 'progress' };
const CLAIM: Record<string, string> = { submitted: '완료 버튼', skipped: '건너뛰기', none: '응답 없음' };
function verdictBadge(r: TaskResult) {
  if (r.attempts === 0) return '<span class="badge progress">기록 없음</span>';
  return `<span class="badge ${VCLS[r.verdict]}">${esc(VERDICT_LABEL[r.verdict])}</span>${r.recovered ? ' <span class="badge info">복귀 성공</span>' : ''}${r.wrong_targets.length ? ` <span class="badge warn" title="유사·잘못된 화면/대상 접근">잘못된 대상 ${r.wrong_targets.length}</span>` : ''}`;
}
function answerBadge(r: TaskResult) {
  const a = r.answer_check;
  if (a.status === 'not_required' || r.attempts === 0) return '';
  return `<span class="badge ${a.status === 'correct' ? 'success' : a.status === 'partial' ? 'warn' : a.status === 'incorrect' ? 'fail' : 'progress'}" title="${esc(a.note)}">답변 ${esc(ANSWER_LABEL[a.status])}</span>`;
}
/** 참여자의 응답(주관)과 앱 상태로 확인한 성공(객관)을 나란히 보여 준다. */
function resultBadge(r: TaskResult) {
  if (r.attempts === 0) return '<span class="badge progress">기록 없음</span>';
  const actual = r.goal_met_at_claim || (r.outcome === 'in_progress' && r.goal_reached);
  return `${verdictBadge(r)} <span class="badge ${actual ? 'success' : 'fail'}">실제 ${actual ? '성공' : '미충족'}${r.pre_satisfied ? '(시작 시)' : ''}</span> <span class="badge progress">응답 ${esc(r.outcome === 'in_progress' ? '전' : CLAIM[r.claim])}</span> ${answerBadge(r)}`;
}
/** 판정 근거: 이동 경로, 마지막 화면, 응답 시점 위치, 근거, 잘못된 대상, 답변 평가 */
function evidenceBlock(r: TaskResult) {
  if (r.attempts === 0) return '';
  const path = r.path.map(p => p.label);
  const compact: string[] = [];
  for (const p of path) if (compact[compact.length - 1] !== p) compact.push(p);
  const a = r.answer_check;
  const li = (t: string) => `<li>${t}</li>`;
  return `<div class="evidence"><ul>
    ${li(`<b>판정</b> ${esc(r.verdict_label)} — ${esc(r.verdict_reasons.join(' / ') || '진행 중')}`)}
    ${li(`<b>이동 경로</b> ${compact.length ? esc(compact.join(' → ')) : '기록 없음'}`)}
    ${li(`<b>마지막 화면</b> ${esc(r.last_location ?? '—')}${r.claim_location_label ? ` · <b>응답 시점 화면</b> ${esc(r.claim_location_label)}` : ''}`)}
    ${li(`<b>실제 성공 근거</b> ${r.evidence.length ? esc(r.evidence.join(' · ')) : '아직 근거가 기록되지 않았어요'}`)}
    ${r.wrong_targets.length ? li(`<b>유사·잘못된 화면/대상</b> ${esc(r.wrong_targets.map(w => `${w.label} (${time(w.at)})`).join(' · '))}`) : ''}
    ${r.claim !== 'none' || r.outcome === 'in_progress' ? li(`<b>참여자 응답</b> ${esc(CLAIM[r.claim])}${r.claimed_at ? ` (${time(r.claimed_at)})` : ''} · 응답 시점 성공 조건 ${r.goal_met_at_claim ? '충족' : '미충족'}`) : ''}
    ${a.status !== 'not_required' ? li(`<b>답변 정확도(자동 판정·참고)</b> ${esc(ANSWER_LABEL[a.status])}${a.matched.length ? ` · 맞은 항목: ${esc(a.matched.join(', '))}` : ''}${a.missing.length && a.status !== 'correct' ? ` · 빠진 항목: ${esc(a.missing.join(', '))}` : ''}<br><span class="method">${esc(a.note)}</span>`) : ''}
  </ul></div>`;
}
function sessionTable(list: SessionSummary[], live = false) {
  const head = live
    ? '<th>참여자</th><th>상태</th><th>현재 태스크</th><th>태스크 경과</th><th>진행률</th><th>현재 화면</th><th>마지막 활동</th><th>Replay</th>'
    : '<th>참여자</th><th>시작</th><th>모드·기기</th><th>진행률</th><th>실제 성공</th><th>오인 성공</th><th>상태</th><th>Replay</th>';
  const rows = list.map(s => {
    const prog = s.test_mode === 'free' ? '자유 사용' : `${s.tasks_done} / ${s.tasks_total}`;
    const pid = `<td><span class="person-icon">${esc(s.participant_id.slice(-2))}</span><strong>${esc(s.participant_id)}</strong></td>`;
    return live
      ? `<tr class="participant-row" data-session="${esc(s.ut_session_id)}" tabindex="0">${pid}<td>${statusBadge(s)}</td><td>${esc(s.current_task_id ? taskTitle(s.current_task_id) : s.completed_at ? '종료' : s.started_at ? (s.test_mode === 'free' ? '자유 사용' : '평가·설문') : '동의 후 대기')}</td><td>${s.current_task_started_at ? dur(Date.now() - Date.parse(s.current_task_started_at)) : '—'}</td><td>${prog}</td><td>${esc((s.current_task_id ? s.tasks.find(x => x.task_id === s.current_task_id)?.last_location : null) ?? s.current_screen ?? '—')}</td><td>${ago(s.last_activity_at)}</td><td>${replayLinks(s)}</td></tr>`
      : `<tr class="participant-row" data-session="${esc(s.ut_session_id)}" tabindex="0">${pid}<td>${dateTime(s.started_at ?? s.consent_at)}</td><td>${s.test_mode === 'free' ? '자유' : '태스크'} · ${s.device === 'mobile' ? '모바일' : '데스크톱'}</td><td>${prog}</td><td>${s.test_mode === 'free' ? '—' : `${s.verdicts.success} / ${s.tasks_total}`}</td><td>${s.test_mode === 'free' ? '—' : s.verdicts.false_success ? `<span class="badge fake">${s.verdicts.false_success}건</span>` : '0'}</td><td>${statusBadge(s)}</td><td>${replayLinks(s)}</td></tr>`;
  }).join('');
  return `<div class="table-scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows || empty('아직 수집된 참여 기록이 없어요.', 8)}</tbody></table></div>`;
}

// ---------- 페이지 ----------
function livePage(list: SessionSummary[]) {
  const active = list.filter(s => s.status === 'active');
  const running = list.filter(s => !s.completed_at && s.status !== 'abandoned');
  const recent = [...events.values()].filter(e => e.event !== 'ut_heartbeat').sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)).slice(0, 15);
  const ov = overview(list);
  return `${header('LIVE MONITORING', '실시간 모니터링', '참여자 행동이 들어오는 대로 자동으로 갱신돼요.')}
  <div class="metrics">${metric('지금 접속 중', `${active.length}명`, '최근 1분 안에 활동', '◉')}${metric('테스트 진행 중', `${running.length}명`, '완료·이탈 제외', '▶')}${metric('테스트 완료', `${ov.completed}명`, `시작 ${ov.started}명 기준 ${pct(ov.completion_rate)}`, '✓')}${metric('전체 태스크 진행률', list.length ? pct(list.reduce((a, s) => a + s.tasks_done, 0) / Math.max(1, list.reduce((a, s) => a + s.tasks_total, 0))) : '—', '제출·건너뜀 / 전체 태스크', '▦')}</div>
  <section class="panel"><div class="panel-head"><div><span class="overline">PARTICIPANTS NOW</span><h2>참여자별 현재 상태</h2><p>행을 선택하면 태스크별 결과와 응답을 볼 수 있어요.</p></div><span class="chip">${list.length}개 세션</span></div>${sessionTable(list, true)}</section>
  <div class="grid detail-grid"><section class="panel"><div class="panel-head"><div><span class="overline">RECENT ACTIONS</span><h2>최근 사용자 행동</h2><p>모든 참여자 기준 최신 15건</p></div></div><ul class="mini-list">${recent.map(e => `<li><span><b>${esc(e.participant_id)}</b> · ${esc(labelOf(e))}</span><span>${time(e.occurred_at)}</span></li>`).join('') || '<li>아직 기록이 없어요.</li>'}</ul></section>
  <section class="panel"><div class="panel-head"><div><span class="overline">TASK STATUS</span><h2>태스크별 실제 성공</h2><p>앱 상태로 판정한 성공 / 시작한 세션</p></div></div>${funnel(ov.tasks)}</section></div>`;
}

function labelOf(e: StoredEvent) {
  const p = (e.props || {}) as Record<string, unknown>;
  const t = e.task_id ? `${e.task_id} ` : '';
  switch (e.event) {
    case 'ut_click': return `${t}클릭 · ${p.label ?? ''}`;
    case 'ut_rage_click': return `${t}반복 클릭 · ${p.label ?? ''}`;
    case 'ut_screen_viewed': return `${t}화면 · ${p.screen ?? e.screen ?? ''}`;
    case 'ut_task_started': return `${t}시작`;
    case 'ut_task_goal_reached': return `${t}성공 조건 충족${p.pre_satisfied ? '(시작 시)' : ''}`;
    case 'ut_task_submitted': return `${t}완료 버튼`;
    case 'ut_task_skipped': return `${t}건너뛰기`;
    case 'ut_hint_requested': return `${t}도움 요청`;
    case 'ut_state_reset': return `${t}시작 상태 ${p.forced ? '강제 복구' : '확인'}`;
    case 'ut_task_feedback': return `${t}난이도 ${p.difficulty ?? '—'} · 응답 제출`;
    case 'ut_app_event': return `${t}앱 · ${p.name ?? ''}`;
    case 'ut_location': return `${t}위치 · ${p.label ?? p.key ?? ''}`;
    case 'ut_wrong_target': return `${t}유사·잘못된 대상 · ${p.label ?? p.kind ?? ''}`;
    case 'ut_task_check': return `${t}응답 시점 확인 · 성공 조건 ${p.goal_met ? '충족' : '미충족'}`;
    case 'ut_task_verdict': return `${t}판정 · ${VERDICT_LABEL[(p.verdict as Verdict) ?? 'failure'] ?? p.verdict}`;
    case 'ut_consent_given': return '참여 동의';
    case 'ut_started': return '테스트 시작';
    case 'ut_survey_submitted': return '사후 설문 제출';
    case 'ut_completed': return '테스트 종료';
    case 'ut_abandoned': return '페이지 이탈';
    default: return e.event;
  }
}

function funnel(stats: TaskStats[]) {
  return `<div class="funnel">${stats.map(s => `<button class="funnel-row" data-page="${s.task_id}"><span class="step-no">${s.task_id}</span><span class="funnel-label">${esc(s.title)}</span><span class="bar-track"><span class="bar" style="width:${s.success_rate === null ? 0 : Math.round(s.success_rate * 100)}%"></span></span><strong>${s.goal_reached}/${s.started}</strong><span class="funnel-pct">${pct(s.success_rate)}</span><span class="arrow">↗</span></button>`).join('')}</div>`;
}

function overviewPage(list: SessionSummary[]) {
  const ov = overview(list);
  const ended = ov.tasks.filter(t => t.median_ms !== null);
  return `${header('UT OVERVIEW', '테스트 현황', '참여자의 여정을 한눈에 살펴보세요.')}
  <div class="metrics">${metric('전체 참여자', `${ov.participants}명`, `${ov.sessions}개 세션`, '♙')}${metric('테스트 완료율', pct(ov.completion_rate), `${ov.completed}명 완료 / ${ov.started}명 시작`, '✓')}${metric('평균 태스크 성공률', ov.tasks.some(t => t.started) ? pct(ov.tasks.filter(t => t.started).reduce((a, t) => a + (t.success_rate ?? 0), 0) / ov.tasks.filter(t => t.started).length) : '—', '앱 상태로 판정한 실제 성공', '↗')}${metric('평균 난이도', ov.difficulty_avg === null ? '—' : `${ov.difficulty_avg} / 5`, '5 = 매우 쉬움', '☆')}</div>
  <div class="grid"><section class="panel funnel-panel"><div class="panel-head"><div><span class="overline">PARTICIPANT JOURNEY</span><h2>태스크별 실제 성공률</h2><p>성공 조건 충족 / 태스크를 시작한 세션</p></div><span class="chip">태스크 모드 기준</span></div>${funnel(ov.tasks)}<div class="panel-foot">항목을 선택하면 자세한 지표를 볼 수 있어요 <span>↗</span></div></section>
  <section class="panel insights"><div class="panel-head"><div><span class="overline">RESEARCH NOTES</span><h2>오인 성공 (완료 버튼 ≠ 실제 성공)</h2><p>완료로 응답했지만 성공 조건은 충족하지 못한 경우, 성공했는데 완료로 응답하지 않은 경우</p></div></div>${ov.tasks.filter(t => t.verdicts.false_success || t.verdicts.unaware_success).map(t => `<div class="insight"><span class="insight-icon purple">!</span><div><strong>${t.task_id} ${esc(t.title)}</strong><p>오인 성공 ${t.verdicts.false_success}명 · 성공 미인지 ${t.verdicts.unaware_success}명 (끝낸 ${t.verdicts.success + t.verdicts.false_success + t.verdicts.unaware_success + t.verdicts.failure}명 중)</p></div></div>`).join('') || '<p class="method">해당하는 기록이 없어요.</p>'}<div class="insight"><span class="insight-icon blue">◷</span><div><strong>중앙 수행 시간이 가장 긴 태스크</strong><p>${ended.length ? (() => { const t = [...ended].sort((a, b) => b.median_ms! - a.median_ms!)[0]; return `${t.task_id} ${esc(t.title)} · ${dur(t.median_ms)}`; })() : '아직 기록이 없어요.'}</p></div></div><button class="text-link" data-page="reviews">피드백 살펴보기 <span>→</span></button></section></div>
  <section class="panel recent"><div class="panel-head"><div><span class="overline">TASK METRICS</span><h2>태스크별 지표</h2><p>시간은 시작부터 완료·건너뛰기까지</p></div></div><div class="table-scroll"><table><thead><tr><th>태스크</th><th>시작</th><th>실제 성공</th><th>정상 성공</th><th>오인 성공</th><th>성공 미인지</th><th>실패</th><th>복귀 성공</th><th>건너뜀</th><th>평균 시간</th><th>중앙 시간</th><th>난이도</th><th>도움 요청</th><th>반복 클릭</th><th>이탈</th><th>강제 복구</th></tr></thead><tbody>${ov.tasks.map(t => `<tr class="participant-row" data-page="${t.task_id}"><td><strong>${t.task_id}</strong> ${esc(t.title)}</td><td>${t.started}</td><td>${t.goal_reached} (${pct(t.success_rate)})</td><td>${t.verdicts.success}</td><td>${t.verdicts.false_success ? `<span class="badge fake">${t.verdicts.false_success}</span>` : 0}</td><td>${t.verdicts.unaware_success}</td><td>${t.verdicts.failure}</td><td>${t.recovered}</td><td>${t.skipped}</td><td>${dur(t.avg_ms)}</td><td>${dur(t.median_ms)}</td><td>${t.avg_difficulty ?? '—'}</td><td>${t.hints}</td><td>${t.rage_clicks}</td><td>${t.dropped_here}</td><td>${t.forced_resets}</td></tr>`).join('')}</tbody></table></div></section>
  <section class="panel recent"><div class="panel-head"><div><span class="overline">RECENT ACTIVITY</span><h2>최근 참여자</h2><p>참여자를 선택해 세부 기록을 확인해요.</p></div><button class="text-link" data-page="participants">전체 보기 →</button></div>${sessionTable(list.slice(0, 5))}</section>`;
}

function participantsPage(list: SessionSummary[]) {
  return `${header('PARTICIPANTS', '참여자', '참여자별 진행 상태와 태스크 결과를 확인해요.')}<section class="panel list-panel"><div class="panel-head"><div><h2>참여자 목록 <span class="count">${list.length}</span></h2><p>행을 선택하면 참여자별 기록이 열려요.</p></div><label class="method" style="margin-left:auto"><input id="false-only" type="checkbox" ${falseOnly ? 'checked' : ''}> 오인 성공이 있는 참여자만</label><input id="search" class="search" placeholder="⌕  참여자 ID 검색" value="${esc(search)}"></div>${sessionTable(list)}</section>`;
}

function taskPage(list: SessionSummary[], def: TaskDef) {
  const st = overview(list).tasks.find(t => t.task_id === def.id)!;
  const rows = list.map(s => ({ s, r: s.tasks.find(t => t.task_id === def.id)! })).filter(x => x.r.attempts > 0)
    .filter(x => verdictFilter === 'all' || (verdictFilter === 'recovered' ? x.r.recovered : x.r.verdict === verdictFilter));
  const m = def.meta;
  return `${header('TASK ANALYSIS', `${def.id} ${def.title}`, `v${def.version} · ${def.required ? '필수' : '선택'} 태스크`)}
  <div class="question-box"><span>?</span><div><small>참여자에게 보인 태스크</small><strong>${esc(def.prompt)}</strong></div></div>
  <div class="metrics">${metric('실제 성공률', pct(st.success_rate), `${st.goal_reached}명 충족 / ${st.started}명 시작`, '↗')}${metric('정상 성공', `${st.verdicts.success}명`, `복귀 성공 ${st.recovered}명 포함`, '✓')}${metric('오인 성공', `${st.verdicts.false_success}명`, `끝낸 참여자 중 ${pct(st.false_success_rate)}`, '!')}${metric('성공 미인지', `${st.verdicts.unaware_success}명`, `실패 ${st.verdicts.failure}명`, '?')}${metric('중앙 수행 시간', dur(st.median_ms), `평균 ${dur(st.avg_ms)}`, '◷')}${metric('평균 난이도', st.avg_difficulty === null ? '—' : `${st.avg_difficulty} / 5`, `건너뜀 ${st.skipped} · 도움 ${st.hints} · 이탈 ${st.dropped_here}`, '☆')}</div>
  <div class="grid detail-grid"><section class="panel"><div class="panel-head"><div><span class="overline">FIRST CLICK · PATH</span><h2>최초 클릭과 탐색 경로</h2><p>태스크 시작 후 첫 클릭, 화면 이동 순서(앞 5개)</p></div></div><h3 class="method" style="margin-top:0">최초 클릭</h3><ul class="mini-list">${st.first_clicks.map(f => `<li><span>${esc(f.label)}</span><b>${f.count}명</b></li>`).join('') || '<li>기록 없음</li>'}</ul><h3 class="method">탐색 경로</h3><ul class="mini-list">${st.top_paths.map(p => `<li><span>${esc(p.path)}</span><b>${p.count}명</b></li>`).join('') || '<li>기록 없음</li>'}</ul><p class="method">반복 클릭 ${st.rage_clicks}회 · 강제 복구 ${st.forced_resets}회</p></section>
  <section class="panel"><div class="panel-head"><div><span class="overline">INTERNAL</span><h2>검증 기준 (팀 내부용)</h2><p>참여자에게 보이지 않아요.</p></div></div>${m ? `<div class="meta-box"><b>검증 목적</b> ${esc(m.purpose)}<br><b>시작 상태</b> ${esc(m.startStateDetail)}<br><b>실제 성공 조건</b> ${esc(m.successCriteria)}<br><b>오인하기 쉬운 유사·잘못된 대상</b> ${esc(m.wrongTargets.join(' / '))}<br><b>이해 평가 기준</b> ${esc(m.answerCriteria)}<br><b>측정 항목</b> ${esc(m.metrics.join(', '))}${m.mismatches.length ? `<br><b>구현과의 불일치</b><ul>${m.mismatches.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : '<p class="method">메타데이터가 없어요.</p>'}</section></div>
  <section class="panel recent"><div class="panel-head"><div><span class="overline">RESPONSES</span><h2>참여자별 결과와 응답</h2><p>${esc(def.followUp.question)}</p></div><select id="verdict-filter" class="select-wrap" aria-label="판정 필터">${[['all', '모든 판정'], ['success', '정상 성공'], ['false_success', '오인 성공'], ['unaware_success', '성공 미인지'], ['failure', '실패'], ['recovered', '복귀 성공']].map(([v, l]) => `<option value="${v}" ${verdictFilter === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div><div class="answers">${rows.map(({ s, r }) => `<article class="answer"><div><strong>${esc(s.participant_id)}</strong>${resultBadge(r)}<span>${dur(r.duration_ms)} · 난이도 ${r.difficulty ?? '—'} · 클릭 ${r.clicks}${r.forced_resets ? ` · 강제 복구 ${r.forced_resets}` : ''}</span><button class="text-link" data-session="${esc(s.ut_session_id)}" style="margin-left:auto">상세 →</button></div><p>${r.answer ? esc(r.answer) : '<span class="method">서술형 응답 없음</span>'}</p>${evidenceBlock(r)}</article>`).join('') || empty('이 태스크를 시작한 참여자가 아직 없어요.')}</div></section>`;
}

function reviewsPage(list: SessionSummary[]) {
  const withSurvey = list.filter(s => s.survey);
  const scale = (id: string) => { const v = withSurvey.map(s => Number((s.survey as Record<string, unknown>)[id])).filter(Number.isFinite); return v.length ? (v.reduce((a, b) => a + b, 0) / v.length).toFixed(1) + ' / 5' : '—'; };
  const scaleQs = survey.filter(q => q.kind === 'scale'), textQs = survey.filter(q => q.kind === 'text');
  return `${header('FEEDBACK', '피드백 · 설문', '참여자가 직접 남긴 평가와 의견이에요.')}
  <div class="metrics three">${metric('설문 응답', `${withSurvey.length}명`, '사후 설문 제출 기준', '☷')}${scaleQs.map(q => metric(esc(q.question), scale(q.id), '응답자 평균', '☆')).join('')}</div>
  ${textQs.map(q => `<section class="panel recent"><div class="panel-head"><div><h2>${esc(q.question)}</h2></div></div><div class="review-list">${withSurvey.filter(s => (s.survey as Record<string, unknown>)[q.id]).map(s => `<article class="review"><div><span class="person-icon">${esc(s.participant_id.slice(-2))}</span><strong>${esc(s.participant_id)}</strong><span>${dateTime(s.completed_at)}</span></div><p>“${esc((s.survey as Record<string, unknown>)[q.id])}”</p><button data-session="${esc(s.ut_session_id)}">참여자 상세 보기 →</button></article>`).join('') || '<p class="empty">아직 응답이 없어요.</p>'}</div></section>`).join('')}
  <section class="panel recent"><div class="panel-head"><div><h2>도움 요청 메모</h2><p>참여자가 막힌 지점을 직접 적은 내용</p></div></div><ul class="mini-list">${[...events.values()].filter(e => e.event === 'ut_hint_requested' && (e.props as Record<string, unknown>)?.note).map(e => `<li><span><b>${esc(e.participant_id)}</b> · ${esc(e.task_id)} · ${esc((e.props as Record<string, unknown>).note)}</span><span>${dateTime(e.occurred_at)}</span></li>`).join('') || '<li>기록 없음</li>'}</ul></section>`;
}

function tasksDefPage() {
  return `${header('TASK DEFINITION', '태스크 정의', '참여자 화면·서버·PostHog 이벤트가 같은 ID와 버전을 써요.')}<section class="panel"><div class="table-scroll"><table><thead><tr><th>ID</th><th>버전</th><th>필수</th><th>참여자 문구</th><th>성공 조건</th><th>추가 질문</th></tr></thead><tbody>${tasks.map(t => `<tr><td><strong>${t.id}</strong></td><td>v${t.version}</td><td>${t.required ? '필수' : '선택'}</td><td class="wrap">${esc(t.prompt)}</td><td class="wrap">${esc(t.meta?.successCriteria ?? t.goal)}</td><td class="wrap">${esc(t.followUp.question)}</td></tr>`).join('')}</tbody></table></div><div class="data-note">문구·시작 상태·성공 조건을 바꾸면 버전을 올려야 과거 결과의 평가 기준이 유지돼요. 저장소 ${esc(config?.store ?? '미설정')} · UT 링크 키 ${config?.link_keys ?? 0}개 · PostHog 조회 ${config?.posthog_query_enabled ? '켜짐' : '꺼짐'}</div></section>`;
}

// ---------- 참여자 상세 ----------
function drawer(sid: string) {
  const s = sessions.find(x => x.ut_session_id === sid);
  if (!s) return;
  const ph = posthogSync?.sessions?.find(x => x.ut_session_id === sid);
  const prevScroll = document.querySelector('.drawer')?.scrollTop ?? 0;
  $('#modal').innerHTML = `<div class="modal-backdrop" data-close></div><section class="drawer" role="dialog" aria-modal="true" aria-label="참여자 상세"><div class="drawer-head"><div><span class="overline">PARTICIPANT DETAIL</span><h2>${esc(s.participant_id)}</h2><p>${statusBadge(s)} · ${s.test_mode === 'free' ? '자유 사용' : '태스크'} · ${s.device === 'mobile' ? '모바일' : '데스크톱'} · 빌드 ${esc(s.build_version)}<br>세션 ${esc(s.ut_session_id)}<br>동의 ${dateTime(s.consent_at)} · 마지막 활동 ${ago(s.last_activity_at)}</p></div><button data-close aria-label="닫기">×</button></div>
  <div class="drawer-metrics"><div><small>진행</small><strong>${s.tasks_done} / ${s.tasks_total}</strong></div><div><small>정상 성공</small><strong>${s.verdicts.success}</strong></div><div><small>오인 성공</small><strong>${s.verdicts.false_success}</strong></div><div><small>기록 수</small><strong>${s.event_count}${ph ? ` <small>PostHog ${ph.count}</small>` : ''}</strong></div></div>
  <p>${replayLinks(s)}</p>
  ${s.test_mode !== 'free' ? `<h3>태스크 결과</h3><div class="timeline">${s.tasks.map(r => `<div><span class="timeline-dot ${r.verdict === 'success' ? 'done' : r.verdict === 'false_success' ? 'fake' : ''}">${r.verdict === 'success' ? '✓' : r.verdict === 'false_success' ? '!' : '·'}</span><span>${r.task_id} ${esc(tasks.find(t => t.id === r.task_id)?.title)}</span><small>${resultBadge(r)}</small><span class="t-detail">${r.attempts ? `${dur(r.duration_ms)} · 난이도 ${r.difficulty ?? '—'} · 클릭 ${r.clicks} · 반복 ${r.rage_clicks} · 도움 ${r.hints}${r.forced_resets ? ` · 강제 복구 ${r.forced_resets}` : ''}${r.first_click ? `\n첫 클릭: ${esc(r.first_click)}` : ''}${r.screens.length ? `\n경로: ${esc(r.screens.join(' → '))}` : ''}${r.answer ? `\n응답: ${esc(r.answer)}` : ''}` : ''}</span>${r.attempts ? `<div class="t-evidence">${evidenceBlock(r)}</div>` : ''}</div>`).join('')}</div>` : ''}
  <h3>사후 설문</h3>${s.survey ? `<div class="drawer-review">${survey.map(q => `<b>${esc(q.question)}</b><br>${esc((s.survey as Record<string, unknown>)[q.id] ?? '—')}`).join('<br>')}</div>` : '<p class="drawer-review">아직 제출하지 않았어요.</p>'}
  <h3>최근 행동</h3><ul class="mini-list">${s.recent.map(r => `<li><span>${esc(r.label)}</span><span>${time(r.at)}</span></li>`).join('')}</ul>
  <p class="method">실제 성공은 앱에 저장된 상태·대상·행동으로 판정했고, 완료 버튼은 참여자 자가 보고예요. 정상 성공 / 오인 성공(완료로 응답했지만 미충족) / 성공 미인지(충족했지만 완료로 응답하지 않음) / 실패로 구분하고, 내용 이해는 서술형 응답으로 따로 평가해요.</p></section>`;
  $('#modal').hidden = false;
  const d = document.querySelector('.drawer'); if (d) d.scrollTop = prevScroll;
}

// ---------- CSV ----------
function exportCsv(list: SessionSummary[]) {
  const head = ['participant_id', 'ut_session_id', 'test_mode', 'device', 'status', 'consent_at', 'completed_at', 'task_id', 'task_version', 'started_at', 'outcome',
    'verdict', 'verdict_label', 'recovered', 'claim', 'claimed_at', 'goal_reached', 'goal_met_at_claim', 'pre_satisfied', 'self_reported_done', 'wrong_targets', 'last_location', 'claim_location', 'path', 'evidence', 'verdict_reasons',
    'answer_status', 'answer_matched', 'answer_missing', 'duration_s', 'difficulty', 'hints', 'forced_resets', 'clicks', 'rage_clicks', 'first_click', 'answer', ...survey.map(q => `survey_${q.id}`), 'replay'];
  const rows: unknown[][] = [];
  for (const s of list) {
    const rep = config?.posthog_project_id ? s.posthog_session_ids.map(id => `${config!.posthog_ui_host}/project/${config!.posthog_project_id}/replay/${id}`).join(' ') : '';
    const surveyCols = survey.map(q => (s.survey as Record<string, unknown> | null)?.[q.id] ?? '');
    const base = [s.participant_id, s.ut_session_id, s.test_mode, s.device, s.status, s.consent_at, s.completed_at];
    if (s.test_mode === 'free') { rows.push([...base, ...Array(head.length - base.length - survey.length - 1).fill(''), ...surveyCols, rep]); continue; }
    for (const r of s.tasks) {
      const compact: string[] = [];
      for (const p of r.path) if (compact[compact.length - 1] !== p.label) compact.push(p.label);
      rows.push([...base, r.task_id, r.task_version, r.started_at, r.outcome,
        r.verdict, r.verdict_label, r.recovered, r.claim, r.claimed_at, r.goal_reached, r.goal_met_at_claim, r.pre_satisfied, r.self_reported_done,
        r.wrong_targets.map(w => w.kind).join(' | '), r.last_location ?? '', r.claim_location_label ?? '', compact.join(' > '), r.evidence.join(' | '), r.verdict_reasons.join(' | '),
        r.attempts ? r.answer_check.status : '', r.answer_check.matched.join(' | '), r.answer_check.missing.join(' | '),
        r.duration_ms === null ? '' : Math.round(r.duration_ms / 1000), r.difficulty ?? '', r.hints, r.forced_resets, r.clicks, r.rage_clicks, r.first_click ?? '', r.answer ?? '', ...surveyCols, rep]);
    }
  }
  const csv = '\uFEFF' + [head, ...rows].map(row => row.map(v => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `plotto-ut-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

// ---------- 렌더 ----------
function render(tick = false) {
  if (!tasks.length) return;
  const list = filtered();
  const ms = menus();
  $('#navigation').innerHTML = ms.map(m => `<button data-page="${m.id}" class="nav-item ${m.id === page ? 'active' : ''}"><span>${m.icon}</span>${esc(m.label)}${m.id === 'live' && sessions.some(s => s.status === 'active') ? '<i></i>' : ''}</button>`).join('');
  $('#breadcrumb').textContent = ms.find(m => m.id === page)?.label ?? '';
  const noData = events.size === 0;
  notice(noData ? '○' : '●', noData ? '아직 수집된 기록이 없어요' : '실제 수집 데이터', noData ? '참여자가 UT 링크에서 동의하고 시작하면 여기에 바로 나타나요. 예시 수치는 만들지 않아요.' : '동의한 참여자의 기록만 표시해요. 저장소를 기준으로 계산하고, PostHog 는 행동 분석·녹화에 써요.', syncBox());
  const def = tasks.find(t => t.id === page);
  const focus = document.activeElement?.id;
  const sel = (document.activeElement as HTMLInputElement | null)?.selectionStart ?? null;
  const scroll = window.scrollY;
  $('#page').innerHTML = page === 'live' ? livePage(list) : page === 'overview' ? overviewPage(list) : page === 'participants' ? participantsPage(list) : page === 'reviews' ? reviewsPage(list) : page === 'tasks-def' ? tasksDefPage() : def ? taskPage(list, def) : '';
  window.scrollTo(0, scroll);
  const dev = document.querySelector<HTMLSelectElement>('#device'); if (dev) dev.onchange = e => { device = (e.target as HTMLSelectElement).value; render(); };
  const fromEl = document.querySelector<HTMLInputElement>('#from'); if (fromEl) fromEl.onchange = e => { from = (e.target as HTMLInputElement).value || from; events.clear(); cursor = null; void poll(); void checkPosthog(); };
  const vf = document.querySelector<HTMLSelectElement>('#verdict-filter'); if (vf) vf.onchange = e => { verdictFilter = (e.target as HTMLSelectElement).value; render(); };
  const fo = document.querySelector<HTMLInputElement>('#false-only'); if (fo) fo.onchange = e => { falseOnly = (e.target as HTMLInputElement).checked; render(); };
  const s = document.querySelector<HTMLInputElement>('#search');
  if (s) { s.oninput = e => { search = (e.target as HTMLInputElement).value; render(); }; if (focus === 'search') { s.focus(); if (sel !== null) s.setSelectionRange(sel, sel); } }
  const ex = document.querySelector<HTMLButtonElement>('#export'); if (ex) ex.onclick = () => exportCsv(list);
  const rf = document.querySelector<HTMLButtonElement>('#refresh'); if (rf) rf.onclick = () => { void poll(); void checkPosthog(); };
  const lo = document.querySelector<HTMLButtonElement>('#logout'); if (lo) lo.onclick = async () => { await fetch('/api/admin/auth', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }); stop(); showLogin(); };
  if (!tick && openSession && !$('#modal').hidden) drawer(openSession);
}

document.addEventListener('click', e => {
  const t = e.target as Element;
  const nav = t.closest<HTMLElement>('[data-page]');
  if (nav && !t.closest('[data-session]')) { page = nav.dataset.page!; search = ''; verdictFilter = 'all'; render(); window.scrollTo(0, 0); return; }
  const row = t.closest<HTMLElement>('[data-session]');
  if (row && !t.closest('a')) { openSession = row.dataset.session!; drawer(openSession); }
  if (t.closest('[data-close]')) { $('#modal').hidden = true; openSession = null; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('#modal').hidden = true; openSession = null; }
  const row = (e.target as Element).closest?.('[data-session]') as HTMLElement | null;
  if (row && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSession = row.dataset.session!; drawer(openSession); }
});
window.setInterval(() => { if (page === 'live' && tasks.length && $('#modal').hidden) render(true); }, 1000); // 경과 시간 표시

void boot();

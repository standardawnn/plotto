/**
 * Plotto UT 백오피스 (/admin). 기존 백오피스 레이아웃·클래스를 그대로 쓰고, 실제 수집 데이터만 보여 준다(예시 수치 없음).
 * - 데이터: /api/admin/events (관리자 쿠키 필요). 4초마다 마지막 수신 시각 이후만 받아 event_id 로 합친다.
 * - 계산: shared/ut/aggregate.ts · metrics.ts (서버·CSV 와 같은 정의). v1(8개)·v2(6개) 기록은 task_set_version 으로 나눠 보며 절대 섞지 않는다.
 * - 연구자 평가·참여 유형 변경은 원본 이벤트를 고치지 않고 이벤트를 덧붙인다(이력 보존).
 */
import { summarizeSessions, type SessionSummary, type StoredEvent, type TaskResult } from '../shared/ut/aggregate';
import { buildReport, type Ratio, type Report, type Dist } from '../shared/ut/metrics';
import { VERDICT_LABEL, VERDICTS, type Verdict } from '../shared/ut/judge';
import { ANSWER_LABEL } from '../shared/ut/answerCheck';
import { PARTICIPANT_TYPE_LABEL, PARTICIPANT_TYPES, PROBLEM_TAGS, SEVERITIES, type ParticipantType } from '../shared/ut/events';

type Meta = { purpose: string; startStateDetail: string; successCriteria: string; wrongTargets: string[]; answerCriteria: string; metrics: string[]; mismatches: string[]; simulated?: string[]; limits?: string[] } | null;
type TaskDef = { id: string; version: number; order: number; title: string; prompt: string; required: boolean; goal: string; followUp: { id: string; question: string; required: boolean } | null; parts: string[]; meta: Meta };
type SetInfo = { set_version: string; ut_version: string; label: string; survey: { id: string; kind: string; question: string }[]; tasks: TaskDef[] };
type Config = { store: string | null; posthog_forward?: boolean; posthog_project_id: string | null; posthog_ui_host: string; posthog_query_enabled: boolean; link_keys: number; link_keys_by_type?: Record<string, number>; recording?: { enabled: boolean; storage: string | null; retention_days: number; auto_purge: boolean; max_total_mb: number; max_session_mb: number } };
type Seg = { id: string; ut_session_id: string; recording_id: string; seg_no: number; duration_ms: number | null; bytes: number | null; status: string; created_at: string; uploaded_at: string | null };
type Defs = { current_set: string; sets: SetInfo[]; metric_definitions: { metric: string; numerator: string; denominator: string; excluded: string }[]; config: Config };

const POLL_MS = 4000;
const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector(s) as T;
const esc = (x: unknown) => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);
const rt = (r: Ratio | null | undefined) => (r ? (r.d ? `${pct(r.rate)} <small>(${r.n}/${r.d})</small>` : '— <small>(n=0)</small>') : '—');
const ds = (d: Dist | null | undefined, unit = '초') => (d && d.n ? `중앙 ${d.median}${unit} <small>(평균 ${d.mean}, n=${d.n})</small>` : '— <small>(n=0)</small>');
const dur = (ms: number | null | undefined) => { if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—'; const s = Math.max(0, Math.round(ms / 1000)); return s >= 60 ? `${Math.floor(s / 60)}분 ${String(s % 60).padStart(2, '0')}초` : `${s}초`; };
const time = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
const dateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const ago = (iso: string | null | undefined) => { if (!iso) return '—'; const s = Math.round((Date.now() - Date.parse(iso)) / 1000); return s < 60 ? `${Math.max(0, s)}초 전` : s < 3600 ? `${Math.floor(s / 60)}분 전` : `${Math.floor(s / 3600)}시간 전`; };
const STATUS: Record<string, string> = { active: '접속 중', idle: '멈춤', completed: '완료', abandoned: '중단·이탈' };
const CLAIM: Record<string, string> = { submitted: '완료 버튼', skipped: '건너뛰기', none: '응답 없음' };
const VCLS: Record<Verdict, string> = { success: 'success', partial_success: 'warn', false_success: 'fake', unaware_success: 'warn', failure: 'fail', aborted: 'progress', indeterminate: 'info', in_progress: 'info', not_started: 'progress' };
const LEVEL: Record<string, string> = { full: '전부 충족', partial: '일부 충족', none: '충족 없음' };

let defs: Defs | null = null;
let setVersion = '';
let typeMode = 'research';
let basis: 'auto' | 'researcher' = 'auto';
const events = new Map<string, StoredEvent>();
let cursor: string | null = null, lastOk: string | null = null, lastError = '';
let posthogSync: { enabled: boolean; ok?: boolean; checked_at?: string; sessions?: { ut_session_id: string; count: number; last: string }[] } | null = null;
let all: SessionSummary[] = [];
let page = 'live', device = '전체 기기', verdictFilter = 'all', falseOnly = false, search = '';
let openSession: string | null = null, timer: number | undefined, pollTimer: number | undefined;
let from = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
let recSegs: Seg[] = [];
let flash = '';

const curSet = () => defs?.sets.find(s => s.set_version === setVersion) ?? defs?.sets[0];
const tasks = () => curSet()?.tasks ?? [];
const typeList = (): ParticipantType[] => (typeMode === 'research' ? ['research'] : typeMode === 'research_pilot' ? ['research', 'pilot'] : [...PARTICIPANT_TYPES]);

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...init, headers: { 'content-type': 'application/json', ...(init?.headers || {}) } });
  if (r.status === 401) { stop(); showLogin(); throw new Error('unauthorized'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((data as { error?: string }).error || `HTTP ${r.status}`);
  return data as T;
}
const post = <T,>(path: string, body: unknown) => api<T>(path, { method: 'POST', body: JSON.stringify(body) });

function menus() {
  return [
    { id: 'live', label: '실시간 모니터링', icon: '◉' }, { id: 'overview', label: '결과 요약', icon: '▦' }, { id: 'participants', label: '참여자', icon: '♙' },
    ...tasks().map(t => ({ id: t.id, label: `${t.id.replace('T', '')}. ${t.title}`, icon: '▤' })),
    { id: 'ai', label: 'Agentic AI 퍼널', icon: '✦' }, { id: 'reviews', label: '피드백 · 설문 · 연구자 메모', icon: '☷' },
    { id: 'recordings', label: '화면 녹화', icon: '●' }, { id: 'export', label: '내보내기 · 지표 정의', icon: '↓' }, { id: 'tasks-def', label: '태스크 정의', icon: '☰' },
  ];
}

// ---------- 로그인 · 로그아웃 ----------
async function authState() { return fetch('/api/admin/auth', { credentials: 'same-origin', cache: 'no-store' }).then(r => r.json()).catch(() => ({ configured: false, authenticated: false })) as Promise<{ configured: boolean; authenticated: boolean }>; }
async function boot() {
  const st = await authState();
  if (!st.configured) { stop(); notice('🔒', '관리자 인증이 설정되지 않았어요', '서버 환경변수 UT_ADMIN_PASSWORD, UT_ADMIN_SECRET(16자 이상)을 설정한 뒤 다시 배포해 주세요.'); $('#page').innerHTML = ''; $('#navigation').innerHTML = ''; return; }
  if (!st.authenticated) { showLogin(); return; }
  await start();
}
function notice(icon: string, title: string, body: string, extra = '') { $('#notice').innerHTML = `<span>${icon}</span><div><strong>${esc(title)}</strong><p>${esc(body)}</p></div>${extra}`; }
function showLogin() {
  events.clear(); cursor = null; all = []; defs = null; openSession = null; $('#modal').hidden = true; $('#modal').innerHTML = '';
  $('#navigation').innerHTML = '';
  notice('🔒', '관리자 전용', '승인된 관리자만 UT 기록을 볼 수 있어요.');
  $('#page').innerHTML = `<div class="page-heading"><div><div class="eyebrow">PLOTTO RESEARCH</div><h1>관리자 로그인</h1><p>관리자 비밀번호가 필요해요.</p></div></div><section class="panel login-card" style="max-width:420px"><form id="login-form"><label>비밀번호<input required type="password" id="password" autocomplete="current-password" class="search" style="display:block;width:100%;margin:8px 0 18px"></label><button class="export" type="submit">로그인</button><p id="error" class="method" role="alert"></p></form></section>`;
  $('#login-form').onsubmit = async e => {
    e.preventDefault();
    const r = await fetch('/api/admin/auth', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'login', password: $<HTMLInputElement>('#password').value }) });
    if (r.ok) { await start(); return; }
    $('#error').textContent = r.status === 429 ? '시도가 많아 잠시 잠겼어요. 잠시 뒤 다시 시도해 주세요.' : '로그인하지 못했어요. 비밀번호를 확인해 주세요.';
  };
}
async function logout() {
  await fetch('/api/admin/auth', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) }).catch(() => null);
  const st = await authState();
  stop();
  if (st.authenticated) { flash = '로그아웃하지 못했어요. 브라우저를 닫거나 잠시 뒤 다시 시도해 주세요.'; render(); return; }
  showLogin();
}
async function start() {
  defs = await api<Defs>('/api/admin/tasks');
  if (!setVersion) setVersion = defs.current_set;
  events.clear(); cursor = null;
  await poll(); void checkPosthog();
  stop();
  pollTimer = window.setInterval(() => { void poll(); }, POLL_MS);
  timer = window.setInterval(() => { void checkPosthog(); }, 30_000);
}
function stop() { if (pollTimer !== undefined) clearInterval(pollTimer); if (timer !== undefined) clearInterval(timer); pollTimer = timer = undefined; }
// 뒤로가기(bfcache)로 돌아왔을 때 로그아웃 상태면 화면을 비운다
addEventListener('pageshow', e => { if ((e as PageTransitionEvent).persisted) void boot(); });

// ---------- 데이터 ----------
async function poll() {
  try {
    const q = new URLSearchParams({ from: new Date(from).toISOString() });
    if (cursor) q.set('after', cursor);
    const data = await api<{ events: StoredEvent[]; server_time: string }>(`/api/admin/events?${q}`);
    for (const e of data.events) { events.set(e.event_id, e); if (e.received_at && (!cursor || e.received_at > cursor)) cursor = e.received_at; }
    lastOk = data.server_time; lastError = '';
  } catch (err) { if ((err as Error).message !== 'unauthorized') lastError = (err as Error).message; }
  all = summarizeSessions([...events.values()]);
  bgRender();
}
async function checkPosthog() {
  try { posthogSync = await api('/api/admin/posthog?' + new URLSearchParams({ from: new Date(from).toISOString() })); } catch { posthogSync = { enabled: true, ok: false }; }
  bgRender();
}
const scoped = () => all.filter(s => s.task_set_version === setVersion && typeList().includes(s.participant_type));
const filtered = () => scoped().filter(s => !falseOnly || s.verdicts.false_success > 0).filter(s => device === '전체 기기' || (device === '모바일' ? s.device === 'mobile' : s.device === 'desktop'))
  .filter(s => !search || s.participant_id.toLowerCase().includes(search.toLowerCase()) || s.ut_session_id.startsWith(search.toLowerCase()));
const report = (): Report => buildReport(all, { setVersion, basis, types: typeList() });

function replayLinks(s: SessionSummary) {
  if (!defs?.config.posthog_project_id || !s.posthog_session_ids.length) return '<span class="method">Replay 없음</span>';
  return s.posthog_session_ids.map((id, i) => `<a target="_blank" rel="noopener" href="${esc(defs!.config.posthog_ui_host)}/project/${esc(defs!.config.posthog_project_id)}/replay/${encodeURIComponent(id)}">Replay${s.posthog_session_ids.length > 1 ? ' ' + (i + 1) : ''} ↗</a>`).join(' · ');
}
function syncBox() {
  const storeCount = [...events.values()].filter(e => e.event !== 'ut_heartbeat').length;
  let ph = 'PostHog 조회 미설정';
  if (posthogSync?.enabled && posthogSync.ok) { const n = (posthogSync.sessions ?? []).reduce((a, s) => a + s.count, 0); ph = `PostHog <b>${n}</b> / 저장소 <b>${storeCount}</b> · ${time(posthogSync.checked_at)} 확인`; }
  else if (posthogSync?.enabled) ph = 'PostHog 조회 실패';
  return `<div class="sync"><span class="chip">${lastError ? `⚠ 갱신 실패(${esc(lastError)})` : `● 자동 갱신 ${POLL_MS / 1000}초`} · 마지막 갱신 <b>${time(lastOk)}</b></span><span class="chip" title="PostHog 는 처리 지연으로 저장소보다 늦게 반영될 수 있어요. 저장소가 기준이에요.">${ph}</span><button id="refresh" class="export">새로고침</button><button id="logout" class="export">로그아웃</button></div>`;
}

// ---------- 공통 조각 ----------
const sel = (id: string, label: string, opts: [string, string][], cur: string) => `<label class="select-wrap"><span>${label}</span><select id="${id}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
const header = (eyebrow: string, title: string, description: string, withExport = false) => `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${esc(title)}</h1><p>${esc(description)}</p></div><div class="heading-actions">${sel('set', '버전', (defs?.sets ?? []).map(s => [s.set_version, s.label] as [string, string]), setVersion)}${sel('types', '참여 유형', [['research', 'Research만'], ['research_pilot', 'Research+Pilot'], ['all', '전체(개발·제외 포함)']], typeMode)}${sel('basis', '판정 기준', [['auto', '자동 판정'], ['researcher', '연구자 최종 판정']], basis)}<label class="select-wrap"><span>기간</span><input type="date" id="from" value="${from}" style="border:0;background:transparent;color:#4c5870;padding:9px 0"></label>${sel('device', '기기', ['전체 기기', '모바일', '데스크톱'].map(d => [d, d] as [string, string]), device)}${withExport ? '<button class="export" data-page="export">↓ CSV 내보내기</button>' : ''}</div></div>${flash ? `<p class="data-note" role="status">${esc(flash)}</p>` : ''}`;
const metric = (label: string, value: string, sub: string, icon: string) => `<article class="metric"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon}</span></div><strong>${value}</strong><small>${sub}</small></article>`;
const empty = (msg: string, cols = 1) => (cols > 1 ? `<tr><td colspan="${cols}" class="empty">${esc(msg)}</td></tr>` : `<p class="empty">${esc(msg)}</p>`);
const taskTitle = (id: string | null) => { const t = tasks().find(x => x.id === id); return t ? `${t.id} ${t.title}` : '—'; };
const statusBadge = (s: SessionSummary) => `<span class="badge ${s.status === 'completed' ? 'success' : s.status === 'active' ? 'info' : s.status === 'idle' ? 'warn' : 'fail'}"><span class="dot ${s.status}"></span>${STATUS[s.status]}</span>`;
const typeBadge = (s: SessionSummary) => `<span class="badge ${s.participant_type === 'research' ? 'success' : s.participant_type === 'excluded' ? 'fail' : 'warn'}" title="${s.type_source === 'admin' ? '관리자가 변경' : '링크 키로 지정'}">${PARTICIPANT_TYPE_LABEL[s.participant_type]}${s.type_source === 'admin' ? '*' : ''}</span>`;
function verdictBadge(r: TaskResult, b: 'auto' | 'researcher' = basis) {
  if (r.attempts === 0) return '<span class="badge progress">기록 없음</span>';
  const v = b === 'researcher' ? r.final_verdict : r.verdict;
  return `<span class="badge ${VCLS[v]}">${esc(VERDICT_LABEL[v])}</span>${b === 'researcher' && r.review?.final_verdict ? ' <span class="badge info">연구자 수정</span>' : ''}${r.recovered ? ' <span class="badge info">복귀 성공</span>' : ''}${r.wrong_targets.length ? ` <span class="badge warn">잘못된 대상 ${r.wrong_targets.length}</span>` : ''}${r.data_gap ? ' <span class="badge fail" title="이벤트 순번 공백(기록 유실 가능)">기록 유실 의심</span>' : ''}`;
}
const answerBadge = (r: TaskResult) => { const a = r.answer_check; return a.status === 'not_required' || r.attempts === 0 ? '' : `<span class="badge ${a.status === 'correct' ? 'success' : a.status === 'partial' ? 'warn' : a.status === 'incorrect' ? 'fail' : 'progress'}" title="${esc(a.note)}">답변 ${esc(ANSWER_LABEL[a.status])}</span>`; };
function resultBadge(r: TaskResult) {
  if (r.attempts === 0) return '<span class="badge progress">기록 없음</span>';
  return `${verdictBadge(r)} <span class="badge ${r.success_level === 'full' ? 'success' : r.success_level === 'partial' ? 'warn' : 'fail'}">실제 ${esc(LEVEL[r.success_level] ?? r.success_level)}</span> <span class="badge progress">응답 ${esc(r.outcome === 'in_progress' ? '전' : CLAIM[r.claim])}</span> ${answerBadge(r)}`;
}
function evidenceBlock(r: TaskResult) {
  if (r.attempts === 0) return '';
  const compact: string[] = [];
  for (const p of r.path) if (compact[compact.length - 1] !== p.label) compact.push(p.label);
  const a = r.answer_check, li = (t: string) => `<li>${t}</li>`;
  const parts = r.parts_total.length ? r.parts_total.map(p => `${esc(p)} ${r.parts_met[p] ? '✓' : '✗'}`).join(' · ') : '';
  return `<div class="evidence"><ul>
    ${li(`<b>판정(자동)</b> ${esc(r.verdict_label)} — ${esc(r.verdict_reasons.join(' / ') || '진행 중')}`)}
    ${parts ? li(`<b>부분 조건</b> ${parts}`) : ''}
    ${li(`<b>이동 경로</b> ${compact.length ? esc(compact.join(' → ')) : '기록 없음'}`)}
    ${li(`<b>마지막 화면</b> ${esc(r.last_location ?? '—')}${r.claim_location_label ? ` · <b>응답 시점 화면</b> ${esc(r.claim_location_label)}` : ''}`)}
    ${li(`<b>실제 성공 근거</b> ${r.evidence.length ? esc(r.evidence.join(' · ')) : '아직 기록되지 않았어요'}`)}
    ${r.wrong_targets.length ? li(`<b>유사·잘못된 화면/대상</b> ${esc(r.wrong_targets.map(w => `${w.label} (${time(w.at)})`).join(' · '))}`) : ''}
    ${r.errors.length ? li(`<b>오류 신고</b> ${esc(r.errors.map(x => `${x.message}${x.blocking ? '(진행 불가)' : ''}`).join(' · '))}`) : ''}
    ${a.status !== 'not_required' ? li(`<b>답변 정확도(자동·참고)</b> ${esc(ANSWER_LABEL[a.status])}${a.matched.length ? ` · 맞은 항목: ${esc(a.matched.join(', '))}` : ''}${a.missing.length && a.status !== 'correct' ? ` · 빠진 항목: ${esc(a.missing.join(', '))}` : ''}<br><span class="method">${esc(a.note)}</span>`) : ''}
    ${r.review ? li(`<b>연구자 평가</b> ${r.review.final_verdict ? esc(VERDICT_LABEL[r.review.final_verdict]) + ' · ' : ''}${esc(r.review.note)}${r.review.tags.length ? ` · ${esc(r.review.tags.join(', '))}` : ''}${r.review.severity ? ` · ${esc(r.review.severity)}` : ''} <span class="method">(${dateTime(r.review.at)}${r.review_history.length > 1 ? `, 이력 ${r.review_history.length}건` : ''})</span>`) : ''}
  </ul></div>`;
}
function sessionTable(list: SessionSummary[], live = false) {
  const head = live ? '<th>참여자</th><th>유형</th><th>상태</th><th>현재 태스크</th><th>경과</th><th>진행률</th><th>현재 화면</th><th>마지막 활동</th><th>Replay</th>' : '<th>참여자</th><th>유형</th><th>시작</th><th>모드·기기</th><th>진행률</th><th>정상 성공</th><th>오인 성공</th><th>상태</th><th>Replay</th>';
  const rows = list.map(s => {
    const prog = s.test_mode === 'free' ? '자유 사용' : `${s.tasks_done} / ${s.tasks_total}`;
    const pid = `<td><span class="person-icon">${esc(s.participant_id.slice(-2))}</span><strong>${esc(s.participant_id)}</strong></td><td>${typeBadge(s)}</td>`;
    return live
      ? `<tr class="participant-row" data-session="${esc(s.ut_session_id)}" tabindex="0">${pid}<td>${statusBadge(s)}</td><td>${esc(s.current_task_id ? taskTitle(s.current_task_id) : s.completed_at ? '종료' : s.prep && !s.prep.completed_at ? '준비 단계' : s.started_at ? '평가·설문' : '동의 후 대기')}</td><td>${s.current_task_started_at ? dur(Date.now() - Date.parse(s.current_task_started_at)) : '—'}</td><td>${prog}</td><td>${esc((s.current_task_id ? s.tasks.find(x => x.task_id === s.current_task_id)?.last_location : null) ?? s.current_screen ?? '—')}</td><td>${ago(s.last_activity_at)}</td><td>${replayLinks(s)}</td></tr>`
      : `<tr class="participant-row" data-session="${esc(s.ut_session_id)}" tabindex="0">${pid}<td>${dateTime(s.started_at ?? s.consent_at)}</td><td>${s.test_mode === 'free' ? '자유' : '태스크'} · ${s.device === 'mobile' ? '모바일' : '데스크톱'}</td><td>${prog}</td><td>${s.test_mode === 'free' ? '—' : `${s.verdicts.success} / ${s.tasks_total}`}</td><td>${s.test_mode === 'free' ? '—' : s.verdicts.false_success ? `<span class="badge fake">${s.verdicts.false_success}건</span>` : '0'}</td><td>${statusBadge(s)}</td><td>${replayLinks(s)}</td></tr>`;
  }).join('');
  return `<div class="table-scroll"><table><thead><tr>${head}</tr></thead><tbody>${rows || empty('조건에 맞는 참여 기록이 없어요.', 9)}</tbody></table></div>`;
}
const funnelRows = (r: Report) => `<div class="funnel">${r.tasks.map(s => `<button class="funnel-row" data-page="${s.task_id}"><span class="step-no">${s.task_id}</span><span class="funnel-label">${esc(s.title)}</span><span class="bar-track"><span class="bar" style="width:${s.actual_success.rate === null ? 0 : Math.round(s.actual_success.rate * 100)}%"></span></span><strong>${s.actual_success.n}/${s.actual_success.d}</strong><span class="funnel-pct">${pct(s.actual_success.rate)}</span><span class="arrow">↗</span></button>`).join('')}</div>`;

// ---------- 페이지 ----------
function livePage(list: SessionSummary[]) {
  const sc = scoped(), active = sc.filter(s => s.status === 'active'), running = sc.filter(s => !s.completed_at && s.status !== 'abandoned');
  const recent = [...events.values()].filter(e => e.event !== 'ut_heartbeat' && sc.some(s => s.ut_session_id === e.ut_session_id)).sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at)).slice(0, 15);
  const r = report();
  return `${header('LIVE MONITORING', '실시간 모니터링', '참여자 행동이 들어오는 대로 자동으로 갱신돼요.')}
  <div class="metrics">${metric('지금 접속 중', `${active.length}명`, '최근 1분 안에 활동', '◉')}${metric('테스트 진행 중', `${running.length}명`, '완료·이탈 제외', '▶')}${metric('테스트 완료', `${r.population.completed}명`, `유효 참여자 ${r.population.research_valid}명 중`, '✓')}${metric('진행·이탈', `${r.population.in_progress} / ${r.population.abandoned}`, '진행 중 / 중단·이탈', '▦')}</div>
  <section class="panel"><div class="panel-head"><div><span class="overline">PARTICIPANTS NOW</span><h2>참여자별 현재 상태</h2><p>행을 선택하면 태스크별 결과·연구자 평가를 볼 수 있어요.</p></div><span class="chip">${sc.length}개 세션</span></div>${sessionTable(list, true)}</section>
  <div class="grid detail-grid"><section class="panel"><div class="panel-head"><div><span class="overline">RECENT ACTIONS</span><h2>최근 사용자 행동</h2></div></div><ul class="mini-list">${recent.map(e => `<li><span><b>${esc(e.participant_id)}</b> · ${esc(labelOf(e))}</span><span>${time(e.occurred_at)}</span></li>`).join('') || '<li>아직 기록이 없어요.</li>'}</ul></section>
  <section class="panel"><div class="panel-head"><div><span class="overline">TASK STATUS</span><h2>태스크별 실제 성공</h2><p>(정상 성공+성공 미인지) / 판정된 최초 시도</p></div></div>${funnelRows(r)}</section></div>`;
}
function labelOf(e: StoredEvent) { const x = summarizeSessions([e])[0]; return x?.recent[0]?.label ?? e.event; }

function overviewPage() {
  const r = report(), o = r.overall, p = r.population;
  return `${header('RESULT SUMMARY', '결과 요약', `${r.set.label} · ${basis === 'researcher' ? '연구자 최종 판정 기준' : '자동 판정 기준'} · 모든 수치는 (분자/분모)를 함께 표시해요.`, true)}
  <p class="data-note">${esc(p.note)}</p>
  <div class="metrics">${metric('유효 참여자', `${p.research_valid}명`, `전체 ${p.total_sessions}세션 · Research ${p.by_type.research} · Pilot ${p.by_type.pilot} · Development ${p.by_type.development} · Excluded ${p.by_type.excluded}`, '♙')}${metric('테스트 완료', `${p.completed}명`, `진행 ${p.in_progress} · 이탈 ${p.abandoned} · 오류 ${p.with_system_error}`, '✓')}${metric('실제 성공률(전체)', rt(o.actual_success), '정상 성공+성공 미인지 / 판정된 최초 시도', '↗')}${metric('주관적 완료율', rt(o.subjective_completion), '완료로 응답 / 응답한 시도', '☑')}${metric('오인 성공률', rt(o.false_success), '미충족인데 완료로 응답', '!')}${metric('부분 성공률', rt(o.partial_success), '일부 조건만 충족', '◐')}${metric('복귀 성공률', rt(o.recovery), '잘못된 대상 접근 후 전부 충족', '↺')}${metric('전 태스크 성공 참여자', rt(o.participants_all_success), '6개 모두 정상·미인지 성공', '★')}</div>
  <div class="grid"><section class="panel funnel-panel"><div class="panel-head"><div><span class="overline">TASKS</span><h2>태스크별 실제 성공률</h2><p>항목을 선택하면 자세한 지표를 볼 수 있어요.</p></div></div>${funnelRows(r)}</section>
  <section class="panel insights"><div class="panel-head"><div><span class="overline">PREP</span><h2>준비 단계(결과 제외)</h2><p>테스트용 로그인·프로젝트 진입</p></div></div><ul class="mini-list"><li><span>준비 시작</span><b>${r.prep.participants}명</b></li><li><span>스스로 완료</span><b>${rt(r.prep.completed)}</b></li><li><span>자동 준비(막힘)</span><b>${r.prep.forced}명</b></li><li><span>문제 신고</span><b>${r.prep.with_issues}명</b></li><li><span>소요 시간</span><b>${ds(r.prep.duration)}</b></li></ul></section></div>
  <section class="panel recent"><div class="panel-head"><div><span class="overline">TASK METRICS</span><h2>태스크별 지표 (최초 시도)</h2><p>분포 지표는 중앙값(평균, n). 판정 불가·중단·진행 중은 성공/실패로 환산하지 않고 분모에서 빼요.</p></div></div><div class="table-scroll"><table><thead><tr><th>태스크</th><th>시작/판정</th><th>실제 성공</th><th>정상 성공</th><th>부분</th><th>오인</th><th>성공 미인지</th><th>포기</th><th>중단</th><th>오류</th><th>복귀</th><th>최초 클릭</th><th>수행 시간</th><th>성공 시 시간</th><th>활성 시간</th><th>첫 행동까지</th><th>최초 발견</th><th>난이도</th><th>탐색 오류</th><th>답변 정확도</th></tr></thead><tbody>${r.tasks.map(t => `<tr class="participant-row" data-page="${t.task_id}"><td><strong>${t.task_id}</strong> ${esc(t.title)}</td><td>${t.started}/${t.judged}</td><td>${rt(t.actual_success)}</td><td>${rt(t.strict_success)}</td><td>${rt(t.partial_success)}</td><td>${rt(t.false_success)}</td><td>${rt(t.unaware_success)}</td><td>${rt(t.giveup)}</td><td>${rt(t.abort)}</td><td>${rt(t.system_error)}</td><td>${rt(t.recovery)}</td><td>${t.first_click ? rt(t.first_click) : '기준 없음'}</td><td>${ds(t.duration)}</td><td>${ds(t.duration_success)}</td><td>${ds(t.active)}</td><td>${ds(t.read)}</td><td>${ds(t.first_discovery)}</td><td>${ds(t.difficulty, '점')}</td><td>${rt(t.explore_errors.attempts_with)} · ${t.explore_errors.total}회</td><td>${t.answers.required ? rt(t.answers.accuracy) : '—'}</td></tr>`).join('')}</tbody></table></div></section>
  ${r.retries.length ? `<section class="panel recent"><div class="panel-head"><div><span class="overline">RETRIES</span><h2>재시도(최초 시도와 따로 집계)</h2></div></div><ul class="mini-list">${r.retries.map(x => `<li><span>${x.task_id} · 재시도 ${x.attempts}건</span><b>${rt(x.actual_success)}</b></li>`).join('')}</ul></section>` : ''}`;
}

function participantsPage(list: SessionSummary[]) {
  return `${header('PARTICIPANTS', '참여자', '참여자별 진행 상태·유형·태스크 결과를 확인해요. 참여 유형은 상세 화면에서 바꿀 수 있어요(원본 기록은 그대로).')}<section class="panel list-panel"><div class="panel-head"><div><h2>참여자 목록 <span class="count">${list.length}</span></h2></div><label class="method" style="margin-left:auto"><input id="false-only" type="checkbox" ${falseOnly ? 'checked' : ''}> 오인 성공이 있는 참여자만</label><input id="search" class="search" placeholder="⌕  참여자 ID 검색" value="${esc(search)}"></div>${sessionTable(list)}</section>`;
}

function taskPage(list: SessionSummary[], def: TaskDef) {
  const r = report(), st = r.tasks.find(t => t.task_id === def.id);
  const rows = list.map(s => ({ s, rs: [...s.tasks.filter(t => t.task_id === def.id), ...s.retries.filter(t => t.task_id === def.id)].filter(x => x.attempts > 0) })).flatMap(({ s, rs }) => rs.map(x => ({ s, r: x })))
    .filter(x => verdictFilter === 'all' || (verdictFilter === 'recovered' ? x.r.recovered : (basis === 'researcher' ? x.r.final_verdict : x.r.verdict) === verdictFilter));
  const m = def.meta;
  if (!st) return `${header('TASK ANALYSIS', `${def.id} ${def.title}`, '')}${empty('집계할 기록이 없어요.')}`;
  return `${header('TASK ANALYSIS', `${def.id} ${def.title}`, `v${def.version} · ${def.required ? '필수' : '선택'} · 부분 조건: ${def.parts.join(', ') || '없음(이분 판정)'}`, true)}
  <div class="question-box"><span>?</span><div><small>참여자에게 보인 태스크</small><strong>${esc(def.prompt)}</strong></div></div>
  <div class="metrics">${metric('실제 성공률', rt(st.actual_success), '정상 성공+성공 미인지 / 판정', '↗')}${metric('정상 성공', rt(st.strict_success), `부분 ${st.verdicts.partial_success}명`, '✓')}${metric('오인 성공', rt(st.false_success), `완료 응답 중 미충족 ${rt(st.overclaim)}`, '!')}${metric('성공 미인지', rt(st.unaware_success), `포기 ${st.giveup.n} · 중단 ${st.abort.n}`, '?')}${metric('수행 시간', ds(st.duration), `성공 시 ${ds(st.duration_success)}`, '◷')}${metric('난이도', ds(st.difficulty, '점'), '5 = 매우 쉬움', '☆')}</div>
  <div class="grid detail-grid"><section class="panel"><div class="panel-head"><div><span class="overline">PARTS · FIRST CLICK · PATH</span><h2>부분 조건·최초 클릭·탐색</h2></div></div>${st.parts.length ? `<h3 class="method" style="margin-top:0">부분 조건 충족</h3><ul class="mini-list">${st.parts.map(p => `<li><span>${esc(p.id)}</span><b>${rt(p.met)}</b></li>`).join('')}</ul>` : ''}<h3 class="method">탐색 오류(유사·잘못된 대상)</h3><ul class="mini-list">${st.explore_errors.kinds.map(k => `<li><span>${esc(k.label)}</span><b>${k.count}회</b></li>`).join('') || '<li>기록 없음</li>'}</ul><p class="method">뒤로가기 ${st.navigation.back} · 반복 이동 ${st.navigation.repeat_nav} · 반복 클릭 ${st.navigation.rage_clicks} · 강제 복구 ${st.forced_resets} · 도움 요청 ${st.hints}</p></section>
  <section class="panel"><div class="panel-head"><div><span class="overline">INTERNAL</span><h2>검증 기준 (팀 내부용)</h2><p>참여자에게 보이지 않아요.</p></div></div>${m ? `<div class="meta-box"><b>검증 목적</b> ${esc(m.purpose)}<br><b>시작 상태</b> ${esc(m.startStateDetail)}<br><b>실제 성공 조건</b> ${esc(m.successCriteria)}<br><b>오인하기 쉬운 대상</b> ${esc(m.wrongTargets.join(' / '))}<br><b>이해 평가 기준</b> ${esc(m.answerCriteria)}${m.mismatches.length ? `<br><b>구현과의 불일치·확인 필요</b><ul>${m.mismatches.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${m.simulated?.length ? `<br><b>시뮬레이션인 부분</b><ul>${m.simulated.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}${m.limits?.length ? `<br><b>자동 판정의 한계</b><ul>${m.limits.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</div>` : '<p class="method">메타데이터가 없어요.</p>'}</section></div>
  <section class="panel recent"><div class="panel-head"><div><span class="overline">RESPONSES</span><h2>참여자별 결과와 응답</h2><p>${esc(def.followUp?.question ?? '추가 질문 없음(난이도만 평가)')}</p></div>${sel('verdict-filter', '판정', [['all', '모든 판정'], ...VERDICTS.filter(v => v !== 'not_started').map(v => [v, VERDICT_LABEL[v]] as [string, string]), ['recovered', '복귀 성공']], verdictFilter)}</div><div class="answers">${rows.map(({ s, r: x }) => `<article class="answer"><div><strong>${esc(s.participant_id)}</strong> ${typeBadge(s)} ${x.attempt_no > 1 || x.is_retry ? `<span class="badge info">시도 ${x.attempt_no}${x.is_retry ? '(재시도)' : ''}</span>` : ''}${resultBadge(x)}<span>${dur(x.duration_ms)} · 난이도 ${x.difficulty ?? '—'} · 클릭 ${x.clicks}</span><button class="text-link" data-session="${esc(s.ut_session_id)}" style="margin-left:auto">상세·평가 →</button></div><p>${x.answer ? esc(x.answer) : '<span class="method">서술형 응답 없음</span>'}</p>${evidenceBlock(x)}</article>`).join('') || empty('이 태스크를 시작한 참여자가 아직 없어요.')}</div></section>`;
}

function aiPage() {
  const r = report();
  return `${header('AGENTIC AI FUNNEL', 'Agentic AI 퍼널', '조건 발생 → 제안 → 발견 → 확인 → 수용 → 일정 → 세션 → 결과 → 후속 업무. 시뮬레이션 단계는 표시해요.')}
  <div class="metrics">${metric('제안 발견율', rt(r.ai_rates.discovery), '제안 시트를 직접 연 / 제안 생성', '◎')}${metric('제안 확인율', rt(r.ai_rates.view), '3초 이상 확인 / 제안 시트를 연', '◉')}${metric('제안 수용률', rt(r.ai_rates.acceptance), '확정 / 제안 시트를 연', '✓')}${metric('협업 참여율', rt(r.ai_rates.collaboration), '세션 진입 / 제안 생성', '☺')}</div>
  <section class="panel"><div class="panel-head"><div><h2>단계별 도달</h2><p>유효 참여자 ${r.population.research_valid}명 기준. 비율은 직전 단계 대비 / 시작 대비.</p></div></div><div class="table-scroll"><table><thead><tr><th>단계</th><th>구분</th><th>도달</th><th>직전 대비</th><th>시작 대비</th><th>설명</th></tr></thead><tbody>${r.ai_funnel.map(f => `<tr><td><strong>${esc(f.label)}</strong></td><td>${f.simulated ? '<span class="badge warn">시뮬레이션</span>' : '<span class="badge success">행동 기록</span>'}</td><td>${f.reached}명</td><td>${f.of_previous ? rt(f.of_previous) : '—'}</td><td>${rt(f.of_start)}</td><td class="wrap">${esc(f.note)}</td></tr>`).join('')}</tbody></table></div><p class="method">제안을 열고 수용하지 않은 이유(거절·보류·불필요 판단)는 행동 기록만으로 구분할 수 없어 설문·관찰로 보완해야 해요. 미발견 ${r.ai_rates.not_discovered}명, 열었지만 미수용 ${r.ai_rates.opened_not_accepted}명.</p></section>
  <section class="panel recent"><div class="panel-head"><div><h2>AI 관련 문제 사례</h2></div></div><ul class="mini-list">${r.qualitative.ai_issues.map(i => `<li><span><b>${esc(i.participant_id)}</b> · ${esc(i.issue)}</span><button class="text-link" data-session="${esc(i.ut_session_id)}">상세 →</button></li>`).join('') || '<li>기록 없음</li>'}</ul></section>`;
}

function reviewsPage(list: SessionSummary[]) {
  const r = report(), ids = new Set(list.map(s => s.ut_session_id));
  const texts = r.survey.filter(q => q.kind === 'text');
  return `${header('FEEDBACK', '피드백 · 설문 · 연구자 메모', '설문은 1~5점과 "판단하기 어려움"을 구분해 집계해요(N/A 는 평균에서 제외).')}
  <div class="metrics three">${r.survey.filter(q => q.kind === 'scale').map(q => metric(esc(q.question), q.mean === null ? '—' : `${q.mean} / 5`, `n=${q.n} · 상위 2점수 ${rt(q.top2)} · 판단 어려움 ${q.na}`, '☆')).join('')}</div>
  ${texts.map(q => `<section class="panel recent"><div class="panel-head"><div><h2>${esc(q.question)}</h2></div></div><div class="review-list">${(q.texts ?? []).map(t => `<article class="review"><div><strong>${esc(t.participant_id)}</strong></div><p>“${esc(t.text)}”</p></article>`).join('') || '<p class="empty">아직 응답이 없어요.</p>'}</div></section>`).join('')}
  <section class="panel recent"><div class="panel-head"><div><h2>사용성 문제 유형 (연구자 태그)</h2><p>평가된 시도 ${r.qualitative.reviewed_count}건</p></div></div><div class="table-scroll"><table><thead><tr><th>유형</th><th>세션 수</th><th>건수</th>${SEVERITIES.map(s => `<th>${s}</th>`).join('')}</tr></thead><tbody>${r.qualitative.problem_tags.map(t => `<tr><td>${esc(t.tag)}</td><td>${t.sessions}</td><td>${t.count}</td>${SEVERITIES.map(s => `<td>${t.by_severity[s] ?? 0}</td>`).join('')}</tr>`).join('') || empty('연구자 평가가 아직 없어요.', 6)}</tbody></table></div></section>
  <section class="panel recent"><div class="panel-head"><div><h2>연구자 관찰 메모</h2></div></div><ul class="mini-list">${r.qualitative.notes.map(n => `<li><span><b>${esc(n.participant_id)}</b> · ${esc(n.task_id ?? '세션')} · ${esc(n.note)} ${n.tags.length ? `<i>[${esc(n.tags.join(', '))}]</i>` : ''}${n.severity ? ` · ${esc(n.severity)}` : ''}</span><span>${dateTime(n.at)}</span></li>`).join('') || '<li>기록 없음</li>'}</ul></section>
  <section class="panel recent"><div class="panel-head"><div><h2>대표 사례(오인 성공·부분 성공·복귀 등)</h2></div></div><ul class="mini-list">${r.qualitative.cases.map(c => `<li><span><b>${esc(c.participant_id)}</b> · ${c.task_id} · ${esc(c.kind)} · ${esc(VERDICT_LABEL[c.verdict])}${c.wrong.length ? ` · ${esc(c.wrong.join(', '))}` : ''}</span><button class="text-link" data-session="${esc(c.ut_session_id)}">상세 →</button></li>`).join('') || '<li>기록 없음</li>'}</ul></section>
  <section class="panel recent"><div class="panel-head"><div><h2>도움 요청·오류 신고 메모</h2></div></div><ul class="mini-list">${[...events.values()].filter(e => ids.has(e.ut_session_id) && ((e.event === 'ut_hint_requested' && (e.props as Record<string, unknown>)?.note) || e.event === 'ut_system_error')).map(e => `<li><span><b>${esc(e.participant_id)}</b> · ${esc(e.task_id)} · ${e.event === 'ut_system_error' ? '오류 · ' : ''}${esc((e.props as Record<string, unknown>).note ?? (e.props as Record<string, unknown>).message)}</span><span>${dateTime(e.occurred_at)}</span></li>`).join('') || '<li>기록 없음</li>'}</ul></section>`;
}

function recordingsPage() {
  const rc = defs?.config.recording;
  const bySession = new Map<string, Seg[]>();
  for (const s of recSegs) bySession.set(s.ut_session_id, [...(bySession.get(s.ut_session_id) ?? []), s]);
  const mb = (n: number) => (n / 1048576).toFixed(1);
  const total = recSegs.reduce((a, s) => a + (s.bytes ?? 0), 0);
  return `${header('RECORDINGS', '화면 녹화', '참여자가 동의하고 브라우저에서 화면 공유를 허용한 경우에만 생겨요. 영상은 비공개 저장소에 있고, 보기 링크는 짧은 시간만 유효해요.')}
  ${!rc?.enabled ? '<p class="data-note">화면 녹화 기능이 꺼져 있어요(UT_RECORDING_ENABLED 와 빌드 플래그 VITE_UT_RECORDING). 켜기 전에는 영상이 수집되지 않아요.</p>' : ''}
  <div class="metrics three">${metric('저장된 구간', `${recSegs.filter(s => s.status === 'uploaded').length}개`, `${bySession.size}개 세션`, '●')}${metric('사용량', `${mb(total)} MB`, `상한 ${rc?.max_total_mb ?? '—'} MB(무료 플랜 저장소 전체는 1GB)`, '▦')}${metric('보관 기준', `${rc?.retention_days ?? 30}일`, rc?.auto_purge ? '자동 삭제 설정됨' : '자동 삭제 없음 — 아래 "기간 지난 영상 삭제"를 직접 눌러야 삭제돼요', '⏲')}</div>
  <section class="panel"><div class="panel-head"><div><h2>세션별 녹화</h2></div><button class="export" id="rec-refresh">새로고침</button> <button class="export" id="rec-purge">기간 지난 영상 삭제</button></div><div class="table-scroll"><table><thead><tr><th>세션</th><th>구간</th><th>용량</th><th>길이</th><th>마지막 업로드</th><th>작업</th></tr></thead><tbody>${[...bySession].map(([sid, segs]) => `<tr><td>${esc(all.find(s => s.ut_session_id === sid)?.participant_id ?? sid.slice(0, 8))}</td><td>${segs.filter(s => s.status === 'uploaded').length}/${segs.length}</td><td>${mb(segs.reduce((a, s) => a + (s.bytes ?? 0), 0))} MB</td><td>${dur(segs.reduce((a, s) => a + (s.duration_ms ?? 0), 0))}</td><td>${ago(segs.map(s => s.uploaded_at).filter(Boolean).sort().pop())}</td><td><button class="text-link" data-session="${esc(sid)}">상세·보기 →</button></td></tr>`).join('') || empty('저장된 녹화가 없어요.', 6)}</tbody></table></div></section>`;
}

function exportPage() {
  const kinds: [string, string, string][] = [['participants', '참여자 요약', '유형·진행·동의·판정 요약'], ['attempts', '태스크별 시도 및 판정', '시도(최초·재시도)·성공 수준·판정·근거·시간'], ['events', '개별 행동 이벤트', '원본 이벤트(수정·삭제 없음)'], ['responses', '서술형 응답 및 사후 설문', '원문·정확도·난이도·설문'], ['reviews', '연구자 평가 및 관찰 메모', '최종 판정·메모·태그·변경 이력'], ['task_stats', '태스크별 집계 결과', '현재 필터·기준의 지표(분자·분모)']];
  return `${header('EXPORT', '내보내기 · 지표 정의', 'CSV 는 현재 선택한 버전·참여 유형·판정 기준으로 서버에서 만들어요(관리자 인증 필요). 비밀번호·토큰·서명 URL 은 들어가지 않아요.')}
  <section class="panel"><div class="panel-head"><div><h2>CSV 6종</h2><p>엑셀에서 바로 열려요(UTF-8 BOM). 참여자가 입력한 값의 수식 삽입은 막아 뒀어요.</p></div></div><div class="table-scroll"><table><tbody>${kinds.map(([k, l, d]) => `<tr><td><strong>${l}</strong></td><td class="wrap">${d}</td><td><button class="export" data-csv="${k}">↓ 다운로드</button></td></tr>`).join('')}</tbody></table></div></section>
  <section class="panel recent"><div class="panel-head"><div><h2>지표 정의 (분자 · 분모 · 제외)</h2><p>보고서에 그대로 옮겨 쓸 수 있어요.</p></div></div><div class="table-scroll"><table><thead><tr><th>지표</th><th>분자</th><th>분모</th><th>제외</th></tr></thead><tbody>${(defs?.metric_definitions ?? []).map(m => `<tr><td><strong>${esc(m.metric)}</strong></td><td class="wrap">${esc(m.numerator)}</td><td class="wrap">${esc(m.denominator)}</td><td class="wrap">${esc(m.excluded)}</td></tr>`).join('')}</tbody></table></div></section>`;
}

function tasksDefPage() {
  return `${header('TASK DEFINITION', '태스크 정의', '참여자 화면·서버·PostHog 이벤트가 같은 ID와 버전을 써요. v1·v2 는 따로 보관돼요.')}<section class="panel"><div class="table-scroll"><table><thead><tr><th>ID</th><th>버전</th><th>필수</th><th>참여자 문구</th><th>성공 조건(부분 조건)</th><th>추가 질문</th></tr></thead><tbody>${tasks().map(t => `<tr><td><strong>${t.id}</strong></td><td>v${t.version}</td><td>${t.required ? '필수' : '선택'}</td><td class="wrap">${esc(t.prompt)}</td><td class="wrap">${esc(t.meta?.successCriteria ?? t.goal)}${t.parts.length ? `<br><span class="method">${esc(t.parts.join(' + '))}</span>` : ''}</td><td class="wrap">${esc(t.followUp?.question ?? '—')}</td></tr>`).join('')}</tbody></table></div></section>`;
}

// ---------- 참여자 상세 ----------
function reviewForm(r: TaskResult, sid: string) {
  const key = `${r.task_id}#${r.attempt_no}`;
  return `<details class="meta-box" style="margin-top:8px"><summary>연구자 평가 (${r.task_id}${r.attempt_no > 1 ? ` · 시도 ${r.attempt_no}` : ''})</summary><form data-review="${esc(sid)}" data-task="${r.task_id}" data-attempt="${r.attempt_no}" data-key="${esc(key)}">
    <label>최종 판정 <select name="final_verdict"><option value="">(바꾸지 않음)</option>${VERDICTS.filter(v => v !== 'in_progress' && v !== 'not_started').map(v => `<option value="${v}" ${r.review?.final_verdict === v ? 'selected' : ''}>${VERDICT_LABEL[v]}</option>`).join('')}</select></label><br>
    ${r.answer_check.status !== 'not_required' ? `<label>답변 정확도 <select name="answer_status"><option value="">(바꾸지 않음)</option>${Object.entries(ANSWER_LABEL).filter(([k]) => k !== 'not_required').map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label><br>` : ''}
    <label>문제 유형 ${PROBLEM_TAGS.map(t => `<label style="display:inline-block;margin-right:6px"><input type="checkbox" name="tags" value="${esc(t)}" ${r.review?.tags.includes(t) ? 'checked' : ''}> ${esc(t)}</label>`).join('')}</label><br>
    <label>심각도 <select name="severity"><option value="">—</option>${SEVERITIES.map(s => `<option ${r.review?.severity === s ? 'selected' : ''}>${s}</option>`).join('')}</select></label><br>
    <label>관찰 메모 <textarea name="note" rows="2" style="width:100%">${esc(r.review?.note ?? '')}</textarea></label>
    <label>변경 사유(판정·정확도를 바꿀 때 필수) <input name="reason" class="search" style="width:100%"></label>
    <button class="export" type="submit" style="margin-top:6px">저장(이력으로 추가)</button></form></details>`;
}
function drawer(sid: string) {
  const s = all.find(x => x.ut_session_id === sid);
  if (!s) return;
  const ph = posthogSync?.sessions?.find(x => x.ut_session_id === sid);
  const prev = document.querySelector('.drawer')?.scrollTop ?? 0;
  const segs = recSegs.filter(x => x.ut_session_id === sid);
  const defTasks = tasks();
  $('#modal').innerHTML = `<div class="modal-backdrop" data-close></div><section class="drawer" role="dialog" aria-modal="true" aria-label="참여자 상세"><div class="drawer-head"><div><span class="overline">PARTICIPANT DETAIL</span><h2>${esc(s.participant_id)}</h2><p>${statusBadge(s)} ${typeBadge(s)} · ${s.test_mode === 'free' ? '자유 사용' : '태스크'} · ${s.device === 'mobile' ? '모바일' : '데스크톱'}${s.device_info ? ` · ${esc(s.device_info.browser)}/${esc(s.device_info.os)} ${esc(s.device_info.viewport)}` : ''} · 빌드 ${esc(s.build_version)}<br>${esc(s.ut_version)} · 세션 ${esc(s.ut_session_id)}<br>동의 ${dateTime(s.consent_at)}${s.consent ? ` (Replay ${s.consent.replay ? '동의' : '미동의'} · 녹화 ${s.consent.recording ? '동의' : '미동의'})` : ''} · 마지막 활동 ${ago(s.last_activity_at)}</p></div><button data-close aria-label="닫기">×</button></div>
  <div class="drawer-metrics"><div><small>진행</small><strong>${s.tasks_done} / ${s.tasks_total}</strong></div><div><small>정상 성공</small><strong>${s.verdicts.success}</strong></div><div><small>오인 성공</small><strong>${s.verdicts.false_success}</strong></div><div><small>기록 수</small><strong>${s.event_count}${ph ? ` <small>PostHog ${ph.count}</small>` : ''}</strong></div><div><small>재접속</small><strong>${s.resumes}</strong></div><div><small>시스템 오류</small><strong>${s.has_system_error ? '있음' : '없음'}</strong></div></div>
  <p>${replayLinks(s)}</p>
  <h3>참여 유형</h3><div class="drawer-review">${typeBadge(s)} ${s.type_source === 'admin' ? `(관리자 변경 · ${esc(s.exclude_reason ?? '')})` : s.type_source === 'link' ? '(링크 키로 지정)' : '(지정 기록 없음 → Research 로 간주)'}<br>
    <form id="type-form" data-session="${esc(sid)}"><select name="participant_type">${PARTICIPANT_TYPES.map(t => `<option value="${t}" ${s.participant_type === t ? 'selected' : ''}>${PARTICIPANT_TYPE_LABEL[t]}</option>`).join('')}</select> <input name="reason" class="search" placeholder="변경 사유(필수)" style="width:180px"> <button class="export" type="submit">변경</button></form>
    ${s.type_history.length ? `<small class="method">이력: ${s.type_history.map(h => `${dateTime(h.at)} ${PARTICIPANT_TYPE_LABEL[h.type]}(${h.source === 'admin' ? '관리자' : '링크'}${h.reason ? ' · ' + esc(h.reason) : ''})`).join(' → ')}</small>` : ''}</div>
  ${s.prep ? `<h3>준비 단계(결과 제외)</h3><div class="drawer-review">시작 ${time(s.prep.started_at)} · 완료 ${time(s.prep.completed_at)}${s.prep.forced ? ' · 자동 준비' : ''}${s.prep.duration_ms ? ` · ${dur(s.prep.duration_ms)}` : ''}${s.prep.issues.length ? `<br>문제: ${esc(s.prep.issues.join(' / '))}` : ''}</div>` : ''}
  ${s.test_mode !== 'free' ? `<h3>태스크 결과</h3><div class="timeline">${[...s.tasks, ...s.retries].map(r => `<div><span class="timeline-dot ${r.verdict === 'success' ? 'done' : r.verdict === 'false_success' ? 'fake' : ''}">${r.verdict === 'success' ? '✓' : r.verdict === 'false_success' ? '!' : '·'}</span><span>${r.task_id} ${esc(defTasks.find(t => t.id === r.task_id)?.title)}${r.attempt_no > 1 ? ` · 시도 ${r.attempt_no}` : ''}</span><small>${resultBadge(r)}</small><span class="t-detail">${r.attempts ? `${dur(r.duration_ms)} · 난이도 ${r.difficulty ?? '—'} · 클릭 ${r.clicks} · 반복 ${r.rage_clicks} · 도움 ${r.hints}${r.forced_resets ? ` · 강제 복구 ${r.forced_resets}` : ''}${r.answer ? `\n응답: ${esc(r.answer)}` : ''}` : ''}</span><span class="t-evidence">${evidenceBlock(r)}${r.attempts ? reviewForm(r, sid) : ''}</span></div>`).join('')}${s.voided.length ? `<p class="method">무효 처리된 시도 ${s.voided.length}건(집계 제외, 기록은 보존)</p>` : ''}</div>` : ''}
  <h3>사후 설문</h3>${s.survey ? `<div class="drawer-review">${(curSet()?.survey ?? []).map(q => `<b>${esc(q.question)}</b><br>${esc(String((s.survey as Record<string, unknown>)[q.id] === 'na' ? '판단하기 어려움 / 해당 없음' : (s.survey as Record<string, unknown>)[q.id] ?? '—'))}`).join('<br>')}</div>` : '<p class="drawer-review">아직 제출하지 않았어요.</p>'}
  <h3>화면 녹화</h3><div class="drawer-review">상태: ${esc(s.recording.state ?? '기록 없음')}${s.recording.supported === false ? ' (이 기기는 화면 녹화 미지원)' : ''}${s.recording.failures.length ? ` · 실패: ${esc(s.recording.failures.join(', '))}` : ''}<br>${segs.length ? `${segs.length}개 구간 · ${(segs.reduce((a, x) => a + (x.bytes ?? 0), 0) / 1048576).toFixed(1)} MB<br>${segs.map(x => `<button class="text-link" data-seg="${x.id}">${x.seg_no + 1}번 구간 보기 ↗</button>`).join(' · ')}<br><button class="export" data-del-rec="${esc(sid)}" style="margin-top:6px">이 세션 녹화 삭제</button>` : '저장된 녹화 없음'}</div>
  <h3>최근 행동</h3><ul class="mini-list">${s.recent.map(r => `<li><span>${esc(r.label)}</span><span>${time(r.at)}</span></li>`).join('')}</ul>
  <p class="method">자동 판정은 앱 상태·화면 신호 기반이라 행동을 완벽히 증명하지 않아요. 연구자 평가는 원본을 고치지 않고 이력으로 추가돼요.</p></section>`;
  $('#modal').hidden = false;
  const d = document.querySelector('.drawer'); if (d) d.scrollTop = prev;
}
const drawerBusy = () => !!document.activeElement?.closest?.('.drawer form') || !!document.querySelector('.drawer details[open]');

// ---------- 다운로드 ----------
async function downloadCsv(kind: string) {
  const q = new URLSearchParams({ kind, set: setVersion, types: typeList().join(','), basis, from: new Date(from).toISOString() });
  const r = await fetch(`/api/admin/export?${q}`, { credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 401) { stop(); showLogin(); return; }
  if (!r.ok) { flash = `CSV 를 만들지 못했어요(${r.status}).`; render(); return; }
  const name = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') || '')?.[1] ?? `plotto-ut-${kind}.csv`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob()); a.download = name; a.click(); URL.revokeObjectURL(a.href);
}
async function loadRecs() { try { recSegs = (await api<{ segments: Seg[] }>('/api/admin/recordings?action=list')).segments; } catch { recSegs = []; } render(); }

// ---------- 렌더 ----------
// 드롭다운(select)·날짜 선택기를 연 동안 주기적 갱신(폴링·1초 틱)이 화면을 다시 그리면
// 열린 목록이 닫혀 항목을 고를 수 없다. 그동안은 갱신을 미뤘다가 닫히면 한 번 그린다.
const PICKER = 'select, input[type="date"]';
let pickerAt = 0, pendingRender = false;
const pickerHeld = () => pickerAt > 0 && Date.now() - pickerAt < 15_000 && !!document.activeElement?.matches?.(PICKER);
function releasePicker() { if (!pickerAt) return; pickerAt = 0; if (pendingRender) { pendingRender = false; setTimeout(() => { if (!pickerHeld()) render(); }, 0); } }
document.addEventListener('pointerdown', e => { if ((e.target as Element).closest?.(PICKER)) pickerAt = Date.now(); else releasePicker(); }, true);
document.addEventListener('keydown', e => { if ((e.target as Element).matches?.(PICKER) && [' ', 'Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) pickerAt = Date.now(); if (e.key === 'Escape' || e.key === 'Tab') releasePicker(); }, true);
// 값을 바꾸면 각 onchange 가 직접 다시 그리므로 미뤄 둔 갱신만 지운다(빈 화면 깜빡임 방지).
document.addEventListener('change', e => { if ((e.target as Element).matches?.(PICKER)) { pickerAt = 0; pendingRender = false; } }, true);
document.addEventListener('focusout', e => { if ((e.target as Element).matches?.(PICKER)) releasePicker(); }, true);
function bgRender(tick = false) { if (pickerHeld()) { pendingRender = true; return; } render(tick); }
function render(tick = false) {
  if (!defs) return;
  const list = filtered(), ms = menus();
  $('#navigation').innerHTML = ms.map(m => `<button data-page="${m.id}" class="nav-item ${m.id === page ? 'active' : ''}"><span>${m.icon}</span>${esc(m.label)}${m.id === 'live' && all.some(s => s.status === 'active') ? '<i></i>' : ''}</button>`).join('');
  $('#breadcrumb').textContent = ms.find(m => m.id === page)?.label ?? '';
  const noData = events.size === 0;
  notice(noData ? '○' : '●', noData ? '아직 수집된 기록이 없어요' : '실제 수집 데이터', noData ? '참여자가 UT 링크에서 동의하고 시작하면 여기에 바로 나타나요. 예시 수치는 만들지 않아요.' : '동의한 참여자의 기록만 표시해요. 저장소를 기준으로 계산하고, PostHog 는 행동 분석·Replay 에 써요. 유형별로 따로 볼 수 있어요.', syncBox());
  const def = tasks().find(t => t.id === page);
  const focus = document.activeElement?.id, selStart = (document.activeElement as HTMLInputElement | null)?.selectionStart ?? null, scroll = window.scrollY;
  $('#page').innerHTML = page === 'live' ? livePage(list) : page === 'overview' ? overviewPage() : page === 'participants' ? participantsPage(list) : page === 'ai' ? aiPage() : page === 'reviews' ? reviewsPage(list) : page === 'recordings' ? recordingsPage() : page === 'export' ? exportPage() : page === 'tasks-def' ? tasksDefPage() : def ? taskPage(list, def) : overviewPage();
  window.scrollTo(0, scroll);
  const on = <T extends HTMLElement>(id: string, fn: (el: T) => void) => { const el = document.querySelector<T>(id); if (el) fn(el); };
  on<HTMLSelectElement>('#device', e => { e.onchange = () => { device = e.value; render(); }; });
  on<HTMLSelectElement>('#set', e => { e.onchange = () => { setVersion = e.value; if (!tasks().some(t => t.id === page) && !['live', 'overview', 'participants', 'ai', 'reviews', 'recordings', 'export', 'tasks-def'].includes(page)) page = 'overview'; if (!tasks().some(t => t.id === page) && /^T\d\d$/.test(page)) page = 'overview'; render(); }; });
  on<HTMLSelectElement>('#types', e => { e.onchange = () => { typeMode = e.value; render(); }; });
  on<HTMLSelectElement>('#basis', e => { e.onchange = () => { basis = e.value as 'auto' | 'researcher'; render(); }; });
  on<HTMLInputElement>('#from', e => { e.onchange = () => { from = e.value || from; events.clear(); cursor = null; void poll(); void checkPosthog(); }; });
  on<HTMLSelectElement>('#verdict-filter', e => { e.onchange = () => { verdictFilter = e.value; render(); }; });
  on<HTMLInputElement>('#false-only', e => { e.onchange = () => { falseOnly = e.checked; render(); }; });
  on<HTMLInputElement>('#search', s => { s.oninput = () => { search = s.value; render(); }; if (focus === 'search') { s.focus(); if (selStart !== null) s.setSelectionRange(selStart, selStart); } });
  on<HTMLButtonElement>('#refresh', e => { e.onclick = () => { void poll(); void checkPosthog(); }; });
  on<HTMLButtonElement>('#logout', e => { e.onclick = () => { void logout(); }; });
  on<HTMLButtonElement>('#rec-refresh', e => { e.onclick = () => { void loadRecs(); }; });
  on<HTMLButtonElement>('#rec-purge', e => { e.onclick = async () => { if (!confirm(`보관 기간(${defs?.config.recording?.retention_days ?? 30}일)이 지난 녹화를 삭제합니다. 되돌릴 수 없어요.`)) return; try { const r = await post<{ deleted: number }>('/api/admin/recordings', { action: 'purge_expired' }); flash = `기간 지난 녹화 ${r.deleted}개를 삭제했어요.`; } catch (err) { flash = `삭제하지 못했어요(${(err as Error).message}).`; } await loadRecs(); }; });
  document.querySelectorAll<HTMLButtonElement>('[data-csv]').forEach(b => { b.onclick = () => { void downloadCsv(b.dataset.csv!); }; });
  if (!tick && openSession && !$('#modal').hidden && !drawerBusy()) drawer(openSession);
}

document.addEventListener('submit', async e => {
  const f = e.target as HTMLFormElement;
  if (f.id === 'type-form') {
    e.preventDefault();
    const d = new FormData(f);
    try { await post('/api/admin/session-type', { ut_session_id: f.dataset.session, participant_type: d.get('participant_type'), reason: d.get('reason') }); flash = '참여 유형을 변경했어요(원본 기록은 그대로, 변경 이력이 남아요).'; await poll(); drawer(f.dataset.session!); }
    catch (err) { alert(`변경하지 못했어요: ${(err as Error).message === 'reason_required' ? '변경 사유를 입력해 주세요.' : (err as Error).message}`); }
  } else if (f.dataset.review) {
    e.preventDefault();
    const d = new FormData(f);
    try { await post('/api/admin/review', { ut_session_id: f.dataset.review, task_id: f.dataset.task, attempt_no: Number(f.dataset.attempt), final_verdict: d.get('final_verdict') || undefined, answer_status: d.get('answer_status') || undefined, note: d.get('note'), tags: d.getAll('tags'), severity: d.get('severity') || undefined, reason: d.get('reason') }); flash = '연구자 평가를 저장했어요.'; await poll(); drawer(f.dataset.review); }
    catch (err) { alert(`저장하지 못했어요: ${(err as Error).message === 'reason_required' ? '판정·정확도를 바꿀 때는 변경 사유가 필요해요.' : (err as Error).message}`); }
  }
});
document.addEventListener('click', async e => {
  const t = e.target as Element;
  const seg = t.closest<HTMLElement>('[data-seg]');
  if (seg) { try { const r = await api<{ url: string }>(`/api/admin/recordings?action=url&id=${encodeURIComponent(seg.dataset.seg!)}`); window.open(r.url, '_blank', 'noopener'); } catch (err) { alert(`영상 링크를 만들지 못했어요(${(err as Error).message}).`); } return; }
  const del = t.closest<HTMLElement>('[data-del-rec]');
  if (del) { if (!confirm('이 세션의 녹화 영상을 모두 삭제합니다. 되돌릴 수 없어요.')) return; try { await post('/api/admin/recordings', { action: 'delete', session: del.dataset.delRec }); flash = '녹화를 삭제했어요.'; await loadRecs(); drawer(del.dataset.delRec!); } catch (err) { alert(`삭제하지 못했어요(${(err as Error).message}).`); } return; }
  const nav = t.closest<HTMLElement>('[data-page]');
  if (nav && !t.closest('[data-session]')) { page = nav.dataset.page!; search = ''; verdictFilter = 'all'; flash = ''; if (page === 'recordings') void loadRecs(); render(); window.scrollTo(0, 0); return; }
  const row = t.closest<HTMLElement>('[data-session]');
  if (row && !t.closest('a')) { openSession = row.dataset.session!; if (defs?.config.recording?.enabled) await loadRecs(); drawer(openSession); }
  if (t.closest('[data-close]')) { $('#modal').hidden = true; openSession = null; }
});
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { $('#modal').hidden = true; openSession = null; }
  const row = (e.target as Element).closest?.('[data-session]') as HTMLElement | null;
  if (row && (e.key === 'Enter' || e.key === ' ') && !(e.target as Element).closest('form')) { e.preventDefault(); openSession = row.dataset.session!; drawer(openSession); }
});
window.setInterval(() => { if (page === 'live' && defs && $('#modal').hidden) bgRender(true); }, 1000);

void boot();

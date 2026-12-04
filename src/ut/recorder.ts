/**
 * 화면 녹화(선택 동의 + 기능 플래그). 마이크·카메라·시스템 오디오는 수집하지 않는다(audio:false).
 *
 * - 참여자가 녹화에 동의하고, 브라우저의 화면 공유 선택창에서 직접 허용한 뒤에만 시작한다. 동의 전에는 getDisplayMedia 를 호출하지 않는다.
 * - 브라우저의 보호 기능(공유 선택창·"공유 중" 표시)을 우회하지 않는다. 사용자가 공유를 끄면 녹화도 멈추고 그 사실만 기록한다.
 * - 구간(기본 60초)마다 독립 재생 가능한 webm 으로 끊어 IndexedDB 에 저장 → 서버가 발급한 서명 업로드 URL(경로 하나·일회성)로 직접 올리고 → 서버가 저장을 확인하면 로컬에서 지운다.
 * - 업로드 실패·오프라인·새로고침이 있어도 남은 구간은 다음 접속에서 이어 올린다. 녹화 실패는 UT 진행을 막지 않는다(모든 호출은 예외를 삼킨다).
 * - 모바일(iOS Safari·Android Chrome)은 getDisplayMedia 를 지원하지 않아 녹화를 제안하지 않는다. 이 경우 PostHog Session Replay(별도 동의)가 대체 수단이다.
 */
import { RECORDING_FLAG, UT_RECORDING_API } from './env';
import { emit } from './tracker';
import { uuid } from './store';

export type RecState = 'idle' | 'requesting' | 'recording' | 'denied' | 'stopped' | 'stopped_by_user' | 'failed';
export type RecInfo = { state: RecState; segmentsUploaded: number; pending: number; lastError: string };

const DB = 'ut-recording', STORE = 'segments';
const listeners = new Set<() => void>();
let info: RecInfo = { state: 'idle', segmentsUploaded: 0, pending: 0, lastError: '' };
const set = (p: Partial<RecInfo>) => { info = { ...info, ...p }; listeners.forEach(f => f()); };
export const recInfo = () => info;
export const onRec = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };

let ctx: { sessionId: string; linkKey: string; recordingId: string; cfg: Cfg } | null = null;
type Cfg = { segment_seconds: number; video_kbps: number; max_fps: number; max_width: number };
let stream: MediaStream | null = null, recorder: MediaRecorder | null = null, segNo = 0, segStart = 0, stopping = false, timer: number | undefined, uploading = false, retryTimer: number | undefined;

export const recordingSupported = () =>
  RECORDING_FLAG && typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia && !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);

// ---------------- IndexedDB (구간 임시 보관)
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'key' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
type Seg = { key: string; sessionId: string; recordingId: string; no: number; blob: Blob; mime: string; startedAt: string; endedAt: string; durationMs: number };
async function put(s: Seg) { const d = await open(); await new Promise<void>((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).put(s); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }
async function all(): Promise<Seg[]> { const d = await open(); return new Promise((res, rej) => { const r = d.transaction(STORE).objectStore(STORE).getAll(); r.onsuccess = () => res(r.result as Seg[]); r.onerror = () => rej(r.error); }); }
async function del(key: string) { const d = await open(); await new Promise<void>((res, rej) => { const t = d.transaction(STORE, 'readwrite'); t.objectStore(STORE).delete(key); t.oncomplete = () => res(); t.onerror = () => rej(t.error); }); }

async function api(action: 'sign' | 'complete', body: Record<string, unknown>) {
  const r = await fetch(`${UT_RECORDING_API}?action=${action}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-ut-key': ctx!.linkKey }, body: JSON.stringify({ ut_session_id: ctx!.sessionId, ...body }) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j: j as Record<string, any> };
}

/** 저장된 구간을 하나씩 올린다. 서버가 완료를 확인(complete)한 뒤에만 로컬 사본을 지운다. */
async function upload() {
  if (uploading || !ctx) return;
  uploading = true;
  try {
    const mine = (await all()).filter(s => s.sessionId === ctx!.sessionId).sort((a, b) => a.no - b.no);
    set({ pending: mine.length });
    for (const s of mine) {
      const sg = await api('sign', { recording_id: s.recordingId, seg_no: s.no, mime: s.mime.split(';')[0] });
      if (sg.status === 507 || sg.status === 413 || sg.status === 403) { stopStream(); set({ state: 'failed', lastError: String(sg.j.error || sg.status) }); emit('ut_recording_state', { state: 'failed', reason: String(sg.j.error || sg.status) }); return; }
      if (!sg.ok) throw new Error(`sign ${sg.status}`);
      if (!sg.j.already_uploaded) {
        const up = sg.j.upload as { url: string; field: string; method: string; headers: Record<string, string> };
        let init: RequestInit;
        if (up.field === 'supabase-form') { const fd = new FormData(); fd.append('cacheControl', '3600'); fd.append('', s.blob); init = { method: 'PUT', body: fd }; }
        else init = { method: up.method, headers: up.headers, body: s.blob };
        const put2 = await fetch(up.url, init);
        if (!put2.ok) throw new Error(`upload ${put2.status}`);
      }
      const done = await api('complete', { recording_id: s.recordingId, seg_no: s.no, started_at: s.startedAt, ended_at: s.endedAt, duration_ms: s.durationMs });
      if (!done.ok) throw new Error(`complete ${done.status}`);
      await del(s.key);
      set({ segmentsUploaded: info.segmentsUploaded + 1, pending: Math.max(0, info.pending - 1), lastError: '' });
      emit('ut_recording_segment', { status: 'uploaded', seg_no: s.no, bytes: done.j.bytes ?? s.blob.size, duration_ms: s.durationMs });
    }
  } catch (err) {
    set({ lastError: err instanceof Error ? err.message : 'upload' });
    emit('ut_recording_segment', { status: 'retry', reason: (err instanceof Error ? err.message : 'upload').slice(0, 80) });
    window.clearTimeout(retryTimer); retryTimer = window.setTimeout(() => { void upload(); }, 15_000);
  } finally { uploading = false; }
}

function stopStream() {
  window.clearTimeout(timer);
  try { if (recorder && recorder.state !== 'inactive') recorder.stop(); } catch { /* ignore */ }
  stream?.getTracks().forEach(t => { try { t.stop(); } catch { /* ignore */ } });
  stream = null; recorder = null;
}

function startSegment() {
  if (!stream || !ctx) return;
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) ?? '';
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: ctx.cfg.video_kbps * 1000 });
  const chunks: Blob[] = [];
  const no = segNo++; segStart = Date.now();
  const startedAt = new Date(segStart).toISOString();
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    const blob = new Blob(chunks, { type: mime || 'video/webm' });
    if (blob.size > 0 && ctx) {
      try { await put({ key: `${ctx.sessionId}/${ctx.recordingId}/${no}`, sessionId: ctx.sessionId, recordingId: ctx.recordingId, no, blob, mime: mime || 'video/webm', startedAt, endedAt: new Date().toISOString(), durationMs: Date.now() - segStart }); void upload(); }
      catch (err) { set({ lastError: 'local_store_failed' }); emit('ut_recording_state', { state: 'failed', reason: 'local_store_failed' }); void err; }
    }
    if (!stopping && stream) startSegment();
  };
  rec.start();
  recorder = rec;
  timer = window.setTimeout(() => { try { if (rec.state !== 'inactive') rec.stop(); } catch { /* ignore */ } }, ctx.cfg.segment_seconds * 1000);
}

/** 동의 후 "녹화 시작"을 눌렀을 때만 호출한다(브라우저가 화면 공유 선택창을 띄운다). */
export async function startRecording(sessionId: string, linkKey: string, recordingId: string | undefined, cfg: Partial<Cfg> = {}): Promise<boolean> {
  if (!recordingSupported()) { emit('ut_recording_state', { state: 'unsupported', supported: false, reason: 'browser_or_device' }); return false; }
  const c: Cfg = { segment_seconds: 60, video_kbps: 300, max_fps: 8, max_width: 960, ...cfg };
  ctx = { sessionId, linkKey, recordingId: recordingId ?? uuid(), cfg: c };
  stopping = false; segNo = 0;
  set({ state: 'requesting', lastError: '' });
  emit('ut_recording_state', { state: 'requested', supported: true });
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: c.max_fps, max: c.max_fps }, width: { max: c.max_width } }, audio: false });
  } catch (err) {
    const name = (err as DOMException)?.name || 'error';
    set({ state: 'denied', lastError: name });
    emit('ut_recording_state', { state: 'denied', supported: true, reason: name });
    return false;
  }
  stream.getVideoTracks()[0]?.addEventListener('ended', () => {
    if (stopping) return;
    stopping = true; stopStream(); set({ state: 'stopped_by_user' });
    emit('ut_recording_state', { state: 'stopped_by_user', reason: 'share_ended' });
  });
  set({ state: 'recording' });
  emit('ut_recording_state', { state: 'recording', supported: true, recording_id: ctx.recordingId, segment_seconds: c.segment_seconds, video_kbps: c.video_kbps });
  startSegment();
  return true;
}

export function stopRecording(reason = 'finished') {
  if (!ctx) return;
  stopping = true;
  const was = info.state;
  stopStream();
  if (was === 'recording') { set({ state: 'stopped' }); emit('ut_recording_state', { state: 'stopped', reason }); }
  window.setTimeout(() => { void upload(); }, 500);
}

/** 새로고침 뒤 이전에 남은 구간을 이어 올린다(녹화 자체는 다시 동의·허용을 받아야 시작된다). */
export function resumeUploads(sessionId: string, linkKey: string, recordingId: string | undefined, cfg: Partial<Cfg> = {}) {
  if (!RECORDING_FLAG || typeof indexedDB === 'undefined') return;
  ctx = { sessionId, linkKey, recordingId: recordingId ?? uuid(), cfg: { segment_seconds: 60, video_kbps: 300, max_fps: 8, max_width: 960, ...cfg } };
  void upload();
}
export const recordingActive = () => info.state === 'recording';

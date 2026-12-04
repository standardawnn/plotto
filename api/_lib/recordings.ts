/**
 * 화면 녹화 저장 계층(기능 플래그 UT_RECORDING_ENABLED=1 일 때만 동작).
 *
 * 구조
 *  - 영상 파일: Supabase Storage 의 **비공개** 버킷(기본 ut-recordings). 참여자 브라우저가 서버가 발급한 **서명된 업로드 URL**로 직접 올린다
 *    (Vercel 함수로 영상 본문을 보내지 않는다 → 요청 용량·실행 시간 제한 회피). 서명 업로드 URL 유효시간은 Supabase 기준 2시간.
 *  - 메타데이터: ut_recording_segment 테이블(영상 본문은 없음. 기존 ut_event_log 에는 영상을 넣지 않는다).
 *  - service_role 키는 이 서버 코드에서만 쓴다. 프론트엔드·응답에 포함하지 않는다.
 *  - 관리자 열람은 짧은 유효기간(기본 10분)의 서명 읽기 URL. 공개 URL·영구 토큰은 만들지 않는다.
 *  - 로컬 개발(UT_STORE=file)은 .ut-data/recordings 파일 저장으로 같은 흐름을 시험할 수 있다(실제 Supabase 가 아님).
 */
import { promises as fs } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export type Segment = {
  id: string; ut_session_id: string; recording_id: string; seg_no: number;
  started_at: string | null; ended_at: string | null; duration_ms: number | null; bytes: number | null; mime: string | null;
  path: string; sha256: string | null; status: 'signed' | 'uploaded' | 'failed'; created_at: string; uploaded_at: string | null;
};

const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };

export function recordingConfig() {
  const env = process.env;
  const supa = !!(env.UT_SUPABASE_URL && env.UT_SUPABASE_SERVICE_ROLE_KEY);
  const local = env.UT_STORE === 'file';
  return {
    enabled: env.UT_RECORDING_ENABLED === '1' && (supa || local),
    storage: supa ? 'supabase' : local ? 'local-file' : null,
    bucket: env.UT_RECORDING_BUCKET || 'ut-recordings',
    retention_days: num(env.UT_RECORDING_RETENTION_DAYS, 30),
    /** 자동 삭제 기능은 구현하지 않았다(항상 false). 기간이 지난 영상은 관리자가 백오피스에서 직접 삭제한다. */
    auto_purge: false,
    segment_seconds: num(env.UT_RECORDING_SEGMENT_SECONDS, 60),
    video_kbps: num(env.UT_RECORDING_KBPS, 300),
    max_fps: num(env.UT_RECORDING_FPS, 8),
    max_width: num(env.UT_RECORDING_MAX_WIDTH, 960),
    max_segment_mb: num(env.UT_RECORDING_MAX_SEGMENT_MB, 8),
    max_session_mb: num(env.UT_RECORDING_MAX_SESSION_MB, 150),
    max_total_mb: num(env.UT_RECORDING_MAX_TOTAL_MB, 800),   // 무료 플랜 전체 스토리지 1GB 중 영상에 쓰는 상한
    max_segments_per_session: num(env.UT_RECORDING_MAX_SEGMENTS, 240),
    url_ttl_seconds: num(env.UT_RECORDING_URL_TTL, 600),
  };
}
export type RecordingConfig = ReturnType<typeof recordingConfig>;

// ---------------------------------------------------------------- 메타데이터 저장소
export type RecStore = {
  find(sessionId: string, recordingId: string, segNo: number): Promise<Segment | null>;
  upsert(seg: Segment): Promise<void>;
  bySession(sessionId: string): Promise<Segment[]>;
  all(): Promise<Segment[]>;
  remove(ids: string[]): Promise<void>;
  usage(): Promise<{ bytes: number; segments: number }>;
};

const COLS = 'id,ut_session_id,recording_id,seg_no,started_at,ended_at,duration_ms,bytes,mime,path,sha256,status,created_at,uploaded_at';

function supabaseRecStore(url: string, key: string): RecStore {
  const base = `${url.replace(/\/$/, '')}/rest/v1/ut_recording_segment`;
  const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  const get = async (q: URLSearchParams): Promise<Segment[]> => {
    const r = await fetch(`${base}?${q}`, { headers });
    if (!r.ok) throw new Error(`rec meta ${r.status}: ${(await r.text()).slice(0, 160)}`);
    return (await r.json()) as Segment[];
  };
  return {
    async find(sessionId, recordingId, segNo) {
      const q = new URLSearchParams({ select: COLS, limit: '1' });
      q.append('ut_session_id', `eq.${sessionId}`); q.append('recording_id', `eq.${recordingId}`); q.append('seg_no', `eq.${segNo}`);
      return (await get(q))[0] ?? null;
    },
    async upsert(seg) {
      const r = await fetch(`${base}?on_conflict=ut_session_id,recording_id,seg_no`, { method: 'POST', headers: { ...headers, prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(seg) });
      if (!r.ok) throw new Error(`rec meta upsert ${r.status}: ${(await r.text()).slice(0, 160)}`);
    },
    async bySession(sessionId) { const q = new URLSearchParams({ select: COLS, order: 'recording_id.asc,seg_no.asc', limit: '1000' }); q.append('ut_session_id', `eq.${sessionId}`); return get(q); },
    async all() { return get(new URLSearchParams({ select: COLS, order: 'created_at.asc', limit: '5000' })); },
    async remove(ids) {
      if (!ids.length) return;
      for (let i = 0; i < ids.length; i += 50) {
        const q = new URLSearchParams(); q.append('id', `in.(${ids.slice(i, i + 50).join(',')})`);
        const r = await fetch(`${base}?${q}`, { method: 'DELETE', headers });
        if (!r.ok) throw new Error(`rec meta delete ${r.status}`);
      }
    },
    async usage() { const all = await get(new URLSearchParams({ select: 'bytes', status: 'eq.uploaded', limit: '5000' })); return { bytes: all.reduce((n, x) => n + (x.bytes ?? 0), 0), segments: all.length }; },
  };
}

function fileRecStore(path: string): RecStore {
  let chain = Promise.resolve();
  const read = async (): Promise<Segment[]> => { try { return JSON.parse(await fs.readFile(path, 'utf8')); } catch { return []; } };
  const write = async (x: Segment[]) => { await fs.mkdir(dirname(path), { recursive: true }); await fs.writeFile(path, JSON.stringify(x)); };
  const lock = <T,>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn); chain = run.then(() => undefined, () => undefined); return run; };
  return {
    find: async (s, r, n) => (await read()).find(x => x.ut_session_id === s && x.recording_id === r && x.seg_no === n) ?? null,
    upsert: seg => lock(async () => { const all = await read(); const i = all.findIndex(x => x.ut_session_id === seg.ut_session_id && x.recording_id === seg.recording_id && x.seg_no === seg.seg_no); if (i >= 0) all[i] = seg; else all.push(seg); await write(all); }),
    bySession: async s => (await read()).filter(x => x.ut_session_id === s).sort((a, b) => a.recording_id.localeCompare(b.recording_id) || a.seg_no - b.seg_no),
    all: read,
    remove: ids => lock(async () => { const set = new Set(ids); await write((await read()).filter(x => !set.has(x.id))); }),
    usage: async () => { const all = (await read()).filter(x => x.status === 'uploaded'); return { bytes: all.reduce((n, x) => n + (x.bytes ?? 0), 0), segments: all.length }; },
  };
}

// ---------------------------------------------------------------- 객체 저장소(영상 파일)
export type SignedUpload = { url: string; method: 'PUT' | 'POST'; headers: Record<string, string>; field: 'file' | 'raw' | 'supabase-form'; expires_in: number };
export type ObjStorage = {
  signUpload(path: string, mime: string): Promise<SignedUpload>;
  info(path: string): Promise<{ size: number } | null>;
  signRead(path: string, ttl: number): Promise<string>;
  remove(paths: string[]): Promise<void>;
};

function supabaseStorage(url: string, key: string, bucket: string): ObjStorage {
  const root = `${url.replace(/\/$/, '')}/storage/v1`;
  const auth = { apikey: key, authorization: `Bearer ${key}` };
  const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/');
  return {
    async signUpload(path) {
      // 서버가 서비스 키로 "이 경로 하나"에 대한 일회성 업로드 토큰을 발급한다(만료 2시간). 브라우저에는 토큰이 든 URL 만 간다.
      const r = await fetch(`${root}/object/upload/sign/${bucket}/${enc(path)}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: '{}' });
      if (!r.ok) throw new Error(`storage sign ${r.status}: ${(await r.text()).slice(0, 160)}`);
      const j = await r.json() as { url?: string; token?: string };
      const u = j.url ? (j.url.startsWith('http') ? j.url : `${root}${j.url}`) : `${root}/object/upload/sign/${bucket}/${enc(path)}?token=${encodeURIComponent(j.token ?? '')}`;
      return { url: u, method: 'PUT', headers: {}, field: 'supabase-form', expires_in: 7200 };
    },
    async info(path) {
      const r = await fetch(`${root}/object/info/${bucket}/${enc(path)}`, { headers: auth });
      if (r.status === 404 || r.status === 400) return null;
      if (!r.ok) throw new Error(`storage info ${r.status}`);
      const j = await r.json() as { size?: number; metadata?: { size?: number; contentLength?: number } };
      return { size: Number(j.size ?? j.metadata?.size ?? j.metadata?.contentLength ?? 0) };
    },
    async signRead(path, ttl) {
      const r = await fetch(`${root}/object/sign/${bucket}/${enc(path)}`, { method: 'POST', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ expiresIn: ttl }) });
      if (!r.ok) throw new Error(`storage sign read ${r.status}`);
      const j = await r.json() as { signedURL?: string; signedUrl?: string };
      const rel = j.signedURL ?? j.signedUrl ?? '';
      return rel.startsWith('http') ? rel : `${root}${rel.startsWith('/') ? '' : '/'}${rel}`;
    },
    async remove(paths) {
      if (!paths.length) return;
      const r = await fetch(`${root}/object/${bucket}`, { method: 'DELETE', headers: { ...auth, 'content-type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) });
      if (!r.ok) throw new Error(`storage remove ${r.status}`);
    },
  };
}

/** 로컬 개발용: 같은 흐름(서명 → 업로드 → 확인 → 서명 읽기 → 삭제)을 파일 시스템으로 흉내 낸다. 실제 Supabase 가 아니다. */
export function localSecret() { return (process.env.UT_ADMIN_SECRET || 'local') + ':rec'; }
export const signLocal = (path: string, exp: number, kind: 'up' | 'down') => createHmac('sha256', localSecret()).update(`${kind}:${path}:${exp}`).digest('base64url');
export const checkLocal = (path: string, exp: number, kind: 'up' | 'down', sig: string) => {
  const a = Buffer.from(signLocal(path, exp, kind)), b = Buffer.from(sig);
  return exp > Date.now() && a.length === b.length && timingSafeEqual(a, b);
};
export const localDir = () => resolve(process.env.UT_RECORDINGS_DIR || '.ut-data/recordings');
export const localFile = (path: string) => { const p = join(localDir(), path); if (!p.startsWith(localDir())) throw new Error('bad path'); return p; };

function localStorageAdapter(): ObjStorage {
  return {
    async signUpload(path) {
      const exp = Date.now() + 7200_000;
      return { url: `/api/ut/recording?action=local-upload&path=${encodeURIComponent(path)}&exp=${exp}&sig=${signLocal(path, exp, 'up')}`, method: 'PUT', headers: { 'content-type': 'video/webm' }, field: 'raw', expires_in: 7200 };
    },
    async info(path) { try { return { size: (await fs.stat(localFile(path))).size }; } catch { return null; } },
    async signRead(path, ttl) { const exp = Date.now() + ttl * 1000; return `/api/admin/recordings?action=local-file&path=${encodeURIComponent(path)}&exp=${exp}&sig=${signLocal(path, exp, 'down')}`; },
    async remove(paths) { for (const p of paths) { try { await fs.rm(localFile(p), { force: true }); } catch { /* ignore */ } } },
  };
}

let metaCache: RecStore | null = null, objCache: ObjStorage | null = null;
export function getRecStore(): RecStore | null {
  const env = process.env;
  if (metaCache) return metaCache;
  if (env.UT_STORE === 'file') return (metaCache = fileRecStore(resolve(env.UT_RECORDINGS_META || '.ut-data/recordings.json')));
  if (env.UT_SUPABASE_URL && env.UT_SUPABASE_SERVICE_ROLE_KEY) return (metaCache = supabaseRecStore(env.UT_SUPABASE_URL, env.UT_SUPABASE_SERVICE_ROLE_KEY));
  return null;
}
export function getObjStorage(): ObjStorage | null {
  const env = process.env;
  if (objCache) return objCache;
  if (env.UT_STORE === 'file') return (objCache = localStorageAdapter());
  if (env.UT_SUPABASE_URL && env.UT_SUPABASE_SERVICE_ROLE_KEY) return (objCache = supabaseStorage(env.UT_SUPABASE_URL, env.UT_SUPABASE_SERVICE_ROLE_KEY, recordingConfig().bucket));
  return null;
}

export const segmentPath = (sessionId: string, recordingId: string, segNo: number) => `${sessionId}/${recordingId}/${String(segNo).padStart(5, '0')}.webm`;
export const newId = () => randomUUID();

/**
 * POST /api/ut/recording?action=sign|complete  (참여자 화면 → 녹화 조각 업로드 권한 발급/완료 확인)
 * PUT  /api/ut/recording?action=local-upload   (로컬 개발 전용: UT_STORE=file 일 때만)
 *
 * 보안: 링크 키 검증 + 세션이 이 서버에 이미 존재해야 함(ut_session_meta) + 세션당/전체 용량·조각 수 상한 + 조각당 단일 경로 서명.
 * 링크 키만으로 무제한 업로드가 되지 않도록 서버가 경로·크기 상한·총량을 정하고, 서명은 "그 경로 하나"에만 유효하다.
 * 녹화 동의 기록(ut_consent 의 recording 항목)이 없는 세션에는 서명을 발급하지 않는다.
 */
import { promises as fs } from 'node:fs';
import { dirname } from 'node:path';
import { getStore } from '../_lib/store.js';
import { linkKeyTypes } from '../_lib/keys.js';
import { checkLocal, getObjStorage, getRecStore, localFile, newId, recordingConfig, segmentPath, type Segment } from '../_lib/recordings.js';
import { query, readJson, send, type Req, type Res } from '../_lib/http.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIMES = ['video/webm', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/mp4'];
const bucket = new Map<string, { n: number; at: number }>();
function limited(id: string) { const now = Date.now(), b = bucket.get(id) ?? { n: 0, at: now }; if (now - b.at > 60_000) { b.n = 0; b.at = now; } b.n++; bucket.set(id, b); return b.n > 40; }

export default async function handler(req: Req, res: Res) {
  const q = query(req); const action = q.get('action');
  const cfg = recordingConfig();
  if (action === 'local-upload') {
    if (process.env.UT_STORE !== 'file' || req.method !== 'PUT') return send(res, 404, { error: 'not_found' });
    const path = q.get('path') || '', exp = Number(q.get('exp')), sig = q.get('sig') || '';
    if (!checkLocal(path, exp, 'up', sig)) return send(res, 403, { error: 'bad_signature' });
    const chunks: Buffer[] = []; let n = 0;
    for await (const c of req as unknown as AsyncIterable<Buffer>) { n += c.length; if (n > cfg.max_segment_mb * 1048576 * 1.5) return send(res, 413, { error: 'too_large' }); chunks.push(c); }
    const f = localFile(path); await fs.mkdir(dirname(f), { recursive: true }); await fs.writeFile(f, Buffer.concat(chunks));
    return send(res, 200, { ok: true });
  }
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  if (!cfg.enabled) return send(res, 503, { error: 'recording_disabled' });
  const key = (req.headers['x-ut-key'] as string | undefined) || q.get('k') || '';
  if (!linkKeyTypes().has(key)) return send(res, 403, { error: 'bad_link_key' });
  const meta = getRecStore(), obj = getObjStorage(), events = getStore();
  if (!meta || !obj || !events) return send(res, 503, { error: 'not_configured' });
  let b: Record<string, unknown>;
  try { b = ((await readJson(req, 8192)) as Record<string, unknown>) ?? {}; } catch { return send(res, 400, { error: 'bad_json' }); }
  const sid = String(b.ut_session_id ?? ''), rid = String(b.recording_id ?? ''), segNo = Number(b.seg_no);
  if (!ID_RE.test(sid) || !ID_RE.test(rid) || !Number.isInteger(segNo) || segNo < 0 || segNo >= cfg.max_segments_per_session) return send(res, 400, { error: 'bad_request' });
  if (limited(sid)) return send(res, 429, { error: 'rate_limited' });
  try {
    const session = await events.session(sid);
    if (!session.some(e => e.event === 'ut_session_meta')) return send(res, 403, { error: 'unknown_session' });
    const cons = session.filter(e => e.event === 'ut_consent_given' || e.event === 'ut_consent_changed').sort((a, b) => a.seq - b.seq).pop();
    const consented = (cons?.props as Record<string, unknown> | undefined)?.recording === true;   // 가장 최근 동의 상태(철회하면 즉시 불가)
    if (!consented) return send(res, 403, { error: 'no_recording_consent' });
    const path = segmentPath(sid, rid, segNo);
    if (action === 'sign') {
      const mime = MIMES.includes(String(b.mime)) ? String(b.mime) : 'video/webm';
      const usage = await meta.usage();
      if (usage.bytes > cfg.max_total_mb * 1048576) return send(res, 507, { error: 'storage_budget_exhausted' });
      const mine = await meta.bySession(sid);
      if (mine.reduce((n, x) => n + (x.bytes ?? 0), 0) > cfg.max_session_mb * 1048576) return send(res, 413, { error: 'session_budget_exhausted' });
      const prev = await meta.find(sid, rid, segNo);
      const signed = await obj.signUpload(path, mime);
      const seg: Segment = prev ?? { id: newId(), ut_session_id: sid, recording_id: rid, seg_no: segNo, started_at: null, ended_at: null, duration_ms: null, bytes: null, mime, path, sha256: null, status: 'signed', created_at: new Date().toISOString(), uploaded_at: null };
      if (prev?.status !== 'uploaded') await meta.upsert({ ...seg, mime });
      return send(res, 200, { upload: signed, path, max_bytes: cfg.max_segment_mb * 1048576, already_uploaded: prev?.status === 'uploaded' });
    }
    if (action === 'complete') {
      const info = await obj.info(path);
      if (!info || info.size <= 0) return send(res, 409, { error: 'object_missing' });
      if (info.size > cfg.max_segment_mb * 1048576 * 1.5) { await obj.remove([path]); return send(res, 413, { error: 'too_large' }); }
      const prev = await meta.find(sid, rid, segNo);
      if (!prev) return send(res, 404, { error: 'not_signed' });
      const num = (v: unknown) => (Number.isFinite(Number(v)) ? Math.max(0, Math.round(Number(v))) : null);
      await meta.upsert({ ...prev, bytes: info.size, status: 'uploaded', uploaded_at: new Date().toISOString(), duration_ms: num(b.duration_ms), started_at: typeof b.started_at === 'string' ? b.started_at.slice(0, 40) : prev.started_at, ended_at: typeof b.ended_at === 'string' ? b.ended_at.slice(0, 40) : prev.ended_at });
      return send(res, 200, { ok: true, bytes: info.size });   // 이 응답이 "서버 저장 확인"이다(브라우저 로컬 업로드 성공과 구분)
    }
    return send(res, 400, { error: 'bad_action' });
  } catch (err) { console.error('[ut] recording failed', (err as Error).message); return send(res, 502, { error: 'store_failed' }); }
}

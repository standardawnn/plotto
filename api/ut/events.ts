/**
 * POST /api/ut/events — 참여자 화면이 보내는 UT 이벤트 묶음을 저장한다.
 * - UT 링크 키(x-ut-key 또는 ?k=)가 UT_LINK_KEYS 중 하나여야 한다. 키가 설정되지 않으면 받지 않는다(fail closed).
 * - 형식 검증 후 event_id 기준으로 중복 없이 저장한다. 서술형 응답은 저장 전에 한 번 더 개인정보를 가린다.
 */
import { MAX_BATCH, SERVER_ONLY_EVENTS, maskPersonalInfo, validateEvent } from '../../shared/ut/events.js';
import { deriveVerdicts } from '../_lib/verdict.js';
import type { StoredEvent } from '../../shared/ut/aggregate.js';
import { getStore } from '../_lib/store.js';
import { query, readJson, send, type Req, type Res } from '../_lib/http.js';

const buckets = new Map<string, { tokens: number; at: number }>();
function allow(id: string, cost: number) {
  // 참여자별 초당 10건, 최대 300건 버스트(인스턴스 단위의 느슨한 남용 방지)
  const now = Date.now(), b = buckets.get(id) ?? { tokens: 300, at: now };
  b.tokens = Math.min(300, b.tokens + ((now - b.at) / 1000) * 10); b.at = now;
  if (b.tokens < cost) { buckets.set(id, b); return false; }
  b.tokens -= cost; buckets.set(id, b); return true;
}

function maskProps(p: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(p)) {
    if (typeof v === 'string' && ['answer', 'note'].includes(k)) out[k] = maskPersonalInfo(v);
    else if (k === 'answers' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([a, b]) => [a, typeof b === 'string' ? maskPersonalInfo(b) : b]));
    else out[k] = v;
  }
  return out;
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  const keys = (process.env.UT_LINK_KEYS || '').split(',').map(s => s.trim()).filter(Boolean);
  const store = getStore();
  if (!keys.length || !store) return send(res, 503, { error: 'not_configured' });
  const key = (req.headers['x-ut-key'] as string | undefined) || query(req).get('k') || '';
  if (!keys.includes(key)) return send(res, 403, { error: 'bad_link_key' });

  let body: unknown;
  try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad_json' }); }
  const events = (body as { events?: unknown[] } | null)?.events;
  if (!Array.isArray(events) || !events.length || events.length > MAX_BATCH) return send(res, 400, { error: 'bad_batch' });

  const ok: StoredEvent[] = [], rejected: { event_id?: unknown; reason: string }[] = [];
  for (const e of events) {
    const why = validateEvent(e) ?? (SERVER_ONLY_EVENTS.includes((e as StoredEvent).event) ? 'server only event' : null);
    if (why) { rejected.push({ event_id: (e as { event_id?: unknown })?.event_id, reason: why }); continue; }
    const x = e as StoredEvent;
    ok.push({ ...x, props: maskProps(x.props || {}) });
  }
  if (ok.length && !allow(ok[0].participant_id, ok.length)) return send(res, 429, { error: 'rate_limited' });
  try {
    const { inserted } = await store.insert(ok);
    // 태스크 판정(정상 성공/오인 성공/성공 미인지/실패 + 답변 정확도)은 정답을 아는 서버가 계산한다. 실패해도 참여자 진행에는 영향이 없다.
    const verdicts = inserted ? await deriveVerdicts(store, ok).catch(() => 0) : 0;
    return send(res, 200, { accepted: ok.length, inserted, duplicates: ok.length - inserted, rejected, verdicts });
  } catch (err) {
    console.error('[ut] insert failed', err);
    return send(res, 502, { error: 'store_failed' }); // 참여자 화면은 대기열에 두고 다시 보낸다
  }
}

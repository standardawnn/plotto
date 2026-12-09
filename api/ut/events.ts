/**
 * POST /api/ut/events — 참여자 화면이 보내는 UT 이벤트 묶음을 저장한다.
 * - UT 링크 키(x-ut-key 또는 ?k=)는 없어도 된다. 키가 없거나 등록되지 않은 키면 research(정상 기록) 유형으로 저장한다(keys.ts typeForKey).
 * - 참여 유형(development/pilot/research)은 링크 키로 서버가 정한다. 세션의 첫 요청에서 ut_session_meta 로 기록하고,
 *   같은 세션이 다른 유형의 키로 이벤트를 보내면 거부한다(연구 참여자가 유형을 바꿀 수 없다).
 * - 형식 검증 후 event_id 기준으로 중복 없이 저장한다. 서술형 응답은 저장 전에 한 번 더 개인정보를 가린다.
 * - 서버 전용 이벤트(ut_task_verdict·ut_session_meta·ut_admin_override·ut_review)는 참여자가 보낼 수 없다.
 */
import { MAX_BATCH, SERVER_ONLY_EVENTS, maskPersonalInfo, validateEvent, type ParticipantType } from '../../shared/ut/events.js';
import { SETS } from '../../shared/ut/registry.js';
import { deriveVerdicts, sessionMetaEventId } from '../_lib/verdict.js';
import type { StoredEvent } from '../../shared/ut/aggregate.js';
import { getStore, type Store } from '../_lib/store.js';
import { keyType, typeForKey } from '../_lib/keys.js';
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
    if (typeof v === 'string' && ['answer', 'note', 'message'].includes(k)) out[k] = maskPersonalInfo(v);
    else if (k === 'answers' && v && typeof v === 'object') out[k] = Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([a, b]) => [a, typeof b === 'string' ? maskPersonalInfo(b) : b]));
    else out[k] = v;
  }
  return out;
}

/** 세션이 처음 지정된 유형(인스턴스 메모리 캐시 → 저장소 순). */
const typeCache = new Map<string, ParticipantType>();
async function sessionType(store: Store, sessionId: string): Promise<ParticipantType | null> {
  const hit = typeCache.get(sessionId);
  if (hit) return hit;
  const meta = (await store.session(sessionId)).find(e => e.event === 'ut_session_meta');
  const ty = (meta?.props as { participant_type?: ParticipantType } | undefined)?.participant_type ?? null;
  if (ty) typeCache.set(sessionId, ty);
  return ty;
}

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  const store = getStore();
  if (!store) return send(res, 503, { error: 'not_configured' });
  const key = (req.headers['x-ut-key'] as string | undefined) || query(req).get('k') || '';
  const keyTy = typeForKey(key);   // 키가 없거나 등록되지 않은 키면 research(keys.ts)
  const registered = keyType(key) !== null;

  let body: unknown;
  try { body = await readJson(req); } catch { return send(res, 400, { error: 'bad_json' }); }
  const events = (body as { events?: unknown[] } | null)?.events;
  if (!Array.isArray(events) || !events.length || events.length > MAX_BATCH) return send(res, 400, { error: 'bad_batch' });

  const known = new Set(SETS.map(s => s.setVersion));
  const ok: StoredEvent[] = [], rejected: { event_id?: unknown; reason: string }[] = [];
  for (const e of events) {
    const why = validateEvent(e)
      ?? (SERVER_ONLY_EVENTS.includes((e as StoredEvent).event) ? 'server only event' : null)
      ?? ((e as StoredEvent).task_set_version && !known.has((e as StoredEvent).task_set_version as string) ? 'unknown task_set_version' : null);
    if (why) { rejected.push({ event_id: (e as { event_id?: unknown })?.event_id, reason: why }); continue; }
    const x = e as StoredEvent;
    ok.push({ ...x, props: maskProps(x.props || {}) });
  }
  if (ok.length && !allow(ok[0].participant_id, ok.length)) return send(res, 429, { error: 'rate_limited' });
  try {
    // 참여 유형 고정: 세션당 한 번 기록하고, 이후 다른 유형의 키로 온 이벤트는 거부한다.
    let participantType: ParticipantType = keyTy;
    const accepted: StoredEvent[] = [];
    for (const sid of new Set(ok.map(x => x.ut_session_id))) {
      const first = await sessionType(store, sid);
      const mine = ok.filter(x => x.ut_session_id === sid);
      // 등록된 키끼리 유형이 다를 때만 거부한다. 키 없이 온 요청은 그 세션의 처음 유형을 그대로 따른다.
      if (first && registered && first !== keyTy) { for (const x of mine) rejected.push({ event_id: x.event_id, reason: 'key_type_mismatch' }); continue; }
      if (!first) {
        const one = mine[0];
        await store.insert([{
          event: 'ut_session_meta', event_id: sessionMetaEventId(sid), participant_id: one.participant_id, ut_session_id: sid, test_mode: one.test_mode ?? null,
          task_set_version: one.task_set_version, task_id: null, task_version: null, build_version: one.build_version, occurred_at: new Date().toISOString(), seq: 0,
          screen: null, device: one.device, posthog_session_id: null, posthog_distinct_id: null,
          props: { participant_type: keyTy, source: registered ? 'link_key' : 'keyless' },
        } as StoredEvent]);
        typeCache.set(sid, keyTy);
      }
      accepted.push(...mine);
      participantType = first ?? keyTy;
    }
    if (typeCache.size > 2000) typeCache.clear();
    const { inserted } = await store.insert(accepted);
    // 태스크 판정(정상 성공/부분 성공/오인 성공/성공 미인지/실패/중단/판정 불가 + 답변 정확도)은 정답을 아는 서버가 계산한다. 실패해도 참여자 진행에는 영향이 없다.
    const verdicts = inserted ? await deriveVerdicts(store, accepted).catch(() => 0) : 0;
    return send(res, 200, { accepted: accepted.length, inserted, duplicates: accepted.length - inserted, rejected, verdicts, participant_type: participantType });
  } catch (err) {
    console.error('[ut] insert failed', err);
    return send(res, 502, { error: 'store_failed' }); // 참여자 화면은 대기열에 두고 다시 보낸다
  }
}

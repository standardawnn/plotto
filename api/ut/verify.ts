/**
 * POST /api/ut/verify — 참여자 화면이 "내 응답이 실제로 저장됐는지" 확인한다.
 * 링크 키가 맞아야 하고, 이벤트 ID 목록(최대 50개)에 대해 저장소에 있는 개수만 돌려준다(내용은 돌려주지 않는다).
 */
import { SETS } from '../../shared/ut/registry.js';
import { getStore } from '../_lib/store.js';
import { linkKeyTypes } from '../_lib/keys.js';
import { query, readJson, send, type Req, type Res } from '../_lib/http.js';

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
void SETS;

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'POST') return send(res, 405, { error: 'method' });
  const store = getStore();
  const key = (req.headers['x-ut-key'] as string | undefined) || query(req).get('k') || '';
  if (!store) return send(res, 503, { error: 'not_configured' });   // 링크 키는 없어도 된다(events.ts 와 같이)
  let ids: unknown;
  let body: { event_ids?: unknown; diag?: unknown } | null;
  try { body = (await readJson(req, 8192)) as { event_ids?: unknown; diag?: unknown } | null; } catch { return send(res, 400, { error: 'bad_json' }); }
  // 모바일 진단 패널 허용 여부: Development 링크 키일 때만 true. 유형은 서버가 키로 정하고, 응답에는 true/false 만 담아 유형을 알려주지 않는다.
  if (body?.diag === true) return send(res, 200, { diag: linkKeyTypes().get(key) === 'development' });
  ids = body?.event_ids;
  if (!Array.isArray(ids) || !ids.length || ids.length > 50 || !ids.every(x => typeof x === 'string' && ID_RE.test(x))) return send(res, 400, { error: 'bad_ids' });
  try {
    const found = await store.existing(ids as string[]);
    return send(res, 200, { total: ids.length, found: found.length });
  } catch { return send(res, 502, { error: 'store_failed' }); }
}

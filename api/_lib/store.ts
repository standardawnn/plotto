/**
 * UT 기준 저장소. 진행 상태와 결과의 기준(source of truth)은 이 저장소다. PostHog 는 행동 분석·Session Replay 용.
 *
 * - 운영: Supabase(PostgREST)의 ut_event_log 테이블. 서비스 롤 키는 서버 환경변수에만 둔다(프론트엔드 노출 없음).
 *   UT 전용 Supabase 프로젝트를 쓰는 것을 권장한다(UT_SUPABASE_URL / UT_SUPABASE_SERVICE_ROLE_KEY).
 * - 로컬 개발: UT_STORE=file 이면 .ut-data/events.json 에 저장한다.
 * event_id 가 기본 키라서 같은 이벤트를 여러 번 보내도 한 번만 저장된다.
 */
import { promises as fs } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { StoredEvent } from '../../shared/ut/aggregate.js';

export type Store = {
  kind: 'supabase' | 'file';
  insert(events: StoredEvent[]): Promise<{ inserted: number }>;
  list(opts: { from: string; afterReceived?: string; limit?: number }): Promise<StoredEvent[]>;
  /** 한 테스트 세션의 모든 이벤트(판정 계산용) */
  session(sessionId: string): Promise<StoredEvent[]>;
  /** 주어진 event_id 중 저장소에 있는 것(저장 확인용. 내용은 돌려주지 않는다) */
  existing(ids: string[]): Promise<string[]>;
};

const COLUMNS = 'event_id,ut_session_id,participant_id,event,task_id,task_version,task_set_version,test_mode,build_version,screen,device,seq,occurred_at,received_at,posthog_session_id,posthog_distinct_id,props';

function toRow(e: StoredEvent) {
  return {
    event_id: e.event_id, ut_session_id: e.ut_session_id, participant_id: e.participant_id, event: e.event,
    task_id: e.task_id ?? null, task_version: e.task_version ?? null, task_set_version: e.task_set_version ?? null,
    test_mode: e.test_mode ?? null, build_version: e.build_version ?? null, screen: e.screen ?? null, device: e.device ?? null,
    seq: Number.isFinite(e.seq) ? e.seq : 0, occurred_at: e.occurred_at, posthog_session_id: e.posthog_session_id ?? null,
    posthog_distinct_id: e.posthog_distinct_id ?? null, props: e.props ?? {},
  };
}

function supabaseStore(url: string, key: string, table: string): Store {
  const base = `${url.replace(/\/$/, '')}/rest/v1/${table}`;
  const headers = { apikey: key, authorization: `Bearer ${key}`, 'content-type': 'application/json' };
  return {
    kind: 'supabase',
    async insert(events) {
      if (!events.length) return { inserted: 0 };
      const r = await fetch(`${base}?on_conflict=event_id&select=event_id`, {
        method: 'POST', headers: { ...headers, prefer: 'resolution=ignore-duplicates,return=representation' },
        body: JSON.stringify(events.map(toRow)),
      });
      if (!r.ok) throw new Error(`store insert ${r.status}: ${(await r.text()).slice(0, 200)}`);
      const rows = await r.json() as unknown[];
      return { inserted: rows.length };
    },
    async session(sessionId) {
      const out: StoredEvent[] = [];
      for (let offset = 0; offset < 20000; offset += 1000) {
        const q = new URLSearchParams({ select: COLUMNS, order: 'occurred_at.asc,seq.asc', limit: '1000', offset: String(offset) });
        q.append('ut_session_id', `eq.${sessionId}`);
        const r = await fetch(`${base}?${q}`, { headers });
        if (!r.ok) throw new Error(`store session ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const rows = await r.json() as StoredEvent[];
        out.push(...rows);
        if (rows.length < 1000) break;
      }
      return out;
    },
    async existing(ids) {
      if (!ids.length) return [];
      const q = new URLSearchParams({ select: 'event_id' });
      q.append('event_id', `in.(${ids.slice(0, 100).join(',')})`);
      const r = await fetch(`${base}?${q}`, { headers });
      if (!r.ok) throw new Error(`store existing ${r.status}`);
      return ((await r.json()) as { event_id: string }[]).map(x => x.event_id);
    },
    async list({ from, afterReceived, limit = 20000 }) {
      const out: StoredEvent[] = [];
      const page = 1000;
      for (let offset = 0; offset < limit; offset += page) {
        const q = new URLSearchParams({ select: COLUMNS, order: 'received_at.asc,event_id.asc', limit: String(page), offset: String(offset) });
        q.append('occurred_at', `gte.${from}`);
        if (afterReceived) q.append('received_at', `gte.${afterReceived}`);
        const r = await fetch(`${base}?${q}`, { headers });
        if (!r.ok) throw new Error(`store list ${r.status}: ${(await r.text()).slice(0, 200)}`);
        const rows = await r.json() as StoredEvent[];
        out.push(...rows);
        if (rows.length < page) break;
      }
      return out;
    },
  };
}

function fileStore(path: string): Store {
  let chain = Promise.resolve();
  const read = async (): Promise<StoredEvent[]> => { try { return JSON.parse(await fs.readFile(path, 'utf8')); } catch { return []; } };
  return {
    kind: 'file',
    insert(events) {
      const run = chain.then(async () => {
        const all = await read();
        const ids = new Set(all.map(e => e.event_id));
        const now = new Date().toISOString();
        const fresh = events.filter(e => !ids.has(e.event_id)).map(e => ({ ...toRow(e), received_at: now }) as StoredEvent);
        all.push(...fresh);
        await fs.mkdir(dirname(path), { recursive: true });
        await fs.writeFile(path, JSON.stringify(all));
        return { inserted: fresh.length };
      });
      chain = run.then(() => undefined, () => undefined);
      return run;
    },
    async session(sessionId) { return (await read()).filter(e => e.ut_session_id === sessionId); },
    async existing(ids) { const have = new Set((await read()).map(e => e.event_id)); return ids.filter(i => have.has(i)); },
    async list({ from, afterReceived }) {
      return (await read()).filter(e => e.occurred_at >= from && (!afterReceived || (e.received_at ?? '') >= afterReceived))
        .sort((a, b) => (a.received_at ?? '').localeCompare(b.received_at ?? '') || a.event_id.localeCompare(b.event_id));
    },
  };
}

let cached: Store | null = null;
export function getStore(): Store | null {
  if (cached) return cached;
  const env = process.env;
  if (env.UT_STORE === 'file') return (cached = fileStore(resolve(env.UT_STORE_FILE || '.ut-data/events.json')));
  const url = env.UT_SUPABASE_URL, key = env.UT_SUPABASE_SERVICE_ROLE_KEY;
  if (url && key) return (cached = supabaseStore(url, key, env.UT_SUPABASE_TABLE || 'ut_event_log'));
  return null;
}

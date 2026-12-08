/**
 * GET /api/admin/posthog?from=ISO — PostHog 에 실제로 들어온 UT 이벤트 수(세션별)를 조회해 저장소와 비교할 수 있게 한다.
 * Personal API Key 는 서버 환경변수(POSTHOG_PERSONAL_API_KEY)에만 있고 응답에 포함하지 않는다.
 * PostHog 는 수집·처리 지연이 있어 수치가 저장소보다 늦게 따라올 수 있다.
 */
import { requireAdmin } from '../_lib/auth.js';
import { query, send, type Req, type Res } from '../_lib/http.js';

export default async function handler(req: Req, res: Res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const key = process.env.POSTHOG_PERSONAL_API_KEY, project = process.env.POSTHOG_PROJECT_ID;
  const host = (process.env.POSTHOG_API_HOST || 'https://us.posthog.com').replace(/\/$/, '');
  if (!key || !project) return send(res, 200, { enabled: false });
  const fromRaw = query(req).get('from');
  const from = fromRaw && !Number.isNaN(Date.parse(fromRaw)) ? new Date(fromRaw) : new Date(Date.now() - 30 * 86400_000);
  const since = from.toISOString().replace('T', ' ').replace(/\..*$/, '');
  const hogql = `SELECT properties.ut_session_id AS sid, count() AS n, max(timestamp) AS last
    FROM events
    WHERE startsWith(event, 'ut_') AND properties.environment = 'ut' AND timestamp >= toDateTime('${since}')
    GROUP BY sid ORDER BY last DESC LIMIT 500`;
  try {
    const r = await fetch(`${host}/api/projects/${encodeURIComponent(project)}/query/`, {
      method: 'POST',
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query: { kind: 'HogQLQuery', query: hogql }, name: 'plotto-ut-backoffice-sync' }),
    });
    if (!r.ok) return send(res, 200, { enabled: true, ok: false, status: r.status, checked_at: new Date().toISOString() });
    const data = await r.json() as { results?: [string, number, string][] };
    const sessions = (data.results ?? []).map(([sid, n, last]) => ({ ut_session_id: sid, count: Number(n), last }));
    return send(res, 200, { enabled: true, ok: true, checked_at: new Date().toISOString(), sessions });
  } catch (err) {
    console.error('[ut] posthog query failed', err);
    return send(res, 200, { enabled: true, ok: false, checked_at: new Date().toISOString() });
  }
}

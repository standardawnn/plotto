/** GET /api/admin/tasks — 태스크 정의(참여자 문구) + 팀 내부 메타(검증 목적·성공 조건·정답 기준). 관리자 전용. */
import { DIFFICULTY_LABELS, SURVEY, SURVEY_VERSION, TASK_SET_VERSION, UT_TASKS } from '../../shared/ut/tasks.js';
import { TASK_META } from '../../shared/ut/taskMeta.js';
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { send, type Req, type Res } from '../_lib/http.js';

export default function handler(req: Req, res: Res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const tasks = UT_TASKS.map(t => ({ ...t, meta: TASK_META.find(m => m.id === t.id && m.version === t.version) ?? null }));
  return send(res, 200, {
    task_set_version: TASK_SET_VERSION, tasks, survey: SURVEY, survey_version: SURVEY_VERSION, difficulty_labels: DIFFICULTY_LABELS,
    config: {
      store: getStore()?.kind ?? null,
      posthog_project_id: process.env.POSTHOG_PROJECT_ID || null,
      posthog_ui_host: process.env.POSTHOG_UI_HOST || 'https://us.posthog.com',
      posthog_forward: !!(process.env.POSTHOG_PROJECT_KEY || process.env.VITE_POSTHOG_KEY),
      posthog_query_enabled: !!(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID),
      link_keys: (process.env.UT_LINK_KEYS || '').split(',').map(s => s.trim()).filter(Boolean).length,
    },
  });
}

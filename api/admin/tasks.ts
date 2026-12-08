/** GET /api/admin/tasks — 태스크 세트(v1·v2) 정의 + 팀 내부 메타(검증 목적·성공 조건·정답 기준) + 분류 체계. 관리자 전용. */
import { DIFFICULTY_LABELS } from '../../shared/ut/tasks.js';
import { METRIC_DEFINITIONS } from '../../shared/ut/metrics.js';
import { CURRENT_SET, SETS } from '../../shared/ut/registry.js';
import { metaOf } from '../../shared/ut/registry.meta.js';
import { PARTICIPANT_TYPE_LABEL, PROBLEM_TAGS, SEVERITIES } from '../../shared/ut/events.js';
import { LEVEL_LABEL, VERDICT_LABEL } from '../../shared/ut/judge.js';
import { ANSWER_LABEL } from '../../shared/ut/answerCheck.js';
import { AI_STAGES } from '../../shared/ut/aggregate.js';
import { requireAdmin } from '../_lib/auth.js';
import { getStore } from '../_lib/store.js';
import { linkKeyTypes } from '../_lib/keys.js';
import { recordingConfig } from '../_lib/recordings.js';
import { send, type Req, type Res } from '../_lib/http.js';

export default function handler(req: Req, res: Res) {
  if (req.method !== 'GET') return send(res, 405, { error: 'method' });
  if (!requireAdmin(req, res)) return;
  const sets = SETS.map(s => ({
    set_version: s.setVersion, ut_version: s.utVersion, label: s.label, survey: s.survey,
    tasks: s.tasks.map(t => ({ ...t, parts: s.partsOf(t.id), meta: metaOf(s.setVersion, t.id) })),
  }));
  const keys = [...linkKeyTypes().values()];
  return send(res, 200, {
    current_set: CURRENT_SET.setVersion, sets,
    difficulty_labels: DIFFICULTY_LABELS,
    taxonomy: { participant_types: PARTICIPANT_TYPE_LABEL, problem_tags: PROBLEM_TAGS, severities: SEVERITIES, verdicts: VERDICT_LABEL, levels: LEVEL_LABEL, answers: ANSWER_LABEL, ai_stages: AI_STAGES },
    metric_definitions: METRIC_DEFINITIONS,
    config: {
      store: getStore()?.kind ?? null,
      posthog_project_id: process.env.POSTHOG_PROJECT_ID || null,
      posthog_ui_host: process.env.POSTHOG_UI_HOST || 'https://us.posthog.com',
      posthog_forward: !!(process.env.POSTHOG_PROJECT_KEY || process.env.VITE_POSTHOG_KEY),
      posthog_query_enabled: !!(process.env.POSTHOG_PERSONAL_API_KEY && process.env.POSTHOG_PROJECT_ID),
      link_keys: keys.length,
      link_keys_by_type: { research: keys.filter(x => x === 'research').length, pilot: keys.filter(x => x === 'pilot').length, development: keys.filter(x => x === 'development').length },
      recording: recordingConfig(),
    },
  });
}

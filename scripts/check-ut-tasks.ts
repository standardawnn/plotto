/** 태스크 정의(tasks.ts)와 내부 메타(taskMeta.ts)의 ID·버전 짝, 중복을 검사한다. */
import { UT_TASKS } from '../shared/ut/tasks.ts';
import { TASK_META } from '../shared/ut/taskMeta.ts';
const errors: string[] = [];
const ids = new Set<string>();
for (const t of UT_TASKS) {
  if (ids.has(t.id)) errors.push(`중복 ID ${t.id}`);
  ids.add(t.id);
  if (!TASK_META.some(m => m.id === t.id && m.version === t.version)) errors.push(`${t.id}@v${t.version} 메타 없음`);
}
for (const m of TASK_META) if (!UT_TASKS.some(t => t.id === m.id)) errors.push(`메타 ${m.id} 에 해당하는 태스크 없음`);
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`UT 태스크 ${UT_TASKS.length}개 확인 완료`);

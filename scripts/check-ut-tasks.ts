/** 태스크 정의(tasks.ts)와 내부 메타(taskMeta.ts)의 ID·버전 짝, 중복, 부분 조건 정의를 검사한다(v1·v2 모두). */
import { SETS } from '../shared/ut/registry.ts';
import { metaOf } from '../shared/ut/registry.meta.ts';
import { GOAL_PARTS, type GoalId } from '../shared/ut/tasks.ts';
const errors: string[] = [];
for (const set of SETS) {
  const ids = new Set<string>();
  for (const t of set.tasks) {
    if (ids.has(t.id)) errors.push(`[${set.utVersion}] 중복 ID ${t.id}`);
    ids.add(t.id);
    const m = metaOf(set.setVersion, t.id);
    if (!m || m.version !== t.version) errors.push(`[${set.utVersion}] ${t.id}@v${t.version} 메타 없음`);
    if (set.utVersion !== 'v1') {
      const tag = `[${set.setVersion}]`;
      if (set.holdAtClaim(t.id) !== (m?.holdAtClaim ?? false)) errors.push(`${tag} ${t.id} holdAtClaim 이 registry 와 taskMeta 에서 다름`);
      const parts = GOAL_PARTS[t.goal as GoalId];
      const metaParts = (m?.parts ?? []).map(p => p.id);
      if (!parts || parts.join() !== metaParts.join()) errors.push(`${tag} ${t.id} 부분 조건 ID 불일치: ${parts?.join()} / ${metaParts.join()}`);
    }
  }
}
if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
console.log(`UT 태스크 확인 완료: ${SETS.map(s => `${s.utVersion}=${s.tasks.length}개`).join(', ')}`);

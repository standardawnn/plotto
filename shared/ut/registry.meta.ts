/** 팀 내부용 메타 조회. 서버 API(관리자 인증)와 스크립트에서만 import 한다. 참여자·관리자 정적 번들에 넣지 않는다. */
import { TASK_META_V1 } from './taskMeta.v1.js';
import { TASK_META } from './taskMeta.js';
import { TASK_META_V2 } from './taskMeta.v2.js';
import { TASK_SET_VERSION_V1 } from './tasks.v1.js';
import { TASK_SET_VERSION_V2_0, UT_TASKS_V2_0 } from './tasks.v2.js';
import { TASK_SET_VERSION_V2_1 } from './tasks.v2_1.js';
import type { MetaAny } from './registry.js';

export function metaOf(setVersion: string, id: string): MetaAny | null {
  if (setVersion === TASK_SET_VERSION_V1) return (TASK_META_V1.find(m => m.id === id) as MetaAny | undefined) ?? null;
  if (setVersion === TASK_SET_VERSION_V2_0) {
    // 최초 v2 세트: 참여자 문구만 달랐고 성공 조건·부분 조건은 v2.1 메타와 같다. 버전만 그 세트의 태스크 버전으로 맞춘다.
    const m = TASK_META_V2.find(x => x.id === id), t = UT_TASKS_V2_0.find(x => x.id === id);
    return m && t ? ({ ...m, version: t.version } as MetaAny) : null;
  }
  if (setVersion === TASK_SET_VERSION_V2_1) return (TASK_META_V2.find(m => m.id === id) as MetaAny | undefined) ?? null;
  return (TASK_META.find(m => m.id === id) as MetaAny | undefined) ?? null;
}
export const metaHoldAtClaim = (id: string) => TASK_META.find(m => m.id === id)?.holdAtClaim ?? false;

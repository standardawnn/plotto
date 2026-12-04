/**
 * 태스크 세트 레지스트리(서버·백오피스 전용, 참여자 번들에 넣지 않는다).
 * 이벤트의 task_set_version 으로 v1(8개)·v2(6개) 정의를 가려낸다. 같은 T01 이라도 세트가 다르면 의미가 다르다.
 * task_set_version 이 없거나 알 수 없으면 v1 로 본다(v2 이전에 수집된 기록).
 */
import { UT_TASKS_V1, TASK_SET_VERSION_V1, SURVEY_V1 } from './tasks.v1.js';
import { UT_TASKS, TASK_SET_VERSION, SURVEY } from './tasks.js';
import type { TaskMeta, CompletionType } from './taskMeta.js';
import { GOAL_PARTS, type GoalId } from './tasks.js';

export type TaskDefAny = {
  id: string; version: number; order: number; title: string; prompt: string; required: boolean; goal: string;
  followUp: { id: string; question: string; required: boolean } | null;
};
export type MetaAny = Omit<TaskMeta, 'parts' | 'completionType' | 'holdAtClaim' | 'target' | 'targetScreen' | 'requiredActions' | 'stateChange' | 'holdCondition' | 'validAlternatives' | 'simulated' | 'limits'> & Partial<Pick<TaskMeta, 'parts' | 'completionType' | 'holdAtClaim' | 'target' | 'targetScreen' | 'requiredActions' | 'stateChange' | 'holdCondition' | 'validAlternatives' | 'simulated' | 'limits'>>;

export type SetDef = {
  setVersion: string;
  utVersion: 'v1' | 'v2';
  label: string;
  tasks: TaskDefAny[];
  /** 부분 조건 ID(v1 은 없음 → 이분 판정) */
  partsOf(id: string): string[];
  holdAtClaim(id: string): boolean;
  completionType(id: string): CompletionType | null;
  survey: readonly { id: string; kind: string; question: string; required: boolean }[];
};

const v1: SetDef = {
  setVersion: TASK_SET_VERSION_V1, utVersion: 'v1', label: 'UT v1 (8개 태스크)',
  tasks: UT_TASKS_V1.map(t => ({ ...t, followUp: t.followUp })),
  partsOf: () => [],
  holdAtClaim: () => true,          // v1 동작 그대로(응답 시점에 조건이 풀리면 오인 성공)
  completionType: () => null,
  survey: SURVEY_V1,
};
const v2: SetDef = {
  setVersion: TASK_SET_VERSION, utVersion: 'v2', label: 'UT v2 (6개 태스크)',
  tasks: UT_TASKS.map(t => ({ ...t })),
  partsOf: id => { const t = UT_TASKS.find(x => x.id === id); return t ? [...GOAL_PARTS[t.goal as GoalId]] : []; },
  holdAtClaim: () => false,         // v2 는 모든 태스크가 상태 유지형(taskMeta 의 holdAtClaim=false 와 같다. scripts/check-ut-tasks.ts 가 검사)
  completionType: () => null,
  survey: SURVEY,
};

export const SETS: readonly SetDef[] = [v1, v2];
export function setDef(setVersion: string | null | undefined): SetDef {
  return SETS.find(s => s.setVersion === setVersion) ?? v1;
}
export const CURRENT_SET = v2;

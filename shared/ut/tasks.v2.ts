/**
 * UT v2 최초 문구(task_set_version 'ut-2026-12-v2') 보존본. 이미 수집된 기록 해석·집계용이며 수정하지 않는다.
 * 2026-12-06 TASK 03~05 참여자 문구 개정으로 현재 세트는 tasks.ts 의 TASK_SET_VERSION('ut-2026-12-v2.1')이다.
 * 태스크 구성·순서·시작 상태·성공 조건·서술형 문항은 현재 세트와 같고, T03~T05 의 본문과 version(2)만 다르다.
 */
import type { UtTask } from './tasks.js';

export const TASK_SET_VERSION_V2_0 = 'ut-2026-12-v2';

export const UT_TASKS_V2_0: readonly UtTask[] = [
  {
    id: 'T01', version: 2, order: 1, title: '부재중 변경 사항 파악', required: true,
    prompt: '지난 10월 14일 팀 회의에 참석하지 못했습니다. 회의 이후 기획안에서 달라진 내용을 확인해 주세요.',
    startState: 'home_after_onboarding', goal: 'meeting_changes_viewed',
    followUp: { id: 'T01-q1', question: '기획안에서 달라진 내용 한 가지를 적어주세요.', required: true },
  },
  {
    id: 'T02', version: 2, order: 2, title: '업무 상태 변경 및 공유', required: true,
    prompt: '기획안 검토와 수정을 모두 마쳤습니다. 수정한 기획안을 저장해 작업을 마무리하고, 팀원이 수정된 기획안을 확인할 수 있도록 공유해 주세요.',
    startState: 'plan_reviewable', goal: 'status_and_share',
    followUp: null,
  },
  {
    id: 'T03', version: 2, order: 3, title: '중단된 업무 재개', required: true,
    prompt: '기획안 작업으로 잠시 미뤄두었던 기업분석 보고서를 마저 작성하려고 합니다. 이전에 작업하던 보고서를 열어주세요.',
    startState: 'report_resumable', goal: 'report_resumed',
    followUp: null,
  },
  {
    id: 'T04', version: 2, order: 4, title: '업무 중 어려움 해결', required: true,
    prompt: '기업분석 보고서에 협업 과정의 AI 서비스 활용 사례를 작성하고 있습니다. 관련 정보가 부족해 작성에 어려움을 겪고 있습니다. 작업을 이어갈 방법을 찾아보세요.',
    startState: 'report_resumable', goal: 'support_found',
    followUp: { id: 'T04-q1', question: '어떤 정보를 찾았으며, 현재 작업에 어떻게 도움이 될 것 같나요?', required: true },
  },
  {
    id: 'T05', version: 2, order: 5, title: '협업 참여', required: true,
    prompt: '관련 자료를 조사한 팀원과 보고서 내용을 함께 검토하려고 합니다. 논의 일정을 정하고 자료를 함께 살펴볼 수 있는 화면까지 이동해 주세요.',
    startState: 'session_proposed', goal: 'session_booked_and_entered',
    followUp: null,
  },
  {
    id: 'T06', version: 2, order: 6, title: '협업 결과 활용', required: true,
    prompt: '방금 들어간 세션에서 팀원과 논의를 마쳤다고 가정해 주세요. 논의 결과를 확인하고 보고서 작성을 이어갈 준비를 해주세요.',
    startState: 'session_finished', goal: 'session_result_checked',
    followUp: { id: 'T06-q1', question: '팀에서 결정한 내용과 앞으로 본인이 해야 할 일을 각각 한 가지씩 적어주세요.', required: true },
  },
];

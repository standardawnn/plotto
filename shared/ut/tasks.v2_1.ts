/**
 * UT v2.1(task_set_version 'ut-2026-12-v2.1', 6개 태스크) 보존본. 이미 수집된 기록 해석·집계용이며 수정하지 않는다.
 * 2026-12-07 TASK 04·05 를 하나로 합쳐 5개 태스크로 바꾸면서 현재 세트는 tasks.ts 의 TASK_SET_VERSION('ut-2026-12-v3')이다.
 */
import type { UtTask } from './tasks.js';

export const TASK_SET_VERSION_V2_1 = 'ut-2026-12-v2.1';

export const UT_TASKS_V2_1: readonly UtTask[] = [
  {
    id: 'T01', version: 2, order: 1, title: '부재중 변경 사항 파악', required: true,
    // 문구 수정 근거(2026-12-04): 앱의 변경 비교 화면·회의록은 "10.14 회의록"이라 날짜를 앱 데이터에 맞춤. docs/ut/README.md 참고.
    prompt: '지난 10월 14일 팀 회의에 참석하지 못했습니다. 회의 이후 기획안에서 달라진 내용을 확인해 주세요.',
    startState: 'home_after_onboarding', goal: 'meeting_changes_viewed',
    followUp: { id: 'T01-q1', question: '기획안에서 달라진 내용 한 가지를 적어주세요.', required: true },
  },
  {
    id: 'T02', version: 2, order: 2, title: '업무 상태 변경 및 공유', required: true,
    // 문구 수정 근거(2026-12-05): 판정은 "수정본 저장으로 업무 완료 처리" + "저장한 버전 공유"인데 기존 문구는 저장을 말하지 않아 실제 행동과 어긋났다. 행동(저장·공유)만 말하고 화면·버튼은 알리지 않는다.
    prompt: '기획안 검토와 수정을 모두 마쳤습니다. 수정한 기획안을 저장해 작업을 마무리하고, 팀원이 수정된 기획안을 확인할 수 있도록 공유해 주세요.',
    startState: 'plan_reviewable', goal: 'status_and_share',
    followUp: null,
  },
  {
    id: 'T03', version: 3, order: 3, title: '중단된 업무 재개', required: true,
    prompt: '기획안을 준비하느라 잠시 멈췄던 AI 서비스 시장 현황 분석을 이어가려고 합니다. 이전에 진행하던 분석 작업을 찾아 다시 열어 주세요.',
    startState: 'report_resumable', goal: 'report_resumed',
    followUp: null,
  },
  {
    id: 'T04', version: 3, order: 4, title: '업무 중 어려움 해결', required: true,
    prompt: '조사 자료만으로는 AI 서비스가 실제로 팀 협업에 어떻게 쓰이는지 기획안에 설명하기 어렵습니다. 플로토에 도움을 요청하고, 작업을 어떻게 이어갈 수 있는지 확인해 주세요.',
    startState: 'report_resumable', goal: 'support_found',
    followUp: { id: 'T04-q1', question: '어떤 정보를 찾았으며, 현재 작업에 어떻게 도움이 될 것 같나요?', required: true },
  },
  {
    id: 'T05', version: 3, order: 5, title: '협업 참여', required: true,
    prompt: '사례를 조사한 팀원과 어떤 내용을 기획안에 넣을지 함께 검토하려고 합니다. 그 팀원과 논의할 일정을 잡고, 자료를 함께 볼 수 있는 화면까지 이동해 주세요.',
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

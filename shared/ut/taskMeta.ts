/**
 * 팀 내부용 태스크 메타데이터. 참여자 번들에 넣지 않는다(서버 API와 문서에서만 import).
 * 각 항목은 tasks.ts 의 같은 id·version 과 짝을 이룬다. scripts/check-ut-tasks.mjs 가 짝이 맞는지 검사한다.
 */
export type TaskMeta = {
  id: string;
  version: number;
  purpose: string;                 // 검증 목적
  startStateDetail: string;        // 시작 상태 설명
  successCriteria: string;         // 실제 성공 조건(앱 상태로 판정)
  answerCriteria: string;          // 서술형 답변으로 따로 평가하는 이해 기준
  metrics: string[];               // 측정 항목
  mismatches: string[];            // 현재 구현과 태스크 문구의 불일치(임의 수정하지 않고 기록)
};

export const TASK_META: readonly TaskMeta[] = [
  {
    id: 'T01', version: 1,
    purpose: '외부 계정 연결 없이 예시 데이터로 첫 프로젝트에 들어갈 수 있는지(온보딩 출처 선택의 명확성)',
    startStateDetail: '앱 기록을 모두 지운 처음 상태. 온보딩 첫 화면(launch.html)',
    successCriteria: '태스크 시작 후 온보딩을 벗어나 앱 홈(브리핑 등 앱 화면)에 진입',
    answerCriteria: '없음(헷갈린 점 자유 응답)',
    metrics: ['수행 시간', '온보딩 화면별 이동', '출처 선택 단계 체류', '첫 클릭', '반복 클릭'],
    mismatches: [
      '프로젝트 이름이 화면마다 다름: 온보딩 "마케팅 프로젝트", 시나리오 데이터 "마케팅 공모전", 프로젝트 화면 기본값 "AI분석프로젝트".',
      '현재 로그인 화면에는 카카오 로그인만 있어, 참여자가 본인 카카오 계정으로 실제 로그인해야 온보딩을 이어갈 수 있음(익명 UT와 충돌). 로그인 없이 진입하는 경로를 추가할지 팀 결정 필요. UT 기록에는 카카오 계정 식별자를 남기지 않음. plotto-ut 도메인을 Supabase Redirect URL에 등록해야 로그인 후 돌아올 수 있음.',
      '프로젝트 선택 화면에서 마케팅 프로젝트가 기본 선택되어 있어, 선택 행동만으로는 "들어갔다"를 구분하기 어려움. 홈 진입으로 판정.',
    ],
  },
  {
    id: 'T02', version: 1,
    purpose: '부재 중 생긴 변경(회의 결과 → 기획안 수정)을 브리핑에서 찾아낼 수 있는지',
    startStateDetail: '온보딩 완료, 홈. 기획안 의견을 하나도 확인하지 않은 상태',
    successCriteria: '기획안 수정 의견(서비스 목표·핵심 타깃·핵심 기능) 중 1개 이상을 문서 검토 화면에서 확인(revision.reviewed)',
    answerCriteria: '서비스 목표, 핵심 타깃, 핵심 기능 중 하나 이상의 변경 내용을 맞게 설명',
    metrics: ['수행 시간', '확인한 의견 수(1~3)', '첫 클릭', 'Before/Now 카드 탐색 경로', '반복 클릭'],
    mismatches: [
      '태스크는 "9월 25일 회의"인데, 다이얼 Before 카드와 문서 검토 출처는 시나리오 데이터(10월 14일 회의, "10.14 회의록")를 표시함. 메시지 탭 대화만 "9월 25일 회의"라고 씀. 참여자가 날짜로 찾으면 혼동할 수 있어 팀 확인이 필요.',
    ],
  },
  {
    id: 'T03', version: 1,
    purpose: '검토 업무를 끝냈다는 상태를 앱에 반영하는 방법(수정 끝내기)을 찾을 수 있는지, 다음 업무(Next)를 인지하는지',
    startStateDetail: '기획안 검토 완료 전. T02에서 이미 수정 끝내기를 했다면 시작 시점에 성공 조건이 충족된 것으로 기록(pre_satisfied)',
    successCriteria: '문서 검토 화면에서 "수정 끝내기"로 완료 시각이 기록됨(revision.completedAt)',
    answerCriteria: '남은 업무로 기획안 공유(유진·태훈) 또는 레퍼런스 전달·대표 사례 출처 확정을 언급',
    metrics: ['수행 시간', '완료 반영까지 클릭 수', '다이얼 Next 탐색 여부(화면 이동)', '반복 클릭'],
    mismatches: [
      '앱에 "업무 상태를 완료로 바꾸는" 별도 버튼은 없고 문서 검토의 "수정 끝내기"가 그 역할을 함. "검토 업무가 끝났다는 것을 반영"이 이 버튼을 가리키는지 팀 확인 필요.',
    ],
  },
  {
    id: 'T04', version: 1,
    purpose: '변경 내용을 전달해야 할 팀원을 판단하고 공유를 완료할 수 있는지',
    startStateDetail: '기획안 수정 완료, 공유 전. 완료되지 않았다면 수정 완료 상태로 복구',
    successCriteria: '공유하기 완료(journey.sharedWith 기록). 받는 사람이 유진·태훈과 일치하는지 별도 표시',
    answerCriteria: '유진(PPT)·태훈(자료조사)을 고르고, 바뀐 타깃·기능이 발표 자료와 조사에 영향을 준다는 이유를 설명',
    metrics: ['수행 시간', '선택한 받는 사람', '정답 일치 여부', '반복 클릭'],
    mismatches: [
      '정답 받는 사람은 시나리오 데이터의 shareCandidateIds(유진·태훈) 기준. 노션 정답과 다르면 taskMeta 를 고치고 버전을 올려야 함.',
      '공유 화면의 파일 카드가 수정 저장 뒤에도 "10.11 1차 기획안.docx · V1 · 샘플 버전이에요"로 표시됨. 태스크의 "최종 기획안"과 이름이 달라 참여자가 혼동할 수 있음.',
    ],
  },
  {
    id: 'T05', version: 1,
    purpose: '중단된 업무(기업분석 보고서)를 다시 찾아 여는지',
    startStateDetail: '기획안 공유 완료. 공유 기록이 없으면 유진·태훈에게 공유한 상태로 복구',
    successCriteria: '"AI 서비스 시장 현황 분석" 작업 대화(기업분석 보고서의 이어서 하기)가 열림',
    answerCriteria: '다이얼 Extra(기업분석 보고서 작성) 또는 메시지 탭의 작업 목록을 언급',
    metrics: ['수행 시간', '진입 경로(다이얼/메시지 탭)', '첫 클릭', '반복 클릭'],
    mismatches: ['태스크의 "기업분석 보고서"는 다이얼 Extra 제목이고, 열리는 작업 대화의 제목은 "AI 서비스 시장 현황 분석"임. 두 이름이 다르다는 점을 결과 해석 시 고려.'],
  },
  {
    id: 'T06', version: 1,
    purpose: 'AI 개입(분석 → 공동세션 제안)의 근거를 이해하고 도움받을 팀원을 판단하는지',
    startStateDetail: 'T05와 같은 상태. AI 대화를 이미 진행했다면 그대로 이어감',
    successCriteria: 'AI 대화가 공동세션 제안 단계에 도달(workStatus.sessionProposed)',
    answerCriteria: '태훈 — 조사 자료를 전달했고 사례의 원문 출처 확인이 남아 있음',
    metrics: ['수행 시간', '보낸 메시지 수', '제안 시트 확인', '반복 클릭'],
    mismatches: ['AI 응답은 실제 모델이 아니라 미리 정한 응답(mockAi.ts)이다. 시뮬레이션 기능으로 표시해야 함.'],
  },
  {
    id: 'T07', version: 1,
    purpose: '공동세션 예약(주제·시간·메시지)을 마치고 세션 화면에 들어가는지',
    startStateDetail: 'AI가 공동세션을 제안한 상태. 제안 기록이 없으면 제안 상태로 복구',
    successCriteria: '예약 후 공동세션 보드(팀원과 자료를 함께 보는 세션 화면)가 열림. 공동세션 탭의 알림 화면 진입만으로는 충족되지 않음',
    answerCriteria: '선택한 일정 시각을 적음(행동 기록과 비교)',
    metrics: ['수행 시간', '예약 단계별 이동', '세션 진입 여부', '반복 클릭'],
    mismatches: ['메시지는 실제로 전송되지 않는 로컬 데모. 세션 화면은 시뮬레이션.'],
  },
  {
    id: 'T08', version: 1,
    purpose: '세션 결과(결정 사항·다음 할 일)를 브리핑에서 다시 찾을 수 있는지',
    startStateDetail: '공동세션을 마친 상태. 마치지 않았다면 세션 종료 상태로 복구하고 홈으로 이동',
    successCriteria: '다이얼 Extra의 "브리핑 보기"로 세션 결과를 확인(workStatus.briefingChecked)',
    answerCriteria: '결정: 기업별 AI 협업 서비스 사례 중심으로 분석. 할 일: 논의 내용을 기업분석 보고서에 반영',
    metrics: ['수행 시간', '브리핑 확인 여부', '첫 클릭', '반복 클릭'],
    mismatches: ['세션 결과 문구는 데모 값(demoScenario.ts DEMO_SESSION_RESULT)이다. 실제 세션 기록 기반이 아님.'],
  },
];

/**
 * UT 이벤트 공통 구조. 참여자 화면은 같은 이벤트(같은 event_id)를 PostHog 와 UT 저장소(서버 API)에 함께 보낸다.
 * 서버는 event_id 로 중복을 막고, 백오피스는 저장소를 기준으로 진행 상태를 계산한다.
 * PostHog 는 행동 분석과 Session Replay 용이다.
 */
export const UT_EVENTS = [
  'ut_consent_given',      // 참여 동의 (동의 이전에는 아무것도 기록하지 않는다)
  'ut_started',            // 테스트 시작 (모드 선택 후)
  'ut_task_started',
  'ut_task_goal_reached',  // 실제 성공 조건 충족 (앱 상태·대상·행동으로 판정, 완료 버튼과 무관)
  'ut_task_submitted',     // 참여자가 "완료했어요"를 누름 (주관적 완료 응답. 성공 여부와 별개)
  'ut_task_check',         // 완료·건너뛰기·종료 시점의 실제 상태(현재 화면, 판정 근거, 앱 상태 요약)
  'ut_location',           // 앱 안에서 실제로 있는 화면(다이얼 카드·문서 검토·AI 대화 등 세부 위치)
  'ut_wrong_target',       // 유사 화면·잘못된 대상에 접근함(오인 성공 분석용)
  'ut_task_verdict',       // 서버가 계산한 태스크 판정(정상 성공/오인 성공/성공 미인지/실패 + 답변 정확도). 클라이언트가 보낼 수 없다
  'ut_task_skipped',
  'ut_hint_requested',
  'ut_state_reset',        // 시작 상태 복구 (forced=true 면 참여자 상태를 강제로 바꿈)
  'ut_task_feedback',      // 난이도 평가 + 추가 질문 응답
  'ut_survey_submitted',
  'ut_completed',
  'ut_abandoned',          // 중도 이탈(종료 버튼 없이 페이지를 떠남, 최선 노력)
  'ut_screen_viewed',      // 앱 화면 이동 (iframe 의 flow 또는 온보딩)
  'ut_click',              // 앱 화면 안의 버튼 클릭
  'ut_rage_click',         // 같은 대상 1초 안 3회 이상
  'ut_app_event',          // 앱 기능 이벤트(공유 완료 등, 기존 PostHog Wizard 이벤트 재사용)
  'ut_heartbeat',          // 접속 중 표시용 (저장소만, PostHog 로는 보내지 않음)
] as const;
export type UtEventName = typeof UT_EVENTS[number];

/** PostHog 로 보내지 않는 이벤트 (백오피스 실시간 표시 전용). */
/** 서버만 만들 수 있는 이벤트(참여자 화면에서 보내면 거부한다). */
export const SERVER_ONLY_EVENTS: readonly UtEventName[] = ['ut_task_verdict'];

export const STORE_ONLY_EVENTS: readonly UtEventName[] = ['ut_heartbeat'];

export type TestMode = 'task' | 'free';

/** 모든 UT 이벤트에 들어가는 공통 속성. */
export type UtCommon = {
  event_id: string;          // UUID. PostHog 에는 ut_event_id 속성으로 들어간다
  participant_id: string;    // 익명 참여자 ID (P-xxxxxxxx)
  ut_session_id: string;     // 테스트 세션 ID (UUID)
  test_mode: TestMode | null;
  task_set_version: string;
  task_id: string | null;
  task_version: number | null;
  build_version: string;
  occurred_at: string;       // ISO, 참여자 기기 시각
  seq: number;               // 세션 안 순번 (전송 순서가 바뀌어도 정렬)
  screen: string | null;     // 현재 앱 화면(flow 또는 onboarding)
  device: 'mobile' | 'desktop';
  posthog_session_id: string | null;
  posthog_distinct_id: string | null;
};

export type UtEvent = UtCommon & { event: UtEventName; props: Record<string, unknown> };

export const MAX_BATCH = 50;
export const MAX_PROPS_BYTES = 4000;
export const MAX_TEXT = 1000;

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PID_RE = /^P-[A-Z0-9]{8}$/;

/** 서버 검증. 형식이 틀린 이벤트는 저장하지 않는다(사유 반환). */
export function validateEvent(e: unknown): string | null {
  if (!e || typeof e !== 'object') return 'not an object';
  const x = e as Record<string, unknown>;
  if (!UT_EVENTS.includes(x.event as UtEventName)) return 'unknown event';
  if (typeof x.event_id !== 'string' || !ID_RE.test(x.event_id)) return 'bad event_id';
  if (typeof x.ut_session_id !== 'string' || !ID_RE.test(x.ut_session_id)) return 'bad ut_session_id';
  if (typeof x.participant_id !== 'string' || !PID_RE.test(x.participant_id)) return 'bad participant_id';
  if (typeof x.occurred_at !== 'string' || Number.isNaN(Date.parse(x.occurred_at))) return 'bad occurred_at';
  if (x.task_id !== null && x.task_id !== undefined && (typeof x.task_id !== 'string' || !/^T\d{2}$/.test(x.task_id))) return 'bad task_id';
  if (x.props !== undefined && (typeof x.props !== 'object' || x.props === null || Array.isArray(x.props))) return 'bad props';
  if (JSON.stringify(x.props ?? {}).length > MAX_PROPS_BYTES) return 'props too large';
  return null;
}

/** 서술형 응답 개인정보 마스킹(이메일·전화번호·주민번호 형태). */
export function maskPersonalInfo(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[이메일]')
    .replace(/\b\d{6}-?[1-4]\d{6}\b/g, '[주민번호]')
    .replace(/\b01[016789][-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화번호]')
    .replace(/\b0\d{1,2}[-.\s]?\d{3,4}[-.\s]?\d{4}\b/g, '[전화번호]')
    .slice(0, MAX_TEXT);
}

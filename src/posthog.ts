/**
 * PostHog Wizard 연동(VITE_POSTHOG_KEY / VITE_POSTHOG_HOST)을 UT 용으로 정리한 버전.
 *
 * - 초기화는 셸(src/ut/tracker.ts initPosthog)에서 참여 동의 후 한 번만 한다. 앱 화면(iframe)에서는 초기화하지 않는다(중복 초기화 방지).
 * - 앱 화면의 기능 이벤트(captureEvent)는 셸로 전달되어 ut_app_event 로 PostHog 와 UT 저장소에 같은 event_id 로 기록된다.
 * - VITE_UT_MODE 가 아닌 배포에서는 셸이 이 신호를 무시하므로 아무것도 수집되지 않는다.
 * - UT 참여자는 익명 참여자 ID 로만 식별한다. 로그인 계정(identifyUser)은 PostHog 에 연결하지 않는다.
 */
import { utMark } from './ut/mark';

export function identifyUser(_userId: string) { /* UT: 계정 식별자를 분석 도구에 보내지 않는다 */ }
export function resetUser() { /* no-op */ }

export function captureEvent(event: string, properties: Record<string, string | number | boolean> = {}) {
  utMark('app_event', { app_event: event, ...properties });
}

export function logAppOutcome(_message: string, _attributes?: Record<string, string | number | boolean>) { /* 로그 수집은 UT 범위 밖 */ }

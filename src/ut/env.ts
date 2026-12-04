/// <reference types="vite/client" />
/**
 * UT 환경 스위치. VITE_UT_MODE=1 로 빌드한 배포(plotto-ut 프로젝트, feature/ut 브랜치)에서만 UT 기능과 데이터 수집이 켜진다.
 * 기존 Plotto 배포(main)에는 이 값이 없으므로 아무것도 기록하지 않는다.
 */
export const UT_ENABLED = import.meta.env.VITE_UT_MODE === '1';
export const BUILD_VERSION: string = (import.meta.env.VITE_BUILD_VERSION as string | undefined) || 'local';
export const POSTHOG_KEY = import.meta.env.VITE_POSTHOG_KEY as string | undefined;
export const POSTHOG_HOST = (import.meta.env.VITE_POSTHOG_HOST as string | undefined) || 'https://us.i.posthog.com';
export const POSTHOG_UI_HOST = (import.meta.env.VITE_POSTHOG_UI_HOST as string | undefined) || 'https://us.posthog.com';
export const UT_API = '/api/ut/events';
export const UT_VERIFY = '/api/ut/verify';
export const UT_RECORDING_API = '/api/ut/recording';
/** 화면 녹화는 기능 플래그(빌드 시 VITE_UT_RECORDING=1)와 서버 설정(UT_RECORDING_ENABLED=1)이 모두 켜져야 한다. 기본은 꺼짐. */
export const RECORDING_FLAG = import.meta.env.VITE_UT_RECORDING === '1';

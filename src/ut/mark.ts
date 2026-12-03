/**
 * 앱 화면(iframe) → 셸 신호. 화면에는 아무것도 그리지 않는다.
 * 셸이 UT 모드가 아니면 메시지를 무시하므로 일반 배포에는 영향이 없다.
 */
export function utMark(name: string, props: Record<string, string | number | boolean | string[]> = {}) {
  try {
    if (window.parent !== window) window.parent.postMessage({ type: 'plotto:ut-mark', name, props }, location.origin);
  } catch { /* ignore */ }
}

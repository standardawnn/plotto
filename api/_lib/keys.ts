/**
 * 참여 링크 키와 참여 유형. UT_LINK_KEYS 는 쉼표로 구분하고, 각 항목은 `키` 또는 `키:유형` 이다.
 *   UT_LINK_KEYS=ut-2026-12-a,pilot-xxxx:pilot,dev-yyyy:development
 * 유형을 적지 않은 키는 research(실제 연구 참여자)다. 유형은 서버가 키로 정하고 참여자가 바꿀 수 없다.
 * 기존 설정(키만 있는 값)은 그대로 research 로 동작한다.
 */
import type { ParticipantType } from '../../shared/ut/events.js';

const TYPES = ['development', 'pilot', 'research'] as const;

export function linkKeyTypes(env = process.env): Map<string, ParticipantType> {
  const m = new Map<string, ParticipantType>();
  for (const raw of (env.UT_LINK_KEYS || '').split(',')) {
    const item = raw.trim();
    if (!item) continue;
    const i = item.lastIndexOf(':');
    const key = i > 0 ? item.slice(0, i) : item;
    const type = i > 0 ? item.slice(i + 1) : 'research';
    m.set(key, (TYPES as readonly string[]).includes(type) ? (type as ParticipantType) : 'research');
  }
  return m;
}
export const keyType = (key: string): ParticipantType | null => linkKeyTypes().get(key) ?? null;
/** 링크 키 없이(또는 등록되지 않은 키로) 열어도 응답을 받는다. 이런 세션은 pilot 으로 저장해 연구(research) 데이터와 섞이지 않게 하고,
 *  개발용 진단 화면(development)도 보여 주지 않는다. 등록된 키는 기존처럼 그 키의 유형을 쓴다. */
export const KEYLESS_TYPE: ParticipantType = 'pilot';
export const typeForKey = (key: string): ParticipantType => linkKeyTypes().get(key) ?? KEYLESS_TYPE;

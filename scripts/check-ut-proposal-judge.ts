/** T04 support_found 판정 확인: 제안 화면에 도착했다는 이유만으로는 확인으로 보지 않고, 패널이 실제로 펼쳐진 시간만 센다. (npx tsx scripts/check-ut-proposal-judge.ts) */
import { evaluate, type Ctx } from '../src/ut/criteria.ts';

const T0 = Date.parse('2026-12-09T00:00:00.000Z');
const at = (ms: number) => new Date(T0 + ms).toISOString();
const snap = { sessionProposed: false, participants: null, sessionTime: null, sessions: [], reviewed: [], shares: [], savedVersionIds: [] } as never;
function ctx(locs: [string, number][], marks: [string, number][], nowMs: number): Ctx {
  return { snap, base: snap, chip: null, loc: null, seen: [], now: T0 + nowMs,
    log: { startedAt: at(0), locs: locs.map(([k, t]) => ({ k, at: at(t) })), marks: marks.map(([name, t]) => ({ name, at: at(t), props: {} })) } };
}
let bad = 0;
function expect(name: string, c: Ctx, discovered: boolean, viewed: boolean) {
  const p = evaluate('support_found', c).parts;
  const ok = p.support_discovered === discovered && p.support_viewed === viewed;
  if (!ok) bad++;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}: discovered=${p.support_discovered} viewed=${p.support_viewed}`);
}
const F = 'flow:proposal';
expect('도착만 하고 패널이 펼쳐지지 않음(10초 머묾)', ctx([[F, 0]], [], 10000), false, false);
expect('펼쳐진 직후 2초', ctx([[F, 0]], [['proposal_revealed', 3000]], 5000), true, false);
expect('펼쳐진 뒤 3.5초', ctx([[F, 0]], [['proposal_revealed', 3000]], 6500), true, true);
expect('펼친 뒤 1초에 닫고 오래 머묾(닫은 뒤는 미포함)', ctx([[F, 0]], [['proposal_revealed', 3000], ['proposal_hidden', 4000]], 20000), true, false);
expect('펼친 뒤 2초에 다른 화면으로 이동', ctx([[F, 0], ['flow:intervention', 5000]], [['proposal_revealed', 3000]], 30000), true, false);
expect('닫았다가 다시 펼쳐 4초 확인', ctx([[F, 0]], [['proposal_revealed', 3000], ['proposal_hidden', 3500], ['proposal_revealed', 8000]], 12500), true, true);
expect('아무 곳에도 가지 않음', ctx([['home', 0]], [], 10000), false, false);
if (bad) { console.error(`${bad}개 실패`); process.exit(1); }
console.log('T04 제안 확인 판정 확인 완료');

/** 로컬 개발용: .ut-data/events.json 의 세션별 태스크 판정을 표로 출력한다. (npx tsx scripts/ut-verdicts.ts [session 접두어]) */
import { readFileSync } from 'node:fs';
import { summarizeSessions } from '../shared/ut/aggregate.ts';
const events = JSON.parse(readFileSync('.ut-data/events.json', 'utf8'));
const only = process.argv[2];
for (const s of summarizeSessions(events)) {
  if (only && !s.ut_session_id.startsWith(only) && !s.participant_id.includes(only)) continue;
  console.log(`\n# ${s.participant_id} ${s.ut_session_id.slice(0, 8)} status=${s.status} verdicts=${JSON.stringify(s.verdicts)}`);
  for (const r of s.tasks.filter(t => t.attempts)) {
    const path: string[] = []; for (const p of r.path) if (path[path.length - 1] !== p.label) path.push(p.label);
    console.log(`${r.task_id} ${r.verdict.padEnd(15)} claim=${r.claim.padEnd(9)} goal=${r.goal_reached ? 'Y' : 'n'}${r.recovered ? ' recovered' : ''} answer=${r.answer_check.status} wrong=[${r.wrong_targets.map(w => w.kind).join(',')}]`);
    console.log(`     evidence: ${r.evidence.join(' | ')}`);
    console.log(`     reasons: ${r.verdict_reasons.join(' / ')}  last=${r.last_location} claimAt=${r.claim_location_label}`);
    if (process.env.PATH_LOG) console.log(`     path: ${path.join(' → ')}`);
  }
}

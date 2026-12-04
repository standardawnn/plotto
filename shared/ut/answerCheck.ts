/**
 * 서술형 응답 정확도(내부용, 참여자 번들에 넣지 않는다). 화면 접근·상태 변화 판정과 별도로 기록한다.
 * 키워드 규칙으로 1차 판정하므로 "자동 판정(참고)"으로 표시하고, 원문은 백오피스에서 그대로 확인할 수 있다.
 * 기준 값은 앱의 시나리오 데이터(scenario.json, demoScenario.ts)에서 가져왔다. 노션 정답과 다르면 여기와 taskMeta 를 고치고 버전을 올린다.
 */

export type AnswerStatus = 'correct' | 'partial' | 'incorrect' | 'empty' | 'not_required';

export const ANSWER_LABEL: Record<AnswerStatus, string> = {
  correct: '정확', partial: '일부 정확', incorrect: '부정확', empty: '무응답', not_required: '평가 없음',
};

export type AnswerCheck = { status: AnswerStatus; matched: string[]; missing: string[]; note: string };

type Group = { name: string; any: string[] };
type Rule = {
  note: string;
  groups: Group[];
  /** 모두 맞아야 '정확'인 그룹. 지정하지 않으면 전체 그룹 */
  full?: string[];
  /** 하나 이상 맞으면 '일부 정확'이 되는 그룹(지정하지 않으면 전체 그룹) */
  partial?: string[];
  /** '정확'에 필요한 최소 일치 그룹 수(full 대신) */
  minCorrect?: number;
};

const RULES: Record<string, Rule> = {
  T02: {
    note: '바뀐 내용: 서비스 목표(선택 이유·비교 결과 활용), 핵심 타깃(주간 콘텐츠 계획 전 참고 사례 모으는 상황), 핵심 기능(추천 이유·원문 출처 확인 후 저장). 2개 이상 맞으면 정확, 1개면 일부 정확.',
    groups: [
      { name: '서비스 목표', any: ['목표', '선택 이유', '비교 결과', '콘텐츠 기획에 활용', '이유를 함께'] },
      { name: '핵심 타깃', any: ['타깃', '주간 콘텐츠', '참고 사례를 모으', '사례를 모으는', '모으는 상황', 'SNS 담당자'] },
      { name: '핵심 기능', any: ['기능', '추천 이유', '원문 출처', '출처 확인', '보드', '검색, 출처', '저장'] },
    ],
    minCorrect: 2,
  },
  T03: {
    note: '남은 업무: 기획안 공유(유진·태훈), 레퍼런스 전달, 대표 사례와 원문 출처 확정 중 하나 이상.',
    groups: [
      { name: '기획안 공유', any: ['공유', '전달', '유진', '태훈', '팀원'] },
      { name: '레퍼런스 전달', any: ['레퍼런스', '수상작'] },
      { name: '출처 확정', any: ['출처', '원문', '대표 사례'] },
    ],
    minCorrect: 1,
  },
  T04: {
    note: '공유 대상: 유진(PPT 제작)·태훈(자료조사) 둘 다 + 바뀐 타깃·기능이 발표 자료·조사에 영향을 준다는 이유.',
    groups: [
      { name: '유진', any: ['유진'] },
      { name: '태훈', any: ['태훈'] },
      { name: '이유', any: ['발표', 'PPT', 'ppt', '자료', '조사', '반영', '타깃', '기능', '사례', '변경', '영향'] },
    ],
    full: ['유진', '태훈', '이유'],
    partial: ['유진', '태훈'],
  },
  T06: {
    note: '도움받을 사람: 태훈 + 이유(조사 자료를 전달했고 사례의 원문 출처 확인이 남아 있음).',
    groups: [
      { name: '태훈', any: ['태훈'] },
      { name: '이유', any: ['자료', '출처', '원문', '조사', '사례', '전달'] },
    ],
    full: ['태훈', '이유'],
    partial: ['태훈'],
  },
  T08: {
    note: '결정: 기업별 AI 협업 서비스 사례 중심으로 분석. 할 일: 논의 내용을 기업분석 보고서에 반영. 둘 다 맞으면 정확, 하나면 일부 정확.',
    groups: [
      { name: '결정 사항', any: ['기업별', '협업 서비스', '사례 중심', '사례를 중심', 'AI 협업', '사례'] },
      { name: '할 일', any: ['보고서', '반영', '기업분석'] },
    ],
    full: ['결정 사항', '할 일'],
    partial: ['결정 사항', '할 일'],
  },
};

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

/** facts.session_time: T07 에서 앱에 기록된 실제 일정(예: "오후 7:00"). */
export function checkAnswer(taskId: string, answer: string | null | undefined, facts: { session_time?: string | null } = {}): AnswerCheck {
  const text = norm(answer ?? '');
  if (taskId === 'T07') {
    if (!text) return { status: 'empty', matched: [], missing: ['일정'], note: '앱에 기록된 예약 일정과 답변이 같은지 비교' };
    const actual = facts.session_time ?? null;
    if (!actual) return { status: 'incorrect', matched: [], missing: ['예약 기록'], note: '예약 기록이 없어 일정 답변을 확인할 수 없음' };
    const digits = (s: string) => (s.match(/\d{1,2}/g) ?? []).map(n => String(Number(n)));
    const pm = (s: string) => (/오후|PM|pm|저녁/.test(s) ? 'pm' : /오전|AM|am|아침/.test(s) ? 'am' : '');
    const a = digits(actual)[0], b = digits(text);
    const sameHour = b.includes(a);
    const samePart = !pm(actual) || !pm(text) || pm(actual) === pm(text);
    const ok = sameHour && samePart;
    return { status: ok ? 'correct' : 'incorrect', matched: ok ? ['일정'] : [], missing: ok ? [] : ['일정'], note: `앱에 기록된 예약 일정: ${actual}` };
  }
  const rule = RULES[taskId];
  if (!rule) return { status: 'not_required', matched: [], missing: [], note: '자유 응답(정답 평가 없음)' };
  if (!text) return { status: 'empty', matched: [], missing: rule.groups.map(g => g.name), note: rule.note };
  const matched = rule.groups.filter(g => g.any.some(k => text.includes(k))).map(g => g.name);
  const missing = rule.groups.map(g => g.name).filter(n => !matched.includes(n));
  let status: AnswerStatus;
  if (rule.minCorrect !== undefined) status = matched.length >= rule.minCorrect ? 'correct' : matched.length ? 'partial' : 'incorrect';
  else {
    const full = rule.full ?? rule.groups.map(g => g.name);
    const partial = rule.partial ?? rule.groups.map(g => g.name);
    status = full.every(n => matched.includes(n)) ? 'correct' : partial.some(n => matched.includes(n)) ? 'partial' : 'incorrect';
  }
  return { status, matched, missing, note: rule.note };
}

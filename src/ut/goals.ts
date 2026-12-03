/**
 * 실제 성공 조건 판정. 앱이 저장한 상태(appState.snapshot)와 화면 이동 신호로만 판단한다.
 * 참여자가 완료 버튼을 눌렀는지와는 별개로 기록한다.
 */
import type { GoalId } from '../../shared/ut/tasks.js';
import type { AppSnapshot } from './appState';

export const APP_FLOWS = ['briefing', 'intervention', 'opinion', 'project', 'proposal', 'booking', 'session', 'feedback', 'classification'];

export type Baseline = { marketChatTouchedAt: string | null };
export type Signal = { kind: 'route'; flow: string } | { kind: 'mark'; name: string; props: Record<string, unknown> };

/** 상태 기반 조건. 충족 시 기록할 세부 정보를 돌려준다. */
export function stateGoal(goal: GoalId, s: AppSnapshot, base: Baseline): Record<string, unknown> | null {
  switch (goal) {
    case 'meeting_changes_viewed': return s.reviewedCount > 0 ? { reviewed_count: s.reviewedCount } : null;
    case 'revision_completed': return s.revisionCompleted ? {} : null;
    case 'plan_shared': return s.sharedWith.length ? { recipients: s.sharedWith } : null;
    case 'report_resumed': return s.marketChatTouchedAt && s.marketChatTouchedAt !== base.marketChatTouchedAt ? { via: 'dial_resume' } : null;
    case 'session_proposed': return s.sessionProposed ? {} : null;
    case 'session_briefing_checked': return s.briefingChecked ? {} : null;
    default: return null;
  }
}

/** 화면 이동·앱 신호 기반 조건. */
export function signalGoal(goal: GoalId, sig: Signal, s: AppSnapshot): Record<string, unknown> | null {
  if (goal === 'app_home_entered' && sig.kind === 'route' && APP_FLOWS.includes(sig.flow)) return { flow: sig.flow, projects: s.projects };
  // 공동세션 화면(자료를 함께 보는 세션 보드)이 열렸을 때. flow=session 진입만으로는 알림 화면이라 충족이 아니다.
  if (goal === 'session_room_entered' && sig.kind === 'mark' && sig.name === 'session_room_opened' && s.sessionTime) return { session_time: s.sessionTime };
  if (goal === 'report_resumed' && sig.kind === 'mark' && sig.name === 'ai_task_opened' && sig.props.task === 'market') return { via: 'ai_chat' };
  return null;
}

/** 시작 시점에 이미 충족되어 있어도 되는 조건(상태 기반). 화면 이동형·재개형은 태스크 안에서 다시 해야 한다. */
export const PRE_SATISFIABLE: GoalId[] = ['meeting_changes_viewed', 'revision_completed', 'plan_shared', 'session_proposed', 'session_briefing_checked'];

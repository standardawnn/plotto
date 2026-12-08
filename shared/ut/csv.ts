/**
 * CSV 내보내기(분석 목적별 6종). 브라우저(백오피스)에서 만든다.
 *  - 한국어가 Excel 에서 깨지지 않도록 UTF-8 BOM 을 붙인다.
 *  - 참여자가 입력한 값이 수식으로 실행되지 않도록 = + - @ 탭 으로 시작하는 문자열 앞에 ' 를 붙인다(CSV 수식 삽입 방지).
 *  - 관리자 비밀번호·인증 토큰·서비스 키·영상 서명 URL 같은 비밀값은 저장소에도 이 데이터에도 없고, 내보내지 않는다.
 */
import type { SessionSummary, StoredEvent, TaskResult } from './aggregate.js';
import type { Report } from './metrics.js';
import { PARTICIPANT_TYPE_LABEL } from './events.js';
import { LEVEL_LABEL, VERDICT_LABEL } from './judge.js';
import { ANSWER_LABEL } from './answerCheck.js';

export type CsvCell = string | number | boolean | null | undefined;

/** 셀 하나를 안전한 CSV 문자열로 바꾼다. */
export function cell(v: CsvCell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  let s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: CsvCell[][]): string {
  return '﻿' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

const iso = (s: string | null | undefined) => s ?? '';
const sec = (ms: number | null) => (ms === null ? '' : Math.round(ms / 100) / 10);
const join = (xs: unknown[]) => xs.map(String).join(' | ');

export type CsvKind = 'participants' | 'attempts' | 'events' | 'responses' | 'reviews' | 'task_stats';
export const CSV_KINDS: { id: CsvKind; label: string; desc: string }[] = [
  { id: 'participants', label: '참여자 요약', desc: '참여자별 유형·진행·동의·판정 요약' },
  { id: 'attempts', label: '태스크별 시도 및 판정', desc: '시도 단위(최초·재시도)의 성공 수준·응답·판정·근거·시간' },
  { id: 'events', label: '개별 행동 이벤트', desc: '저장소의 원본 이벤트(수정·삭제 없이 그대로)' },
  { id: 'responses', label: '서술형 응답 및 사후 설문', desc: '서술형 원문·정확도·난이도, 사후 설문 응답' },
  { id: 'reviews', label: '연구자 평가 및 관찰 메모', desc: '연구자 최종 판정·메모·문제 유형·심각도(변경 이력 포함)' },
  { id: 'task_stats', label: '태스크별 집계 결과', desc: '현재 필터·집계 기준의 태스크 지표(분자·분모 포함)' },
];

const attemptsOf = (s: SessionSummary): TaskResult[] => [...s.tasks.filter(x => x.attempts > 0), ...s.retries, ...s.voided];

export function participantsCsv(sessions: SessionSummary[]): string {
  const header = ['participant_id', 'ut_session_id', 'ut_version', 'task_set_version', 'participant_type', 'type_source', 'excluded', 'exclude_reason', 'status', 'test_mode', 'device', 'browser', 'os', 'viewport', 'build_version',
    'consent_at', 'consent_version', 'replay_consent', 'recording_consent', 'prep_completed', 'prep_forced', 'prep_issues', 'started_at', 'completed_at', 'last_activity_at', 'resumes', 'tasks_done', 'tasks_total',
    'success', 'partial_success', 'false_success', 'unaware_success', 'failure', 'aborted', 'indeterminate', 'recovered_count', 'has_system_error', 'posthog_session_ids', 'recording_segments', 'recording_state'];
  return toCsv(header, sessions.map(s => [
    s.participant_id, s.ut_session_id, s.ut_version, s.task_set_version, PARTICIPANT_TYPE_LABEL[s.participant_type], s.type_source, s.excluded, s.exclude_reason, s.status, s.test_mode, s.device, s.device_info?.browser, s.device_info?.os, s.device_info?.viewport, s.build_version,
    iso(s.consent_at), s.consent?.version, s.consent?.replay, s.consent?.recording, !!s.prep?.completed_at, s.prep?.forced, join(s.prep?.issues ?? []), iso(s.started_at), iso(s.completed_at), iso(s.last_activity_at), s.resumes, s.tasks_done, s.tasks_total,
    s.verdicts.success, s.verdicts.partial_success, s.verdicts.false_success, s.verdicts.unaware_success, s.verdicts.failure, s.verdicts.aborted, s.verdicts.indeterminate, s.recovered_count, s.has_system_error, join(s.posthog_session_ids), s.recording.segments, s.recording.state,
  ]));
}

export function attemptsCsv(sessions: SessionSummary[]): string {
  const header = ['participant_id', 'ut_session_id', 'ut_version', 'participant_type', 'task_id', 'task_version', 'attempt_no', 'is_retry', 'voided', 'voided_reason',
    'auto_verdict', 'auto_verdict_label', 'researcher_verdict', 'final_verdict_label', 'success_level', 'success_level_label', 'parts_total', 'parts_met', 'pre_satisfied_parts', 'recovered', 'overclaim', 'system_error', 'data_gap',
    'claim', 'claim_reason', 'claimed_at', 'goal_reached', 'goal_reached_at', 'goal_met_at_claim', 'started_at', 'ended_at', 'duration_s', 'active_s', 'hidden_s', 'read_s', 'writing_s', 'first_discovery_s',
    'difficulty', 'hints', 'resets', 'forced_resets', 'clicks', 'rage_clicks', 'back_count', 'repeat_nav', 'first_click', 'wrong_targets', 'wrong_target_count', 'path', 'last_location', 'claim_location', 'evidence', 'verdict_reasons', 'errors'];
  const rows: CsvCell[][] = [];
  for (const s of sessions) for (const r of attemptsOf(s)) rows.push([
    s.participant_id, s.ut_session_id, s.ut_version, PARTICIPANT_TYPE_LABEL[s.participant_type], r.task_id, r.task_version, r.attempt_no, r.is_retry, r.voided, r.voided_reason,
    r.verdict, r.verdict_label, r.review?.final_verdict, VERDICT_LABEL[r.final_verdict], r.success_level, LEVEL_LABEL[r.success_level], join(r.parts_total), join(Object.keys(r.parts_met)), join(Object.entries(r.parts_met).filter(([, v]) => v.pre).map(([k]) => k)), r.recovered, r.overclaim, r.system_error, r.data_gap,
    r.claim, r.claim_reason, iso(r.claimed_at), r.goal_reached, iso(r.goal_reached_at), r.goal_met_at_claim, iso(r.started_at), iso(r.ended_at), sec(r.duration_ms), sec(r.active_ms), sec(r.hidden_ms), sec(r.read_ms), sec(r.writing_ms), sec(r.first_discovery_ms),
    r.difficulty, r.hints, r.resets, r.forced_resets, r.clicks, r.rage_clicks, r.back_count, r.repeat_nav, r.first_click, join(r.wrong_targets.map(w => w.label)), r.wrong_targets.length, join(r.path.map(p => p.label)), r.last_location, r.claim_location_label, join(r.evidence), join(r.verdict_reasons), join(r.errors.map(e => `${e.source}:${e.message}`)),
  ]);
  return toCsv(header, rows);
}

export function eventsCsv(events: StoredEvent[]): string {
  const header = ['event_id', 'event', 'participant_id', 'ut_session_id', 'task_set_version', 'task_id', 'task_version', 'attempt_no', 'test_mode', 'screen', 'device', 'build_version', 'seq', 'occurred_at', 'received_at', 'posthog_session_id', 'props_json'];
  return toCsv(header, events.map(e => [e.event_id, e.event, e.participant_id, e.ut_session_id, e.task_set_version, e.task_id, e.task_version, (e.props as Record<string, unknown>)?.attempt_no as number, e.test_mode, e.screen, e.device, e.build_version, e.seq, e.occurred_at, e.received_at, e.posthog_session_id, JSON.stringify(e.props ?? {})]));
}

export function responsesCsv(sessions: SessionSummary[]): string {
  const header = ['kind', 'participant_id', 'ut_session_id', 'ut_version', 'participant_type', 'task_id', 'attempt_no', 'question_or_item', 'answer', 'answer_kind', 'answer_status_auto', 'answer_status_label', 'answer_matched', 'answer_missing', 'difficulty', 'recorded_at'];
  const rows: CsvCell[][] = [];
  for (const s of sessions) {
    for (const r of attemptsOf(s)) if (r.answer !== null || r.difficulty !== null) rows.push(['task', s.participant_id, s.ut_session_id, s.ut_version, PARTICIPANT_TYPE_LABEL[s.participant_type], r.task_id, r.attempt_no, '서술형/난이도', r.answer, r.answer_kind, r.answer_check.status, ANSWER_LABEL[r.answer_check.status], join(r.answer_check.matched), join(r.answer_check.missing), r.difficulty, iso(r.ended_at)]);
    if (s.survey) for (const [k, v] of Object.entries(s.survey)) rows.push(['survey', s.participant_id, s.ut_session_id, s.ut_version, PARTICIPANT_TYPE_LABEL[s.participant_type], '', '', k, v as CsvCell, '', '', '', '', '', '', iso(s.survey_at)]);
  }
  return toCsv(header, rows);
}

export function reviewsCsv(sessions: SessionSummary[]): string {
  const header = ['participant_id', 'ut_session_id', 'ut_version', 'task_id', 'attempt_no', 'reviewed_at', 'auto_verdict', 'researcher_verdict', 'answer_status_override', 'note', 'tags', 'severity', 'exclude_reason', 'change_reason', 'is_latest'];
  const rows: CsvCell[][] = [];
  for (const s of sessions) {
    for (const n of s.session_notes) rows.push([s.participant_id, s.ut_session_id, s.ut_version, '', '', n.at, '', n.final_verdict, n.answer_status, n.note, join(n.tags), n.severity, n.exclude_reason, n.reason, true]);
    for (const r of attemptsOf(s)) r.review_history.forEach((h, i, a) => rows.push([s.participant_id, s.ut_session_id, s.ut_version, r.task_id, r.attempt_no, h.at, r.verdict, h.final_verdict, h.answer_status, h.note, join(h.tags), h.severity, h.exclude_reason, h.reason, i === a.length - 1]));
    for (const h of s.type_history.filter(x => x.source === 'admin')) rows.push([s.participant_id, s.ut_session_id, s.ut_version, '', '', h.at, '', '', '', `참여 유형 변경 → ${h.type}`, '', '', h.type === 'excluded' ? h.reason : '', h.reason, '']);
  }
  return toCsv(header, rows);
}

const r2 = (x: { n: number; d: number; rate: number | null }) => [x.n, x.d, x.rate === null ? '' : Math.round(x.rate * 1000) / 1000];
export function taskStatsCsv(rep: Report): string {
  const header = ['ut_version', 'basis', 'task_id', 'title', 'started', 'ended', 'judged',
    'actual_success_n', 'actual_success_d', 'actual_success_rate', 'strict_success_n', 'strict_success_d', 'strict_success_rate', 'subjective_completion_n', 'subjective_completion_d', 'subjective_completion_rate',
    'false_success_n', 'false_success_d', 'false_success_rate', 'partial_success_n', 'partial_success_d', 'partial_success_rate', 'giveup_n', 'giveup_d', 'giveup_rate', 'abort_n', 'abort_d', 'abort_rate',
    'system_error_n', 'system_error_d', 'system_error_rate', 'recovery_n', 'recovery_d', 'recovery_rate', 'duration_n', 'duration_mean_s', 'duration_median_s', 'difficulty_n', 'difficulty_mean', 'difficulty_median',
    'first_discovery_n', 'first_discovery_median_s', 'explore_errors_total', 'explore_errors_mean', 'answer_correct', 'answer_partial', 'answer_incorrect', 'answer_declined', 'answer_empty'];
  return toCsv(header, rep.tasks.map(t => [rep.set.ut_version, rep.basis, t.task_id, t.title, t.started, t.ended, t.judged, ...r2(t.actual_success), ...r2(t.strict_success), ...r2(t.subjective_completion), ...r2(t.false_success), ...r2(t.partial_success), ...r2(t.giveup), ...r2(t.abort), ...r2(t.system_error), ...r2(t.recovery),
    t.duration.n, t.duration.mean, t.duration.median, t.difficulty.n, t.difficulty.mean, t.difficulty.median, t.first_discovery.n, t.first_discovery.median, t.explore_errors.total, t.explore_errors.mean, t.answers.correct, t.answers.partial, t.answers.incorrect, t.answers.declined, t.answers.empty]));
}

-- [처음 설치하는 새 UT 프로젝트 전용] 이미 운영 중이면 이 파일 대신 docs/ut/migrations/2026-12-v2-upgrade.sql 만 실행하세요.
-- Plotto 원격 UT 저장소 (UT 전용 Supabase 프로젝트에서 실행하는 것을 권장)
-- 서버 API(/api/ut/events, /api/admin/*)만 서비스 롤 키로 접근한다. anon/authenticated 에는 권한을 주지 않는다.
create table if not exists public.ut_event_log (
  event_id            uuid primary key,             -- 참여자 화면이 만든 ID. PostHog 의 ut_event_id 와 같다(중복 방지 키)
  ut_session_id       uuid not null,
  participant_id      text not null check (participant_id ~ '^P-[A-Z0-9]{8}$'),
  event               text not null,
  task_id             text check (task_id is null or task_id ~ '^T[0-9]{2}$'),
  task_version        int,
  task_set_version    text,
  test_mode           text check (test_mode is null or test_mode in ('task','free')),
  build_version       text,
  screen              text,
  device              text,
  seq                 int not null default 0,
  occurred_at         timestamptz not null,           -- 참여자 기기 시각
  received_at         timestamptz not null default now(), -- 서버 수신 시각(백오피스 증분 조회 기준)
  posthog_session_id  text,                           -- Session Replay 링크
  posthog_distinct_id text,
  props               jsonb not null default '{}'::jsonb check (octet_length(props::text) <= 4096)
);
create index if not exists ut_event_log_received_idx on public.ut_event_log (received_at, event_id);
create index if not exists ut_event_log_session_idx  on public.ut_event_log (ut_session_id, occurred_at);
create index if not exists ut_event_log_occurred_idx on public.ut_event_log (occurred_at);

alter table public.ut_event_log enable row level security;   -- 정책 없음 = anon/authenticated 접근 불가
revoke all on public.ut_event_log from anon, authenticated;

-- 테스트 정리(운영 전 시험 기록 삭제) 예시:
-- delete from public.ut_event_log where build_version = 'local';

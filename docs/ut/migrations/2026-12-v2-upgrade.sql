-- Plotto UT v2 업그레이드 마이그레이션 (idempotent: 여러 번 실행해도 안전, 기존 데이터 유지)
-- 이 파일은 테이블을 삭제하거나 기존 행을 바꾸지 않는다. setup.sql 을 다시 실행할 필요가 없다.
-- 실행: Supabase 대시보드 > SQL Editor > New query > 전체 붙여넣기 > Run

-- 1) 이벤트 props 크기 제한을 4096 -> 8192 바이트로 완화(서버는 3400바이트로 먼저 거른다)
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.ut_event_log'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%octet_length%'
  loop
    execute format('alter table public.ut_event_log drop constraint %I', c);
  end loop;
  alter table public.ut_event_log
    add constraint ut_event_log_props_size check (octet_length(props::text) <= 8192);
end $$;

-- 2) 녹화 구간 메타데이터 (영상 파일 자체는 비공개 Storage 버킷에 있다)
create table if not exists public.ut_recording_segment (
  id             uuid primary key default gen_random_uuid(),
  ut_session_id  uuid not null,
  recording_id   text not null,
  seg_no         int  not null,
  started_at     timestamptz,
  ended_at       timestamptz,
  duration_ms    int,
  bytes          bigint,
  mime           text,
  path           text not null,
  sha256         text,
  status         text not null default 'signed' check (status in ('signed','uploaded','failed')),
  created_at     timestamptz not null default now(),
  uploaded_at    timestamptz,
  unique (ut_session_id, recording_id, seg_no)
);
create index if not exists ut_recording_segment_session_idx on public.ut_recording_segment (ut_session_id);
create index if not exists ut_recording_segment_created_idx on public.ut_recording_segment (created_at);
alter table public.ut_recording_segment enable row level security;
revoke all on public.ut_recording_segment from anon, authenticated;

-- 3) 서버(service_role)만 접근하도록 명시적 권한
grant usage on schema public to service_role;
grant select, insert, update, delete on public.ut_event_log          to service_role;
grant select, insert, update, delete on public.ut_recording_segment  to service_role;

-- 4) 비공개 녹화 버킷 (공개 URL 없음, 구간당 8MB, 영상 형식만)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ut-recordings', 'ut-recordings', false, 8388608, array['video/webm','video/mp4'])
on conflict (id) do update
  set public = false, file_size_limit = 8388608, allowed_mime_types = array['video/webm','video/mp4'];
-- storage.objects 에는 anon/authenticated 용 정책을 만들지 않는다 = 서버의 서명 URL 로만 업로드·조회

-- 확인용(결과를 눈으로 확인):
-- select id, public, file_size_limit from storage.buckets where id = 'ut-recordings';
-- select conname from pg_constraint where conrelid = 'public.ut_event_log'::regclass;

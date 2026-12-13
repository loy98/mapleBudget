-- schema.sql과 pg_net 설치 후 적용한다. 이 파일만 실행하면 예약이 시작되지 않는다.
-- 모의 실행은 select feedback_private.dispatch_cleanup(true); 반환한 요청 ID로 net._http_response 확인.
begin;
create extension if not exists pg_net;
create index if not exists feedback_created_at_idx on public.feedback(created_at);
create index if not exists feedback_attachment_idx on public.feedback using gin(attachments);

create schema if not exists feedback_private;
revoke all on schema feedback_private from public, anon, authenticated;
grant usage on schema feedback_private to service_role;

-- 같은 경로에 나중에 생긴 새 객체가 삭제 대기 상태를 상속하지 않도록 객체 ID로 구분한다.
create table if not exists feedback_private.removals (
  object_id uuid primary key
);
create table if not exists feedback_private.cleanup_requests (
  fingerprint bytea primary key,
  dry_run boolean not null,
  expires_at timestamptz not null
);
alter table feedback_private.removals enable row level security;
alter table feedback_private.cleanup_requests enable row level security;
revoke all on feedback_private.removals, feedback_private.cleanup_requests
  from public, anon, authenticated, service_role;

create or replace function feedback_private.queue_removed_attachments()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  insert into feedback_private.removals(object_id)
  select o.id from storage.objects o
   where o.bucket_id = 'feedback-attachments' and old.attachments ? o.name
  on conflict do nothing;
  return old;
end $$;
revoke all on function feedback_private.queue_removed_attachments() from public, anon, authenticated;
drop trigger if exists queue_removed_attachments_trg on public.feedback;
create trigger queue_removed_attachments_trg after delete on public.feedback
  for each row execute function feedback_private.queue_removed_attachments();

-- Storage API 호출을 기다리는 동안 삭제 예정인 파일을 새 문의에서 재사용하지 않는다.
create or replace function feedback_private.reject_pending_attachments()
returns trigger language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
begin
  if exists (
    select 1 from storage.objects o join feedback_private.removals r on r.object_id = o.id
    where o.bucket_id = 'feedback-attachments' and new.attachments ? o.name
  ) then
    raise exception 'feedback_bad_attachment' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function feedback_private.reject_pending_attachments() from public, anon, authenticated;
drop trigger if exists reject_pending_attachments_trg on public.feedback;
create trigger reject_pending_attachments_trg before insert on public.feedback
  for each row execute function feedback_private.reject_pending_attachments();

-- 상태나 탈퇴 여부로 보관 기한을 앞당기지 않는다. 파일 수거가 중단돼도 DB는 별도로 정리한다.
create or replace function feedback_private.expire_feedback()
returns void language plpgsql security invoker set search_path = pg_catalog, pg_temp
as $$
begin
  delete from public.feedback_throttle where window_start <= now() - interval '1 hour';
  delete from public.feedback where created_at + interval '1 year' <= now();
  delete from feedback_private.removals r
   where not exists (select 1 from storage.objects o where o.id = r.object_id);
  delete from feedback_private.cleanup_requests where expires_at <= now();
end $$;
revoke all on function feedback_private.expire_feedback() from public, anon, authenticated, service_role;

-- 파일은 남아 있는 다른 문의에서 참조할 수 있다. 소유자 열 하나가 비었다고 탈퇴로 보지 않는다.
create or replace function feedback_private.cleanup_candidates()
returns table(object_id uuid, path text) language sql stable security invoker
set search_path = pg_catalog, pg_temp
as $$
  select o.id, o.name from storage.objects o
   where o.bucket_id = 'feedback-attachments'
     and not exists (select 1 from public.feedback f where f.attachments ? o.name)
     and (
       o.created_at + interval '1 year' <= now()
       or exists (select 1 from feedback_private.removals r where r.object_id = o.id)
       or (
         o.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[A-Za-z0-9._-]{1,120}$'
         and not exists (
           select 1 from auth.users u
           where u.id::text in (split_part(o.name, '/', 1), o.owner::text, o.owner_id)
         )
       )
     );
$$;
revoke all on function feedback_private.cleanup_candidates() from public, anon, authenticated, service_role;

-- 한 번의 예약에만 유효한 요청을 만든다. 예약 명령이나 응답에는 원문을 남기지 않는다.
create or replace function feedback_private.dispatch_cleanup(p_dry_run boolean default true)
returns bigint language plpgsql security invoker set search_path = pg_catalog, pg_temp
as $$
declare
  ticket text := gen_random_uuid()::text;
begin
  delete from feedback_private.cleanup_requests where expires_at <= now();
  insert into feedback_private.cleanup_requests(fingerprint, dry_run, expires_at)
  values (sha256(convert_to(ticket, 'UTF8')), p_dry_run, now() + interval '2 minutes');
  return net.http_post(
    url := 'https://upyuxwpoiyiyzidncibx.supabase.co/functions/v1/privacy-cleanup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cleanup-ticket', ticket),
    body := '{}'::jsonb,
    timeout_milliseconds := 45000
  );
end $$;
revoke all on function feedback_private.dispatch_cleanup(boolean) from public, anon, authenticated, service_role;

-- 한 트랜잭션에서 요청을 소모하고 실행 방식을 결정한다. 모의 실행은 경로 없이 전체 건수만 반환한다.
create or replace function feedback_private.claim_cleanup(p_ticket text)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp
as $$
declare
  preview boolean;
  paths text[];
begin
  delete from feedback_private.cleanup_requests
   where fingerprint = sha256(convert_to(p_ticket, 'UTF8')) and expires_at > clock_timestamp()
   returning dry_run into preview;
  if not found then return null; end if;
  if preview then
    return jsonb_build_object('dryRun', true, 'candidates', (select count(*) from feedback_private.cleanup_candidates()));
  end if;

  -- 후보 조회와 표식 등록 사이에 다른 문의가 추가되지 않게 한다. HTTP 호출 전 잠금이 풀린다.
  lock table public.feedback in share mode;
  with batch as materialized (
    select * from feedback_private.cleanup_candidates() order by random() limit 200
  ), marked as (
    insert into feedback_private.removals(object_id)
      select object_id from batch on conflict do nothing
  )
  select coalesce(array_agg(path), '{}'::text[]) into paths from batch;
  return jsonb_build_object('dryRun', false, 'paths', paths);
end $$;
revoke all on function feedback_private.claim_cleanup(text) from public, anon, authenticated;
grant execute on function feedback_private.claim_cleanup(text) to service_role;

-- PostgREST용 진입점. 서버에서만 호출하며 만료되거나 이미 사용된 요청에는 null을 반환한다.
create or replace function public.claim_feedback_cleanup(p_ticket text)
returns jsonb language sql security invoker set search_path = pg_catalog, pg_temp
as $$
  select feedback_private.claim_cleanup(p_ticket);
$$;
revoke all on function public.claim_feedback_cleanup(text) from public, anon, authenticated;
grant execute on function public.claim_feedback_cleanup(text) to service_role;
commit;

-- 격리된 빈 로컬 DB 전용. 00-supabase-stub.sql → schema.sql → privacy-cleanup.sql(pg_net 설치문 제외) 후 실행.
-- 관리형 pg_net 대신 요청을 현재 테스트 트랜잭션 안에서만 전달한다. 실제 HTTP 요청은 없다.
\set ON_ERROR_STOP on
begin;
create schema net;
create function net.http_post(url text, headers jsonb, body jsonb, timeout_milliseconds integer)
returns bigint language plpgsql as $$
begin
  perform set_config('test.cleanup_ticket', headers->>'x-cleanup-ticket', true);
  return 1;
end $$;

\set U '10000000-0000-0000-0000-000000000001'
\set GONE '10000000-0000-0000-0000-000000000002'
insert into auth.users(id) values (:'U');
insert into storage.objects(bucket_id, name, created_at) values
  ('feedback-attachments', :'U' || '/fresh.png', now() - interval '48 hours'),
  ('feedback-attachments', :'U' || '/unused.png', now() - interval '1 year'),
  ('feedback-attachments', :'GONE' || '/gone.png', now()),
  ('feedback-attachments', :'U' || '/kept.png', now()),
  ('feedback-attachments', :'U' || '/shared.png', now()),
  ('feedback-attachments', :'U' || '/expired.png', now());
select set_config('request.jwt.claim.sub', :'U', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set local role authenticated;
insert into public.feedback(message, attachments, consent_version) values
  ('expired', jsonb_build_array(:'U' || '/expired.png', :'U' || '/shared.png'), 'privacy-v2'),
  ('retained', jsonb_build_array(:'U' || '/kept.png', :'U' || '/shared.png'), 'privacy-v2');
reset role;
update public.feedback set created_at = now() - interval '1 year' where message = 'expired';
update public.feedback set status = 'closed', created_at = now() - interval '1 year' + interval '1 minute'
 where message = 'retained';
update storage.objects set created_at = now() - interval '2 years' where name like '%/kept.png';
insert into public.feedback_throttle(bucket, window_start) values
  ('old', now() - interval '1 hour'), ('fresh', now() - interval '59 minutes');

select feedback_private.expire_feedback();
do $$ begin
  if exists (select 1 from public.feedback where message = 'expired')
     or not exists (select 1 from public.feedback where message = 'retained')
     or exists (select 1 from public.feedback_throttle where bucket = 'old')
     or not exists (select 1 from public.feedback_throttle where bucket = 'fresh') then
    raise exception '문의 또는 제한 기록 만료 시점 불일치';
  end if;
  if (select array_agg(split_part(path, '/', 2) order by path) from feedback_private.cleanup_candidates())
     is distinct from array['expired.png', 'unused.png', 'gone.png'] then
    raise exception '파일 보존 범위 불일치';
  end if;
end $$;

select feedback_private.dispatch_cleanup();
set local role service_role;
do $$ begin
  if public.claim_feedback_cleanup(current_setting('test.cleanup_ticket'))
     is distinct from '{"dryRun":true,"candidates":3}'::jsonb then
    raise exception '미리보기 값 불일치';
  end if;
  if public.claim_feedback_cleanup(current_setting('test.cleanup_ticket')) is not null then
    raise exception '동일 작업이 이미 처리되었음';
  end if;
end $$;
reset role;
select feedback_private.dispatch_cleanup(false);
update feedback_private.cleanup_requests set expires_at = now() - interval '1 minute';
do $$ begin
  if public.claim_feedback_cleanup(current_setting('test.cleanup_ticket')) is not null then
    raise exception '유효 기간이 지난 작업이 남음';
  end if;
end $$;

select feedback_private.dispatch_cleanup(false);
set local role service_role;
do $$ declare job jsonb;
begin
  job := public.claim_feedback_cleanup(current_setting('test.cleanup_ticket'));
  if job->'dryRun' is distinct from 'false'::jsonb
     or jsonb_array_length(job->'paths') is distinct from 3 then
    raise exception '실제 정리 목록 불일치';
  end if;
end $$;
reset role;
-- 테스트 스텁에서 파일 두 건의 성공과 한 건의 미수거를 흉내낸다.
delete from storage.objects where name in (:'U' || '/expired.png', :'GONE' || '/gone.png');
select feedback_private.expire_feedback();
do $$ begin
  if (select array_agg(split_part(path, '/', 2)) from feedback_private.cleanup_candidates())
     is distinct from array['unused.png'] then
    raise exception '미수거 파일 재시도 목록 불일치';
  end if;
end $$;
set local role authenticated;
select public.delete_account_confirmed(:'U', statement_timestamp() >= timestamptz '2027-01-13 00:00:00+09');
reset role;
do $$ begin
  if (select count(*) from feedback_private.cleanup_candidates()) <> 4 then
    raise exception '탈퇴 후 잔여 파일 수 불일치';
  end if;
end $$;
rollback;
\echo '=== 문의 보존·파일 정리·재시도 통과 ==='

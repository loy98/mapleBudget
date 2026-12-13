-- 테스트 전용 인스턴스에서만 실행한다. 실제 날짜에 관계없이 개시일 이후로 모의한다.
begin;
-- 시행 전에는 방문과 철회 표식을 모두 남기지 않는다.
do $$
begin
  execute replace(pg_get_functiondef('calculator_stats.record_visit(uuid,uuid,text,text,boolean,text)'::regprocedure),
                  '2026-12-21 00:00:00+09', '2999-01-01 00:00:00+09');
end $$;
set local role anon;
select public.track_calculator_visit('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','direct','visit',false,'app');
select public.track_calculator_visit(null,'20000000-0000-4000-8000-000000000001',null,'withdraw',null,null);
reset role;
do $$ begin
 if exists(select from calculator_stats.visits) or exists(select from calculator_stats.withdrawn)
 then raise exception 'pre-launch'; end if;
end $$;
do $$
begin
  execute replace(pg_get_functiondef('calculator_stats.record_visit(uuid,uuid,text,text,boolean,text)'::regprocedure),
                  '2999-01-01 00:00:00+09', '2000-01-01 00:00:00+09');
end $$;
set local role anon;
select public.track_calculator_visit('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','direct','visit',false,'app');
select public.track_calculator_visit('10000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','direct','visit',false,'app');
select public.track_calculator_visit('10000000-0000-4000-8000-000000000003','20000000-0000-4000-8000-000000000001','other','visit',true,'guide');
reset role;
do $$ begin
 if (select count(*) from calculator_stats.visits) <> 3 then raise exception 'visits'; end if;
end $$;
set local role anon;
select public.track_calculator_visit(null,'20000000-0000-4000-8000-000000000001',null,'withdraw',null,null);
select public.track_calculator_visit(null,'20000000-0000-4000-8000-000000000001',null,'withdraw',null,null);
select public.track_calculator_visit('10000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','direct','exit',false,'app');
reset role;
do $$ begin
 if (select count(*) from calculator_stats.visits) <> 1 or
 not exists(select from calculator_stats.visits where visitor_id = '20000000-0000-4000-8000-000000000002')
 then raise exception 'withdrawal failed'; end if;
 if (select count(*) from calculator_stats.withdrawn) <> 1 or
 not exists(select from calculator_stats.withdrawn
            where fingerprint = sha256(uuid_send('20000000-0000-4000-8000-000000000001'::uuid))
            and expires_at = now() + interval '1 hour')
 then raise exception 'withdrawal marker'; end if;
end $$;
rollback;

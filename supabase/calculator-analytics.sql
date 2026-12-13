-- schema.sql 적용 후 실행. Supabase 운영 환경에서는 calculator-analytics-cron.sql도 적용한다.
-- 계정 ID, IP, 원본 URL, 검색어, 계산 값은 받지 않는다.
create schema if not exists calculator_stats;
revoke all on schema calculator_stats from public, anon, authenticated;
grant usage on schema calculator_stats to anon, authenticated;

create table if not exists calculator_stats.visits (
  visit_id uuid primary key,
  visitor_id uuid not null,
  started_at timestamptz not null default now(),
  source text not null check (source in ('google', 'naver', 'direct', 'other')),
  landing text not null check (landing in ('app', 'guide', 'other')),
  signed_in boolean not null,
  used boolean not null,
  engaged boolean not null,
  exited_early boolean not null
);
create index if not exists visits_started_at on calculator_stats.visits (started_at);
alter table calculator_stats.visits enable row level security;
revoke all on calculator_stats.visits from public, anon, authenticated;

create index if not exists visits_visitor_id_idx on calculator_stats.visits(visitor_id);
-- 전송 중이던 이벤트가 철회 후 되살아나는 것을 막는 단기 차단 표식.
create table if not exists calculator_stats.withdrawn (
  fingerprint bytea primary key, expires_at timestamptz not null
);
alter table calculator_stats.withdrawn enable row level security;
revoke all on calculator_stats.withdrawn from public, anon, authenticated;

-- 헤더 및 계정 식별자를 저장하지 않고 전체 수집량에 분당 상한을 둔다.
create table if not exists calculator_stats.write_budget (
  singleton boolean primary key default true check (singleton),
  minute_start timestamptz not null,
  requests integer not null
);
alter table calculator_stats.write_budget enable row level security;
revoke all on calculator_stats.write_budget from public, anon, authenticated;

-- 게스트와 로그인 모두 허용하는 쓰기 전용 함수. 별도 스키마의 테이블 권한을 클라이언트에 주지 않는다.
-- signed_in은 통계용 클라이언트 신호이며 권한 판단에 사용하지 않는다.
create or replace function calculator_stats.record_visit(
  p_visit_id uuid, p_visitor_id uuid, p_source text, p_event text, p_logged_in boolean, p_landing text
) returns void
language plpgsql security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  minute_bucket timestamptz := date_trunc('minute', statement_timestamp());
begin
  if now() < timestamptz '2026-12-21 00:00:00+09' then
    return;
  end if;
  if p_event is null or p_event not in ('visit', 'use', 'engaged', 'exit', 'withdraw') then
    raise exception 'invalid calculator event' using errcode = '22023';
  end if;

  insert into calculator_stats.write_budget as b (minute_start, requests)
  values (minute_bucket, 1)
  on conflict (singleton) do update set
    minute_start = greatest(b.minute_start, excluded.minute_start),
    requests = case when b.minute_start < excluded.minute_start then 1 else b.requests + 1 end
  where b.minute_start < excluded.minute_start or b.requests < 600;
  if not found then
    raise exception 'calculator_rate_limited' using errcode = 'P0001';
  end if;

  -- write_budget 행 갱신 후 처리하므로 동일 방문의 기록과 철회가 직렬화된다.
  if p_event = 'withdraw' then
    delete from calculator_stats.visits where visitor_id = p_visitor_id;
    insert into calculator_stats.withdrawn(fingerprint, expires_at)
      values (sha256(uuid_send(p_visitor_id)), now() + interval '1 hour')
      on conflict (fingerprint) do update set expires_at = excluded.expires_at;
    return;
  end if;
  if exists (select from calculator_stats.withdrawn
              where fingerprint = sha256(uuid_send(p_visitor_id)) and expires_at > now()) then
    return;
  end if;
  -- 첫 요청으로 방문을 생성하므로 네트워크 순서가 뒤바뀌어도 사용/이탈을 잃지 않는다.
  insert into calculator_stats.visits as v
    (visit_id, visitor_id, source, landing, signed_in, used, engaged, exited_early)
  values
    (p_visit_id, p_visitor_id, p_source, p_landing, p_logged_in,
     p_event = 'use', p_event = 'engaged', p_event = 'exit')
  on conflict (visit_id) do update set
    signed_in = v.signed_in or excluded.signed_in,
    used = v.used or excluded.used,
    engaged = v.engaged or excluded.engaged,
    exited_early = v.exited_early or excluded.exited_early
  where v.visitor_id = excluded.visitor_id;
end
$$;
revoke all on function calculator_stats.record_visit(uuid, uuid, text, text, boolean, text) from public;
grant execute on function calculator_stats.record_visit(uuid, uuid, text, text, boolean, text) to anon, authenticated;

create or replace function public.track_calculator_visit(
  p_visit_id uuid, p_visitor_id uuid, p_source text, p_event text, p_logged_in boolean, p_landing text
) returns void
language sql security invoker
set search_path = pg_catalog, pg_temp
as $$
  select calculator_stats.record_visit(p_visit_id, p_visitor_id, p_source, p_event, p_logged_in, p_landing);
$$;
revoke all on function public.track_calculator_visit(uuid, uuid, text, text, boolean, text) from public;
grant execute on function public.track_calculator_visit(uuid, uuid, text, text, boolean, text) to anon, authenticated;

-- 기간 내 브라우저 수는 그룹마다 중복을 제거한다. 전체는 세부 행을 더하지 않고 all 행을 읽는다.
create or replace view calculator_stats.calculator_funnel with (security_invoker = true) as
with classified as (
  select periods.days, v.visitor_id, v.source, v.landing,
         case when v.signed_in then 'signed_in' else 'guest' end as audience,
         v.used, v.engaged, v.exited_early
  from calculator_stats.visits v
  cross join (values (7), (30), (90)) as periods(days)
  where v.started_at >= (((now() at time zone 'Asia/Seoul')::date - (periods.days - 1))::timestamp at time zone 'Asia/Seoul')
), counts as (
  select days, coalesce(source, 'all') as source, coalesce(landing, 'all') as landing,
         coalesce(audience, 'all') as audience,
         count(distinct visitor_id) as visitors,
         count(distinct visitor_id) filter (where used) as users,
         count(*) as visits,
         count(*) filter (where used) as used_visits,
         count(*) filter (where not used and not engaged and exited_early) as quick_exits,
         count(*) filter (where not used and engaged) as engaged_without_use,
         count(*) filter (where not used and not engaged and not exited_early) as unclassified
  from classified
  group by days, cube(source, landing, audience)
)
select days, source, landing, audience, visitors, users,
       round(100.0 * users / visitors, 1) as user_rate_pct,
       visits, used_visits, round(100.0 * used_visits / visits, 1) as visit_rate_pct,
       quick_exits, round(100.0 * quick_exits / visits, 1) as quick_exit_pct,
       engaged_without_use, unclassified
from counts;
revoke all on calculator_stats.calculator_funnel from public, anon, authenticated;

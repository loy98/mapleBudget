-- Supabase 운영 DB 전용. 매일 한국 시간 00:00에 오늘 포함 90일만 남긴다.
create extension if not exists pg_cron;
select cron.schedule('purge-calculator-visits', '0 15 * * *', $job$
  delete from calculator_stats.visits
  where started_at < (((now() at time zone 'Asia/Seoul')::date - 89)::timestamp at time zone 'Asia/Seoul');
$job$);

select cron.schedule('purge-withdrawal-markers', '*/5 * * * *', $job$
  delete from calculator_stats.withdrawn where expires_at <= now();
$job$);

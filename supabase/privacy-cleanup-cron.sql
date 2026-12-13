-- privacy-cleanup.sql 적용과 Edge Function 모의 실행 결과를 확인한 뒤 실제 정리를 시작한다.
begin;
create extension if not exists pg_cron;
select cron.schedule('expire-feedback-records', '*/5 * * * *', $job$
  select feedback_private.expire_feedback();
$job$);
select cron.schedule('remove-feedback-files', '1-59/5 * * * *', $job$
  select feedback_private.dispatch_cleanup(false);
$job$);
commit;

-- 기존 사용자가 입력한 시세를 보존하도록 강제 적용 목록에서 시세 키만 뺀다.
-- 공용 시세 자체와 다른 강제 적용 항목은 유지한다. 대상이 없으면 갱신하지 않는다.
with rates as (
  select array['mesoRate', 'giftRatio', 'giftCashQuote', 'marketRatio']::text[] as keys
)
update public.app_config
set config = jsonb_set(config, '{force}', (config->'force') - rates.keys, false),
    updated_at = now()
from rates
where id = 1
  and jsonb_typeof(config->'force') = 'array'
  and (config->'force') ?| rates.keys
returning id, config->'force' as force, updated_at;

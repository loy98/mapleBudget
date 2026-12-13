-- 기존 설치용. schema.sql은 기존 설정을 덮어쓰지 않으므로 별도로 한 번 적용한다.
-- 예전 배포본의 기본 시세와 규칙이 모두 일치할 때만 변경한다.
-- 운영자가 바꾼 시세, 규칙 이력, 강제 적용 목록, 새 단위 설정이 있으면 건너뛴다.
-- 충전 방식, 아이템 카탈로그 및 사용자별 저장본은 유지한다.
update public.app_config
set config = (config - 'giftRatio') || '{
  "mesoRate": 1800, "giftCashQuote": 7200,
  "marketRatio": 37735.84905660377, "rules": []
}'::jsonb
where id = 1
  and not (config ?| array['giftCashQuote', 'giftMode'])
  and config @> '{"mesoRate":3000,"giftRatio":8000,"marketRatio":7500}'::jsonb
  and config->'force' = '[]'::jsonb
  and config->'rules' = '{
    "feeMvp": 3, "feeBase": 5, "mileageAccrual": 0.05, "mileageRate": 30,
    "tiers": [
      {"name":"브론즈","amt":150000},
      {"name":"실버","amt":300000},
      {"name":"골드","amt":600000},
      {"name":"다이아","amt":900000},
      {"name":"레드","amt":1500000},
      {"name":"블랙","amt":3000000}
    ]
  }'::jsonb
returning id, updated_at;

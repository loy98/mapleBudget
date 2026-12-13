-- Supabase SQL Editor에서 실행. 오늘 포함 최근 7·30·90일, 한국 시간 방문 시작일 기준.
-- 로그인한 적 없는 방문만 보려면 audience = 'guest', 첫 페이지별 비교는 landing <> 'all'.
-- visitors/users는 각 행에서 중복을 제거한 브라우저 수 / 실제 계산한 브라우저 수.
-- 한 브라우저가 여러 출처로 들어오면 각 출처에 포함된다. 전체 합계는 source = 'all'.
-- visits = used_visits + quick_exits + engaged_without_use + unclassified.
-- quick_exits는 10초 미만 미사용 이탈, unclassified는 아직 열려 있거나 이탈 신호가 없는 미사용 방문.
select *
from calculator_stats.calculator_funnel
where landing = 'all' and audience in ('all', 'guest')
order by days, audience, source;

// 한국 본서버 상시 판매분. https://maplestory.nexon.com/News/Update/813
// 캐시샵 품목과 가격·판매 일정이 다르므로 별도로 관리한다.
export const CREDIT_ITEMS = [
  ["플래티넘 카르마의 가위", 5900, 30],
  ["위습의 원더베리", 5400, 7, "원더베리"],
  ["루나 크리스탈", 3900, 0],
  ["메이플 로얄 스타일", 2200, 7, "로얄 스타일 쿠폰"],
  ["프리미엄 마스터피스", 1900, 0],
  ["심연의 서큘레이터", 4900, 30],
  ["솔 에르다", 9900, 30],
  ["컬러링 프리즘 프로", 25000, 0],
  ["무기 이펙트 프리즘", 15000, 0],
  ["프리미엄 헤어 쿠폰", 5500, 14],
  ["프리미엄 성형 쿠폰", 3500, 14],
  ["커스텀 믹스염색 쿠폰", 48000, 7, "커스텀 믹스 염색 쿠폰"],
  ["커스텀 믹스 컬러렌즈 쿠폰", 24000, 7, "커스텀 믹스 컬러렌즈"],
  ["밸런스 믹스 염색 쿠폰", 24000, 7],
  ["밸런스 믹스 컬러렌즈 쿠폰", 12000, 7, "밸런스 믹스 컬러렌즈"],
].map(([name, price, days, alias]) => ({ name, price, days, alias }));

export const creditItem = name => CREDIT_ITEMS.find(i => i.name === name || (i.alias && i.alias === name));
// 단품의 구 명칭을 집계 키로 사용한다. 저장된 거래 이름과 묶음은 유지한다.
export const stockName = name => creditItem(name)?.alias ?? name;
export const cashPrice = (items, name) => (items.find(i => i?.name === name)
  ?? items.find(i => stockName(i?.name) === stockName(name)))?.cash;
export const whole = n => Number.isSafeInteger(Math.floor(+n)) && +n > 0 ? Math.floor(+n) : 0;

export function creditRows(balance, feePct, quotes, items) {
  return CREDIT_ITEMS.map(item => {
    const shared = items.find(i => creditItem(i.name) === item && +i.sell > 0);
    const own = quotes?.[item.name];
    const quote = own ?? shared?.sell ?? "";
    const gross = whole(Math.round(+quote * 1e8));
    const net = Math.floor(gross * (100 - feePct) / 100);
    const qty = Math.floor(balance / item.price);
    return { ...item, quote, shared: !!shared, linked: own == null && !!shared, gross, net, qty, total: qty * net };
  });
}

// 모든 가격의 공약수 100으로 압축한 무제한 배낭 문제. 동률이면 크레딧을 남긴다.
function basketTable(balance, rows) {
  const choices = rows.filter(r => r.qty && r.net > 0);
  if (!choices.length) return null;
  const capacity = Math.floor(balance / 100);
  if (balance > 10000000) return { tooLarge: true };
  const value = new Float64Array(capacity + 1);
  const pick = new Int16Array(capacity + 1);
  for (let n = 1; n <= capacity; n++) {
    value[n] = value[n - 1];
    choices.forEach(({ price, net }, i) => {
      const prev = n - price / 100;
      if (prev >= 0 && value[prev] + net > value[n]) {
        value[n] = value[prev] + net;
        pick[n] = i + 1;
      }
    });
  }
  return { choices, capacity, value, pick };
}

export function bestBasket(balance, rows) {
  const table = basketTable(balance, rows);
  if (!table || table.tooLarge) return table;
  const { choices, capacity, value, pick } = table;
  const counts = new Map();
  let left = balance, gross = 0;
  for (let n = capacity; n > 0;) {
    if (!pick[n]) { n--; continue; }
    const item = choices[pick[n] - 1];
    counts.set(item.name, (counts.get(item.name) || 0) + 1);
    n -= item.price / 100;
    left -= item.price;
    gross += item.gross;
  }
  return { counts: [...counts], left, gross, net: value[capacity] };
}

// 기존 잔액과 카드사 지급분은 별도 자산이다. 이번 구매로 얻은 크레딧만 실비용에서 뺀다.
export function creditProceeds(earned, feePct, settings, items) {
  const balance = whole(earned);
  if (balance < 1900 || settings.includeCredit === false) return 0;
  const basket = bestBasket(balance, creditRows(balance, feePct, settings.creditQuotes, items));
  return basket?.net ?? 0;
}

// 같은 회차에서는 적립 여부가 같으면 판매 전 비용이 낮은 방법만 남기면 된다.
function paymentOptions({ amount, calc }) {
  const best = [{ name: "선물식", per: calc.gift }, { name: "메소마켓", per: calc.market }];
  for (const row of calc.itemRows) {
    const key = row.earnsCredit ? 1 : 0;
    if (row.sellEok > 0 && row.rawPer < best[key].per) {
      best[key] = { name: row.name + " 판매", per: row.rawPer };
    }
  }
  return best.map(({ name, per }, i) => ({
    name, gross: per * amount / 10000, earned: i ? whole(amount * calc.creditRate) : 0,
  }));
}

// 각 회차 1가지 방법, 최대 13회. 모든 조합이 동일한 크레딧별 최적 판매표를 참조한다.
export function pooledCost(rows, settings, items) {
  const earned = rows.reduce((sum, row) => sum + whole(row.calc.creditTotal), 0);
  const gross = rows.reduce((sum, row) => sum + row.calc.beforeCredit, 0);
  const rate = rows[0]?.calc.s || 0;
  const plain = { earned, gross, netMeso: 0, recovery: 0, cost: gross };
  if (!rate || settings.includeCredit === false || rows.some(r => r.calc.mileageR > 0)) return plain;
  const options = rows.map(paymentOptions);
  const max = options.reduce((sum, pair) => sum + pair[1].earned, 0);
  if (max < 1900) return plain;
  const table = basketTable(max, creditRows(max, rows[0].calc.feePct, settings.creditQuotes, items));
  if (!table || table.tooLarge) return plain;
  const proceeds = credits => table.value[Math.floor(credits / 100)];
  const netMeso = proceeds(earned);
  let result = { earned, gross, netMeso, recovery: netMeso * rate, cost: gross - netMeso * rate };
  const path = [];
  function compare(i, sum, credits) {
    if (i === options.length) {
      const net = proceeds(credits);
      const cost = sum - net * rate;
      if (cost < result.cost - 0.000001) {
        result = { cost, earned: credits, gross: sum, netMeso: net, recovery: net * rate, methods: [...path] };
      }
      return;
    }
    for (const option of options[i]) {
      path[i] = option.name;
      compare(i + 1, sum + option.gross, credits + option.earned);
    }
  }
  compare(0, 0, 0);
  return result;
}

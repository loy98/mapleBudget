import { stockName } from "./creditShop.js";
import { creditEligible } from "./creditEligibility.js";
import { fmtD, start13, addDays, weekStartThu, estGrade, nowD, dateOf } from "./util.js";
import { TIERS, WINDOW_WEEKS, LEDGER_BUCKETS, rulesAt, CREDIT_START } from "./constants.js";

// 이 원장에 거래가 하나라도 있는가. 계산기가 '내 기록' 모드를 권할지 판단하는 데 쓴다
// (기록이 0건이면 그 모드는 0원을 잠가 놓는 것이라 권할 이유가 없다).
export const hasLedgerEntries = (l) =>
  !!l && LEDGER_BUCKETS.some((b) => Array.isArray(l[b]) && l[b].length > 0);

// ===== 거래별 요율 =====
// 과거 거래를 '현재 설정'으로 계산하면, 사용자가 설정을 바꾸는 순간 과거 기록이 조용히 변한다(B-5).
// 그래서 요율은 스칼라가 아니라 **거래 행을 받는 함수**로도 넘길 수 있다:
//   · 마일리지 결제 비율 = 거래일에 유효한 넥슨 규칙 (rulesAt)
//   · 경매장 수수료 / 충전 할인 = 거래 행의 스냅샷(_fee/_effD), 없으면 현재 설정으로 폴백
// 숫자도 그대로 받는다(구 호출부·테스트 호환). 이 헬퍼가 둘을 흡수한다.
// 유한하지 않은 값은 0으로 떨어뜨린다. malformed 스냅샷을 '수수료 0%'로 조용히 바꾸지 않으려면
// **호출측(env)이 먼저** 유효성을 검사해 현재 설정으로 폴백해야 한다(useLedgerDerived 참고).
const rate = (r, row) => {
  const n = +(typeof r === "function" ? r(row) : r);
  return Number.isFinite(n) ? n : 0;
};

export const paidWithCredit = (b) => b.date >= CREDIT_START && b.credit === true;

export function nonCashShare(b, mileageR) {
  if (paidWithCredit(b)) return 1;
  return b.mil ? rate(mileageR, b) : 0;
}

// ===== 주간 과금 (MVP 주: 목~수) =====
export function weeklyAch(ledger, ws, mileageR, through) {
  const e = addDays(ws, 6);
  const ss = fmtD(ws),
    es = through && through < fmtD(e) ? through : fmtD(e);
  let tot = 0;
  ledger.buys.forEach((b) => {
    if (b.date >= ss && b.date <= es) {
      const q = +b.qty || 0,
        p = +b.price || 0,
        mf = nonCashShare(b, mileageR);
      tot += q * p * (1 - mf);
    }
  });
  ledger.spends.forEach((sp) => {
    if (sp.date >= ss && sp.date <= es) tot += +sp.amount || 0;
  });
  return tot;
}

// https://maplestory.nexon.com/News/Update/813 (2026-09-17)
// weeks에는 등급 산정에 실제 사용한 금액만 둔다. 이월 사용분도 사용한 주부터 13주간 유효하다.
const CARRY_START = "2026-09-17";
const CARRY_LIMIT = 10000000;
const sumWeeks = (state) => state.weeks.reduce((sum, amount) => sum + amount, 0);

function startWeek(previous, ws, ruleHistory) {
  const key = fmtD(ws);
  const weeks = previous.weeks.slice(-(WINDOW_WEEKS - 1));
  const black = key >= CARRY_START
    ? rulesAt(ruleHistory, key).tiers.find((tier) => tier.name === "블랙")?.amt ?? Infinity
    : Infinity;
  let balance = previous.balance;
  let headroom = black;
  // 개편 당시 이미 있던 구매는 오래된 주부터 등급에 반영됐다고 추정한다.
  // 발효 후에는 각 주가 이미 분리돼 있어 이 루프가 과거 반영액을 바꾸지 않는다.
  for (let i = 0; i < weeks.length; i++) {
    const credited = Math.min(weeks[i], headroom);
    balance = Math.min(CARRY_LIMIT, balance + weeks[i] - credited);
    weeks[i] = credited;
    headroom -= credited;
  }
  const used = Math.min(balance, headroom);
  weeks.push(used);
  return { weeks, balance: balance - used, black };
}

function creditPurchase(state, amount) {
  const credited = Math.min(amount, Math.max(0, state.black - sumWeeks(state)));
  state.weeks[state.weeks.length - 1] += credited;
  state.balance = Math.min(CARRY_LIMIT, state.balance + amount - credited);
}

export function currentMvp(ledger, mileageR, ruleHistory, today = nowD()) {
  const current = weekStartThu(today);
  const first = addDays(fmtD(current) < CARRY_START ? current : dateOf(CARRY_START), -(WINDOW_WEEKS - 1) * 7);
  const startKey = fmtD(first), endKey = fmtD(today);
  const amounts = new Map();
  const add = (date, amount) => {
    if (!(date >= startKey && date <= endKey && amount > 0)) return;
    const key = fmtD(weekStartThu(dateOf(date)));
    amounts.set(key, (amounts.get(key) || 0) + amount);
  };
  for (const b of ledger.buys) add(b.date, (+b.qty || 0) * (+b.price || 0) * (1 - (nonCashShare(b, mileageR))));
  for (const sp of ledger.spends) add(sp.date, +sp.amount || 0);
  let state = { weeks: [], balance: 0 };
  for (let ws = first; fmtD(ws) <= fmtD(current); ws = addDays(ws, 7)) {
    state = startWeek(state, ws, ruleHistory);
    creditPurchase(state, amounts.get(fmtD(ws)) || 0);
  }
  return { ...state, sum: sumWeeks(state) };
}

// 새 실적을 추가하지 않았을 때 마지막 분할 충전일까지 남는 기존 실적.
export function remainingMvpAt(mvp, endDate, ruleHistory, today = nowD()) {
  let state = mvp;
  for (let week = addDays(weekStartThu(today), 7); week <= endDate; week = addDays(week, 7)) {
    state = startWeek(state, week, ruleHistory);
  }
  return sumWeeks(state);
}

export function cumNow(ledger, mileageR, ruleHistory) {
  return currentMvp(ledger, mileageR, ruleHistory).sum;
}

// 추가 결제가 없을 때 현재 등급이 처음 내려가는 목요일을 찾는다.
export function nextGradeDrop(mvp, tiers = TIERS, ruleHistory, today = nowD()) {
  const from = estGrade(mvp.sum, tiers);
  const threshold = tiers.find((tier) => tier.name === from)?.amt;
  if (!(threshold > 0)) return null;

  // 13주가 지나면 기존 실적은 모두 만료된다. 이후 13주를 더 유지할 때마다
  // 최소 한 등급 기준액만큼 이월액이 필요하므로 이월 한도까지 예측할 수 있다.
  // 발효 예정인 등급 기준도 반영한다. 기준이 낮아지면 유지 기간이 늘어날 수 있다.
  const changes = (ruleHistory || []).filter((r) => r.effectiveFrom > fmtD(today));
  const minimum = changes.reduce((min, rule) => {
    const amount = rule.tiers.find((tier) => tier.name === from)?.amt;
    return amount > 0 ? Math.min(min, amount) : min;
  }, threshold);
  const maxWeeks = WINDOW_WEEKS * Math.floor((mvp.sum + mvp.balance) / minimum);
  let state = mvp;
  let date = weekStartThu(today);
  for (let i = 0; i < maxWeeks; i++) {
    date = addDays(date, 7);
    state = startWeek(state, date, ruleHistory);
    const sum = sumWeeks(state);
    const active = changes.length && changes[0].effectiveFrom <= fmtD(date) ? rulesAt(ruleHistory, fmtD(date)).tiers : tiers;
    const required = active.find((tier) => tier.name === from)?.amt ?? threshold;
    if (sum < required) {
      return { date, from, to: estGrade(sum, active), sum, needed: Math.ceil(required - sum) };
    }
  }
  return null;
}

// 현금화 판매현금: 억당(rate) 기반이면 메소×억당, 아니면(구 데이터) 저장된 won 사용
export function cashWonOf(c) {
  if (c.rate != null && c.rate !== "") return (+c.meso || 0) * (+c.rate || 0);
  return +c.won || 0;
}

// 한 주(목~수)의 거래 현황
// buyQty/sellQty = 그 주에 구매·판매한 아이템 '개수'(수량 합, 미입력은 1개로 보지 않고 0)
// sold = 판매 실수령 메소 / cashed = 현금화 메소 / need = 판매−현금화
export function weeklyMeso(ledger, ws, fee, through) {
  const we = addDays(ws, 6);
  const ss = fmtD(ws), es = through && through < fmtD(we) ? through : fmtD(we);
  let sold = 0, cashed = 0, buyQty = 0, sellQty = 0;
  ledger.buys.forEach((b) => {
    if (b.date >= ss && b.date <= es) buyQty += +b.qty || 0;
  });
  ledger.sells.forEach((sl) => {
    if (sl.date >= ss && sl.date <= es) {
      sellQty += +sl.qty || 0;
      sold += (+sl.qty || 0) * (+sl.meso || 0) * (1 - rate(fee, sl));
    }
  });
  ledger.cashes.forEach((c) => {
    if (c.date >= ss && c.date <= es) cashed += +c.meso || 0;
  });
  return { buyQty, sellQty, sold, cashed, need: sold - cashed };
}

// ===== 품목별 집계 =====
// 품목명이 비어 있는 항목도 버려선 안 된다. weeklyMeso 의 buyQty/sellQty 는 품목 유무와 무관하게
// 수량을 더하므로, 품목별 행의 합이 주차 합계와 어긋나지 않도록 단일 버킷으로 묶는다.
export const NO_ITEM = "(품목 미입력)";
const itemKey = (v) => stockName((v == null ? "" : String(v)).trim()) || NO_ITEM;

// 거래량 많은 순 → 동률이면 이름순
const byVolume = (a, b) =>
  b.buyQty + b.sellQty - (a.buyQty + a.sellQty) || a.name.localeCompare(b.name, "ko");

// 한 주(목~수)의 품목별 구매/판매 내역
// buyQty/sellQty 의 합은 weeklyMeso 의 buyQty/sellQty 와 정확히 일치한다.
// avg  = 개당 평균 판매가(억) — 거래 입력 화면에 적은 값 그대로(수수료 차감 전)
// sold = 판매 실수령 메소(억) — 수수료 반영
export function weeklyItems(ledger, ws, fee, through) {
  const we = addDays(ws, 6);
  const ss = fmtD(ws), es = through && through < fmtD(we) ? through : fmtD(we);
  const map = new Map();
  const row = (n) => {
    if (!map.has(n)) map.set(n, { name: n, buyQty: 0, sellQty: 0, gross: 0, sold: 0 });
    return map.get(n);
  };
  ledger.buys.forEach((b) => {
    if (b.date >= ss && b.date <= es) row(itemKey(b.item)).buyQty += +b.qty || 0;
  });
  ledger.sells.forEach((sl) => {
    if (sl.date >= ss && sl.date <= es) {
      const q = +sl.qty || 0, m = +sl.meso || 0, r = row(itemKey(sl.item));
      r.sellQty += q;
      r.gross += q * m;
      r.sold += q * m * (1 - rate(fee, sl));
    }
  });
  return [...map.values()]
    .filter((r) => r.buyQty || r.sellQty)
    .map((r) => ({ ...r, avg: r.sellQty > 0 ? r.gross / r.sellQty : 0 }))
    .sort(byVolume);
}

// 품목별 누적 요약
// buyQty/sellQty/spend/sold/avg = 선택 기간(match) 기준.
// stock(재고) = 전체 원장 누적 구매−판매. 산 주와 판 주가 다를 수 있어 기간으로 자르면 음수가 되므로
//   기간과 무관하게 계산한다. 표시 행은 '기간 내 거래가 있었던 품목'으로만 추린다.
// profit(추정 손익, 원) = 판매 실수령 메소 × rateWon − 구매 실지출.
//   현금화(cashes)는 메소를 뭉텅이로 파는 것이라 품목에 귀속되지 않는다. 그래서 억당 환산율을
//   호출측에서 주입받아 '추정'으로만 낸다. rateWon 이 없으면(≤0) profit 은 null.
function giftReceived(b) {
  return b.gift && Number.isFinite(+b.giftWon) && +b.giftWon > 0 ? +b.giftWon : 0;
}

export function itemSummary(ledger, match, { fee, effD, mileageR }, rateWon) {
  const r = isFinite(rateWon) && rateWon > 0 ? rateWon : 0;
  const map = new Map();
  const row = (n) => {
    if (!map.has(n)) map.set(n, { name: n, buyQty: 0, sellQty: 0, gross: 0, sold: 0, spend: 0, giftWon: 0, stock: 0 });
    return map.get(n);
  };
  // 재고는 전체 기간 누적
  ledger.buys.forEach((b) => {
    if (!b.gift) row(itemKey(b.item)).stock += +b.qty || 0;
  });
  ledger.sells.forEach((sl) => { row(itemKey(sl.item)).stock -= +sl.qty || 0; });

  ledger.buys.forEach((b) => {
    if (!match(b.date)) return;
    const q = +b.qty || 0, p = +b.price || 0, mf = nonCashShare(b, mileageR);
    const t = row(itemKey(b.item));
    t.buyQty += q;
    t.giftWon += giftReceived(b);
    t.spend += q * p * (1 - mf) * (1 - rate(effD, b));
  });
  ledger.sells.forEach((sl) => {
    if (!match(sl.date)) return;
    const q = +sl.qty || 0, m = +sl.meso || 0, t = row(itemKey(sl.item));
    t.sellQty += q;
    t.gross += q * m;
    t.sold += q * m * (1 - rate(fee, sl));
  });
  return [...map.values()]
    .filter((x) => x.buyQty || x.sellQty)
    .map((x) => ({
      ...x,
      avg: x.sellQty > 0 ? x.gross / x.sellQty : 0,
      profit: r > 0 || (x.giftWon && !x.sold) ? x.sold * r + x.giftWon - x.spend : null,
    }))
    .sort(byVolume);
}

// 최근 13주 주차별 메소 현황
export function mesoWeeks(ledger, fee, through) {
  const s = start13();
  const arr = [];
  for (let w = 0; w < WINDOW_WEEKS; w++) {
    const ws = addDays(s, w * 7);
    arr.push({ ws, we: addDays(ws, 6), ...weeklyMeso(ledger, ws, fee, through) });
  }
  return arr;
}

// ===== 기간 통계 =====
export function ledgerStats(ledger, match, { fee, effD, mileageR, creditRate }) {
  const st = { ach: 0, spend: 0, mil: 0, creditUsed: 0, creditEarned: 0, meso: 0, cashMeso: 0, cashWon: 0, giftWon: 0, extra: 0, buys: 0, sells: 0, cashes: 0, spends: 0 };
  ledger.buys.forEach((b) => {
    if (match(b.date)) {
      const q = +b.qty || 0,
        p = +b.price || 0,
        mf = nonCashShare(b, mileageR);
      st.ach += q * p * (1 - mf);
      if (paidWithCredit(b)) st.creditUsed += q * p;
      else {
        st.mil += q * p * mf;
        if (creditEligible(b)) st.creditEarned += q * p * (1 - mf) * rate(creditRate, b);
      }
      st.giftWon += giftReceived(b);
      st.spend += q * p * (1 - mf) * (1 - rate(effD, b));
      st.buys++;
    }
  });
  ledger.sells.forEach((sl) => {
    if (match(sl.date)) {
      st.meso += (+sl.qty || 0) * (+sl.meso || 0) * (1 - rate(fee, sl));
      st.sells++;
    }
  });
  ledger.cashes.forEach((c) => {
    if (match(c.date)) {
      st.cashMeso += +c.meso || 0;
      st.cashWon += cashWonOf(c);
      st.cashes++;
    }
  });
  ledger.spends.forEach((sp) => {
    if (match(sp.date)) {
      st.extra += +sp.amount || 0;
      st.ach += +sp.amount || 0;
      st.spends++;
    }
  });
  st.profit = st.cashWon + st.giftWon - st.spend;
  st.ratio = st.meso > 0 ? st.cashMeso / st.meso : 0;
  return st;
}

// ===== 달력용 일별 요약 =====
export function dayInfo(ledger, mileageR) {
  const map = {};
  const add = (dt, a) => {
    if (!dt) return;
    if (!map[dt]) map[dt] = { n: 0, ach: 0 };
    map[dt].n++;
    map[dt].ach += a || 0;
  };
  ledger.buys.forEach((b) => {
    const q = +b.qty || 0,
      p = +b.price || 0,
      mf = nonCashShare(b, mileageR);
    add(b.date, q * p * (1 - mf));
  });
  ledger.spends.forEach((s) => add(s.date, +s.amount || 0));
  ledger.sells.forEach((x) => add(x.date, 0));
  ledger.cashes.forEach((x) => add(x.date, 0));
  return map;
}

// ===== 예상 & 추천: 목표 등급 유지 스케줄 =====
export function computeForecast(ledger, mileageR, tierIdx, timing, includeThis, optPer10k, tiers = TIERS, ruleHistory, today = nowD()) {
  let state = currentMvp(ledger, mileageR, ruleHistory, today);
  const drop = nextGradeDrop(state, tiers, ruleHistory, today);
  const C = state.sum, balance = state.balance;
  const target = tiers[tierIdx] || tiers[tiers.length - 1];
  const T = target.amt;
  const firstChange = ruleHistory?.find(rule => rule.effectiveFrom > fmtD(today));
  const cur = weekStartThu(today);
  const startOff = includeThis ? 0 : 1;
  const rows = Array.from({ length: WINDOW_WEEKS }, (_, index) => {
    const i = startOff + index;
    const ws = addDays(cur, i * 7), we = addDays(ws, 6);
    let allowed = timing === "weekly" || (timing === "biweekly" && index % 2 === 0);
    if (timing === "month1" || timing === "monthLast") {
      for (let day = ws; fmtD(day) <= fmtD(we); day = addDays(day, 1)) {
        if (fmtD(day) < fmtD(today)) continue;
        if ((timing === "month1" ? day : addDays(day, 1)).getDate() === 1) allowed = true;
      }
    }
    // 하락일과 동일하게 다음 목요일부터 발효되는 등급표를 적용한다.
    const active = firstChange && firstChange.effectiveFrom <= fmtD(ws) ? rulesAt(ruleHistory, fmtD(ws)).tiers : tiers;
    const required = active.find(t => t.name === target.name)?.amt ?? T;
    return { i, ws, we, allowed, active, required };
  });

  let total = 0;
  for (const [index, row] of rows.entries()) {
    if (row.i > 0) state = startWeek(state, row.ws, ruleHistory);
    let charge = 0;
    if (row.allowed) {
      // 다음 결제 기회 직전까지의 만료와 이월 사용을 내다본다.
      // 13주 예측 안에서는 지금 보탠 금액이 만료되지 않는다.
      let preview = state;
      let deficit = row.required - sumWeeks(preview);
      for (let j = index + 1; j < rows.length && !rows[j].allowed; j++) {
        preview = startWeek(preview, rows[j].ws, ruleHistory);
        deficit = Math.max(deficit, rows[j].required - sumWeeks(preview));
      }
      charge = Math.max(0, Math.ceil(deficit));
      creditPurchase(state, charge);
      total += charge;
    }
    row.charge = charge;
    row.sum = sumWeeks(state);
    row.balance = state.balance;
    row.grade = estGrade(row.sum, row.active);
  }
  const reached = rows.find((row) => row.sum >= row.required)?.i ?? null;
  return { C, T, balance, drop, immediate: Math.max(0, T - C), total, cost: total / 10000 * optPer10k, rows, reached, startOff };
}

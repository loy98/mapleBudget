import { expect, it } from "vitest";
import { allocateCharge, computeCalc, computeFeePct, convertMarketQuote } from "./calc.js";
import { DEFAULT_SETTINGS, CHARGE_METHODS, resolveRuleHistory, rulesAt } from "./constants.js";
import { parseCalcState, emptyLedger } from "./storage.js";
import { weeklyMeso, weeklyItems, currentMvp, computeForecast, dayInfo, ledgerStats, itemSummary } from "./ledger.js";
import { dateOf } from "./util.js";

const CARD_ONLY = [CHARGE_METHODS.find(c => c.benefit === "points")];

it("기존 카드 설정을 적립으로 승계하고 실결제액 및 거래 기록용 할인율은 그대로 둔다", () => {
  const old = { name: "넥슨 현대카드", rate: 10, limit: 0 };
  const { charges } = parseCalcState({ chargeVersion: 2, charge: [old] });
  expect(charges[0]).toMatchObject({ benefit: "points", limit: 200000 });
  expect(allocateCharge(800000, 1, [old])).toMatchObject({ realCash: 800000, disc: 0, points: 20000 });
  expect(allocateCharge(0, 1, [old]).disc).toBe(0);
  expect(allocateCharge(10555, 1, [old]).points).toBe(1056);
  expect(allocateCharge(800000, 1, [{ ...charges[0], cardId: "custom", limit: 0 }]).points).toBe(80000);
  expect(allocateCharge(800000, 1, [{ ...charges[0], cardId: "custom", rate: 0 }]).points).toBe(0);
});

it("상품권 할인 이후 카드가 대상액만 적립하고 나머지는 정가로 결제한다", () => {
  const rows = [{ name: "정가", rate: 0 }, ...CARD_ONLY, { name: "문화상품권", rate: 7, limit: 200000 }];
  expect(allocateCharge(350000, 1, rows)).toMatchObject({ realCash: 336000, discWon: 14000, points: 15000 });
  expect(allocateCharge(800000, 1, rows)).toMatchObject({ realCash: 786000, discWon: 14000, points: 20000 });
  const discounted = allocateCharge(100000, 1, [{ name: "넥슨카드 (할인몰)", rate: 5.6, limit: 0 }]);
  expect(discounted).toMatchObject({ realCash: 94400, points: 0, breakdown: [{ name: "넥슨캐시 (할인 구매)" }] });
});

it("기존 현금 가격을 승계하고 메소 시세가 바뀌어도 선물 비용이 같다", () => {
  const { settings } = parseCalcState({ giftRatio: 7200, marketRatio: 2650, mesoRate: 1800 });
  const c = computeCalc(settings, CARD_ONLY, []);
  expect(c.gift).toBeCloseTo(2800);
  expect(c.market).toBeCloseTo(10000 - 18000000 / 2650);
  expect(c.optTotal).toBeCloseTo(420000);
  expect(c.creditTotal).toBe(0);
  expect(parseCalcState(settings).settings).toEqual(settings);
  const old = parseCalcState({ giftRatio: 8100, marketRatio: 7500, mesoRate: 3000 });
  expect(computeCalc(old.settings, CARD_ONLY, []).gift).toBeCloseTo(1900);
  const previous = parseCalcState({ giftMode: "meso", giftRatio: 30000, giftCashQuote: 8100 });
  expect(previous.settings).not.toHaveProperty("giftMode");
  expect(previous.settings).not.toHaveProperty("giftRatio");
  for (const mesoRate of [0, 1800, 3000]) {
    const calc = computeCalc({ ...previous.settings, mesoRate }, CARD_ONLY, []);
    expect(calc.gift).toBeCloseTo(1900);
    expect(calc.giftRecovery).toBe(8100);
  }
});

it("선물은 적립 제외, 메포 상품권 직접 구매와 경매장 구매는 5% 무제한", () => {
  const s = { ...DEFAULT_SETTINGS, tierAmt: 2500000, giftCashQuote: 8000, mesoRate: 1800 };
  expect(computeCalc(s, CARD_ONLY, []).gift).toBe(2000);
  const market = computeCalc({ ...s, marketRatio: convertMarketQuote(2000) }, CARD_ONLY, []);
  expect(market.market).toBeCloseTo(1000);
  expect(market.creditTotal).toBe(125000);
  const c = computeCalc(s, CARD_ONLY, [{ name: "쿠폰", sell: 3, cash: 5500, mil: true }]);
  expect(c.sumAch).toBe(5500);
  expect(c.creditTotal).toBe(125000);
  expect(c.sumCost).toBeCloseTo(5500 - 5130);
  expect(computeFeePct("1", "0")).toBe(5);
  expect(computeFeePct("2", "0")).toBe(3);
  expect(computeFeePct("1", "1")).toBe(3);
});

it("이월액은 13주 뒤 부족분에 쓰이고 사용 주부터 다시 13주간 유효하다", () => {
  const ledger = { ...emptyLedger(), spends: [{ amount: 3000000, date: "2026-09-17" }] };
  const state = date => currentMvp(ledger, 0, undefined, dateOf(date));
  expect(state("2026-12-16")).toMatchObject({ sum: 2500000, balance: 500000 });
  expect(state("2026-12-17")).toMatchObject({ sum: 500000, balance: 0 });
  expect(state("2027-03-18").sum).toBe(0);
  const fc = computeForecast(ledger, 0, 5, "weekly", false, 1000, undefined, undefined, dateOf("2026-12-16"));
  expect(fc.rows[0].charge).toBe(2000000);
  ledger.spends[0].amount = 15000000;
  expect(state("2026-12-16").balance).toBe(10000000);
});

it("크레딧 전액 결제는 재고와 사용액에만 포함하고 종료 전 혼합결제는 거래일 기준으로 계산한다", () => {
  const h = resolveRuleHistory(null);
  const env = { fee: 0, effD: 0, mileageR: b => rulesAt(h, b.date).mileageRate / 100,
    creditRate: b => rulesAt(h, b.date).creditAccrual };
  const buy = { date: "2026-11-19", price: 10000, qty: 1, item: "쿠폰" };
  const ledger = { ...emptyLedger(), buys: [{ ...buy, credit: true }, { ...buy, gift: true, giftWon: 7200 },
    { ...buy, mil: true }, { ...buy, date: "2026-11-18", mil: true }] };
  expect(ledgerStats(ledger, () => true, env)).toMatchObject({
    ach: 27000, spend: 27000, profit: -19800, mil: 3000, creditUsed: 10000, creditEarned: 850
  });
  expect(dayInfo(ledger, env.mileageR)[buy.date].ach).toBe(20000);
  expect(itemSummary(ledger, () => true, env, 1800)[0]).toMatchObject({ stock: 3, spend: 27000, profit: -19800 });
  expect(currentMvp(ledger, env.mileageR, h, dateOf(buy.date)).sum).toBe(27000);
});

it("한도 없는 구 할인 행과 이번 주 미래 거래를 처리한다", () => {
  expect(allocateCharge(10000, 1, [{ rate: 10 }]).realCash).toBe(9000);
  const ledger = { ...emptyLedger(), sells: [{ date: "2026-12-16", qty: 1, meso: 1 }] };
  const start = dateOf("2026-12-10");
  expect(weeklyMeso(ledger, start, 0, "2026-12-13").sold).toBe(0);
  expect(weeklyItems(ledger, start, 0, "2026-12-13")).toEqual([]);
});

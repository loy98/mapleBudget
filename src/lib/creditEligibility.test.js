import { expect, it } from "vitest";
import { creditEligible } from "./creditEligibility.js";
import { ledgerStats } from "./ledger.js";
import { DEFAULT_RULES, DEFAULT_SETTINGS, resolveRuleHistory, rulesAt } from "./constants.js";
import { computeCalc } from "./calc.js";
import { emptyLedger } from "./storage.js";

const date = "2026-12-13";
const base = { date, item: "파워 엘릭서 패키지", price: 10000, qty: 1 };
const history = resolveRuleHistory(null);
function stats(buys, spends = []) {
  return ledgerStats({ ...emptyLedger(), buys, spends }, () => true, {
    fee: 0, effD: 0.07, mileageR: b => rulesAt(history, b.date).mileageRate / 100,
    creditRate: b => rulesAt(history, b.date).creditAccrual,
  });
}

it("메포 지급 상품을 1만 캐시로 사면 500 적립, 선물하면 실적만 반영한다", () => {
  expect(stats([base])).toMatchObject({ ach: 10000, creditEarned: 500, spend: 9300 });
  expect(stats([{ ...base, gift: true }])).toMatchObject({ ach: 10000, creditEarned: 0 });
  const settings = { ...DEFAULT_SETTINGS, tierAmt: 10000, mesoRate: 1800, marketRatio: 40000 };
  const gift = computeCalc({ ...settings, giftCashQuote: 8500 }, [], [], DEFAULT_RULES);
  const direct = computeCalc({ ...settings, giftCashQuote: 0 }, [], [], DEFAULT_RULES);
  expect(gift).toMatchObject({ giftBest: true, creditTotal: 0 });
  expect(direct).toMatchObject({ giftBest: false, creditTotal: 500 });
});

it("10캐시 조건은 단가에 적용하며 크레딧샵 결제와 기타 실적은 적립에서 뺀다", () => {
  expect(creditEligible({ price: 10 })).toBe(true);
  expect(creditEligible({ price: 9 })).toBe(false);
  expect(stats([{ ...base, price: 9, qty: 100 }, { ...base, credit: true }]))
    .toMatchObject({ creditEarned: 0, creditUsed: 10000, ach: 900 });
  expect(stats([{ ...base, price: 10, qty: 100 }])).toMatchObject({ creditEarned: 50 });
  expect(stats([], [{ date, amount: 10000 }])).toMatchObject({ ach: 10000, creditEarned: 0 });
  const low = computeCalc({ ...DEFAULT_SETTINGS, tierAmt: 900 }, [], [{ name: "저가", sell: 1, cash: 9 }]);
  expect(low).toMatchObject({ useItem: true, creditTotal: 0 });
});

it("전환 전에는 적립하지 않고 병행 기간에는 넥슨캐시 결제분만 적립한다", () => {
  const mixed = d => stats([{ ...base, date: d, mil: true }]);
  expect(mixed("2026-09-16").creditEarned).toBe(0);
  expect(mixed("2026-09-17").creditEarned).toBe(350);
  expect(mixed("2026-11-18").creditEarned).toBe(350);
  expect(mixed("2026-11-19").creditEarned).toBe(500);
  expect(creditEligible({ ...base, date: "2026-09-16" })).toBe(false);
});

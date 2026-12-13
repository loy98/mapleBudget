import { itemSummary } from "./ledger.js";
import { composeItems } from "./items.js";
import { it, expect } from "vitest";
import { CREDIT_ITEMS, creditItem, cashPrice, creditRows, bestBasket } from "./creditShop.js";
import { computeCalc } from "./calc.js";
import { parseCalcState, serializeCalcState } from "./storage.js";

const scissors = "플래티넘 카르마의 가위";
const prices = { [scissors]: 3, "루나 크리스탈": 1.95 };
it("상시 상품은 중복 없이 100 크레딧 단위이며 기존 단품 이름과 연결한다", () => {
  expect(new Set(CREDIT_ITEMS.map(i => i.name)).size).toBe(15);
  expect(CREDIT_ITEMS.every(i => i.price > 0 && !(i.price % 100))).toBe(true);
  expect(creditItem("원더베리").price).toBe(5400);
  expect(creditItem("로얄 스타일 쿠폰 10개")).toBeUndefined();
});
it("80만 직접 구매와 선물의 적립을 구분하고 판매할 조합은 잔액 안에서 고른다", () => {
  const {settings} = parseCalcState(null);
  const base = { ...settings, tierAmt: 800000 };
  expect(computeCalc(base, [], []).creditTotal).toBe(0);
  const balance = computeCalc({...base, giftCashQuote: 0}, [], []).creditTotal;
  expect(balance).toBe(40000);
  const rows = creditRows(balance, 5, prices, []);
  expect(rows[0]).toMatchObject({ qty: 6, total: 1710000000 });
  expect(bestBasket(balance, rows)).toEqual({ counts: [[scissors, 6], ["루나 크리스탈", 1]], gross: 1995000000, net: 1895250000, left: 700 });
});
it("연동 가격과 우대 수수료, 가격 제외, 잔액 부족을 처리한다", () => {
  const items = [{name: "원더베리", sell: 2}];
  const rows = creditRows(5400, 3, {}, items);
  expect(bestBasket(5400, rows)).toMatchObject({ net: 194000000, left: 0 });
  expect(bestBasket(5400, creditRows(5400, 3, {"위습의 원더베리": ""}, items))).toBeNull();
  expect(bestBasket(1899, creditRows(1899, 3, prices, items))).toBeNull();
});
it("저장 후 보유량과 판매가를 유지하고 과도한 입력에 배열을 할당하지 않는다", () => {
  const data = parseCalcState(serializeCalcState({creditBalance: 750, creditQuotes: prices}, [], []));
  expect(data.settings).toMatchObject({creditBalance: 750, creditQuotes: prices});
  expect(bestBasket(10000001 + 100, creditRows(10000101, 3, prices, []))).toEqual({tooLarge:true});
});
it("단순 단가순과 달리 잔여 크레딧까지 고려해 최대로 판매한다", () => {
  for (let n = 1900; n < 50000; n += 311) {
    const rows = creditRows(n, 5, prices, []);
    let max = 0;
    for (let i = 0; i <= Math.floor(n / 5900); i++) {
      max = Math.max(max, i * 285000000 + Math.floor((n - i * 5900) / 3900) * 185250000);
    }
    expect(bestBasket(n, rows)?.net ?? 0).toBe(max);
  }
});

it("기본 상품을 결제 방식 간 전환하고 구 이름으로 판매해도 같은 재고다", () => {
  const {items} = composeItems([], []);
  expect(cashPrice(items, "위습의 원더베리")).toBe(5400);
  expect(cashPrice(items, scissors)).toBe(5900);
  const buys = [{item: "위습의 원더베리", qty: 2, credit:true, price:5400, date:"2026-12-13"}];
  const sells = [{item: "원더베리", qty: 1, meso: 2}];
  expect(itemSummary({buys, sells}, () => true, {fee:0.05, effD:0, mileageR:0}, 1800))
    .toMatchObject([{name:"원더베리", stock:1, spend:0}]);
});

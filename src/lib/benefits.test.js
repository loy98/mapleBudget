import { expect, it } from "vitest";
import { DEFAULT_CHARGES, DEFAULT_SETTINGS } from "./constants.js";
import { allocateCharge, computeCalc } from "./calc.js";
import { buildInstallments } from "./installments.js";
import { pooledCost } from "./creditShop.js";
import { dateOf } from "./util.js";
import { parseCalcState, serializeCalcState } from "./storage.js";

const base = { ...DEFAULT_SETTINGS, tierAmt: 800000, marketRatio: 40000, mesoRate: 1800, giftCashQuote: 7500 };
const quote = { "플래티넘 카르마의 가위": 3 };
const card = DEFAULT_CHARGES.find(row => row.benefit === "points");

it("4종 기본 사용, 예전 기본 설정만 승계하며 선택 저장본을 유지한다", () => {
  expect(parseCalcState(null).charges.map(r => r.name)).toEqual(["문화상품권", "도서문화상품권", "넥슨캐시 (할인 구매)", "넥슨 현대카드"]);
  expect(parseCalcState({charge:[{ name:"넥슨 현대카드", rate:10, limit:0 }]}).charges.length).toBe(4);
  expect(parseCalcState(serializeCalcState(base, [card], [])).charges.length).toBe(1);
  expect(parseCalcState({charge:[{ name:"할인", rate:6 }]}).charges.length).toBe(1);
  expect(allocateCharge(800000, 1, DEFAULT_CHARGES)).toMatchObject({discWon:50400, points:0});
  expect(allocateCharge(800000, 1, DEFAULT_CHARGES.map(r => r === card ? {...card, priority:true} : r))).toMatchObject({discWon:0, points:20000});
});

it("메포 선물 0, 직접 구매의 판매 회수로 추천이 바뀌며 기존 잔액·모의 구매액은 영향이 없다", () => {
  const quoteOnly = {...base, creditQuotes:quote, creditBalance:100000, creditCash:500000};
  const off = computeCalc({...quoteOnly, includeCredit:false}, [], []);
  expect(off).toMatchObject({giftBest:true, creditTotal:0, creditRecovery:0, optTotal:200000});
  const on = computeCalc(quoteOnly, [], []);
  expect(on.giftBest).toBe(false);
  expect(on.creditTotal).toBe(40000);
  expect(on.netCreditMeso).toBe(1710000000);
  expect(on.creditRecovery).toBeCloseTo(30780);
  expect(on.beforeCredit).toBeCloseTo(224000);
  expect(on.optTotal).toBeCloseTo(193220);
  expect(on.optPer10k).toBeCloseTo(193220/80);
  expect(computeCalc({...quoteOnly, giftCashQuote:8500}, [], [])).toMatchObject({giftBest:true,creditTotal:0, creditRecovery:0});
});

it("아이템 판매 시 경매장 수수료와 크레딧 회수를 각 한 번씩 적용한다", () => {
  const items = [{ name:"플래티넘 카르마의 가위", cash:5900, sell:3 }];
  const calc = computeCalc(base, [], items);
  expect(calc.useItem).toBe(true);
  expect(calc.itemRows[0].perCost).toBeCloseTo(calc.optPer10k);
  expect(calc.optTotal).toBeCloseTo((5900-3*1800*.95)*800000/5900-30780);
});

it("회차별로 상품값에 모자라도 전체 합계에서는 모아서 한 번 판매한다", () => {
  const s = {...base, giftCashQuote:0, months:"2", creditQuotes:quote};
  const rows = buildInstallments(s, [], [], undefined, 120000, dateOf("2026-12-13"));
  expect(rows.every(r => r.calc.creditRecovery === 0)).toBe(true);
  const pool = pooledCost(rows, s, []);
  expect(pool.earned).toBe(6000);
  expect(pool.cost).toBeCloseTo(120000*.28 - 5130);
});

it("메이플카드 당월 실적은 전월과 독립이고 같은 달 한도와 익월 크레딧을 공유한다", () => {
  const plus = {...card, cardId:"maple-plus-50", eligible:false};
  expect(allocateCharge(50000, 1, [plus])).toMatchObject({points:0,cardCreditTotal:0});
  expect(allocateCharge(50000, 1, [{...plus, creditEligible:true}])).toMatchObject({points:0,cardCreditTotal:5000});
  const rows = buildInstallments({...base, months:"4"}, [{...plus,eligible:true}], [], undefined, 3900000, dateOf("2026-12-11"));
  expect(rows.slice(0,4).map(r => r.calc.alloc.cardCreditTotal)).toEqual([0,5000,15000,0]);
  expect(rows.slice(0,4).map(r => r.calc.alloc.points)).toEqual([20171,3600,3600,20171]);
});

it("단독으로는 선물이 싸도 두 회차 적립분을 합쳐 더 싸면 직접 구매 조합을 추천한다", () => {
  const settings = {...base, months:"1", giftCashQuote:7200, marketRatio:7000 / 10000 / .000018, creditQuotes:{"메이플 로얄 스타일":2}};
  const rows = buildInstallments(settings, [], [], undefined, 60000, dateOf("2026-12-13"));
  expect(rows.map(r => r.calc.giftBest)).toEqual([true, true]);
  const pool = pooledCost(rows, settings, []);
  expect(pool.methods).toEqual(["메소마켓", "메소마켓"]);
  expect(pool.earned).toBe(3000);
  expect(pool.cost).toBeCloseTo(14580);
});

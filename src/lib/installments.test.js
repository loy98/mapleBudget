import { describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "./constants.js";
import { dateOf, fmtD } from "./util.js";
import { remainingMvpAt } from "./ledger.js";
import { buildInstallments } from "./installments.js";

const plan = (months, start, remain = 100, splitAmounts, charges = []) =>
  buildInstallments({ ...DEFAULT_SETTINGS, months, splitAmounts }, charges, [], undefined, remain, dateOf(start));

describe("분할 결제 일정", () => {
  it("한국 시간 자정을 기준으로 첫 회차를 잡는다", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-31T15:01:00Z"));
      const [first] = buildInstallments(DEFAULT_SETTINGS, [], [], undefined, 30000);
      expect(fmtD(first.date)).toBe("2027-01-01");
      expect(first.calc.remain).toBe(30000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("월말과 윤년을 보정하고 나머지를 마지막 회차로 보낸다", () => {
    const rows = plan("2", "2028-01-31", 10001);
    expect(rows.map((r) => fmtD(r.date))).toEqual(["2028-01-31", "2028-02-29", "2028-03-31"]);
    expect(rows.map((r) => r.amount)).toEqual([3333, 3333, 3335]);
    expect(plan("1", "2026-12-30").map((r) => fmtD(r.date))).toEqual(["2026-12-30", "2027-01-30"]);
  });

  it.each([["3", 7, "2026-12-24"], ["4", 13, "2026-12-17"]])("설정 %s의 일 간격을 유지한다", (mode, count, second) => {
    const rows = plan(mode, "2026-12-10", 1500000);
    expect(rows).toHaveLength(count);
    expect(fmtD(rows[1].date)).toBe(second);
    expect(fmtD(rows.at(-1).date)).toBe("2027-03-04");
    expect(rows.reduce((sum, r) => sum + r.amount, 0)).toBe(1500000);
    for (const { amount, calc } of rows) {
      expect(calc).toMatchObject({ months: 1, installments: 1, remain: amount, monthlyAch: amount });
    }
  });

  it("직접 입력한 숫자와 빈칸을 유지하고 미지정 회차만 균등액을 적용한다", () => {
    const rows = plan("3", "2026-12-10", 702, ["123", 456, "", 0, null, -1]);
    expect(rows.map((r) => r.amount)).toEqual([123, 456, 0, 0, 100, 0, 102]);
    expect(rows.map((r) => r.calc.remain)).toEqual(rows.map((r) => r.amount));
  });

  it("이름이 같은 수단의 한도를 각각 추적하고 1일에 갱신한다", () => {
    const charges = Object.freeze([
      Object.freeze({ name: "카드", rate: 5, limit: 80000 }),
      Object.freeze({ name: "카드", rate: 10, limit: "120000" }),
      Object.freeze({ name: "상시", rate: 2, limit: 0 }),
    ]);
    const rows = plan("4", "2026-12-11", 1300000, null, charges);
    expect(rows.slice(0, 4).map((r) => r.calc.alloc.discWon)).toEqual([10000, 6000, 2000, 10000]);
    expect(rows[1].calc.alloc.breakdown).toEqual([
      { name: "카드", use: 20000, rate: 10 },
      { name: "카드", use: 80000, rate: 5 },
    ]);
    expect(fmtD(rows[3].date)).toBe("2027-01-01");
  });

  it("넥슨카드는 월초에만 적립 한도를 되살리고 실결제액은 유지한다", () => {
    const legacy = [{ name: "넥슨 현대카드", rate: 10, limit: 0 }];
    const rows = plan("4", "2026-12-11", 1300000, null, legacy);
    expect(rows.slice(0, 4).map(r => r.calc.alloc.points)).toEqual([10000, 10000, 0, 10000]);
    expect(rows.every(r => r.calc.alloc.realCash === 100000 && r.calc.effD === 0)).toBe(true);
    const monthly = plan("2", "2026-12-11", 2500000, [800000, 800000, 800000], legacy);
    expect(monthly.map(r => r.calc.alloc.points)).toEqual([20000, 20000, 20000]);
  });

  it("회차별 반올림으로 적립한 포인트도 월 한도에서 차감한다", () => {
    const card = [{ name: "넥슨 현대카드", rate: 10, limit: 0 }];
    const rows = plan("4", "2026-12-11", 200010, [199985, 5, 10, 10, ...Array(9).fill(0)], card);
    expect(rows.slice(0, 4).map(r => r.calc.alloc.points)).toEqual([19999, 1, 0, 1]);
  });

  it("유한 한도를 다 쓰면 다음 결제는 전액 정가이고 원본은 유지된다", () => {
    const settings = Object.freeze({ ...DEFAULT_SETTINGS, months: "4", splitAmounts: Object.freeze([100, 100]) });
    const today = dateOf("2027-02-01");
    const rows = buildInstallments(settings, [{ name: "카드", rate: 10, limit: 100 }], [], undefined, 1300, today);
    expect(rows[1].calc.alloc).toMatchObject({ realCash: 100, leftover: 100, breakdown: [] });
    expect(fmtD(today)).toBe("2027-02-01");
  });
});

it("마지막 충전일까지 목요일에 만료되는 실적과 이월 잔액을 반영한다", () => {
  const today = dateOf("2026-12-16");
  const state = { weeks: [500000, 200000, ...Array(11).fill(0)], balance: 100000, sum: 700000 };
  expect(remainingMvpAt(state, today, undefined, today)).toBe(700000);
  expect(remainingMvpAt(state, dateOf("2026-12-17"), undefined, today)).toBe(300000);
  expect(remainingMvpAt(state, dateOf("2027-02-16"), undefined, today)).toBe(100000);
  expect(state.weeks[0]).toBe(500000);
});

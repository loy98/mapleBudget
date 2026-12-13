import { describe, it, expect } from "vitest";
import { TIERS, resolveRuleHistory } from "./constants.js";
import { currentMvp, nextGradeDrop, computeForecast } from "./ledger.js";
import { dateOf, addDays, weekStartThu } from "./util.js";

const today = dateOf("2026-12-16"); // 수요일, 다음 날 9월 17일 실적 만료
const ledger = (...spends) => ({ buys: [], spends: spends.map(([date, amount]) => ({ date, amount })) });
const state = (rows) => currentMvp(rows, 0, undefined, today);
const drop = (rows) => nextGradeDrop(state(rows), undefined, undefined, today);

describe("추가 결제 없이 처음 등급이 내려가는 날", () => {
  it("무등급이면 하락일이 없다", () => {
    expect(drop(ledger())).toBeNull();
    expect(drop(ledger(["2026-12-16", 149999]))).toBeNull();
  });

  it("이번 주 수요일까지의 실적을 유지하고 다음 목요일의 부족액을 구한다", () => {
    expect(drop(ledger(["2026-09-17", 1], ["2026-12-16", 299999]))).toEqual({
      date: new Date(2026, 11, 17), from: "실버", to: "브론즈", sum: 299999, needed: 1,
    });
  });

  it("첫 만료 뒤에도 기준액과 같으면 등급이 떨어질 때까지 기다린다", () => {
    const rows = ledger(["2026-09-17", 10000], ["2026-09-24", 600000]);
    expect(drop(rows)).toEqual({
      date: new Date(2026, 11, 24), from: "골드", to: "무등급", sum: 0, needed: 600000,
    });
  });

  it("블랙 이월액으로 만료분을 일부 보충하면 보충 후의 실적으로 판정한다", () => {
    expect(drop(ledger(["2026-09-17", 3000000]))).toEqual({
      date: new Date(2026, 11, 17), from: "블랙", to: "실버", sum: 500000, needed: 2000000,
    });
  });

  it("최대 이월액은 13주씩 네 번 연장하며 원본 상태는 보존한다", () => {
    const start = dateOf("2026-09-17");
    const mvp = currentMvp(ledger(["2026-09-17", 15000000]), 0, undefined, start);
    Object.freeze(mvp.weeks);
    Object.freeze(mvp);
    expect(nextGradeDrop(mvp, undefined, undefined, start)).toEqual({
      date: addDays(weekStartThu(start), 65 * 7), from: "블랙", to: "무등급", sum: 0, needed: 2500000,
    });
  });

  it("목표 등급을 위해 이번 주에 추가할 결제는 하락 예상일에 포함하지 않는다", () => {
    const rows = ledger(["2026-09-17", 200000]);
    const forecast = computeForecast(rows, 0, 5, "weekly", true, 1000, undefined, undefined, today);
    expect(forecast.rows[0].grade).toBe("블랙");
    expect(forecast.drop).toEqual(drop(rows));
    expect(forecast.drop.from).toBe("브론즈");
  });
});

it("갱신일에 발효되는 등급 기준 인상을 반영한다", () => {
  const history = resolveRuleHistory([{
    effectiveFrom: "2026-12-17",
    tiers: TIERS.map(t => t.name === "레드" ? { ...t, amt: 1600000 } : t),
  }], "2026-12-16");
  const mvp = state(ledger(["2026-12-16", 1500000]));
  expect(nextGradeDrop(mvp, TIERS, history, today)).toMatchObject({
    date: new Date(2026, 11, 17), from: "레드", to: "다이아", needed: 100000,
  });
  const paid = ledger(["2026-12-16", 1500000]);
  const weekly = computeForecast(paid, 0, 4, "weekly", true, 1000, TIERS, history, today);
  expect(weekly.rows[0].charge).toBe(0);
  expect(weekly.rows[1]).toMatchObject({ charge: 100000, required: 1600000, grade: "레드" });
  const biweekly = computeForecast(paid, 0, 4, "biweekly", true, 1000, TIERS, history, today);
  expect(biweekly.rows[0].charge).toBe(100000);
  expect(biweekly.rows[1]).toMatchObject({ charge: 0, sum: 1600000, grade: "레드" });
  const monthly = computeForecast(paid, 0, 4, "month1", false, 1000, TIERS, history, today);
  expect(monthly.rows[0]).toMatchObject({ charge: 0, sum: 1500000, grade: "다이아" });
  expect(monthly.reached).toBe(3);
});

import { describe, expect, it } from "vitest";
import { resolveRules, TIERS } from "./constants.js";
import { parseCalcState, serializeCalcState } from "./storage.js";

const legacyConfig = {
  feeMvp: 3, feeBase: 5, mileageRate: 30, mileageAccrual: 0.05,
  tiers: TIERS.map(t => t.name === "블랙" ? { ...t, amt: 3000000 } : t),
};

describe.each([null, legacyConfig])("공식 규칙 이력 %j", cfg => {
  it.each([
    ["2026-09-16", 3000000, 30, 0.05, 0],
    ["2026-09-17", 2500000, 30, 0, 0.05],
    ["2026-11-18", 2500000, 30, 0, 0.05],
    ["2026-11-19", 2500000, 0, 0, 0.05],
  ])("%s 기준으로 조회한다", (day, black, mileageRate, mileageAccrual, creditAccrual) => {
    const rules = resolveRules(cfg, day);
    expect(rules.tiers.at(-1).amt).toBe(black);
    expect(rules).toMatchObject({ mileageRate, mileageAccrual, creditAccrual });
  });
});

it("블랙의 옛 자동 목표를 한 번만 교체하고 이후 직접 입력한 목표를 보존한다", () => {
  const { settings, charges, items } = parseCalcState({ tierSel: "5", tierAmt: "3000000" });
  expect(settings.tierAmt).toBe(2500000);
  expect(parseCalcState({ tierSel: "5", tierAmt: 3100000 }).settings.tierAmt).toBe(3100000);
  const edited = serializeCalcState({ ...settings, tierAmt: 3000000 }, charges, items);
  expect(parseCalcState(edited).settings.tierAmt).toBe(3000000);
});

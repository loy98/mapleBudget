// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import CalcTab from "./CalcTab.jsx";
import { computeCalc } from "../lib/calc.js";
import { DEFAULT_SETTINGS, DEFAULT_RULES } from "../lib/constants.js";
import { buildInstallments } from "../lib/installments.js";
import { dateOf } from "../lib/util.js";

function Calculator() {
  const [settings, update] = useState({
    ...DEFAULT_SETTINGS, tierSel: "5", tierAmt: 2500000, giftCashQuote: 7200, creditBalance: 4750,
  });
  const [charges, setCharges] = useState([{ _k: "card", name: "카드", rate: 10, limit: 200000 }]);
  const [items, setItems] = useState([]);
  const calc = computeCalc(settings, charges, items, DEFAULT_RULES);
  const splitPlan = calc.installments === 1 ? null : {
    needed: calc.remain, retained: calc.cur,
    rows: buildInstallments(settings, charges, items, DEFAULT_RULES, calc.remain, dateOf("2026-12-13")),
  };
  return <CalcTab settings={settings} setSettings={patch => update(prev => ({ ...prev, ...patch }))}
    charges={charges} setCharges={setCharges} items={items} setItems={setItems}
    myItems={[]} calc={calc} splitPlan={splitPlan} />;
}

it("블랙 목표를 3개월로 나누고 일괄 적용·개별 수정·균등 분할에 따라 비용과 부족액을 갱신한다", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  const find = selector => node.querySelector(selector);
  const click = text => act(() => {
    [...node.querySelectorAll('button, [role="option"]')].find(el => el.textContent.includes(text)).click();
  });
  const amounts = () => [...node.querySelectorAll(".split-row input")].map(field => +field.value);
  const enter = (cycle, value) => {
    const field = find('input[aria-label="' + cycle + '회 충전액"]');
    act(() => field.focus());
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => field.blur());
  };
  try {
    act(() => root.render(<Calculator />));
    expect(find(".budget-answer").textContent).toContain("블랙");
    expect(find(".split-inputs")).toBeNull();
    act(() => find('button[aria-label="충전 횟수"]').click());
    click("매달 (3회)");
    expect(amounts()).toEqual([833333, 833333, 833334]);

    enter(1, "800000");
    click("모든 회차에 적용");
    expect(amounts()).toEqual([800000, 800000, 800000]);
    // 매월 20만 캐시까지만 10% 할인. 선물로 받는 현금은 회당 80 × 7,200원.
    expect(find(".split-figures").textContent).toContain("20,000원");
    expect(find(".split-figures").textContent).toContain("780,000원");
    expect(find(".budget-answer").textContent).toContain("204,000");
    expect(find(".split-summary").textContent).toContain("612,000");
    expect(find(".split-summary").textContent).toContain("60,000원");
    expect(find(".split-summary p").textContent).toContain("100,000 캐시");

    act(() => node.querySelectorAll(".split-row button")[1].click());
    expect(find(".budget-answer h2").textContent).toContain("2회차");
    enter(2, "900000");
    expect(amounts()).toEqual([800000, 900000, 800000]);
    expect(find(".budget-answer").textContent).toContain("232,000");
    expect(find(".split-summary").textContent).toContain("640,000");
    expect(find(".split-inputs").textContent).toContain("목표 충족");
    expect(find(".split-summary p")).toBeNull();

    click("시세와 조건 초기화");
    expect(find('input[aria-label="현재 보유 크레딧"]').value).toBe("4750");
    expect(amounts()).toEqual([800000, 900000, 800000]);

    click("균등 분할");
    expect(amounts()).toEqual([833333, 833333, 833334]);
    expect(find(".split-inputs").textContent).toContain("목표 충족");
  } finally {
    act(() => root.unmount());
    node.remove();
    vi.unstubAllGlobals();
  }
});

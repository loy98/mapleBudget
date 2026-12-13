// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import ChargeMethods from "./ChargeMethods.jsx";
import { NEXON_CARDS } from "../lib/nexonCards.js";
import { DEFAULT_CHARGES } from "../lib/constants.js";
import { allocateCharge } from "../lib/calc.js";

it("충전 수단을 켜고 끄고 공식 카드 조건과 전액 결제 여부를 바꾼다", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  const root = createRoot(node);
  let rows;
  function Form() {
    const [charges, setCharges] = useState(DEFAULT_CHARGES);
    rows = charges;
    return <ChargeMethods charges={charges} setCharges={setCharges} total={800000}
      alloc={allocateCharge(800000, 1, charges)} />;
  }
  const card = () => rows.find(r => r.benefit === "points");
  const choose = id => act(() => {
    const select = node.querySelector('select[aria-label="넥슨카드 종류"]');
    select.value = id;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  try {
    act(() => root.render(<Form />));
    expect(node.querySelectorAll(".cm-head input:checked")).toHaveLength(4);
    const toggle = node.querySelector(".cm-head input");
    act(() => toggle.click());
    expect(rows[0].disabled).toBe(true);
    act(() => toggle.click());
    expect(rows[0].disabled).toBe(false);
    for (const c of NEXON_CARDS) {
      choose(c.id);
      expect(card()).toMatchObject({ cardId: c.id, rate: c.rate, limit: c.limit });
      expect(node.querySelector(".cm-terms a").getAttribute("href")).toBe(c.url);
    }
    choose("maple");
    act(() => node.querySelector('[aria-label="다른 결제 포함 당월 실적 충족"]').click());
    expect(card().creditEligible).toBe(true);
    choose("ed2-pack");
    expect(card().creditEligible).toBe(false);
    act(() => node.querySelector('.cm-check:last-of-type input').click());
    expect(card().priority).toBe(true);
    expect(node.querySelector(".cm-actual").textContent).toContain("800,000원");
    act(() => node.querySelector('[aria-label="카드 전월 실적 충족"]').click());
    expect(card().eligible).toBe(false);
    expect(node.querySelector(".cm-facts strong").textContent).toBe("0% 적립");
    choose("custom");
    expect(card().cardId).toBe("custom");
    expect(node.querySelector(".cm-terms")).toBeNull();
    expect(node.querySelector('[aria-label$=" 적립률"]')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

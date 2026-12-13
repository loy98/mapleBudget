// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import LogTab from "./LogTab.jsx";
import { emptyLedger } from "../lib/storage.js";

function Ledger() {
  const [ledger, setLedger] = useState(emptyLedger);
  return <LogTab ledger={ledger} setLedger={setLedger} myItems={[]} calc={{ f: 0, effD: 0, s: 0 }} />;
}

it("거래일과 자동 가격을 확인하고, 미완성 항목은 일괄 저장에서 잃지 않는다", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-09-17T12:00:00+09:00"));
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  const setLedger = vi.fn();
  const find = selector => node.querySelector(selector);
  const click = text => act(() => [...node.querySelectorAll("button")].find(b => b.textContent.includes(text)).click());
  const enter = (field, value) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    const items = [{ name: "원더베리", cash: 5400 }, { name: "루나 크리스탈", cash: 3900 }];
    act(() => root.render(<LogTab startEntry ledger={emptyLedger()} setLedger={setLedger}
      myItems={items} calc={{ f: 0, effD: 0, s: 0 }} />));
    click("구매·선물");
    const item = find(".icombo-inp");
    const price = node.querySelectorAll('.entry-buys input[inputmode="decimal"]')[1];
    enter(item, items[0].name);
    expect(price.value).toBe("5400");
    enter(item, items[1].name);
    expect(price.value).toBe("3900");
    enter(price, "4250");
    enter(item, items[0].name);
    expect(price.value).toBe("4250");

    act(() => {
      const select = find(".entry-payment select");
      select.value = "credit";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    act(() => find(".datep").click());
    act(() => document.querySelector('.dppop [aria-label="2026-09-16"]').click());
    expect(find(".datep").value).toBe("2026-09-17");
    expect(price.value).toBe("5400");
    click("기타 실적");
    enter(find(".entry-spends input:not([inputmode])"), "PC방 실적");
    click("거래 저장");
    expect(setLedger).not.toHaveBeenCalled();
    enter(find(".entry-spends input[inputmode]"), "1000");
    click("경매장 판매");
    enter(find(".entry-sells .icombo-inp"), "원더베리");
    click("거래 저장");
    expect(setLedger).not.toHaveBeenCalled();
    enter(node.querySelectorAll(".entry-sells input[inputmode]")[1], "3.5");
    click("메소 현금화");
    enter(find(".entry-cashes input"), "1");
    click("거래 저장");
    expect(setLedger).not.toHaveBeenCalled();
    enter(node.querySelectorAll(".entry-cashes input")[1], "1800");
    click("거래 저장");
    expect(setLedger).toHaveBeenCalledOnce();
    const saved = setLedger.mock.calls[0][0];
    expect(saved.buys[0]).toMatchObject({ date: "2026-09-17", price: 5400, credit: true });
    expect(saved.spends[0]).toMatchObject({ memo: "PC방 실적", amount: "1000" });
    expect(saved.cashes[0]).toMatchObject({ meso: "1", rate: "1800" });
    expect(saved.sells[0]).toMatchObject({ item: "원더베리", meso: "3.5" });
  } finally {
    act(() => root.unmount());
    node.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it("선물의 캐시와 받은 돈을 구분하고, 저장한 날짜를 다시 열 수 있다", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const node = document.createElement("div");
  document.body.appendChild(node);
  const root = createRoot(node);
  const click = (text) => act(() => [...node.querySelectorAll("button")].find(b => b.textContent.includes(text)).click());
  const enter = (field, value) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  try {
    act(() => root.render(<Ledger />));
    expect(node.querySelector(".calmodes").closest("details")).toBeNull();
    expect(node.querySelector(".spark").closest("details")).toBeNull();
    click("월간 달력");
    expect(node.querySelectorAll(".mcell")).toHaveLength(42);
    act(() => node.querySelector(".mcell.today").click());
    click("MVP 주간");
    expect(node.querySelectorAll(".cal tbody tr")).toHaveLength(13);
    expect(node.querySelector(".day.today.sel")).toBeTruthy();
    click("첫 거래 입력");
    click("구매·선물");
    const select = node.querySelector(".entry-payment select");
    act(() => {
      select.value = "gift";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    const [, price, received] = node.querySelectorAll('.entry-buys input[inputmode="decimal"]');
    enter(received, "8500");
    click("거래 저장");
    expect(node.querySelector(".entry-form")).toBeTruthy();
    enter(price, "10000");
    click("거래 저장");
    expect(node.querySelector(".calmodes").closest("details")).toBeNull();
    expect(node.querySelectorAll(".cal tbody tr")).toHaveLength(13);
    const weekTable = node.querySelector(".ledger-weekly table");
    expect([...weekTable.querySelectorAll("th")].slice(1, 8).map(th => th.textContent))
      .toEqual(["목", "금", "토", "일", "월", "화", "수"]);
    for (const row of weekTable.tBodies[0].rows) {
      expect(row.querySelectorAll(".day")).toHaveLength(7);
    }
    expect(weekTable.querySelector(".day.today.has")).toBeTruthy();
    expect(node.querySelector(".week-selection").textContent).toContain("10,000 캐시");
    expect(weekTable.querySelectorAll(".week-month")).toHaveLength(13);
    expect(weekTable.querySelector(".curwk .wktot").textContent).toContain("10,000");
    click("월간 달력");
    expect(node.querySelector(".mcell.today.sel .evt")).toBeTruthy();
    const trigger = node.querySelector(".weekly-trigger");
    const panel = node.querySelector(".weekly-panel");
    expect(panel.hidden).toBe(true);
    const hover = new MouseEvent("pointerover", { bubbles: true });
    Object.defineProperty(hover, "pointerType", { value: "mouse" });
    act(() => trigger.dispatchEvent(hover));
    expect(panel.hidden).toBe(false);
    expect(panel.querySelectorAll("tbody tr")).toHaveLength(13);
    act(() => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(panel.hidden).toBe(true);
    act(() => trigger.click());
    act(() => panel.querySelector(".curwk .linklike").click());
    expect(panel.hidden).toBe(true);
    expect(node.querySelector(".pbtn.on").textContent).toBe("특정 주차");
    act(() => node.querySelector(".ledger-recent button").click());
    const amounts = [...node.querySelectorAll(".ledger-numbers dd")].map(el => el.textContent);
    expect(amounts.slice(0, 3)).toEqual(["10,000 캐시", "10,000원", "8,500원"]);
    expect(amounts[3]).toContain("1,500");
    click("내역 닫기");
    expect(node.querySelector(".ledger-edit")).toBeNull();
    act(() => node.querySelector(".ledger-recent button").click());
    expect(node.querySelector(".ledger-edit select").value).toBe("gift");
  } finally {
    act(() => root.unmount());
    node.remove();
    vi.unstubAllGlobals();
  }
});

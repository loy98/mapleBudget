// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ForecastTab from "./ForecastTab.jsx";
import { emptyLedger } from "../lib/storage.js";

let node;
let root;
const calc = { optPer10k: 1800, optMethodName: "선물식" };
const render = (props = {}) => act(() => {
  root.render(<ForecastTab ledger={emptyLedger()} calc={calc} {...props} />);
});

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-13T12:00:00+09:00"));
  node = document.createElement("div");
  document.body.appendChild(node);
  root = createRoot(node);
});

afterEach(() => {
  act(() => root.unmount());
  node.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("빈 기록이면 거래 추가로 안내하고 목표 등급에 맞는 결제일만 먼저 보여 준다", () => {
  const onAddEntry = vi.fn();
  render({ onAddEntry, initialTier: "1" });
  expect(node.querySelector(".grade-drop")).toBeNull();
  expect(node.querySelector(".budget-answer").textContent).toContain("12/17 ~ 12/23");
  expect(node.querySelector(".budget-answer").textContent).toContain("54,000원");
  expect(node.querySelectorAll(".forecast-payments tbody tr")).toHaveLength(1);
  expect(node.querySelector(".forecast-full tbody").rows).toHaveLength(13);
  expect(node.querySelector("details[open]")).toBeNull();
  act(() => node.querySelector(".forecast-empty button").click());
  expect(onAddEntry).toHaveBeenCalledOnce();
  act(() => node.querySelector("input[type=checkbox]").click());
  expect(node.querySelector(".budget-answer").textContent).toContain("12/13 ~ 12/16");
  act(() => node.querySelector('[aria-label="결제 주기"]').click());
  act(() => node.querySelectorAll('[role="option"]')[2].click());
  expect(node.querySelector(".budget-answer").textContent).toContain("01/01");
  expect(node.querySelector(".forecast-gap").textContent).toContain("12/13 ~ 12/30");
});

it("이번 주에 목표를 채워 13주 내 추가 지출이 없으면 결제 표를 숨긴다", () => {
  const ledger = { ...emptyLedger(), spends: [{ date: "2026-12-12", amount: 1500000 }] };
  render({ ledger });
  act(() => node.querySelector("input[type=checkbox]").click());
  expect(node.querySelector(".forecast-payments")).toBeNull();
  expect(node.querySelector(".forecast-empty")).toBeNull();
  expect(node.querySelector(".budget-answer").textContent).toContain("추가 결제 없이");
});

it("추가 실적이 없을 때의 하락일은 선택한 목표와 결제 계획에 영향받지 않는다", () => {
  const ledger = { ...emptyLedger(), spends: [
    { date: "2026-09-17", amount: 128200 },
    { date: "2026-12-12", amount: 1402700 },
  ] };
  render({ ledger, initialTier: "1" });
  const notice = node.querySelector(".grade-drop");
  expect(notice.open).toBe(false);
  expect(notice.querySelector("time").dateTime).toBe("2026-12-17");
  expect(notice.textContent).toContain("레드 → 다이아");
  act(() => notice.querySelector("summary").click());
  expect(notice.textContent).toContain("12월 16일(수)까지 97,300캐시");
  act(() => node.querySelector("input[type=checkbox]").click());
  expect(notice.querySelector("time").dateTime).toBe("2026-12-17");
});

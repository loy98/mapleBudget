// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_RULES } from "./lib/constants.js";
import { __unlockAccountWrites, areAccountWritesLocked, loadCalcState, saveCalcState } from "./lib/storage.js";
import App from "./App.jsx";

let root, session, syncArgs, reader;
vi.mock("./lib/useCloudSync.js", () => ({
  useCloudSync(args) {
    syncArgs = args;
    return { session, rules: DEFAULT_RULES, catalog: [], chargeOptions: [] };
  },
}));
vi.mock("./lib/cloud.js", () => ({ cloudEnabled: false }));
vi.mock("./components/CalcTab.jsx", () => ({ default: () => null }));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("FileReader", class {
    readAsText() { reader = this; }
    abort = vi.fn();
  });
  vi.stubGlobal("location", { ...location, reload: vi.fn() });
  session = { user: { id: "a" } };
  const container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(<App />));
});

afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  __unlockAccountWrites();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function startImport() {
  const input = document.querySelector('input[type="file"]');
  Object.defineProperty(input, "files", { value: [new File([""], "backup.json")] });
  act(() => input.dispatchEvent(new Event("change", { bubbles: true })));
  reader.result = JSON.stringify({ app: "mvp-calculator", calc: { mesoRate: 9876 } });
}

it("복원 알림을 저장해도 새로고침이 끝나기 전에는 이전 상태를 쓰지 않는다", () => {
  startImport();
  act(() => reader.onload());
  expect(location.reload).toHaveBeenCalledOnce();
  expect(areAccountWritesLocked()).toBe(true);
  expect(syncArgs.suspended).toBe(true);
  saveCalcState({ mesoRate: 1234 }, [], []);
  expect(loadCalcState().settings.mesoRate).toBe(9876);
  expect(document.body.textContent).toContain("새로고침이 필요해요");
});

it("파일을 읽던 중 계정이 바뀌면 늦게 온 복원 결과를 무시한다", () => {
  startImport();
  session = { user: { id: "b" } };
  act(() => root.render(<App />));
  expect(reader.abort).toHaveBeenCalledOnce();
  act(() => reader.onload());
  expect(loadCalcState().settings.mesoRate).not.toBe(9876);
  expect(syncArgs.suspended).toBe(false);
});

it("거래 입력 화면은 같은 계정의 재렌더에서만 작성 중인 내용을 유지한다", () => {
  const click = (label) => act(() => [...document.querySelectorAll("button")]
    .find(b => b.textContent.includes(label)).click());
  click("거래 기록");
  click("첫 거래 입력");
  click("기타 실적");
  const draft = document.querySelector(".entry-spends input:not([inputmode])");
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(draft, "작성 중");
    draft.dispatchEvent(new Event("input", { bubbles: true }));
  });
  session = { user: { id: "a" } };
  act(() => root.render(<App />));
  expect(document.querySelector(".entry-spends input:not([inputmode])").value).toBe("작성 중");
  session = { user: { id: "b" } };
  act(() => root.render(<App />));
  expect(document.querySelector(".entry-spends")).toBeNull();
  expect(document.body.textContent).toContain("첫 거래 입력");
});

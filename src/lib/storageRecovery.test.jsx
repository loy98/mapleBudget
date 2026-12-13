// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { recordError, getRecentErrors } from "./errorLog.js";
import StorageAlert from "../components/StorageAlert.jsx";
import {
  KEY, ITEMS_KEY, LKEY, CALMODE_KEY, RESTORE_KEY, __resetStorageIssues,
  getStorageIssues, saveCalcState, saveLedger, saveMyItems, clearAccountData,
  importAll, exportAll, getRestorePending, validateBackup, parseCalcState, serializeCalcState,
} from "./storage.js";

let store, blocked, root;
beforeEach(() => {
  store = new Map();
  blocked = new Set();
  vi.stubGlobal("localStorage", {
    getItem: (k) => store.get(k) ?? null,
    setItem(k, v) {
      if (blocked.has(k)) throw new DOMException("공간 부족", "QuotaExceededError");
      store.set(k, String(v));
    },
    removeItem: (k) => store.delete(k),
  });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  if (root) await act(async () => root.unmount());
  root = null;
  __resetStorageIssues();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("저장 공간 부족", () => {
  it("저장에 실패한 키가 모두 저장돼야 경고를 걷는다", () => {
    blocked.add(LKEY).add(ITEMS_KEY);
    expect(saveLedger({ buys: [] })).toBe(false);
    expect(saveMyItems([])).toBe(false);
    expect(saveCalcState({}, [], [])).toBe(true);
    expect(getStorageIssues().quotaKeys).toEqual([LKEY, ITEMS_KEY]);
    blocked.clear();
    expect(saveMyItems([])).toBe(true);
    expect(getStorageIssues()).toMatchObject({ quotaHit: true, quotaKeys: [LKEY] });
    expect(saveLedger({ buys: [] })).toBe(true);
    expect(getStorageIssues().quotaHit).toBe(false);
  });

  it("계정 데이터를 비우면 미저장 경고도 초기화한다", () => {
    blocked.add(LKEY);
    saveLedger({ buys: [] });
    clearAccountData();
    expect(getStorageIssues()).toMatchObject({ quotaHit: false, quotaKeys: [] });
  });

  it("경고를 닫은 뒤 다른 저장이 실패하면 다시 표시하고 현재 데이터를 내보낸다", async () => {
    const container = document.createElement("div");
    const onExport = vi.fn();
    root = createRoot(container);
    blocked.add(ITEMS_KEY).add(LKEY);
    saveMyItems([]);
    await act(async () => root.render(<StorageAlert onExport={onExport} />));
    await act(async () => container.querySelector("button.ghost").click());
    expect(container.querySelector("[role=alert]")).toBeNull();
    await act(async () => { saveLedger({ buys: [] }); });
    await act(async () => container.querySelector("button").click());
    expect(onExport).toHaveBeenCalledTimes(1);
  });
});

describe("백업 파일", () => {
  it("v4의 사용자 선물 비율을 당시 메소 시세로 한 번만 현금 호가로 환산한다", () => {
    const old = { curSource: "manual", charge: [], items: [], mesoRate: "1800", giftRatio: "40000", marketRatio: "38000" };
    const { settings, charges, items } = parseCalcState(old);
    expect(settings).toMatchObject({ giftCashQuote: 7200, marketRatio: "38000" });
    const saved = serializeCalcState({ ...settings, mesoRate: 2500 }, charges, items);
    expect(parseCalcState(saved).settings.giftCashQuote).toBe(7200);
    expect(parseCalcState({ ...old, giftCashQuote: 7300 }).settings.giftCashQuote).toBe(7300);
    expect(parseCalcState({ ...old, giftRatio: "7200", marketRatio: "2650" }).settings)
      .toMatchObject({ giftCashQuote: "7200", marketRatio: 1e8 / 2650 });
  });
  it("손상된 설정과 객체 이름은 렌더 값으로 넘기지 않고 백업 복원 전에 알린다", () => {
    const calc = {
      marketRatio: {}, creditQuotes: { 유효: "1.2", 손상: {} },
      charge: [{ name: {}, rate: 3 }], items: [{ name: [], cash: 5900 }, { name: "정상", sell: 2 }],
    };
    const { settings, charges, items } = parseCalcState(calc);
    expect(typeof settings.marketRatio).toBe("number");
    expect(settings.creditQuotes).toEqual({ 유효: "1.2" });
    expect(charges[0]).toMatchObject({ name: "", rate: 3 });
    expect(items[0]).toMatchObject({ name: "", cash: 5900 });
    expect(items[1]).toMatchObject({ name: "정상", sell: 2 });
    const result = importAll(JSON.stringify({ app: "mvp-calculator", calc }));
    expect(result.ok).toBe(false);
    expect(store.size).toBe(0);
  });
  // 다운로드할 Blob을 실제로 읽어 백업 JSON의 필드와 값을 확인한다.
  const backupOf = async (...args) => {
    const createObjectURL = vi.fn(() => "blob:test");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    exportAll(...args);
    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsText(createObjectURL.mock.calls[0][0]);
    });
    return JSON.parse(text);
  };

  it("오류 기록은 백업에서 제외하고 계정 데이터를 정리할 때 삭제한다", async () => {
    recordError(new Error("개인 오류"));
    expect(await backupOf()).not.toHaveProperty("errors");
    expect(getRecentErrors()).toHaveLength(1);
    clearAccountData();
    expect(getRecentErrors()).toEqual([]);
  });

  it("로컬 저장에 실패한 원장과 메모리의 설정·아이템을 복원 가능한 형식으로 담는다", async () => {
    store.set(KEY, '{"mesoRate":1111}');
    store.set(ITEMS_KEY, '[{"name":"이전"}]');
    store.set(LKEY, '{"buys":[]}');
    store.set(CALMODE_KEY, "mvp");
    blocked.add(LKEY);
    const ledger = { buys: [{ id: "latest", date: "2026-12-13" }] };
    expect(saveLedger(ledger)).toBe(false);
    const data = await backupOf({ calc: { mesoRate: 2222 }, my_items: [], ledger });
    expect(validateBackup(data)).toEqual({ ok: true, warnings: [] });
    expect(data).toMatchObject({ calc: { mesoRate: 2222 }, myItems: [], ledger, calMode: "mvp" });
    expect(store.get(LKEY)).toBe('{"buys":[]}');
    blocked.clear();
    expect(importAll(JSON.stringify(data)).ok).toBe(true);
    expect(JSON.parse(store.get(LKEY)).buys[0].id).toBe("latest");
  });

  it("인자 없이 호출하거나 클릭 이벤트를 받아도 저장본을 내보낸다", async () => {
    store.set(ITEMS_KEY, '[{"name":"이전"}]');
    expect((await backupOf()).myItems).toEqual([{ name: "이전" }]);
    expect((await backupOf(new MouseEvent("click"))).myItems).toEqual([{ name: "이전" }]);
  });
});

describe("백업 복원과 동기화 표시", () => {
  it("연속 복원마다 새로 알리고 동기화 전의 다른 부분 복원도 보존한다", () => {
    const restore = (data) => importAll(JSON.stringify({ app: "mvp-calculator", ...data }));
    expect(restore({ calc: { mesoRate: 1234 } }).ok).toBe(true);
    const first = store.get(RESTORE_KEY);
    expect(restore({ calc: { mesoRate: 3456 } }).ok).toBe(true);
    expect(store.get(RESTORE_KEY)).not.toBe(first);
    expect(restore({ ledger: { spends: [] } }).ok).toBe(true);
    expect(getRestorePending()).toEqual({ calc: true, my_items: false, ledger: true });
  });
  it("표시 저장 실패 시 이전 값과 미저장 경고를 보존하고 새로 생성된 키도 제거한다", () => {
    store.set(KEY, '{"mesoRate":1111}');
    store.set(LKEY, '{"buys":[]}');
    store.set(CALMODE_KEY, "month");
    store.set(RESTORE_KEY, '{"ledger":true}');
    const prior = new Map(store);
    blocked.add(LKEY);
    saveLedger({ buys: [{ id: "unsaved" }] });
    blocked.delete(LKEY);
    blocked.add(RESTORE_KEY);
    const result = importAll(JSON.stringify({
      app: "mvp-calculator", calc: { mesoRate: 2222 }, myItems: [{ name: "신규" }],
      ledger: { buys: [{ id: "restore", date: "2026-12-13" }] }, calMode: "mvp",
    }));
    expect(result.ok).toBe(false);
    expect(store).toEqual(prior);
    expect(getStorageIssues().quotaKeys).toEqual([LKEY]);
  });

  it("거래만 복원한 경우에도 표시가 필요하며 성공하면 거래 경고만 걷는다", () => {
    blocked.add(LKEY).add(ITEMS_KEY);
    saveLedger({ buys: [] });
    saveMyItems([]);
    blocked.clear();
    const backup = JSON.stringify({ app: "mvp-calculator", ledger: { buys: [] } });
    blocked.add(RESTORE_KEY);
    expect(importAll(backup).ok).toBe(false);
    expect(store.size).toBe(0);
    blocked.clear();
    expect(importAll(backup).ok).toBe(true);
    expect(getRestorePending()).toEqual({ calc: false, my_items: false, ledger: true });
    expect(getStorageIssues().quotaKeys).toEqual([ITEMS_KEY]);
  });
});

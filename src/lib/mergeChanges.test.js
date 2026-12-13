import { describe, expect, it, vi } from "vitest";
import { mergeForUpload, mergeSnapshots } from "./cloud.js";
import { ledgerStats } from "./ledger.js";
import {
  addMyItems, deleteMyItem, emptyLedger, itemTombstoneKey, parseCalcState, serializeCalcState,
} from "./storage.js";

vi.mock("./supabaseClient.js", () => ({ supabase: null, cloudEnabled: false }));

const now = Date.parse("2026-12-13T01:00:00Z");
const buy = { id: "order", date: "2026-12-13", item: "펫", qty: 1, price: 1000 };
function snapshot() {
  const { settings, charges, items } = parseCalcState({ mesoRate: 2000, months: "1", splitAmounts: null });
  return {
    calc: serializeCalcState(settings, charges, items),
    my_items: addMyItems([], {}, [{ name: "펫", cash: 1000 }], now - 3000),
    ledger: { ...emptyLedger(), buys: [{ ...buy }] },
    updated_at: new Date(now).toISOString(),
  };
}

describe("같은 계정의 두 기기에서 마지막 동기화 이후 변경한 내용", () => {
  it("이 기기에서 바꾼 수량과 다른 기기에서 추가한 구매가 모두 남는다", () => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    local.ledger.buys[0].qty = 3;
    cloud.ledger.buys.push({ ...buy, id: "another" });
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    expect(merged.ledger.buys).toEqual([{ ...buy, qty: 3 }, { ...buy, id: "another" }]);
    expect(conflicts).toEqual([]);
  });

  it("다른 기기만 바꾼 시세와 아이템 가격을 이 기기의 옛 값으로 덮지 않는다", () => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    local.ledger.buys[0].memo = "메모";
    cloud.calc.mesoRate = 3100;
    cloud.my_items[0].cash = 2500;
    cloud.ledger.buys[0].qty = 2;
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    expect(merged.calc.mesoRate).toBe(3100);
    expect(merged.my_items[0].cash).toBe(2500);
    expect(merged.ledger.buys).toEqual([{ ...buy, qty: 2, memo: "메모" }]);
    expect(conflicts).toEqual([]);
  });

  it.each([false, true])("같은 필드만 선택한 쪽을 따르고 나머지 변경은 합친다 (클라우드 선택 %s)", (preferCloud) => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    local.ledger.buys[0].qty = 2;
    local.ledger.buys[0].memo = "내 기록";
    cloud.ledger.buys[0].qty = 4;
    cloud.ledger.buys[0].price = 3000;
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts, preferCloud });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain("수량");
    expect(merged.ledger.buys).toEqual([{ ...buy, qty: preferCloud ? 4 : 2, price: 3000, memo: "내 기록" }]);
  });

  it.each(["이 기기", "클라우드"])("%s에서 내 기록 사용을 켜도 다른 쪽의 수동 입력 실적을 보존한다", (side) => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    const [source, manual] = side === "이 기기" ? [local, cloud] : [cloud, local];
    source.calc.curSource = "ledger";
    manual.calc.curAchieved = 123000;
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    expect(conflicts).toEqual([]);
    expect(merged.calc).toMatchObject({ curSource: "ledger", curAchieved: 123000 });
  });

  it.each([true, false])("크레딧샵은 같은 품목의 시세만 선택하고 다른 품목의 편집은 유지한다 (클라우드 선택 %s)", (preferCloud) => {
    const base = snapshot(), local = snapshot(), cloud = snapshot(), conflicts = [];
    base.calc.creditQuotes = { 공통: "1", 연동: "7" };
    local.calc.creditQuotes = { 공통: "2", 펫: "3" };
    cloud.calc.creditQuotes = { 공통: "4", 헤어: "5", 연동: "7" };
    const merged = mergeForUpload(local, cloud, now, { base, conflicts, preferCloud });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain("공통");
    expect(merged.calc.creditQuotes).toEqual({ 공통: preferCloud ? "4" : "2", 펫: "3", 헤어: "5" });
  });

  it.each([false, true])("서로 다른 결제 방식을 선택해도 단가·선물액이 뒤섞이지 않는다 (클라우드 선택 %s)", (preferCloud) => {
    const base = snapshot(), local = snapshot(), cloud = snapshot(), conflicts = [];
    const cash = { ...buy, gift: false, mil: false, credit: false, giftWon: 0 };
    base.ledger.buys = [cash];
    local.ledger.buys = [{ ...cash, gift: true, giftWon: 1500, qty: 2 }];
    cloud.ledger.buys = [{ ...cash, credit: true, price: 1200, memo: "수정" }];
    const merged = mergeForUpload(local, cloud, now, { base, conflicts, preferCloud });
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toContain("결제 방식");
    const payment = preferCloud ? cloud.ledger.buys[0] : local.ledger.buys[0];
    expect(merged.ledger.buys).toEqual([{ ...payment, qty: 2, memo: "수정" }]);
  });

  it.each([false, true])("결제 허용 기간을 넘는 날짜 편집은 결제 방식과 함께 선택한다 (클라우드 선택 %s)", (preferCloud) => {
    for (const [method, date, editedDate] of [
      ["credit", "2026-09-17", "2026-09-16"],
      ["mil", "2026-11-18", "2026-11-19"],
    ]) {
      const base = snapshot(), local = snapshot(), cloud = snapshot(), conflicts = [];
      const cash = { ...buy, item: "원더베리", price: 5400, date, credit: false, mil: false };
      base.ledger.buys = [cash];
      local.ledger.buys = [{ ...cash, date: editedDate, memo: "날짜 변경" }];
      cloud.ledger.buys = [{ ...cash, [method]: true }];
      const { ledger } = mergeForUpload(local, cloud, now, { base, conflicts, preferCloud });
      expect(conflicts).toHaveLength(1);
      expect(conflicts[0]).toContain("날짜");
      const selected = preferCloud ? cloud.ledger.buys[0] : local.ledger.buys[0];
      expect(ledger.buys).toEqual([{ ...selected, memo: "날짜 변경" }]);
      const stats = ledgerStats(ledger, () => true, { effD: 0, mileageR: b => b.date < "2026-11-19" ? 0.3 : 0 });
      const cashPaid = !preferCloud ? 5400 : method === "credit" ? 0 : 3780;
      expect(stats.creditUsed).toBe(selected.credit ? 5400 : 0);
      expect(stats.spend).toBeCloseTo(cashPaid, 8);
      expect(stats.ach).toBeCloseTo(cashPaid, 8);
    }
  });

  it("크레딧 사용 가능 기간 안에서 바꾼 날짜와 결제 방식은 선택 없이 합친다", () => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    local.ledger.buys[0].date = "2026-09-17";
    cloud.ledger.buys[0].credit = true;
    const { ledger } = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    expect(conflicts).toEqual([]);
    expect(ledger.buys[0]).toMatchObject({ date: "2026-09-17", credit: true });
  });

  it.each([false, true])("분할 기간과 회차별 금액은 한 쌍으로 선택한다 (클라우드 선택 %s)", (preferCloud) => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    local.calc.splitAmounts = [10000, 20000];
    cloud.calc.months = "2";
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts, preferCloud });
    expect(conflicts).toHaveLength(1);
    expect(merged.calc).toMatchObject(preferCloud
      ? { months: "2", splitAmounts: null }
      : { months: "1", splitAmounts: [10000, 20000] });
  });

  it.each(["이 기기", "클라우드"])("%s에서 삭제 후 같은 이름으로 재등록한 아이템을 과거 행이 가리지 않는다", (side) => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    const edited = side === "이 기기" ? local : cloud;
    const id = edited.my_items[0].id;
    const removed = deleteMyItem(edited.my_items, edited.ledger, id, now - 2000);
    edited.ledger = removed.ledger;
    edited.my_items = addMyItems(removed.myItems, edited.ledger.deleted, [{ name: "펫", cash: 4000 }], now - 1000);
    const upload = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    const login = mergeSnapshots(local, cloud, { now, ceiling: now }).snapshot;
    for (const merged of [upload, login]) {
      expect(merged.my_items).toMatchObject([{ id, cash: 4000, at: now - 1000 }]);
      expect(merged.ledger.deleted[itemTombstoneKey(id)]).toBe(now - 2000);
    }
    expect(conflicts).toEqual([]);
  });

  it("한쪽의 삭제가 다른 쪽의 수정에 우선하고 선택을 묻지 않는다", () => {
    const local = snapshot(), cloud = snapshot(), conflicts = [];
    const id = local.my_items[0].id;
    local.my_items = [];
    local.ledger.deleted[itemTombstoneKey(id)] = now;
    local.ledger.buys[0].qty = 10;
    cloud.my_items[0].cash = 4000;
    cloud.ledger.buys = [];
    cloud.ledger.deleted[buy.id] = now;
    const merged = mergeForUpload(local, cloud, now, { base: snapshot(), conflicts });
    expect(merged.my_items).toEqual([]);
    expect(merged.ledger.buys).toEqual([]);
    expect(merged.ledger.deleted).toEqual({ [itemTombstoneKey(id)]: now, [buy.id]: now });
    expect(conflicts).toEqual([]);
  });
});

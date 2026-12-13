import { canonicalizeMyItems, canonicalizeRows, parseCalcState, serializeCalcState } from "./storage.js";
import { CREDIT_START, LEDGER_BUCKETS, MILEAGE_END } from "./constants.js";

// JSONB가 바꾸는 속성 순서와 렌더링 전용 키는 편집으로 간주하지 않는다.
function sameValue(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k !== "_k" && !sameValue(a[k], b[k])) return false;
  }
  return true;
}

const BUCKET_LABELS = { buys: "구매", sells: "판매", cashes: "현금화", spends: "기타 실적" };
const FIELD_LABELS = {
  includeCredit: "크레딧 판매 반영", creditBalance: "보유 크레딧", creditCash: "적립 대상 구매액", creditQuotes: "크레딧샵 판매가",
  qty: "수량", price: "가격", amount: "금액", memo: "메모", date: "날짜", item: "품목",
  credit: "결제 방식·개당 가격·선물액",
  meso: "메소", rate: "시세", cash: "캐시가", hidden: "숨김", name: "이름", icon: "아이콘",
  mesoRate: "메소 시세", giftCashQuote: "선물 가격", marketRatio: "마켓 시세",
  charge: "충전 목록", items: "계산기 아이템", months: "분할 일정", tierSel: "목표 등급",
  curSource: "내 기록 사용", curAchieved: "직접 입력한 실적", mvpGrade: "현재 등급",
  milAvail: "보유 마일리지", milCap: "마일리지 한도",
  at: "등록 시각", mil: "마일리지", mAllowed: "마일리지 사용 여부", cat: "분류", pcRoom: "PC방 혜택",
};

// 분할 기간과 회차 금액 등은 함께 선택해야 유효한 조합이 된다.
// 내 기록 사용 여부는 수동 입력값을 바꾸지 않으므로 두 필드를 독립적으로 병합한다.
const CALC_GROUPS = [["months", "splitAmounts"], ["tierSel", "tierAmt"]];
// 한 구매에는 하나의 결제 방식만 들어간다. 크레딧을 선택하면 단가의 단위도 바뀐다.
const PURCHASE_GROUPS = [["credit", "mil", "gift", "giftWon", "price"]];
const DATED_PURCHASE_GROUPS = [[...PURCHASE_GROUPS[0], "date"]];

function purchaseGroups(local, remote) {
  const credit = !!local.credit !== !!remote.credit;
  const mileage = !!local.mil !== !!remote.mil;
  // 결제 가능 기간을 넘길 때만 날짜를 묶는다. 기간 안에서 옮긴 거래일은 따로 보존한다.
  const crosses = (date) => (local.date >= date) !== (remote.date >= date);
  if ((credit && crosses(CREDIT_START)) || (mileage && crosses(MILEAGE_END))) return DATED_PURCHASE_GROUPS;
  if (credit || mileage || !!local.gift !== !!remote.gift) return PURCHASE_GROUPS;
}

function comparableCalc(calc) {
  if (!calc || !Object.keys(calc).length) return {};
  const { settings, charges, items } = parseCalcState(calc);
  return serializeCalcState(settings, charges, items);
}

// 새로고침 뒤에도 양쪽 편집을 구별하도록 수정한 행의 이전 값만 남긴다.
// 새 행은 합집합, 지운 행은 삭제 표식으로 병합한다.
export function pendingChanges(base, current) {
  if (!base || !current || base === current) return null;
  const changes = {};
  const validCalc = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (validCalc(base.calc) && validCalc(current.calc) && !sameValue(base.calc, current.calc)
      && !sameValue(comparableCalc(base.calc), comparableCalc(current.calc))) {
    changes.calc = base.calc;
  }

  function previousRows(bucket, before, after) {
    if (before === after || !Array.isArray(before) || !Array.isArray(after)
        || !before.length || !after.length) return [];
    const normalize = (rows) => bucket === "my_items"
      ? canonicalizeMyItems(rows) : canonicalizeRows(bucket, rows);
    // ID 없는 구버전 행은 같은 내용의 등장 순번이 필요하다. 보통은 달라진 행만 정규화한다.
    const missingId = (row) => !row?.id || typeof row.id !== "string";
    const old = before.some(missingId) ? normalize(before) : before;
    const next = after.some(missingId) ? normalize(after) : after;
    const byId = new Map();
    for (const row of old) byId.set(row.id, row);
    const changed = [];
    for (const row of next) {
      const prev = byId.get(row.id);
      if (!prev || sameValue(prev, row)) continue;
      const [a, b] = normalize([prev, row]);
      if (a && b && a.id === b.id && !sameValue(a, b)) changed.push(a);
    }
    return changed;
  }

  const items = previousRows("my_items", base.my_items, current.my_items);
  if (items.length) changes.my_items = items;
  for (const key of LEDGER_BUCKETS) {
    const rows = previousRows(key, base.ledger?.[key], current.ledger?.[key]);
    if (rows.length) (changes.ledger ??= {})[key] = rows;
  }
  return Object.keys(changes).length ? changes : null;
}

// 이전 값은 비교에만 쓴다. 복구할 때 현재 목록에서 사라진 행을 되살리지 않는다.
export function applyPendingBase(initial, changes) {
  const record = (v) => v && typeof v === "object" && !Array.isArray(v);
  if (!record(initial) || !record(changes)) return initial;
  const out = { ...initial };
  if (record(changes.calc) && record(initial.calc)) out.calc = changes.calc;

  function restore(rows, old) {
    if (!Array.isArray(rows) || !Array.isArray(old) || !old.length) return rows;
    const byId = new Map();
    for (const row of old) {
      if (record(row) && typeof row.id === "string" && row.id) byId.set(row.id, row);
    }
    let result = rows;
    rows.forEach((row, i) => {
      const prev = byId.get(row?.id);
      if (!prev) return;
      if (result === rows) result = rows.slice();
      result[i] = prev;
    });
    return result;
  }

  if (Array.isArray(initial.my_items)) out.my_items = restore(initial.my_items, changes.my_items);
  if (record(initial.ledger) && record(changes.ledger)) {
    for (const key of LEDGER_BUCKETS) {
      const rows = restore(initial.ledger[key], changes.ledger[key]);
      if (rows === initial.ledger[key]) continue;
      if (out.ledger === initial.ledger) out.ledger = { ...initial.ledger };
      out.ledger[key] = rows;
    }
  }
  return out;
}

// 기준본은 마지막으로 읽었거나 쓰기 성공을 확인한 서버 행이다.
// 삭제 표식 처리는 호출부에서 끝낸다. 여기서는 양쪽 모두에 남은 값만 비교한다.
export function createReconciler(base, { conflicts, preferCloud = false } = {}) {
  function combine(original, local, remote, label, groups = []) {
    const out = { ...local };
    const remaining = new Set([...Object.keys(local), ...Object.keys(remote)]);
    function choose(keys) {
      const changedHere = keys.some((k) => !sameValue(original?.[k], local[k]));
      const changedThere = keys.some((k) => !sameValue(original?.[k], remote[k]));
      if (!changedThere || keys.every((k) => sameValue(local[k], remote[k]))) return;
      if (changedHere) {
        if (conflicts) {
          const key = keys[0];
          const numeric = (value) => (typeof value === "number" || typeof value === "string") &&
            value !== "" && Number.isFinite(Number(value));
          const values = keys.length === 1 && numeric(local[key]) && numeric(remote[key])
            ? ` (이 기기 ${local[key]}, 클라우드 ${remote[key]})` : "";
          const field = key === "credit" && keys.includes("date") ? "날짜·" + FIELD_LABELS.credit : FIELD_LABELS[key] || key;
          conflicts.push(label + " · " + field + values);
        }
        if (!preferCloud) return;
      }
      for (const k of keys) {
        if (Object.hasOwn(remote, k)) out[k] = remote[k];
        else delete out[k];
      }
    }
    for (const keys of groups) {
      choose(keys);
      keys.forEach((k) => remaining.delete(k));
    }
    for (const k of remaining) if (k !== "_k") choose([k]);
    return out;
  }

  const indexes = new Map();
  function originalRows(bucket) {
    if (!indexes.has(bucket)) {
      const rows = bucket === "my_items"
        ? canonicalizeMyItems(base?.my_items)
        : canonicalizeRows(bucket, base?.ledger?.[bucket]);
      indexes.set(bucket, new Map(rows.map((row) => [row.id, row])));
    }
    return indexes.get(bucket);
  }

  return {
    calc(local, remote) {
      if (!remote || !Object.keys(remote).length) return local;
      // 품목별 시세는 서로 독립적이다. 수동 시세를 지워 연동으로 돌아간 경우도 병합한다.
      const original = comparableCalc(base?.calc);
      const { creditQuotes: here = {}, ...localSettings } = local;
      const { creditQuotes: there = {}, ...remoteSettings } = comparableCalc(remote);
      const merged = combine(original, localSettings, remoteSettings, "설정", CALC_GROUPS);
      merged.creditQuotes = combine(original.creditQuotes, here, there, FIELD_LABELS.creditQuotes);
      return merged;
    },
    item(local, remote) {
      return combine(originalRows("my_items").get(local.id), local, remote, local.name || "내 아이템");
    },
    entry(bucket, local, remote) {
      const label = [BUCKET_LABELS[bucket], local.date, local.item].filter(Boolean).join(" ");
      return combine(originalRows(bucket).get(local.id), local, remote, label,
        bucket === "buys" ? purchaseGroups(local, remote) : undefined);
    },
  };
}

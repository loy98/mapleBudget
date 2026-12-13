import { CREDIT_ITEMS, creditItem, cashPrice } from "../../lib/creditShop.js";
import { CREDIT_START } from "../../lib/constants.js";
import { creditEligible } from "../../lib/creditEligibility.js";
import PurchasePayment from "./PurchasePayment.jsx";
import { won, todayStr, uid } from "../../lib/util.js";
import { cashWonOf } from "../../lib/ledger.js";
import { toast } from "../../lib/toast.js";
import { DateInput, ItemCombo, NumInput } from "../ui.jsx";
import { IconCart, IconTag, IconBanknote, IconCard } from "../ui/icons.jsx";
import "./entry-form.css";

export const EMPTY_DRAFT = { buys: [], sells: [], cashes: [], spends: [] };
const positive = value => Number.isFinite(+value) && +value > 0;
const validQty = value => Number.isSafeInteger(+value) && +value > 0;

const entryTypes = [
  { kind: "buys", title: "구매·선물", icon: IconCart, initial: { item: "", qty: 1, price: "", mil: false } },
  { kind: "sells", title: "경매장 판매", icon: IconTag, initial: { item: "", qty: 1, meso: "" } },
  { kind: "cashes", title: "메소 현금화", icon: IconBanknote, initial: { meso: "", rate: "" } },
  { kind: "spends", title: "기타 실적", icon: IconCard, initial: { amount: "", memo: "" } },
];

// ===== 거래 입력 (드래프트) =====
// 원장 커밋까지 자기 안에서 끝내는 독립 유닛이라 ledger/setLedger 를 직접 받는다.
// snap = 지금 이 순간의 요율(_fee: 경매장 수수료, _effD: 평균 충전 할인).
// 거래 행에 함께 저장해 두면, 나중에 사용자가 등급이나 충전 방식을 바꿔도 과거 기록이 변하지 않는다.
// (마일리지 결제 비율은 넥슨 규칙이라 스냅샷이 필요 없다 — 거래일의 규칙을 조회하면 된다.)
export default function EntryForm({ draft, setDraft, entryDate, setEntryDate, myItems, soldNames, onCommit, ledger, setLedger, snap, mileageR }) {
  const upd = (kind, i, patch) =>
    setDraft({ ...draft, [kind]: draft[kind].map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  const del = (kind, i) => setDraft({ ...draft, [kind]: draft[kind].filter((_, j) => j !== i) });
  const add = (kind, base) => setDraft({ ...draft, [kind]: [...draft[kind], { ...base, _k: uid() }] });

  const canUseMil = (item) => mileageR > 0 && !myItems.some((it) => it?.name === item && it.mAllowed === false);
  const date = entryDate || todayStr();
  const changeDate = nextDate => {
    if (nextDate < CREDIT_START && draft.buys.some(x => x.credit)) {
      toast.warn("크레딧 도입 전 날짜예요. 먼저 구매 결제 방식을 변경해 주세요.");
      return;
    }
    setEntryDate(nextDate);
  };
  const commit = () => {
    if (draft.buys.some((x) => x.gift && (!positive(x.price) || !validQty(x.qty) || !positive(x.giftWon)))) {
      toast.warn("선물 수량과 개당 캐시 가격, 받은 현금 총액을 입력해 주세요.");
      return;
    }
    // 다른 항목을 저장하면서 일부만 입력한 줄이나 메모를 지우지 않는다.
    const buys = draft.buys.filter(x => x.item || x.price || +x.qty !== 1 || x.credit || x.mil);
    const sells = draft.sells.filter(x => x.item || x.meso || +x.qty !== 1);
    const cashes = draft.cashes.filter(x => x.meso || x.rate);
    const spends = draft.spends.filter(x => x.amount || x.memo);
    if (buys.some(x => !positive(x.price) || !validQty(x.qty))) {
      toast.warn("구매 수량과 개당 가격을 입력해 주세요.");
      return;
    }
    if (sells.some(x => !positive(x.meso) || !validQty(x.qty))) {
      toast.warn("판매 수량과 개당 판매가를 입력해 주세요.");
      return;
    }
    if (cashes.some(x => !positive(x.meso) || !positive(x.rate))) {
      toast.warn("판매한 메소와 1억당 받은 돈을 모두 입력해 주세요.");
      return;
    }
    if (spends.some(x => !positive(x.amount))) {
      toast.warn("기타 실적의 추가 실적을 입력해 주세요.");
      return;
    }
    const next = { ...ledger };
    const n = buys.length + sells.length + cashes.length + spends.length;
    if (n === 0) { toast.warn("입력된 항목이 없습니다."); return; }
    next.buys = [...ledger.buys, ...buys.map((x) => ({
      id: uid(), date, item: x.item, qty: x.qty, price: x.price,
      mil: canUseMil(x.item) && !!x.mil, credit: date >= CREDIT_START && !!x.credit,
      gift: !!x.gift, giftWon: x.gift ? x.giftWon : 0, _effD: snap?.effD,
    }))];
    next.sells = [...ledger.sells, ...sells.map((x) => ({ id: uid(), date, item: x.item, qty: x.qty, meso: x.meso, _fee: snap?.fee }))];
    next.cashes = [...ledger.cashes, ...cashes.map((x) => ({ id: uid(), date, meso: x.meso, rate: x.rate }))];
    next.spends = [...ledger.spends, ...spends.map((x) => ({ id: uid(), date, amount: x.amount, memo: x.memo }))];
    setLedger(next);
    setDraft(EMPTY_DRAFT);
    onCommit(n, date);
  };

  const hasRows = entryTypes.some(({ kind }) => draft[kind].length > 0);
  return (
    <section className="card entry-form">
      <div className="entry-heading">
        <h2>어떤 거래를 기록할까요?</h2>
        <div>거래일 <DateInput value={entryDate} width={158} onChange={changeDate} /></div>
      </div>
      <div className="entry-types" role="group" aria-label="거래 종류별 항목 추가">
        {entryTypes.map(({ kind, title, icon: Icon, initial }) => (
          <button key={kind} type="button" onClick={() => add(kind, initial)}>
            <Icon />{title}<span aria-hidden="true">+</span>
          </button>
        ))}
      </div>
      {entryTypes.map(({ kind, title, initial }) => draft[kind].length > 0 && (
        <section className="entry-group" key={kind}>
          <div className="entry-heading">
            <h3>{title}</h3>
            <button className="btn ghost sm" onClick={() => add(kind, initial)}>+ 한 줄 추가</button>
          </div>
          {draft[kind].map((x, i) => {
            const change = (patch) => upd(kind, i, patch);
            const credit = kind === "buys" && date >= CREDIT_START && x.credit;
            const chooseItem = (name) => {
              if (kind !== "buys") return change({ item: name });
              // 자동으로 채운 단가는 상품을 바꾸면 갱신한다. 직접 입력한 단가는 유지한다.
              const price = credit ? creditItem(name)?.price : cashPrice(myItems, name);
              change(x.manualPrice && x.price ? { item: name } : { item: name, price: price ?? "" });
            };
            return (
              <div key={x._k} className={"entry-row entry-" + kind}>
                {(kind === "buys" || kind === "sells") && <>
                  <div className="entry-name">
                    <span>아이템</span>
                    <ItemCombo value={x.item || ""} options={kind === "buys" ? (credit ? CREDIT_ITEMS : myItems) : soldNames}
                      placeholder="이름 입력 또는 선택" onChange={chooseItem} />
                  </div>
                  <label>수량<NumInput noStepper value={x.qty ?? 1} onChange={(qty) => change({ qty })} /></label>
                </>}
                {kind === "buys" && <>
                  <label>개당 가격 ({credit ? "크레딧" : "캐시"})
                    <NumInput noStepper value={x.price ?? ""} onChange={(price) => change({ price, manualPrice: true })} />
                  </label>
                  <div className="entry-payment">
                    <span>결제 방식</span>
                    <PurchasePayment row={x} date={date} allowMileage={canUseMil(x.item)} onChange={patch => {
                      if (patch.credit && !credit) change({ ...patch, price: creditItem(x.item)?.price ?? "", manualPrice: false });
                      else if (credit && patch.credit === false) change({ ...patch, price: cashPrice(myItems, x.item) ?? "", manualPrice: false });
                      else change(patch);
                    }} />
                    {date >= CREDIT_START && (
                      x.gift ? <small>선물한 사람만 MVP 실적을 받아요. 크레딧은 두 사람 모두 0이에요.</small>
                        : credit ? <small>MVP 실적과 추가 적립은 0이에요.</small>
                        : +x.price > 0 && !creditEligible(x) ? <small>개당 10캐시 미만은 적립되지 않아요.</small> : null
                    )}
                  </div>
                </>}
                {kind === "sells" && (
                  <label>개당 판매가 (억 메소)
                    <NumInput noStepper placeholder="예: 3.5" value={x.meso ?? ""} onChange={(meso) => change({ meso })} />
                  </label>
                )}
                {kind === "cashes" && <>
                  <label>판매량 (억 메소)
                    <NumInput noStepper placeholder="예: 5" value={x.meso ?? ""} onChange={(meso) => change({ meso })} />
                  </label>
                  <label>1억당 받은 돈 (원)
                    <NumInput noStepper placeholder="예: 1,800" value={x.rate ?? ""} onChange={(rate) => change({ rate })} />
                  </label>
                  <div><span>총 판매 금액</span><output>{x.meso && x.rate ? won(cashWonOf(x)) : "–"}</output></div>
                </>}
                {kind === "spends" && <>
                  <label>추가 실적 (캐시)
                    <NumInput noStepper value={x.amount ?? ""} onChange={(amount) => change({ amount })} />
                  </label>
                  <label>메모 (선택)<input placeholder="예: PC방 적립" value={x.memo || ""} onChange={(e) => change({ memo: e.target.value })} /></label>
                </>}
                <button className="del" aria-label={title + " " + (i + 1) + "번째 항목 삭제"} onClick={() => del(kind, i)}>×</button>
              </div>
            );
          })}
        </section>
      ))}
      {hasRows && (
        <div className="entry-actions">
          <button className="btn" onClick={commit}>거래 저장</button>
          <button className="btn ghost" onClick={() => setDraft(EMPTY_DRAFT)}>입력 초기화</button>
        </div>
      )}
      <details className="entry-help">
        <summary>거래별 입력 예시와 날짜 기준</summary>
        <p>같은 날의 거래는 여러 종류를 한 번에 저장할 수 있어요. 구매일은 게임에 실적이 반영된 날로 맞춰 주세요. 청약철회가 가능한 상품은 인벤토리로 옮긴 날, 일부 상자는 개봉한 날입니다.</p>
        <p><b>구매·선물</b>　메포 지급 상품도 선물했다면 선물을 고르고 받은 현금 총액을 적으세요. 크레딧 전액을 고른 뒤 상품을 선택하면 크레딧 가격이 채워져요.</p>
        <p><b>크레딧 적립</b>　개당 10캐시 이상 상품을 직접 살 때 쓴 넥슨캐시의 5%가 쌓여요. 청약철회가 불가능하면 즉시, 가능하면 캐시 보관함에서 인벤토리로 옮길 때 적립돼요. 기존 메포 사용은 넥슨캐시 구매로 기록하지 마세요.</p>
        <p><b>경매장 판매</b>　1개를 3억 5천만 메소에 팔았다면 판매가에 3.5를 입력하세요. 수수료는 자동으로 뺍니다.</p>
        <p><b>메소 현금화</b>　5억 메소를 1억당 1,800원에 팔면 총 9,000원을 받습니다.</p>
        <p><b>기타 실적</b>　PC방 실적처럼 MVP에만 더할 금액을 넣으세요. 개인적으로 쓴 캐시도 크레딧을 계산하려면 구매·선물에만 기록하세요.</p>
      </details>
    </section>
  );
}

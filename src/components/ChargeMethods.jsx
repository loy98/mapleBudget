import { useState } from "react";
import { normalizeCharge, CHARGE_METHODS, DEFAULT_CHARGES } from "../lib/constants.js";
import { NEXON_CARDS } from "../lib/nexonCards.js";
import { won } from "../lib/util.js";
import { NumInput } from "./ui.jsx";
import "./charge-methods.css";

const points = r => r.benefit === "points";
const shortName = name => name.replace(/^넥슨 현대카드 Edition2 /, "Edition2 ")
  .replace("메이플스토리 현대카드 Plus (50만 이상 100만 미만)", "메이플 Plus · 50만~100만 미만")
  .replace("메이플스토리 현대카드 Plus (100만 이상)", "메이플 Plus · 100만 이상");

function Rates({ row, update }) {
  const label = points(row) ? "적립률" : "할인율";
  return <div className="cm-rates">
    <label>{label} (%)
      <NumInput noStepper ariaLabel={row.name + " " + label} value={row.rate} onChange={rate => update({ rate })} />
    </label>
    <label>월 대상액 (원)
      <NumInput noStepper ariaLabel={row.name + " 월 대상액"} value={row.limit} onChange={limit => update({ limit })} />
    </label>
  </div>;
}

function CardOptions({ row, update, payment, total }) {
  const preset = NEXON_CARDS.find(c => c.id === row.cardId);
  const reduced = preset?.minSpend > 0 && row.eligible === false;
  const change = id => {
    const card = NEXON_CARDS.find(c => c.id === id);
    update({ cardId: id, eligible: true, creditEligible: false, rate: card?.rate ?? row.rate, limit: card?.limit ?? row.limit });
  };
  return <>
    <select aria-label="넥슨카드 종류" value={preset?.id ?? "custom"} onChange={e => change(e.target.value)}>
      {NEXON_CARDS.map(card => <option key={card.id} value={card.id}>{shortName(card.name)}</option>)}
      <option value="custom">적립률·한도 직접 입력</option>
    </select>
    {preset ? <>
      {preset.id === "ed2-mabi" && <small>마비노기 모바일 전용 M캐시로 적립돼요.</small>}
      <div className="cm-facts">
        <strong>{reduced ? preset.fallbackRate : preset.rate}% 적립</strong>
        <span>{reduced ? "전월 실적 미달" : preset.cap ? "월 우대 한도 " + preset.cap.toLocaleString() + preset.unit : "한도 없음"}</span>
      </div>
      {!reduced && preset.cap > 0 && preset.baseRate > 0 && <small>우대 한도 초과분은 {preset.baseRate}% 적립</small>}
      {preset.minSpend > 0 && <>
        <label className="cm-check">
          <input type="checkbox" aria-label="카드 전월 실적 충족" checked={row.eligible !== false} onChange={e => update({ eligible: e.target.checked })} />
          전월 실적 {preset.id === "maple-plus-50" ? "50만 이상 100만 원 미만" : won(preset.minSpend) + " 이상"} 충족
        </label>
        {reduced && <small>실적 충족 시 {preset.rate}% 적립{preset.cap > 0 ? " · 우대 한도 " + preset.cap.toLocaleString() + preset.unit : ""}</small>}
      </>}
      {preset.creditMinSpend > 0 && <>
        <label className="cm-check">
          <input type="checkbox" aria-label="다른 결제 포함 당월 실적 충족" checked={row.creditEligible === true} onChange={e => update({ creditEligible: e.target.checked })} />
          다른 결제 포함 당월 {won(preset.creditMinSpend)} 이상
        </label>
        <small>익월 메이플크레딧용 실적이에요. 체크하지 않으면 카드 충전액만 계산해요.</small>
      </>}
    </> : <Rates row={row} update={update} />}
    <label className="cm-check">
      <input type="checkbox" checked={!!row.priority} onChange={e => update({ priority: e.target.checked })} />
      {preset || !+row.limit ? "할인보다 카드 우선 · 전액 카드 결제" : "할인보다 카드 우선 · 한도 내 결제"}
    </label>
    <div className="cm-actual">
      <b>카드 결제 {won(payment?.use ?? 0)}</b>
      {payment && <b>+{payment.points.toLocaleString()}{payment.unit || "P"}</b>}
    </div>
    {!payment && total > 0 && !row.priority && <small>다른 수단으로 전액 충전해 카드 적립이 없어요.</small>}
    {payment?.cardCredit > 0 && <small>다음 달 카드 혜택 +{payment.cardCredit.toLocaleString()} 메이플크레딧</small>}
    {preset && <details className="cm-terms">
      <summary>실적 조건과 카드별 유의사항</summary>
      <p>{preset.note}</p>
      <p>분할 계획은 매달 같은 실적 조건을 적용해요. 다른 결제에서 이미 사용한 적립 한도는 제외하지 않았어요.</p>
      {preset.creditMinSpend > 0 && <p>등록 첫 달에만 적용되는 특별 지급분은 제외했어요.</p>}
      <a href={preset.url} target="_blank" rel="noopener noreferrer">공식 카드 안내 ↗</a>
    </details>}
  </>;
}

export default function ChargeMethods({ charges, setCharges, chargeMethods, alloc, total }) {
  const [preset, select] = useState("");
  const choices = [...(Array.isArray(chargeMethods) ? chargeMethods : []), ...CHARGE_METHODS]
    .filter(m => m && typeof m.name === "string").map(normalizeCharge)
    .filter((m, i, all) => all.findIndex(r => r.name === m.name) === i)
    .filter(m => !charges.some(r => points(m) ? points(r) : m.name !== "직접 입력" && r.name === m.name));
  const chosen = choices.find(m => m.name === preset) ?? choices[0];
  const payment = alloc.breakdown.find(b => b.points != null);
  const cardFirst = charges.some(r => points(r) && !r.disabled && r.priority && (r.cardId !== "custom" || !+r.limit));
  return <div className="charge-methods">
    <p>{cardFirst ? "전액 카드 결제 중이에요. 아래 할인 수단은 카드 우선을 끄면 적용돼요." :
      "사용할 수단만 켜세요. 기본은 즉시 할인 우선이고, 남은 금액을 카드로 결제해요."}</p>
    {charges.map((row, index) => {
      const update = patch => setCharges(charges.map((r, i) => i === index ? { ...r, ...patch } : r));
      return <div key={row._k ?? index} className="cm-row">
        <div className="cm-head">
          <input type="checkbox" aria-label={row.name + " 사용"} checked={!row.disabled} onChange={e => update({ disabled: !e.target.checked })} />
          {points(row) ? <strong>넥슨카드</strong> :
            <input aria-label="충전 수단 이름" value={row.name} onChange={e => update({ name: e.target.value })} />}
          <button type="button" className="del" aria-label={row.name + " 삭제"} onClick={() => setCharges(charges.filter((_, i) => i !== index))}>×</button>
        </div>
        {!row.disabled && (points(row) ?
          <CardOptions row={row} update={update} payment={payment} total={total} /> : <Rates row={row} update={update} />)}
      </div>;
    })}
    {chosen && <div className="cm-add">
      <select aria-label="충전 수단" value={chosen.name} onChange={e => select(e.target.value)}>
        {choices.map(m => <option key={m.name} value={m.name}>{m.name}</option>)}
      </select>
      <button type="button" className="btn sm" onClick={() => setCharges([...charges, { ...chosen, disabled: false }])}>+ 추가</button>
    </div>}
    {DEFAULT_CHARGES.some(d => !charges.some(r => points(d) ? points(r) : d.name === r.name)) &&
      <button type="button" className="btn ghost sm" onClick={() => setCharges([...charges,
        ...DEFAULT_CHARGES.filter(d => !charges.some(r => points(d) ? points(r) : d.name === r.name))])}>빠진 기본 수단 추가</button>}
    <p>월 한도는 매달 1일에 초기화돼요. 직접 입력한 월 대상액이 0이면 무제한이에요. 적립은 결제액에서 빼지 않아요.</p>
  </div>;
}

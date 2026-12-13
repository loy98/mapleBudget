import { mmdd, won } from "../lib/util.js";
import { NumInput, CostLabel } from "./ui.jsx";
import "./InstallmentPlan.css";

const cash = n => n.toLocaleString("ko-KR") + " 캐시";

export function InstallmentInputs({ plan, selected, select, update, fromLedger, current }) {
  const { rows, retained, needed } = plan;
  const amounts = rows.map(row => row.amount);
  const total = amounts.reduce((a, b) => a + b, 0);
  const gap = needed - total;
  return (
    <section className="split-inputs">
      <div className="split-heading">
        <b>회차별 충전액 (캐시)</b>
        <button className="linklike" onClick={() => update(null)}>균등 분할</button>
      </div>
      <div className="split-list">
        {rows.map(({ date, amount }, i) => (
          <div key={i} className="split-row" onFocus={() => select(i)}>
            <button aria-pressed={i === selected} onClick={() => select(i)}>
              {i + 1}회 <span>{mmdd(date)}</span>
            </button>
            <NumInput noStepper ariaLabel={(i + 1) + "회 충전액"} value={amount}
              onChange={value => update(amounts.map((n, j) => i === j ? Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(+value || 0))) : n))} />
          </div>
        ))}
      </div>
      <div className="split-mobile-cost" aria-live="polite">
        <span>{selected + 1}회차 실비용</span><b><CostLabel n={rows[selected].calc.optTotal} /></b>
      </div>
      <button className="btn ghost sm" onClick={() => update(amounts.map(() => amounts[selected]))}>
        {selected + 1}회 금액을 모든 회차에 적용
      </button>
      <div className="split-total"><span>총 충전액</span><b>{cash(total)}</b></div>
      <div className="split-total">
        <span>{gap > 0 ? "직접 사용으로 채울 실적" : gap < 0 ? "목표 초과" : "목표 충족"}</span>
        {gap !== 0 && <b>{cash(Math.abs(gap))}</b>}
      </div>
      <p className="hint">첫 충전은 오늘이에요. 매번 충전한 날에 모두 쓴다고 가정해요.</p>
      {fromLedger && current !== retained && <p className="hint">마지막 회차까지 기존 실적 중 {cash(current - retained)}가 만료돼요. 이월액을 반영했어요.</p>}
      {!fromLedger && current > 0 && <p className="hint">직접 입력한 실적은 만료일을 알 수 없어 유지된다고 가정해요.</p>}
    </section>
  );
}

export function InstallmentSummary({ plan, selected, charges }) {
  const { rows, needed } = plan;
  const row = rows[selected];
  const discounts = charges.filter(r => r && !r.disabled && r.benefit !== "points" && +r.rate > 0 && +r.rate <= 100);
  const unlimited = discounts.some(r => !+r.limit && discounts.every(other => +other.rate <= +r.rate));
  const total = rows.reduce((sum, r) => sum + r.amount, 0);
  const cost = plan.cost ?? rows.reduce((sum, r) => sum + r.calc.optTotal, 0);
  const points = rows.reduce((sum, r) => sum + r.calc.alloc.points, 0);
  const cardBonus = rows.reduce((sum, r) => sum + (r.calc.alloc.cardCreditTotal || 0), 0);
  const unit = rows.find(r => r.calc.alloc.points)?.calc.alloc.pointUnit || row.calc.alloc.pointUnit;
  const discount = rows.reduce((sum, r) => sum + r.calc.alloc.discWon, 0);
  return (
    <div className="split-summary">
      <div className="split-figures">
        <div><span>충전액</span><b>{cash(row.amount)}</b></div>
        <div><span>충전 할인</span><b>{won(row.calc.alloc.discWon)}</b></div>
        <div><span>실제 결제액</span><b>{won(row.calc.alloc.realCash)}</b></div>
      </div>
      <div className="split-total">
        <span>전체 {rows.length}회 엠작 실비용</span><b><CostLabel n={cost} /></b>
      </div>
      <div className="hint">총 {cash(total)} 충전 · 합산 할인 {won(discount)}</div>
      {plan.pool?.methods && <div className="hint"><b>전체 최저 조합</b>　{[...new Set(plan.pool.methods)].map(method =>
        plan.pool.methods.flatMap((name, i) => name === method ? [i + 1] : []).join("·") + "회차 " + method
      ).join(" / ")}<br />크레딧을 모아 팔면 회차별 최저 방법과 달라질 수 있어요.</div>}
      {plan.pool?.recovery > 0 && <div className="hint">전체 회차 신규 {plan.pool.earned.toLocaleString()} 크레딧을 모아 판매한 {won(plan.pool.recovery)}을 한 번 차감했어요.</div>}
      {cardBonus > 0 && <div className="hint">카드사 익월 지급 예상 합계 {cardBonus.toLocaleString()} 크레딧 · 실비용 제외</div>}
      {charges.some(r => r?.benefit === "points" && !r.disabled) && <div className="hint">
        카드 적립 예상　이번 회차 <b>{row.calc.alloc.points.toLocaleString()}{unit}</b> · 전체 <b>{points.toLocaleString()}{unit}</b>
      </div>}
      <div className="hint">{unlimited
        ? "최고 할인율에 월 한도가 없어 같은 총액을 나눠도 할인액은 같아요."
        : "같은 달에는 할인·적립 한도를 나눠 쓰고 매달 1일에 다시 받을 수 있어요."}</div>
      {needed > total && <p>목표까지 <b>{cash(needed - total)}</b>가 남아요. 직접 쓸 캐시템 구매 비용은 위 합계에서 제외했어요.</p>}
      {needed < total && <p>목표보다 <b>{cash(total - needed)}</b> 더 충전하는 계획이에요.</p>}
    </div>
  );
}

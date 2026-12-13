import { creditEligible } from "../lib/creditEligibility.js";
import { won } from "../lib/util.js";
import { useMemo, useState } from "react";
import { NumInput } from "./ui.jsx";
import { bestBasket, creditRows, whole } from "../lib/creditShop.js";
import "./creditShop.css";

const num = n => n.toLocaleString("ko-KR");
const meso = n => n < 10000 ? num(n) : n < 1e8 ? num(n / 10000) + "만" : (n / 1e8).toLocaleString("ko-KR", { maximumFractionDigits: 4 }) + "억";

export default function CreditShop({ calc, splitPlan, selected, settings, setSettings, items }) {
  const [scope, setScope] = useState("plan");
  const [search, setSearch] = useState("");
  const full = splitPlan && scope === "all";
  const cash = whole(settings.creditCash);
  const earned = full ? splitPlan.pool?.earned ?? splitPlan.rows.reduce((sum, row) => sum + whole(row.calc.creditTotal), 0)
    : scope === "custom" ? (creditEligible({price: cash}) ? whole(cash * calc.creditRate) : 0)
    : scope === "balance" ? 0 : whole(calc.creditTotal);
  const balance = whole(settings.creditBalance) + earned;
  const quotes = settings.creditQuotes;
  const rows = useMemo(() => creditRows(balance, calc.feePct, quotes, items), [balance, calc.feePct, quotes, items]);
  const best = useMemo(() => bestBasket(balance, rows), [balance, rows]);
  const shown = rows.filter(r => (r.name + (r.alias || "")).replaceAll(" ", "").includes(search.replaceAll(" ", "")));
  const isGift = !full && scope !== "custom" && scope !== "balance" && calc.giftBest && !calc.useItem && calc.remain > 0;
  function changeQuote(name, v) {
    const next = { ...quotes };
    if (v != null) next[name] = +v > 0 ? v : "";
    else delete next[name];
    setSettings({ creditQuotes: next });
  }
  return <section className="credit-shop" aria-label="크레딧샵">
    <div className="cs-head">
      <h3>크레딧샵</h3>
      <select aria-label="크레딧 적립 기준" value={!splitPlan && scope === "all" ? "plan" : scope} onChange={e => setScope(e.target.value)}>
        <option value="plan">{splitPlan ? (selected + 1) + "회차" : "현재"} 최저 비용 기준</option>
        {splitPlan && <option value="all">전체 회차 합산</option>}
        <option value="custom">직접 구매액 입력</option>
        <option value="balance">보유분만 계산</option>
      </select>
    </div>
    <label className="cs-apply">
      <input type="checkbox" checked={settings.includeCredit !== false} onChange={e => setSettings({includeCredit: e.target.checked})} />
      신규 크레딧 판매액을 위 비용 비교에 반영
    </label>
    {scope === "custom" && <p>10캐시 이상 상품을 넥슨캐시로 직접 산 금액만 입력하세요. 선물 금액은 빼 주세요.</p>}
    {scope === "custom" && <label className="cs-custom">적립 대상 구매액 (캐시)
      <NumInput noStepper ariaLabel="크레딧 적립 대상 구매액" value={settings.creditCash} placeholder="예: 800000" onChange={v => setSettings({ creditCash: v })} />
    </label>}
    <div className="cs-sum">
      <div><small>현재 보유</small><NumInput noStepper ariaLabel="현재 보유 크레딧" placeholder="0" value={settings.creditBalance} onChange={v => setSettings({ creditBalance: v })} /></div>
      <span>+</span><div><small>적립 예상{scope !== "balance" && !full && (isGift ? " 0%" : " " + +(calc.creditRate * 100).toFixed(2) + "%")}</small><strong>{num(earned)}</strong></div>
      <span>=</span><div><small>사용 가능</small><strong>{num(balance)}</strong></div>
    </div>
    {isGift && <p>선물은 적립되지 않아요. <button className="cs-link" onClick={() => { setSettings({ creditCash: calc.remain }); setScope("custom"); }}>전액 직접 구매로 계산</button></p>}
    {scope === "custom" || scope === "balance" ? <p>별도 시뮬레이션이에요. 이 금액으로 위 구매 계획이 바뀌지 않아요.</p>
      : settings.includeCredit !== false && <p>{full ? "전체 회차 합계" : "위 실비용"}에 반영한 판매액 <b>{won(full ? splitPlan.pool?.recovery || 0 : calc.creditRecovery)}</b> · 기존 보유분과 카드사 지급분 제외</p>}
    {best?.tooLarge ? <p>1천만 크레딧 초과 시 상품별 결과만 표시해요.</p> : best ?
      <div className="cs-best" aria-live="polite">
        <div>{whole(settings.creditBalance) ? "보유분 포함 실수령" : "추가로 받는 메소"} <strong>+{meso(best.net)} 메소</strong></div>
        <b>{best.counts.map(([name, qty]) => name + " " + num(qty) + "개").join(" + ")}</b>
        <small>입력한 시세 중 최대 · 잔여 {num(best.left)} 크레딧</small>
        <small>판매 {num(best.gross)} − 수수료 {calc.feePct}% ({num(best.gross - best.net)}) = {num(best.net)} 메소</small>
      </div>
      : <p>{balance < 1900 ? "최저가 상품까지 " + num(1900 - balance) + " 크레딧이 더 필요해요." : "살 수 있는 상품의 판매가를 입력하면 가장 많이 받는 조합을 보여드려요."}</p>}
    <details>
      <summary>상품 {rows.length}종 · 경매장 판매가 입력<b>{rows.filter(r => r.qty).length}종 구매 가능</b></summary>
      <input type="search" placeholder="상품 이름 검색" aria-label="크레딧샵 상품 검색" value={search} onChange={e => setSearch(e.target.value)} />
      <p>미사용 상품을 모두 팔 때의 예상액이에요. 경매장 등록 가능 여부와 개당 시세를 직접 확인해 주세요. 위에서 입력한 같은 상품의 시세는 자동으로 가져와요.</p>
      <div className="cs-line cs-label"><span>상품 · 개당 크레딧</span><span>개당 억 메소</span><span>단일 상품 실수령</span></div>
      {shown.map(r => <div key={r.name} className="cs-line">
        <div>{r.name}<small>{num(r.price)} · {r.days ? r.days + "일" : "영구"}</small></div>
        <div><NumInput noStepper ariaLabel={r.name + " 판매가(억 메소)"} value={r.quote} placeholder="시세 입력" onChange={v => changeQuote(r.name, v)} />
          {r.shared && (r.linked ? <small>시세 연동</small> : <button className="cs-link" onClick={() => changeQuote(r.name, null)}>다시 연동</button>)}</div>
        <div><b>{r.total > 0 ? meso(r.total) : "—"}</b><small>{r.qty ? num(r.qty) + "개" : num(r.price - balance) + " 부족"}</small></div>
      </div>)}
      {!shown.length && <p>일치하는 상품이 없어요.</p>}
      <p>각 행은 한 상품만 살 때의 결과로 서로 합산하지 않아요. 상단 조합은 검색과 관계없이 시세가 있는 모든 상품을 비교해요. 위 실비용에는 신규 구매 적립분만 사용해요.</p>
      <a className="cs-link" href="https://maplestory.nexon.com/News/Update/813" target="_blank" rel="noreferrer">상시 판매 목록 확인 ↗</a>
    </details>
  </section>;
}

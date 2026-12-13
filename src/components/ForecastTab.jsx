import GradeDrop from "./GradeDrop.jsx";
import { useState } from "react";
import { TIERS, rulesAt } from "../lib/constants.js";
import { mmdd, estGrade, nowD } from "../lib/util.js";
import { computeForecast } from "../lib/ledger.js";
import { CSelect, CostLabel } from "./ui.jsx";
import { IconTarget } from "./ui/icons.jsx";
import "./ForecastTab.css";

const timingOptions = [
  { value: "weekly", label: "매주" },
  { value: "biweekly", label: "격주" },
  { value: "month1", label: "매월 1일" },
  { value: "monthLast", label: "매월 말일" },
];

const cash = (amount) => Math.round(amount).toLocaleString("ko-KR") + " 캐시";

// 월 단위 결제는 해당 주 안의 지정일만, 주 단위는 오늘부터 가능한 기간을 표시한다.
function paymentDate({ ws, we, i }, timing, today) {
  if (timing === "month1") return mmdd(new Date(we.getFullYear(), we.getMonth(), 1));
  if (timing === "monthLast") return mmdd(new Date(ws.getFullYear(), ws.getMonth() + 1, 0));
  const from = i === 0 ? today : ws;
  return mmdd(from) === mmdd(we) ? mmdd(we) : mmdd(from) + " ~ " + mmdd(we);
}

export default function ForecastTab({ ledger, calc, tiers = TIERS, ruleHistory, initialTier = "4", onAddEntry }) {
  const [selectedTier, setTier] = useState(null);
  const [timing, setTiming] = useState("weekly");
  const [includeThis, setIncludeThis] = useState(false);
  const requestedTier = selectedTier ?? initialTier;
  const tier = tiers[requestedTier] ? requestedTier : tiers.length - 1;
  const target = tiers[tier];
  const tierOptions = tiers.map((t, i) => ({ value: i, label: t.name + " (" + cash(t.amt) + ")" }));
  const today = nowD();
  const mileageOf = (b) => (rulesAt(ruleHistory, b.date).mileageRate || 0) / 100;
  const fc = computeForecast(ledger, mileageOf, +tier, timing, includeThis, calc.optPer10k, tiers, ruleHistory, today);
  const payments = fc.rows.filter((row) => row.charge > 0);
  const next = payments[0];
  const missingRecords = !ledger.buys.length && !ledger.spends.length;
  const costOf = (amount) => amount / 10000 * calc.optPer10k;
  const belowGoal = fc.rows.filter((row) => row.sum < row.required);
  const firstWeek = fc.rows[0];
  const lastWeek = fc.rows[fc.rows.length - 1];

  return (
    <div className="budget forecast">
      <section className="card budget-answer" aria-live="polite">
        {next ? <>
          <div>
            <h2>다음 결제 · {paymentDate(next, timing, today)}</h2>
            <strong className="num">{cash(next.charge)}</strong>
          </div>
          <div><span>예상 실비용</span><strong><CostLabel n={costOf(next.charge)} /></strong></div>
        </> : <strong>13주 동안 추가 결제 없이 {target.name} 이상을 유지할 수 있어요.</strong>}
      </section>

      <aside className="card forecast-settings">
        <h2><IconTarget /> 등급 목표</h2>
        <label>목표 등급</label>
        <CSelect ariaLabel="목표 등급" value={tier} onChange={setTier} options={tierOptions} />
        <label>결제 주기</label>
        <CSelect ariaLabel="결제 주기" value={timing} onChange={setTiming} options={timingOptions} />
        <label className="forecast-start">
          <input type="checkbox" checked={includeThis} onChange={(e) => setIncludeThis(e.target.checked)} />
          이번 주부터 계산
        </label>
        <h2>거래 기록 기준</h2>
        <dl className="forecast-stats">
          <div><dt>현재 예상 등급</dt><dd>{estGrade(fc.C, tiers)}</dd></div>
          <div><dt>최근 13주 실적</dt><dd>{cash(fc.C)}</dd></div>
          <div><dt>블랙 이월 잔여</dt><dd>{cash(fc.balance)}</dd></div>
          <div><dt>지금 {target.name}까지</dt><dd>{fc.immediate > 0 ? cash(fc.immediate) : "목표 달성"}</dd></div>
        </dl>
        <GradeDrop drop={fc.drop} />
      </aside>

      <section className="card budget-result">
        {missingRecords && (
          <div className="forecast-empty">
            <span>등록한 실적이 없어 0캐시부터 계산했어요. 이미 쓴 캐시가 있다면 거래를 추가하세요.</span>
            {onAddEntry && <button className="btn sm" onClick={onAddEntry}>거래 추가</button>}
          </div>
        )}
        <div className="forecast-heading">
          <h2>{target.name} 등급을 위한 결제 일정</h2>
          <span>{mmdd(includeThis ? today : firstWeek.ws)} ~ {mmdd(lastWeek.we)} · 13주</span>
        </div>
        {belowGoal.length > 0 && (
          <p className="forecast-gap">
            {mmdd(belowGoal[0].i === 0 ? today : belowGoal[0].ws)} ~ {mmdd(belowGoal.at(-1).we)}에는
            {" "}{target.name} 기준에 못 미쳐요. 더 일찍 달성하려면 결제 주기를 매주로 바꿔 보세요.
          </p>
        )}
        {payments.length > 0 && (
          <table className="forecast-payments">
            <thead><tr><th>결제일</th><th>쓸 캐시</th><th>예상 실비용</th></tr></thead>
            <tbody>
              {payments.map((row) => (
                <tr key={row.i}>
                  <td>{paymentDate(row, timing, today)}</td>
                  <td className="num">{cash(row.charge)}</td>
                  <td><CostLabel n={costOf(row.charge)} /></td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><th>총 {payments.length}회</th><td className="num">{cash(fc.total)}</td><td><CostLabel n={fc.cost} /></td></tr></tfoot>
          </table>
        )}
        <details>
          <summary>13주 전체 실적과 예상 등급</summary>
          <div className="tblx">
            <table className="forecast-full">
              <thead><tr><th>기간 (목~수)</th><th>결제할 캐시</th><th>13주 누적 실적</th><th>이월 잔여</th><th>예상 등급</th></tr></thead>
              <tbody>
                {fc.rows.map((row) => (
                  <tr key={row.i}>
                    <td>{mmdd(row.ws)} ~ {mmdd(row.we)}</td>
                    <td>{row.charge ? cash(row.charge) : "–"}</td>
                    <td>{cash(row.sum)}</td>
                    <td>{cash(row.balance)}</td>
                    <td>{row.grade}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details>
          <summary>등급별 기준과 부족한 실적</summary>
          <div className="tblx">
            <table className="forecast-full">
              <thead><tr><th>등급</th><th>13주 목표</th><th>주당 평균</th><th>현재 부족분</th></tr></thead>
              <tbody>
                {tiers.map((t) => (
                  <tr key={t.name} className={t === target ? "selected-goal" : ""}>
                    <td>{t.name}</td>
                    <td>{cash(t.amt)}</td>
                    <td>{cash(t.amt / 13)}</td>
                    <td>{t.amt > fc.C ? cash(t.amt - fc.C) : "충족"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <details className="math-detail">
          <summary>계산 과정</summary>
          <p>매주 목요일에 가장 오래된 한 주의 실적이 빠집니다. 다음 결제 기회까지 목표를 유지할 수 있도록 빠질 실적을 미리 더해 계산해요. 블랙 이월액은 부족한 만큼 먼저 사용합니다.</p>
          <p>계산기의 <b>{calc.optMethodName}</b> 기준으로 1만 캐시당 <CostLabel n={calc.optPer10k} />입니다. 실제 비용은 시세와 충전 할인 한도에 따라 달라질 수 있어요.</p>
          <p>거래 기록의 구매와 기타 실적을 합산합니다. 2026년 9월 17일 개편 당시 실적은 오래된 주부터 블랙 기준을 채웠다고 가정합니다.</p>
        </details>
      </section>
    </div>
  );
}

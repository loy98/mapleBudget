import GradeDrop from "../GradeDrop.jsx";
import WeeklyPopover from "./WeeklyPopover.jsx";
import WeeklyTable from "./WeeklyTable.jsx";
import { TIERS } from "../../lib/constants.js";
import { won, pct, eok, mlN, estGrade } from "../../lib/util.js";
import { YMPicker, WeekPicker, StatGroup, CostLabel, PlLabel, Sparkline } from "../ui.jsx";
import { IconTrendUp, IconWallet, IconCoins } from "../ui/icons.jsx";
import { ItemSummary } from "./ItemTables.jsx";

// 통계 카드 — 기간 선택, 추세 차트, 지표 3종, 품목별 누적 요약, 주차별 거래 현황.
// 파생값은 전부 useLedgerDerived 가 계산해 d 로 넘어온다(이 컴포넌트는 그리기만 한다).
export default function StatsPanel({
  d, empty, calc, tiers = TIERS,
  periodMode, setPeriodMode,
  statMonth, setStatMonth,
  statWeek, setStatWeek,
  setCalCursor, setCalMode,
  chartMode, setChartMode,
  addButton, children,
  openWeeks, toggleWeek,
}) {
  const { st, cum, uncashed, measuredRate, rateWon, itemRows, iconOf,
    weekly13, weekly13Labels, weekOptions, periodRange, mvLabel } = d;

  const count = st.buys + st.sells + st.cashes + st.spends;
  const cash = (amount) => Math.round(amount).toLocaleString() + " 캐시";

  return (
    <div className="card">
      <div className="ledger-heading">
        <h2>거래 기록</h2>
        {addButton}
      </div>
      <div className="trendbox">
        <div className="trend-top">
          <div>
            <div className="trend-lbl">최근 13주에 쌓은 실적</div>
            <div className="trend-big">{cash(weekly13.reduce((sum, n) => sum + n, 0))}</div>
          </div>
          <div className="trend-tools">
            <WeeklyPopover grade={estGrade(cum, tiers)}>
              {empty ? <p className="hint">아직 기록한 거래가 없어요.</p> : (
                <WeeklyTable d={d} openWeeks={openWeeks} toggleWeek={toggleWeek}
                  onSelect={(wk) => { setPeriodMode("week"); setStatWeek(wk); }} />
              )}
            </WeeklyPopover>
            <div className="chart-mode">
              <span className="cm-lbl" id="chartModeLbl">그래프 방식</span>
              <div className="chart-toggle" role="group" aria-labelledby="chartModeLbl">
                <button className={chartMode === "line" ? "on" : ""} aria-pressed={chartMode === "line"} onClick={() => setChartMode("line")}>선</button>
                <button className={chartMode === "bars" ? "on" : ""} aria-pressed={chartMode === "bars"} onClick={() => setChartMode("bars")}>막대</button>
              </div>
            </div>
          </div>
        </div>
        <Sparkline
          data={weekly13} labels={weekly13Labels} mode={chartMode} format={cash}
          ariaLabel="최근 13주 실적 변화"
        />
        <GradeDrop drop={d.drop} />
      </div>
      {empty ? <p className="hint">첫 거래를 기록하면 MVP 실적과 손익을 볼 수 있어요.</p> : <>
        <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
          <div className="pseg">
            {[["w13", "최근 13주"], ["all", "전체"], ["month", "특정 월"], ["week", "특정 주차"]].map(([p, l]) => (
              <button key={p} aria-pressed={periodMode === p} className={"pbtn" + (periodMode === p ? " on" : "")} onClick={() => setPeriodMode(p)}>{l}</button>
            ))}
          </div>
          {periodMode === "month" && (
            <YMPicker value={statMonth} anchorLabel={mvLabel.split("-")[0] + "년 " + +mvLabel.split("-")[1] + "월"}
              onChange={(v) => { setStatMonth(v); setCalCursor(new Date(+v.split("-")[0], +v.split("-")[1] - 1, 1)); setCalMode("month"); }} />
          )}
          {periodMode === "week" && (
            <WeekPicker value={statWeek} weeks={weekOptions} onChange={setStatWeek} />
          )}
          <span className="hint">{periodRange}</span>
        </div>
        <dl className={count ? "ledger-numbers" : "ledger-numbers is-empty"}>
          <div><dt>기간 내 MVP 실적</dt><dd>{cash(st.ach)}</dd></div>
          <div><dt>구매에 쓴 돈</dt><dd>{won(st.spend)}</dd></div>
          <div><dt>선물·현금화로 받은 돈</dt><dd>{won(st.giftWon + st.cashWon)}</dd></div>
          <div><dt>엠작 손익{d.hasLegacyRows && " (추정)"}</dt><dd>{st.profit ? <PlLabel p={st.profit} /> : won(0)}</dd></div>
        </dl>
        {!count && periodMode !== "all" && Object.keys(d.days).length > 0 && (
          <p>이 기간에는 거래가 없어요.{" "}
            <button className="linklike" onClick={() => setPeriodMode("all")}>전체 기록 보기</button>
          </p>
        )}
      </>}
      {children}
      {!empty && <>
        <details className="ledger-fold">
          <summary>상세 통계</summary>
          <p>구매에 쓴 돈은 충전 할인을 반영해요. 경매장에서 받은 메소는 현금으로 바꾼 만큼만 손익에 더해요. 기타 실적은 MVP 실적에만 포함해요.</p>
          <div className="sgrid">
            <StatGroup
              icon={<IconTrendUp />} title="MVP 실적과 크레딧" best
              primary={{ label: "현재 등급에 반영된 실적", value: cash(cum) }}
              badge={<>추정 등급 <b>{estGrade(cum, tiers)}</b></>}
              items={[
                { label: "선택한 기간에 쌓은 실적", value: cash(st.ach) },
                { label: "블랙 이월 잔액 추정", value: cash(d.carryBalance) },
                { label: "구매 적립 예상", value: Math.floor(st.creditEarned).toLocaleString() + " 크레딧" },
                { label: "크레딧 사용", value: st.creditUsed.toLocaleString() + " 크레딧" },
                ...(st.mil > 0 ? [{ label: "과거 마일리지 소모", value: mlN(st.mil) }] : []),
              ]}
            />
            <StatGroup
              icon={<IconWallet />} title="현금 내역"
              primary={{ label: "받은 돈에서 구매 비용을 뺀 금액", value: st.profit ? <PlLabel p={st.profit} /> : won(0) }}
              items={[
                { label: "구매 비용", value: <CostLabel n={st.spend} /> },
                { label: "선물로 받은 돈", value: won(st.giftWon) },
                { label: "메소를 팔아 받은 돈", value: won(st.cashWon) },
              ]}
            />
            <StatGroup
              icon={<IconCoins />} title="메소 내역"
              primary={{ label: "아직 현금화하지 않은 메소", value: <>{eok(Math.max(0, uncashed))} <span className="muted u">메소</span></> }}
              items={[
                { label: "판매 메소 (실수령)", value: <>{eok(st.meso)} <span className="muted u">메소</span></> },
                { label: "현금화한 메소", value: <>{eok(st.cashMeso)} <span className="muted u">메소</span></> },
                { label: "현금화율 (현금화/판매)", value: pct(st.ratio * 100) },
              ]}
              hint={uncashed < 0 ? <>현금화가 판매보다 {eok(-uncashed)} 많습니다.</> : undefined}
            />
          </div>
          <p className="hint">
            구매 {st.buys}건 · 판매 {st.sells}건 · 현금화 {st.cashes}건 · 기타 실적 {st.spends}건 ({cash(st.extra)}).
            기타 실적은 MVP 등급에만 반영됩니다. 수수료와 충전 할인은 거래를 기록할 때의 설정을 사용합니다.
            {d.hasLegacyRows && <> 요율이 저장되지 않은 거래에는 현재 수수료 {pct(calc.feePct)}와 충전 할인 {pct(calc.effD * 100)}를 적용해 추정합니다.</>}
          </p>
        </details>
        <details className="ledger-fold">
          <summary>품목별 누적 요약</summary>
          <ItemSummary rows={itemRows} iconOf={iconOf} rateWon={rateWon} measuredRate={measuredRate} />
        </details>
      </>}
    </div>
  );
}

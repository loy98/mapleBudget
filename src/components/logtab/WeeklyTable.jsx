import { Fragment } from "react";
import { eok, fmtD, mmdd, nowD, weekStartThu } from "../../lib/util.js";
import { IconChevron } from "../ui/icons.jsx";
import { ItemSubRow, Qty } from "./ItemTables.jsx";

export default function WeeklyTable({ d, openWeeks, toggleWeek, onSelect }) {
  const { mWeeks, mWeekItems, wkTot, iconOf } = d;
  const currentWeek = fmtD(weekStartThu(nowD()));
  return (
    <>
      <p className="hint">날짜를 누르면 해당 주의 거래만 모아 볼 수 있어요. 화살표로 품목별 수량을 확인하세요.</p>
      <div className="calwrap">
        <table>
          <thead>
            <tr>
              <th className="exph"></th>
              <th className="lh">주 (목~수)</th>
              <th className="qh">구매</th><th className="qh sep">판매</th>
              <th>판매 메소</th><th>현금화 메소</th><th>현금화 필요</th>
            </tr>
          </thead>
          <tbody>
            {mWeeks.map((w, wi) => {
              const wk = fmtD(w.ws), isCur = wk === currentWeek;
              const empty = !w.sold && !w.cashed; // 메소 열 전용 — 개수 열은 각자 0이면 '–'
              const items = mWeekItems[wi];
              const canOpen = items.length > 0;
              const open = canOpen && !!openWeeks[wk];
              const range = mmdd(w.ws) + "~" + mmdd(w.we);
              return (
                <Fragment key={wk}>
                  <tr className={[isCur && "curwk", open && "opened"].filter(Boolean).join(" ")}>
                    <td className="expc">
                      {canOpen && (
                        <button
                          className={"disc xs" + (open ? " on" : "")}
                          aria-expanded={open}
                          aria-label={range + " 품목별 내역 " + (open ? "접기" : "펼치기")}
                          onClick={() => toggleWeek(wk)}
                        >
                          <IconChevron className="caret" />
                        </button>
                      )}
                    </td>
                    <td className="lh">
                      <button className="linklike" onClick={() => onSelect(wk)}>
                        {range}
                      </button>
                      {isCur && <span className="nowtag" style={{ marginLeft: 6 }}>이번 주</span>}
                    </td>
                    <td className="num qty"><Qty n={w.buyQty} /></td>
                    <td className="num qty sep"><Qty n={w.sellQty} /></td>
                    <td className="num">{empty ? "–" : eok(w.sold)}</td>
                    <td className="num">{empty ? "–" : eok(w.cashed)}</td>
                    <td className={"num " + (w.need > 0.0001 ? "bad" : "good")}>{empty ? "–" : eok(w.need)}</td>
                  </tr>
                  {open && items.map((r, ri) => (
                    <ItemSubRow key={wk + "|" + r.name} r={r} icon={iconOf[r.name]} last={ri === items.length - 1} />
                  ))}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="wktot-row">
              <td className="expc"></td>
              <td className="lh">13주 합계</td>
              <td className="num qty"><Qty n={wkTot.buyQty} /></td>
              <td className="num qty sep"><Qty n={wkTot.sellQty} /></td>
              <td className="num">{eok(wkTot.sold)}</td>
              <td className="num">{eok(wkTot.cashed)}</td>
              <td className={"num " + (wkTot.need > 0.0001 ? "bad" : "good")}>{eok(wkTot.need)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </>
  );
}

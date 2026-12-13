import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import CalcTab from "./CalcTab.jsx";
import ForecastTab from "./ForecastTab.jsx";
import PurchasePayment from "./logtab/PurchasePayment.jsx";
import { computeCalc } from "../lib/calc.js";
import { parseCalcState, emptyLedger } from "../lib/storage.js";

it("계산기와 추천 탭에 현행 단위와 이월액을 표시한다", () => {
  const state = parseCalcState(null);
  const calc = computeCalc(state.settings, state.charges, state.items);
  const html = renderToStaticMarkup(<CalcTab {...state} calc={calc} myItems={[]} />);
  expect(html).toContain("선물식 · 1만 캐시당 판매 가격(원)");
  expect(html).not.toContain("선물식 정산 단위");
  expect(html).not.toContain("1캐시 선물 시 실수령 메소");
  expect(html).toContain("메이플크레딧 적립 예상");
  expect(html).not.toContain("마일리지");
  expect(renderToStaticMarkup(<ForecastTab ledger={emptyLedger()} calc={calc} />)).toContain("이월 잔여");
});

it("결제 수단과 선물 회수액을 거래별로 표시한다", () => {
  const form = (row, date, allowMileage) =>
    renderToStaticMarkup(<PurchasePayment row={row} date={date} allowMileage={allowMileage} />);
  expect(form({}, "2026-09-16", true)).not.toContain("크레딧 전액");
  expect(form({}, "2026-10-01", true)).toContain("마일리지 혼합");
  const current = form({ gift: true }, "2026-12-13", false);
  expect(current).toContain("받은 현금 총액");
  expect(current).toContain("크레딧 전액");
  expect(current).not.toContain("마일리지");
});

it("아이템의 빠진 가격을 안내하고 판매가가 채워지면 세 방식 중 최저를 표시한다", () => {
  const state = parseCalcState(null);
  const render = (cash, sell) => {
    const items = [{ name: "가위", cash, sell }];
    const calc = computeCalc(state.settings, state.charges, items);
    return renderToStaticMarkup(<CalcTab {...state} items={items} calc={calc} myItems={[]} />);
  };
  expect(render("", 3.5)).toContain("구매가를 입력");
  expect(render(5900, "")).toContain("판매가를 입력");
  const html = render(5900, 3.5);
  expect(html).toContain("가위 판매");
  expect(html.match(/class="price-row/g)).toHaveLength(3);
  expect(html).toContain("<summary>계산 과정</summary>");
  expect(html).not.toContain("기초 엠작");
});

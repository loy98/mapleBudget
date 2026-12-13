import { addDays, fmtD, nowD } from "../lib/util.js";
import "./GradeDrop.css";

function displayDate(date) {
  const year = date.getFullYear();
  const prefix = year === nowD().getFullYear() ? "" : year + "년 ";
  return prefix + (date.getMonth() + 1) + "월 " + date.getDate() + "일";
}

export default function GradeDrop({ drop }) {
  if (!drop) return null;
  const { date, from, to, sum, needed } = drop;
  const deadline = addDays(date, -1);
  return (
    <details className="grade-drop">
      <summary>
        <span>추가 실적이 없으면</span>
        <strong><time dateTime={fmtD(date)}>{displayDate(date)}(목)</time> {from} → {to} 예상</strong>
      </summary>
      <p>
        {from} 유지를 위해 <b>{displayDate(deadline)}(수)까지 {needed.toLocaleString("ko-KR")}캐시</b>를 더 실적으로 채워야 해요.
        {" "}목요일 0시(한국 시간)에 만료 실적을 빼고 이월액을 반영하면 {Math.round(sum).toLocaleString("ko-KR")}캐시가 남을 것으로 예상돼요.
      </p>
    </details>
  );
}

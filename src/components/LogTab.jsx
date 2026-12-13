import { useState } from "react";
import "./LogTab.css";
import { TIERS } from "../lib/constants.js";
import { dateOf, fmtD, todayStr, curMonth, weekStartThu, uid, nowD } from "../lib/util.js";
import { loadCalMode, saveCalMode, deleteLedgerEntry } from "../lib/storage.js";
import { toast } from "../lib/toast.js";
import { useLedgerDerived } from "./logtab/useLedgerDerived.js";
import StatsPanel from "./logtab/StatsPanel.jsx";
import CalendarPanel from "./logtab/CalendarPanel.jsx";
import EntryForm, { EMPTY_DRAFT } from "./logtab/EntryForm.jsx";

// 테스트·외부에서 쓰는 표 컴포넌트는 여기서 재수출(분할 전 import 경로 유지).
export { ItemSubRow, ItemSummary } from "./logtab/ItemTables.jsx";

// 거래 기록 탭 — 뷰 상태를 소유하고 세 패널(통계·달력·입력)에 나눠준다.
// 파생값 계산은 useLedgerDerived, 그리기는 각 패널이 맡는다.
export default function LogTab({ preview = false, startEntry = false, ledger, setLedger, myItems, calc, tiers = TIERS, ruleHistory }) {
  const [sub, setSub] = useState(startEntry ? "entry" : "view");
  const [periodMode, setPeriodMode] = useState("w13");
  const [chartMode, setChartMode] = useState("line"); // 추세 차트: line | bars
  const [statMonth, setStatMonth] = useState(curMonth());
  const [statWeek, setStatWeek] = useState(() => fmtD(weekStartThu(nowD())));
  const [calMode, setCalModeState] = useState(preview ? "mvp" : loadCalMode);
  const [calCursor, setCalCursor] = useState(() => nowD());
  const [selectedDate, setSelectedDate] = useState(null);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [entryDate, setEntryDate] = useState(todayStr);
  const [openWeeks, setOpenWeeks] = useState({}); // 주차별 품목 내역 펼침 상태 (키: 주 시작일)

  const toggleWeek = (wk) => setOpenWeeks((o) => ({ ...o, [wk]: !o[wk] }));
  const setCalMode = (m) => { setCalModeState(m); if (!preview) saveCalMode(m); };

  // ----- 원장 조작 -----
  const patchEntry = (kind, id, patch) =>
    setLedger({ ...ledger, [kind]: ledger[kind].map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  // 삭제 표식을 남겨야 다른 기기로 전파된다. 배열에서 빼기만 하면 그 항목을 아직 가진 기기가 되살린다.
  const delEntry = (kind, id) => setLedger(deleteLedgerEntry(ledger, kind, id));
  // 지금 이 순간의 요율. 거래 행에 함께 저장해야 나중에 설정을 바꿔도 과거 기록이 변하지 않는다.
  const snap = { fee: calc.f, effD: calc.effD };
  const snapFor = (kind) => (kind === "buys" ? { _effD: snap.effD } : kind === "sells" ? { _fee: snap.fee } : null);

  const addEntryOn = (kind, base) => {
    const d = selectedDate || todayStr();
    setLedger({ ...ledger, [kind]: [...ledger[kind], { id: uid(), date: d, ...snapFor(kind), ...base }] });
  };

  const d = useLedgerDerived({ ledger, calc, tiers, myItems, periodMode, statMonth, statWeek, ruleHistory });

  const empty = !Object.keys(d.days).length;
  const calendar = (
    <CalendarPanel
      ledger={ledger} myItems={myItems} d={d}
      calMode={calMode} setCalMode={setCalMode}
      calCursor={calCursor} setCalCursor={setCalCursor}
      selectedDate={selectedDate} setSelectedDate={setSelectedDate}
      patchEntry={patchEntry} delEntry={delEntry} addEntryOn={addEntryOn}
    />
  );
  const addButton = (
    <button className="btn" onClick={() => setSub("entry")}>
      {empty ? "첫 거래 입력" : "+ 거래 입력"}
    </button>
  );

  return (
    <div className="ledger-view">
      {sub === "entry" && <button className="btn ghost" onClick={() => setSub("view")}>← 거래 기록 보기</button>}
      {sub === "view" && (
        <StatsPanel
          d={d} empty={empty} calc={calc} tiers={tiers} addButton={addButton}
          periodMode={periodMode} setPeriodMode={(mode) => { setPeriodMode(mode); setSelectedDate(null); }}
          statMonth={statMonth} setStatMonth={(v) => { setStatMonth(v); setSelectedDate(null); }}
          statWeek={statWeek} setStatWeek={(v) => { setStatWeek(v); setSelectedDate(null); }}
          setCalCursor={setCalCursor} setCalMode={setCalMode}
          chartMode={chartMode} setChartMode={setChartMode}
          openWeeks={openWeeks} toggleWeek={toggleWeek}
        >
          {calendar}
        </StatsPanel>
      )}

      {sub === "entry" && (
        <EntryForm
          draft={draft} setDraft={setDraft} entryDate={entryDate} setEntryDate={setEntryDate}
          myItems={myItems} soldNames={d.soldNames}
          onCommit={(n, date) => {
            if (!d.match(date)) setPeriodMode("all");
            setCalCursor(dateOf(date));
            setSelectedDate(date);
            setSub("view");
            toast.success(date + "에 " + n + "건 저장되었습니다.");
          }}
          ledger={ledger} setLedger={setLedger}
          mileageR={d.env.mileageR({ date: entryDate || todayStr() })} snap={snap}
        />
      )}
    </div>
  );
}

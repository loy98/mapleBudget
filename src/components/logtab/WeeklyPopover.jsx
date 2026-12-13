import { useEffect, useId, useRef, useState } from "react";
import { IconChevron } from "../ui/icons.jsx";
import "./weekly-popover.css";

export default function WeeklyPopover({ grade, children }) {
  const id = useId();
  const root = useRef(null);
  const button = useRef(null);
  const delay = useRef(null);
  const [mode, setMode] = useState("closed");
  const [position, setPosition] = useState({});
  const open = mode !== "closed";

  function dismiss() {
    clearTimeout(delay.current);
    setMode("closed");
    button.current?.focus({ preventScroll: true });
  }

  function place() {
    const trigger = button.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    // 그래프가 화면 아래쪽에 있으면 등급 버튼 위로 펼친다.
    const up = below < 550 && above > below;
    const offset = trigger.offsetTop;
    setPosition({
      "--weekly-top": up ? "auto" : (offset + trigger.offsetHeight + 5) + "px",
      "--weekly-bottom": up ? "calc(100% - " + (offset - 5) + "px)" : "auto",
      "--weekly-room": Math.max(160, (up ? above : below) - 18) + "px",
    });
  }

  useEffect(() => () => clearTimeout(delay.current), []);
  useEffect(() => {
    if (!open) return;
    function outside(event) {
      if (!root.current?.contains(event.target)) setMode("closed");
    }
    function escape(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      dismiss();
    }
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", escape, true);
    window.addEventListener("resize", place);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  return (
    <div ref={root} className="weekly-popover"
      onPointerEnter={(event) => {
        clearTimeout(delay.current);
        if (event.pointerType !== "mouse" || open) return;
        place();
        setMode("hover");
      }}
      onPointerLeave={() => {
        if (mode === "hover") {
          delay.current = setTimeout(() => setMode((prev) => prev === "hover" ? "closed" : prev), 200);
        }
      }}
    >
      <button type="button" ref={button} className="trend-grade weekly-trigger"
        aria-expanded={open} aria-controls={id} aria-describedby={id + "-help"}
        onClick={() => {
          if (mode === "pinned") dismiss();
          else { place(); setMode("pinned"); }
        }}
      >
        현재 추정 등급 <b>{grade}</b><IconChevron aria-hidden="true" />
      </button>
      <span hidden id={id + "-help"}>주차별 거래 현황 열기 또는 닫기</span>
      <section id={id} aria-labelledby={id + "-title"} className="weekly-panel"
        hidden={!open} style={position}
        onClick={(event) => { if (event.target.closest(".linklike")) dismiss(); }}
      >
        <div className="weekly-heading">
          <strong id={id + "-title"}>주차별 거래 현황 (최근 13주)</strong>
          <button type="button" className="btn ghost sm" onClick={dismiss}>닫기</button>
        </div>
        {children}
      </section>
    </div>
  );
}

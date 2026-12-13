// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installAnalytics, referralSource } from "./analytics.js";

describe("계산기 유입 집계", () => {
  let tracker;
  const report = vi.fn();
  const events = () => report.mock.calls.map(([, event]) => event);
  function choose(choice) {
    localStorage.setItem("mvpAnalyticsChoice_v1", choice);
    window.dispatchEvent(new Event("mvp-analytics-preference"));
  }
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    history.replaceState(null, "", "/");
    choose("yes");
  });
  afterEach(() => {
    tracker?.stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
    report.mockClear();
    localStorage.clear();
    sessionStorage.clear();
  });

  it("검색 호스트만 분류하고 인증·유사 도메인은 제외한다", () => {
    expect(referralSource("https://www.google.co.kr/search?q=test")).toBe("google");
    expect(referralSource("https://accounts.google.com/")).toBe("other");
    expect(referralSource("https://google.com.example.org/")).toBe("other");
    expect(referralSource("https://m.search.naver.com/search.naver")).toBe("naver");
    expect(referralSource("")).toBe("direct");
  });

  it("동의 전 조작을 소급하지 않고 철회 시 수집 중단 및 식별자를 삭제한다", () => {
    localStorage.clear();
    tracker = installAnalytics(report);
    tracker.use();
    expect(report).not.toHaveBeenCalled();
    expect(localStorage.length + sessionStorage.length).toBe(0);
    choose("yes");
    expect(events()).toEqual(["visit"]);
    choose("no");
    tracker.use();
    vi.advanceTimersByTime(10000);
    window.dispatchEvent(new Event("pagehide"));
    expect(events()).toEqual(["visit"]);
    expect(localStorage.getItem("mvpAnalyticsVisitor")).toBeNull();
    expect(sessionStorage.getItem("mvpAnalyticsVisit")).toBeNull();
  });

  it("가이드에서 앱으로 이동해도 첫 유입과 방문을 유지하고 사용을 한 번만 기록한다", () => {
    history.replaceState(null, "", "/guide");
    const ref = vi.spyOn(document, "referrer", "get").mockReturnValue("https://search.naver.com/");
    tracker = installAnalytics(report);
    vi.advanceTimersByTime(3000);
    const link = document.createElement("a");
    link.href = "/";
    document.body.append(link);
    window.addEventListener("click", event => event.preventDefault(), { once: true });
    link.click();
    link.remove();
    window.dispatchEvent(new Event("pagehide"));
    tracker.stop();
    history.replaceState(null, "", "/");
    ref.mockReturnValue("https://maplemvpcalculator.com/guide");
    tracker = installAnalytics(report);
    tracker.use();
    tracker.use();
    tracker.login(true);
    vi.advanceTimersByTime(7000);
    window.dispatchEvent(new Event("pagehide"));
    expect(events()).toEqual(["visit", "visit", "use", "visit", "engaged"]);
    const [first] = report.mock.calls[0];
    expect(first).toMatchObject({ landing: "guide", source: "naver" });
    expect(report.mock.calls.every(([visit]) => visit.id === first.id)).toBe(true);
    expect(report.mock.calls[2][2]).toBe(false);
    expect(report.mock.calls[3][2]).toBe(true);
  });

  it("사용 없이 10초 전에 페이지를 떠나면 이탈을 보낸다", () => {
    tracker = installAnalytics(report);
    vi.advanceTimersByTime(9000);
    window.dispatchEvent(new Event("pagehide"));
    expect(events()).toEqual(["visit", "exit"]);
  });

  it("숨김 시간을 체류에서 빼고 장시간 뒤 복귀하면 새 방문을 만든다", () => {
    const state = vi.spyOn(document, "visibilityState", "get");
    function change(value) {
      state.mockReturnValue(value);
      document.dispatchEvent(new Event("visibilitychange"));
    }
    tracker = installAnalytics(report);
    vi.advanceTimersByTime(2000);
    change("hidden");
    vi.advanceTimersByTime(15000);
    expect(events()).toEqual(["visit"]);
    change("visible");
    vi.advanceTimersByTime(8000);
    expect(events()).toEqual(["visit", "visit", "engaged"]);
    change("hidden");
    vi.advanceTimersByTime(31 * 60000);
    change("visible");
    const [first] = report.mock.calls[0];
    const [next] = report.mock.calls.at(-1);
    expect(next.id).not.toBe(first.id);
    expect(next.visitor).toBe(first.visitor);
  });
});

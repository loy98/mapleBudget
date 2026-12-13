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
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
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

  it("철회 시 해당 브라우저 삭제가 실패하면 온라인 복귀 때 재요청한다", async () => {
    const erase = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    tracker = installAnalytics(report, erase);
    const id = report.mock.calls[0][0].visitor;
    choose("no");
    await Promise.resolve();
    expect(erase).toHaveBeenCalledWith(id);
    expect(localStorage.getItem("mvpAnalyticsPendingRemoval")).toContain(id);
    window.dispatchEvent(new Event("online"));
    await Promise.resolve();
    expect(erase).toHaveBeenCalledTimes(2);
    expect(localStorage.getItem("mvpAnalyticsPendingRemoval")).toBeNull();
    expect(events()).toEqual(["visit"]);
  });

  it("실제 요청은 철회 대상 ID만 넣고 다른 필드는 비운다", async () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://analytics.invalid");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "test");
    const request = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", request);
    tracker = installAnalytics();
    const { id } = JSON.parse(localStorage.getItem("mvpAnalyticsVisitor"));
    choose("no");
    await vi.advanceTimersByTimeAsync(0);
    expect(request).toHaveBeenCalledTimes(2);
    const [url, options] = request.mock.calls.at(-1);
    expect(url).toBe("https://analytics.invalid/rest/v1/rpc/track_calculator_visit");
    expect(options).toMatchObject({ method: "POST", credentials: "omit", referrerPolicy: "no-referrer" });
    expect(JSON.parse(options.body)).toEqual({
      p_event: "withdraw", p_visitor_id: id, p_visit_id: null,
      p_source: null, p_landing: null, p_logged_in: null,
    });
    expect(localStorage.getItem("mvpAnalyticsPendingRemoval")).toBeNull();
  });

  it("서버에 남을 수 있는 직전 ID도 철회하고 연결 실패 건만 재시도한다", async () => {
    const previous = { id: crypto.randomUUID(), expires: Date.now() - 1000 };
    localStorage.setItem("mvpAnalyticsVisitor", JSON.stringify(previous));
    const erase = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(true);
    tracker = installAnalytics(report, erase);
    const id = report.mock.calls[0][0].visitor;
    expect(id).not.toBe(previous.id);
    choose("no");
    await vi.advanceTimersByTimeAsync(0);
    expect(erase.mock.calls).toEqual([[id], [previous.id]]);
    expect(JSON.parse(localStorage.getItem("mvpAnalyticsPendingRemoval"))).toEqual([
      { id, until: Date.now() + 90 * 86400_000 },
    ]);
    tracker.stop();
    tracker = installAnalytics(report, erase);
    await vi.advanceTimersByTimeAsync(0);
    expect(erase.mock.calls).toEqual([[id], [previous.id], [id]]);
    expect(localStorage.getItem("mvpAnalyticsPendingRemoval")).toBeNull();
    expect(events()).toEqual(["visit"]);
  });

  it("삭제 대기 기한과 직전 ID의 90일 보관 기간이 지나면 기기에서만 정리한다", () => {
    const old = { id: crypto.randomUUID(), expires: Date.now() - 90 * 86400_000 };
    localStorage.setItem("mvpAnalyticsPrevious", JSON.stringify(old));
    localStorage.setItem("mvpAnalyticsPendingRemoval", JSON.stringify([{ id: crypto.randomUUID(), until: Date.now() }]));
    const erase = vi.fn();
    tracker = installAnalytics(report, erase);
    expect(erase).not.toHaveBeenCalled();
    expect(localStorage.getItem("mvpAnalyticsPendingRemoval")).toBeNull();
    expect(localStorage.getItem("mvpAnalyticsPrevious")).toBeNull();
  });

  it("다른 탭이 철회 후 다시 동의해도 이전 ID로 이벤트를 보내지 않는다", () => {
    tracker = installAnalytics(report);
    const next = { id: crypto.randomUUID(), expires: Date.now() + 90 * 86400_000 };
    localStorage.setItem("mvpAnalyticsVisitor", JSON.stringify(next));
    tracker.login(true);
    tracker.use();
    vi.advanceTimersByTime(10_000);
    expect(events()).toEqual(["visit"]);
    window.dispatchEvent(new Event("mvp-analytics-preference"));
    tracker.use();
    expect(events()).toEqual(["visit", "visit", "use"]);
    expect(report.mock.calls.slice(1).every(([v]) => v.visitor === next.id)).toBe(true);
  });

  it("다른 탭의 ID 발급을 기다리는 동안 철회되면 대기 중인 방문도 전송하지 않는다", async () => {
    const request = vi.fn((_name, run) => Promise.resolve().then(run));
    vi.stubGlobal("navigator", { locks: { request } });
    tracker = installAnalytics(report);
    expect(request).toHaveBeenCalledWith("mvpAnalyticsVisitor", expect.any(Function));
    choose("no");
    await Promise.resolve();
    expect(report).not.toHaveBeenCalled();
    expect(localStorage.getItem("mvpAnalyticsVisitor")).toBeNull();
  });

  it("시행 전에는 저장된 선택이 있어도 통계나 삭제 요청을 시작하지 않는다", () => {
    vi.setSystemTime(new Date("2026-12-20T23:59:59+09:00"));
    const stored = { id: crypto.randomUUID(), expires: Date.now() + 90 * 86400_000 };
    localStorage.setItem("mvpAnalyticsVisitor", JSON.stringify(stored));
    const erase = vi.fn();
    tracker = installAnalytics(report, erase);
    expect(erase).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("삭제 대기열을 저장할 공간이 없으면 원래 ID로 재방문 시 다시 삭제한다", async () => {
    const erase = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    tracker = installAnalytics(report, erase);
    const id = report.mock.calls[0][0].visitor;
    const set = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (key, value) {
      if (key === "mvpAnalyticsPendingRemoval") throw new Error("quota");
      set.call(this, key, value);
    });
    choose("no");
    await Promise.resolve();
    expect(erase).toHaveBeenCalledWith(id);
    expect(localStorage.getItem("mvpAnalyticsVisitor")).toContain(id);
    choose("yes");
    tracker.stop();
    tracker = installAnalytics(report, erase);
    await Promise.resolve();
    expect(erase).toHaveBeenCalledTimes(2);
    expect(erase).toHaveBeenLastCalledWith(id);
    expect(events()).toEqual(["visit", "visit"]);
    expect(report.mock.calls[1][0].visitor).not.toBe(id);
  });

  it("저장 공간이 복구돼도 삭제 요청의 최초 기한을 유지한다", () => {
    choose("no");
    const marker = { id: crypto.randomUUID(), until: Date.now() + 1000 };
    localStorage.setItem("mvpAnalyticsVisitor", JSON.stringify(marker));
    tracker = installAnalytics(report, async () => false);
    expect(JSON.parse(localStorage.getItem("mvpAnalyticsPendingRemoval"))).toEqual([marker]);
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

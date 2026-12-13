import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("이용 통계 동의", () => {
  const choice = () => localStorage.getItem("mvpAnalyticsChoice_v1");
  const accept = "만 14세 이상 · 동의";
  const dialog = () => document.querySelector("dialog#usage-notice[open]");
  const button = (label) => [...document.querySelectorAll("#usage-notice button")]
    .find(element => element.textContent.trim() === label);
  let page;

  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-21T00:00:00+09:00"));
    page = new JSDOM("<body></body>", { url: "https://maplemvpcalculator.com/" });
    for (const key of ["window", "document", "navigator", "location", "localStorage", "Event"]) {
      vi.stubGlobal(key, page.window[key]);
    }
    const prototype = window.HTMLDialogElement.prototype;
    prototype.showModal = function () { this.open = true; };
    prototype.close = function () { this.open = false; };
  });

  afterEach(() => {
    page.window.close();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each(["거부", accept, "Esc", "바깥 클릭"])("%s 선택을 저장하고 창을 닫는다", async (action) => {
    const { hasAnalyticsConsent } = await import("./analyticsConsent.js");
    const panel = dialog();
    expect(panel).not.toBeNull();
    expect(panel.querySelector('a[href="/privacy#analytics"]').textContent).toContain("자세히 보기");
    expect(choice()).toBeNull();
    expect(hasAnalyticsConsent()).toBe(false);
    const changed = vi.fn();
    window.addEventListener("mvp-analytics-preference", changed);
    if (action === "Esc") {
      panel.dispatchEvent(new Event("cancel", { cancelable: true }));
    } else if (action === "바깥 클릭") {
      panel.getBoundingClientRect = () => new window.DOMRect(100, 100, 400, 300);
      panel.dispatchEvent(new window.MouseEvent("click", { clientX: 150, clientY: 160 }));
      expect(choice()).toBeNull();
      panel.dispatchEvent(new window.MouseEvent("click", { clientX: 30, clientY: 20 }));
    } else {
      button(action).click();
    }
    expect(dialog()).toBeNull();
    expect(choice()).toBe(action === accept ? "yes" : "no");
    expect(hasAnalyticsConsent()).toBe(action === accept);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("자세히 보기에서 동의한 뒤 뒤로 돌아오면 이전 팝업을 닫는다", async () => {
    await import("./analyticsConsent.js");
    expect(dialog()).not.toBeNull();
    localStorage.setItem("mvpAnalyticsChoice_v1", "yes");
    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
    expect(dialog()).toBeNull();
  });

  it("시행 직전에는 안내만 표시하고 동의를 받지 않는다", async () => {
    vi.setSystemTime(new Date("2026-12-20T23:59:59+09:00"));
    const { hasAnalyticsConsent } = await import("./analyticsConsent.js");
    expect(document.querySelector("#usage-notice").textContent).toContain("12월 21일");
    expect(document.querySelector("dialog")).toBeNull();
    expect(button(accept)).toBeUndefined();
    expect(hasAnalyticsConsent()).toBe(false);
  });

  it("철회 선택을 저장할 공간이 없어도 기존 동의를 해제한다", async () => {
    document.body.innerHTML = '<section id="analytics-settings"></section>';
    localStorage.setItem("mvpAnalyticsChoice_v1", "yes");
    const { hasAnalyticsConsent } = await import("./analyticsConsent.js");
    const write = vi.spyOn(window.Storage.prototype, "setItem").mockImplementation(() => { throw new Error("quota"); });
    button("동의 철회").click();
    write.mockRestore();
    expect(hasAnalyticsConsent()).toBe(false);
    expect(choice()).toBeNull();
  });

  it.each(["/privacy", "/privacy-20270113"])("%s에서 기존 거부를 바꾸고 다시 철회할 수 있다", async (path) => {
    page.reconfigure({ url: `https://maplemvpcalculator.com${path}#analytics` });
    document.body.innerHTML = '<section id="analytics-settings"></section>';
    localStorage.setItem("mvpAnalyticsChoice_v1", "no");
    const { hasAnalyticsConsent } = await import("./analyticsConsent.js");
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.querySelector("#analytics-settings #usage-notice")).not.toBeNull();
    button(accept).click();
    expect(hasAnalyticsConsent()).toBe(true);
    button("동의 철회").click();
    expect(hasAnalyticsConsent()).toBe(false);
    expect(choice()).toBe("no");
  });

  it("다른 탭에서 철회하면 설정 화면과 통계 수집기에 즉시 알린다", async () => {
    document.body.innerHTML = '<section id="analytics-settings"></section>';
    localStorage.setItem("mvpAnalyticsChoice_v1", "yes");
    const { hasAnalyticsConsent } = await import("./analyticsConsent.js");
    const changed = vi.fn();
    window.addEventListener("mvp-analytics-preference", changed);
    expect(button("동의 철회")).toBeDefined();
    localStorage.setItem("mvpAnalyticsChoice_v1", "no");
    window.dispatchEvent(new window.StorageEvent("storage", { key: "mvpAnalyticsChoice_v1", newValue: "no" }));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(hasAnalyticsConsent()).toBe(false);
    expect(button("동의 철회")).toBeUndefined();
    expect(button(accept)).toBeDefined();
  });
});

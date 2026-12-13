import { hasAnalyticsConsent } from "./analyticsConsent.js";

const VISITOR_KEY = "mvpAnalyticsVisitor";
const VISIT_KEY = "mvpAnalyticsVisit";
const VISITOR_LIFETIME = 90 * 86400_000;
const VISIT_TIMEOUT = 30 * 60_000;
const ENGAGED_MS = 10_000;

export function referralSource(referrer) {
  if (!referrer) return "direct";
  let host;
  try { host = new URL(referrer).hostname; } catch { return "other"; }
  if (/^(?:www\.|m\.)?google\.(?:com|co\.kr|co\.jp|co\.uk|de|fr|ca|com\.au)$/.test(host)) return "google";
  if (/^(?:(?:m\.)?search\.|www\.|m\.)?naver\.com$/.test(host)) return "naver";
  return "other";
}

function read(storage, key) {
  try { return JSON.parse(storage.getItem(key)); } catch { return null; }
}

function send(visit, event, loggedIn) {
  // 인증 세션, URL 및 계산기 입력값은 포함하지 않는다. 종료 직전에도 작은 요청만 보낸다.
  const url = import.meta.env.VITE_SUPABASE_URL;
  const apikey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !apikey) return;
  if (typeof fetch !== "function") return;
  fetch(url + "/rest/v1/rpc/track_calculator_visit", {
    method: "POST", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer",
    headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_visit_id: visit.id, p_visitor_id: visit.visitor,
      p_source: visit.source, p_landing: visit.landing,
      p_event: event, p_logged_in: loggedIn,
    }),
  }).catch(() => {});
}

// 한 탭에서 가이드 → 계산기로 이동하거나 새로고침해도 첫 유입과 누적 노출 시간을 유지한다.
export function installAnalytics(report = send) {
  let visit = null;
  let loggedIn = false;
  let visibleSince = null;
  let internalNavigationAt = null;
  let timer;
  const landing = /^\/guide(?:\.html)?\/?$/.test(location.pathname) ? "guide"
    : ["/", "/index.html"].includes(location.pathname) ? "app" : "other";

  function save() {
    try { sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit)); } catch {}
  }
  function recordTime() {
    clearTimeout(timer);
    if (visibleSince === null) return;
    if (!hasAnalyticsConsent()) return preference();
    const now = Date.now();
    visit.visibleMs += Math.max(0, now - visibleSince);
    visibleSince = now;
    visit.last = now;
    if (!visit.engaged && visit.visibleMs >= ENGAGED_MS) {
      visit.engaged = true;
      report(visit, "engaged", loggedIn);
    }
    save();
  }
  function pause() {
    recordTime();
    visibleSince = null;
  }
  function resume() {
    if (visibleSince !== null || document.visibilityState !== "visible") return;
    if (!hasAnalyticsConsent()) return;
    const now = Date.now();
    try {
      let visitor = read(localStorage, VISITOR_KEY);
      if (!visitor?.id || !(visitor.expires > now)) {
        visitor = { id: crypto.randomUUID(), expires: now + VISITOR_LIFETIME };
        localStorage.setItem(VISITOR_KEY, JSON.stringify(visitor));
      }
      const saved = read(sessionStorage, VISIT_KEY);
      const navigation = performance.getEntriesByType?.("navigation")[0]?.type;
      const returning = visit || navigation === "reload" || navigation === "back_forward";
      const source = returning ? "direct" : referralSource(document.referrer);
      const newSearch = source === "google" || source === "naver";
      if (!newSearch && saved?.visitor === visitor.id && saved.last > now - VISIT_TIMEOUT && saved.id) {
        visit = saved;
      } else {
        visit = {
          id: crypto.randomUUID(), visitor: visitor.id, landing, source,
          visibleMs: 0, engaged: false, used: false,
        };
      }
    } catch { return; }
    visibleSince = now;
    visit.last = now;
    save();
    report(visit, "visit", loggedIn);
    if (!visit.engaged) timer = setTimeout(recordTime, ENGAGED_MS - visit.visibleMs);
  }
  function markNavigation(event) {
    internalNavigationAt = null;
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey ||
        event.shiftKey || event.altKey || !visit) return;
    const link = event.target.closest?.("a[href]");
    if (!link || link.target && link.target !== "_self" || link.origin !== location.origin) return;
    if (link.pathname !== location.pathname) internalNavigationAt = Date.now();
  }
  function pageHide() {
    pause();
    // 같은 탭에서 내부 링크를 따라가는 동안 발생하는 pagehide는 이탈이 아니다.
    if (internalNavigationAt !== null && Date.now() - internalNavigationAt < 2000) return;
    if (visit && !visit.used && !visit.engaged && hasAnalyticsConsent()) {
      report(visit, "exit", loggedIn);
    }
  }
  function preference() {
    if (hasAnalyticsConsent()) return resume();
    clearTimeout(timer);
    visit = null;
    visibleSince = null;
    try { localStorage.removeItem(VISITOR_KEY); } catch {}
    try { sessionStorage.removeItem(VISIT_KEY); } catch {}
  }
  function visibility() {
    if (document.visibilityState === "visible") resume();
    else pause();
  }
  const controller = new AbortController();
  const options = { signal: controller.signal };
  document.addEventListener("visibilitychange", visibility, options);
  document.addEventListener("click", markNavigation, options);
  window.addEventListener("pagehide", pageHide, options);
  window.addEventListener("pageshow", resume, options);
  window.addEventListener("mvp-analytics-preference", preference, options);
  resume();
  return {
    use() {
      if (!visit || visit.used || !hasAnalyticsConsent()) return;
      visit.used = true;
      save();
      report(visit, "use", loggedIn);
    },
    login(value) {
      if (loggedIn === value) return;
      loggedIn = value;
      if (visit && loggedIn && hasAnalyticsConsent()) report(visit, "visit", true);
    },
    stop() {
      clearTimeout(timer);
      controller.abort();
    },
  };
}

export const analytics = import.meta.env.PROD && typeof window !== "undefined"
  && ["maplemvpcalculator.com", "www.maplemvpcalculator.com"].includes(location.hostname)
  ? installAnalytics() : null;

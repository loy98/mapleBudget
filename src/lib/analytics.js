import { hasAnalyticsConsent, readChoice } from "./analyticsConsent.js";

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

const PREVIOUS = "mvpAnalyticsPrevious";
const PENDING = "mvpAnalyticsPendingRemoval";

async function withdraw(id) {
  const url = import.meta.env.VITE_SUPABASE_URL;
  const apikey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !apikey) return false;
  const res = await fetch(url + "/rest/v1/rpc/track_calculator_visit", {
    method: "POST", keepalive: true, credentials: "omit", referrerPolicy: "no-referrer",
    headers: { apikey, "Content-Type": "application/json" },
    body: JSON.stringify({
      p_event: "withdraw", p_visitor_id: id, p_visit_id: null,
      p_source: null, p_landing: null, p_logged_in: null,
    }),
  });
  return res.ok;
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
export function installAnalytics(report = send, erase = report === send ? withdraw : async () => true) {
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
  // 멈춰 있던 탭은 다른 탭의 철회·재동의 이벤트를 뒤늦게 받을 수 있다.
  function currentVisit() {
    if (!visit || !hasAnalyticsConsent()) return false;
    try {
      const visitor = read(localStorage, VISITOR_KEY);
      return visitor?.id === visit.visitor && visitor.expires > Date.now();
    } catch { return false; }
  }
  function recordTime() {
    clearTimeout(timer);
    if (visibleSince === null) return;
    if (!hasAnalyticsConsent()) return preference();
    if (!currentVisit()) return;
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
    // 첫 동의와 90일 교체 시 여러 탭이 동시에 별도 ID를 발급하지 않도록 직렬화한다.
    try {
      if (navigator.locks) {
        void navigator.locks.request(VISITOR_KEY, startVisit).catch(() => {});
        return;
      }
    } catch { return; }
    startVisit();
  }
  function startVisit() {
    if (controller.signal.aborted || document.visibilityState !== "visible") return;
    if (visibleSince !== null && currentVisit()) return;
    if (!hasAnalyticsConsent()) return;
    clearTimeout(timer);
    visibleSince = null;
    const now = Date.now();
    try {
      const previous = read(localStorage, PREVIOUS);
      if (previous?.expires <= now - VISITOR_LIFETIME) localStorage.removeItem(PREVIOUS);
      let visitor = read(localStorage, VISITOR_KEY);
      if (visitor?.until || unsaved.has(visitor?.id)) return;
      if (!visitor?.id || !(visitor.expires > now)) {
        // 직전 ID의 마지막 방문도 아직 서버 보관 기간 안일 수 있다.
        if (visitor?.id && visitor.expires > now - VISITOR_LIFETIME) {
          localStorage.setItem(PREVIOUS, JSON.stringify(visitor));
        }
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
    if (currentVisit() && !visit.used && !visit.engaged) {
      report(visit, "exit", loggedIn);
    }
  }
  function pending() {
    const rows = read(localStorage, PENDING);
    return Array.isArray(rows) ? rows.filter(r => r?.id && r.until > Date.now()) : [];
  }
  // 저장 공간이 부족해도 요청하고, 성공 전까지 원본 키를 재시도용으로 남긴다.
  const unsaved = new Map();
  try {
    for (const key of [VISITOR_KEY, PREVIOUS]) {
      const entry = read(localStorage, key);
      if (entry?.until > Date.now()) unsaved.set(entry.id, entry.until);
      else if (entry?.until) localStorage.removeItem(key);
    }
  } catch { /* 저장소 접근 차단 */ }
  async function retry() {
    for (const [id, until] of unsaved) {
      try {
        if (until > Date.now() && !await erase(id)) continue;
        for (const key of [VISITOR_KEY, PREVIOUS]) {
          if (read(localStorage, key)?.id === id) localStorage.removeItem(key);
        }
        unsaved.delete(id);
        if (hasAnalyticsConsent()) resume();
      } catch { /* 온라인 복귀 때 다시 시도 */ }
    }
    try {
      for (const { id, until } of pending()) {
        try {
          if (until > Date.now() && !await erase(id)) continue;
          const rest = pending().filter(r => r.id !== id);
          if (rest.length) localStorage.setItem(PENDING, JSON.stringify(rest));
          else localStorage.removeItem(PENDING);
        } catch { /* 다른 식별자는 독립적으로 시도한다. */ }
      }
      if (!pending().length) localStorage.removeItem(PENDING);
    } catch { /* 다음 접속 또는 온라인 복귀 때 다시 요청한다. */ }
  }
  function queueRemoval(activeId) {
    const ids = new Set([activeId]);
    try {
      const stored = [read(localStorage, VISITOR_KEY), read(localStorage, PREVIOUS)];
      for (const item of stored) {
        if (item?.expires <= Date.now() - VISITOR_LIFETIME) continue;
        ids.add(item?.id);
      }
      const rows = pending();
      for (const id of ids) {
        if (!id || rows.some(r => r.id === id)) continue;
        const until = stored.find(item => item?.id === id)?.until ?? Date.now() + VISITOR_LIFETIME;
        if (until > Date.now()) rows.push({ id, until });
      }
      if (rows.length) localStorage.setItem(PENDING, JSON.stringify(rows));
      localStorage.removeItem(PREVIOUS);
      localStorage.removeItem(VISITOR_KEY);
      for (const { id } of rows) unsaved.delete(id);
    } catch {
      for (const id of ids) if (id && !unsaved.has(id)) unsaved.set(id, Date.now() + VISITOR_LIFETIME);
      // 추가 공간 없이 기존 항목을 더 짧은 철회 표식으로 바꾼다.
      for (const key of [VISITOR_KEY, PREVIOUS]) {
        try {
          const item = read(localStorage, key);
          if (item?.id && unsaved.has(item.id) && !item.until) {
            localStorage.setItem(key, JSON.stringify({ id: item.id, until: unsaved.get(item.id) }));
          }
        } catch { /* 원본과 메모리 대기열 유지 */ }
      }
    }
  }
  function preference() {
    if (hasAnalyticsConsent()) return resume();
    clearTimeout(timer);
    // 시행 전 또는 추적 거부 신호로 일시 중단된 상태는 명시적 철회와 다르다.
    if (readChoice() !== "yes") queueRemoval(visit?.visitor);
    visit = null;
    visibleSince = null;
    try { sessionStorage.removeItem(VISIT_KEY); } catch {}
    void retry();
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
  window.addEventListener("online", retry, options);
  window.addEventListener("mvp-analytics-preference", preference, options);
  if (hasAnalyticsConsent()) {
    void retry();
    resume();
  } else preference();
  return {
    use() {
      if (!currentVisit() || visit.used) return;
      visit.used = true;
      save();
      report(visit, "use", loggedIn);
    },
    login(value) {
      if (loggedIn === value) return;
      loggedIn = value;
      if (loggedIn && currentVisit()) report(visit, "visit", true);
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

const preferenceKey = "mvpAnalyticsChoice_v1";
const effectiveAt = Date.parse("2026-12-21T00:00:00+09:00");

function readChoice() {
  try {
    return localStorage.getItem(preferenceKey);
  } catch {
    return null;
  }
}

function privacySignal() {
  return navigator.globalPrivacyControl === true || navigator.doNotTrack === "1";
}

export function hasAnalyticsConsent() {
  return Date.now() >= effectiveAt && !privacySignal() && readChoice() === "yes";
}

function showPreferences() {
  const settings = document.getElementById("analytics-settings");
  document.getElementById("usage-notice")?.remove();
  const panel = document.createElement("aside");
  panel.id = "usage-notice";
  panel.setAttribute("aria-label", "이용 통계 설정");
  const description = document.createElement("span");
  panel.append(description);

  function action(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    panel.append(button);
  }

  function choose(value) {
    try {
      localStorage.setItem(preferenceKey, value);
    } catch {
      description.textContent = "브라우저에서 설정을 저장할 수 없어 통계를 시작할 수 없습니다.";
      return;
    }
    window.dispatchEvent(new Event("mvp-analytics-preference"));
    showPreferences();
  }

  const beforeStart = Date.now() < effectiveAt;
  if (beforeStart) {
    description.textContent = "개인정보처리방침 개정 안내 · 12월 21일부터 동의한 경우에만 유입 경로와 계산기 이용 통계를 수집합니다.";
  } else if (privacySignal()) {
    if (!settings) return;
    description.textContent = "브라우저의 추적 거부 설정에 따라 이용 통계 수집이 꺼져 있습니다.";
    if (readChoice() === "yes") action("기존 동의 철회", () => choose("no"));
  } else if (hasAnalyticsConsent()) {
    if (!settings) return;
    description.textContent = "이 브라우저의 이용 통계 수집이 켜져 있습니다.";
    action("동의 철회", () => choose("no"));
  } else {
    if (!settings && readChoice() === "no") return;
    description.textContent = (readChoice() === "no" ? "이용 통계 수집이 꺼져 있습니다. " : "") + "이용 통계 수집에 동의하시겠어요? 검색 유입과 사용률 분석을 위해 무작위 브라우저·방문 ID, 유입 경로와 첫 화면 구분, 로그인·계산기 사용 여부, 10초 체류와 빠른 이탈 여부, 방문 시각을 Supabase에 90일간 보관합니다. 거부해도 모든 기능을 이용할 수 있습니다.";
    action("거부", () => choose("no"));
    action("만 14세 이상 · 동의", () => choose("yes"));
  }
  if (settings) {
    settings.replaceChildren(panel);
  } else {
    const link = document.createElement("a");
    link.href = "/privacy#analytics";
    link.textContent = "자세히 보기";
    description.append(" ", link);
    if (beforeStart) action("닫기", () => panel.remove());
    document.body.prepend(panel);
  }
}

if (typeof window !== "undefined" && /^(www\.)?maplemvpcalculator\.com$/.test(location.hostname)) {
  showPreferences();
  window.addEventListener("storage", (event) => {
    if (event.key !== preferenceKey && event.key !== null) return;
    window.dispatchEvent(new Event("mvp-analytics-preference"));
    showPreferences();
  });
}

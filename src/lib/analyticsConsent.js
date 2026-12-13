const preferenceKey = "mvpAnalyticsChoice_v1";
const effectiveAt = Date.parse("2026-12-21T00:00:00+09:00");

export function readChoice() {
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
  const previous = document.getElementById("usage-notice");
  previous?.close?.();
  previous?.remove();
  const beforeStart = Date.now() < effectiveAt;
  const popup = !settings && !beforeStart;
  const panel = document.createElement(popup ? "dialog" : "aside");
  panel.id = "usage-notice";
  panel.setAttribute("aria-label", "이용 통계 설정");
  const description = document.createElement("span");
  const actions = document.createElement("div");
  actions.className = "usage-actions";
  panel.append(description, actions);

  function action(label, onClick) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    actions.append(button);
  }

  function choose(value) {
    try {
      localStorage.setItem(preferenceKey, value);
    } catch {
      if (value === "no") {
        try { localStorage.removeItem(preferenceKey); } catch { /* 저장소 접근 차단 */ }
        window.dispatchEvent(new Event("mvp-analytics-preference"));
        if (!popup) {
          description.textContent = hasAnalyticsConsent()
            ? "철회를 저장할 수 없습니다. 브라우저에서 사이트 데이터를 삭제해 주세요."
            : "통계 수집을 중단했습니다. 저장 공간 부족으로 다음 방문에 다시 물을 수 있습니다.";
          actions.replaceChildren();
          return;
        }
        panel.close?.();
        panel.remove();
        return;
      }
      description.textContent = "브라우저에서 설정을 저장할 수 없어 통계를 시작할 수 없습니다.";
      return;
    }
    window.dispatchEvent(new Event("mvp-analytics-preference"));
    showPreferences();
  }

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
    const heading = document.createElement("strong");
    heading.id = "usage-heading";
    heading.textContent = "더 나은 계산기를 위한 이용 통계";
    panel.prepend(heading);
    panel.setAttribute("aria-labelledby", heading.id);
    description.id = "usage-description";
    panel.setAttribute("aria-describedby", description.id);
    description.textContent = (readChoice() === "no" ? "이용 통계 수집이 꺼져 있습니다. " : "")
      + "서비스 개선을 위해 방문 경로와 계산기 이용 통계를 수집합니다. 동의하지 않아도 모든 기능을 이용할 수 있습니다.";
    const details = document.createElement("small");
    details.textContent = "무작위 브라우저·방문 ID, 첫 화면, 로그인·사용 여부, 방문 시각, 10초 체류와 빠른 이탈 여부를 최대 90일간 보관합니다. 동의를 철회하면 이 브라우저의 기록 삭제를 요청합니다.";
    description.append(details);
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
    if (popup) {
      panel.addEventListener("cancel", (event) => {
        event.preventDefault();
        choose("no");
      });
      panel.addEventListener("click", (event) => {
        if (event.target !== panel) return;
        const rect = panel.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) choose("no");
      });
      if (typeof panel.showModal === "function") panel.showModal();
      else panel.setAttribute("open", "");
    }
  }
}

if (typeof window !== "undefined" && /^(www\.)?maplemvpcalculator\.com$/.test(location.hostname)) {
  showPreferences();
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) showPreferences();
  });
  window.addEventListener("storage", (event) => {
    if (event.key !== preferenceKey && event.key !== null) return;
    window.dispatchEvent(new Event("mvp-analytics-preference"));
    showPreferences();
  });
}

import { isAllowedIconUrl } from "../../lib/constants.js";

// 기존 아이콘 주소는 저장·동기화할 때 그대로 두고 화면에서만 이모지로 대체한다.
export const IconView = ({ icon }) => {
  // 문자열만 렌더. app_config(DB)에서 온 malformed 아이콘(객체/배열/숫자)이 오면
  // {icon} 을 그대로 렌더할 때 "Objects are not valid as a React child" 크래시가 나므로 여기서 차단.
  if (typeof icon !== "string" || !icon) return null;
  // 앞뒤 공백·개행을 먼저 턴다. `" https://evil.com/x"` 처럼 공백 하나만 붙여도
  // 아래 스킴 판정을 빠져나가 URL 문자열이 화면에 그대로 찍힌다.
  const src = icon.trim();
  if (!src) return null;
  if (isAllowedIconUrl(src)) {
    return <span className="iemoji" title="외부 이미지 불러오기를 잠시 중단했어요.">📦</span>;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) return null;
  return <span className="iemoji">{src}</span>;
};

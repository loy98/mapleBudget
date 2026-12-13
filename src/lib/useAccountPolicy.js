import { useEffect, useState } from "react";

// 계정 삭제 RPC에서도 같은 시행 시각과 화면에서 확인한 삭제 범위를 대조한다.
const cutoff = Date.parse("2027-01-13T00:00:00+09:00");
export const accountPolicyActive = () => Date.now() >= cutoff;

export function useAccountPolicy() {
  const [active, setActive] = useState(accountPolicyActive);
  useEffect(() => {
    let timer;
    function refresh() {
      clearTimeout(timer);
      const remaining = cutoff - Date.now();
      setActive(remaining <= 0);
      if (remaining > 0) timer = setTimeout(refresh, Math.min(remaining, 86400000));
    }
    refresh();
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  return active;
}

// Supabase가 돌려보내는 오류 코드만 분류한다. 원문과 URL은 알림에 넣지 않는다.
// https://supabase.com/docs/guides/auth/redirect-urls#error-handling
export function takeAuthReturnError() {
  const { pathname, search, hash } = window.location;
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.slice(1));
  const hasError = (params) => params.has("error") || params.has("error_code");
  const failure = [fragment, query].find(hasError);
  if (!failure) return null;

  const code = failure.get("error_code");
  const error = failure.get("error");
  // 다시 불러올 때 같은 오류가 반복되지 않도록 오류 필드만 뺀다.
  const clean = (params, original, prefix) => {
    if (!hasError(params)) return original;
    for (const key of ["error", "error_code", "error_description", "error_uri"]) params.delete(key);
    const rest = params.toString();
    return rest ? prefix + rest : "";
  };
  const path = pathname + clean(query, search, "?") + clean(fragment, hash, "#");
  try { window.history.replaceState(window.history.state, "", path); } catch { /* 안내는 계속한다 */ }

  if (code === "otp_expired") return "로그인 링크가 만료됐어요. 새 링크를 받아 다시 시도해 주세요.";
  if (error === "access_denied" || code === "access_denied") {
    return "로그인이 취소되었거나 승인되지 않았어요. 다시 시도해 주세요.";
  }
  return "로그인을 완료하지 못했어요. 잠시 후 다시 시도해 주세요.";
}

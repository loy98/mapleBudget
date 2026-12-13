// 버전이 지정되지 않은 문서만 전환한다. 보관본은 언제든 같은 주소로 볼 수 있다.
function showEffectiveDocument() {
  const page = location.pathname.match(/^\/(privacy|terms)(?:\.html)?\/?$/);
  if (page && Date.now() >= Date.parse("2027-01-13T00:00:00+09:00")) {
    location.replace("/" + page[1] + "-20270113" + location.hash);
  }
}
showEffectiveDocument();
window.addEventListener("pageshow", showEffectiveDocument);
window.addEventListener("focus", showEffectiveDocument);

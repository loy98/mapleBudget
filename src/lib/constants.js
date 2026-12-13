import { tzDateStr } from "./tz.js";

// ===== 도메인 상수 =====
export const TIERS = [
  { name: "브론즈", amt: 150000 },
  { name: "실버", amt: 300000 },
  { name: "골드", amt: 600000 },
  { name: "다이아", amt: 900000 },
  { name: "레드", amt: 1500000 },
  { name: "블랙", amt: 2500000 },
];

// 넥슨 현대카드 Edition2 넥슨팩. 전월 30만원 충족 시 넥슨 게임 월 2만P까지.
// https://card.nexon.com/apply/nx
const NEXON_CARD = { name: "넥슨 현대카드", benefit: "points", cardId: "ed2-pack", eligible: true, rate: 10, limit: 200000 };

// 원격 프리셋과 이전 저장본 모두 구분 값이 없었다. 한도를 직접 바꾼 행은 보존한다.
export function normalizeCharge(row) {
  if (!row || row.cardId || (row.benefit && row.benefit !== "points")) return row;
  if (row.name === "넥슨카드 (할인몰)") return { ...row, name: "넥슨캐시 (할인 구매)" };
  if (row.name === "컬쳐랜드 상품권") return { ...row, name: "문화상품권" };
  if (typeof row.name === "string" && /^넥슨\s*(현대)?카드$/.test(row.name.trim())) {
    const oldDefault = +row.rate === 10 && (+row.limit === 200000 || (!row.benefit && !+row.limit));
    return oldDefault ? { ...row, ...NEXON_CARD } : { ...row, benefit: "points", cardId: "custom" };
  }
  return row;
}

export const CHARGE_METHODS = [
  { name: "정가 (할인 없음)", rate: 0, limit: 0 },
  { name: "문화상품권", rate: 7, limit: 200000 },
  { name: "도서문화상품권", rate: 7, limit: 200000 },
  { name: "넥슨캐시 (할인 구매)", rate: 5.6, limit: 0 },
  NEXON_CARD,
  { name: "직접 입력", rate: 0, limit: 0 },
];

export const MVP_GRADES = ["무등급 (15만 미만)", "브론즈", "실버", "골드", "다이아", "레드", "블랙"];

// ===== 자주 쓰는 아이템의 카테고리 =====
// 기본 목록이 20종을 넘어가면 칩이 한 줄로 쏟아져 아무것도 찾을 수 없다 → 카테고리로 접는다.
// id 는 데이터(로컬·클라우드·app_config)에 저장되므로 **바꾸지 않는다**. label 만 바꿔도 된다.
// 사용자가 직접 만든 아이템·구 데이터에는 cat 이 없다 → itemCat() 이 "etc" 로 떨어뜨린다.
export const ITEM_CATS = [
  { id: "beauty", label: "헤어·성형" },
  { id: "style", label: "코디·스타일" },
  { id: "karma", label: "카르마" },
  { id: "pet", label: "펫" },
  { id: "etc", label: "기타" },
];
export const ITEM_CAT_IDS = ITEM_CATS.map((c) => c.id);
// DB/구 데이터에서 온 cat 은 신뢰하지 않는다. 아는 값이 아니면 "기타".
export const itemCat = (v) => (ITEM_CAT_IDS.includes(v) ? v : "etc");

// 2026년 7월 배포 목록. 이름은 거래 원장의 매칭 키로 유지한다.
// mAllowed는 구버전 거래와 과거 복사본 판정에만 사용한다.
export const CATALOG_JULY_2026 = [
  // --- 카르마 ---
  { name: "플래티넘 카르마의 가위", cash: 5900, mAllowed: true, icon: "✂️", cat: "karma" },
  // --- 헤어·성형 ---
  { name: "프리미엄 헤어 쿠폰", cash: 5500, mAllowed: true, icon: "💇", cat: "beauty" },
  { name: "프리미엄 성형 쿠폰", cash: 3500, mAllowed: true, icon: "💄", cat: "beauty" },
  { name: "로얄 헤어 쿠폰", cash: 5500, mAllowed: true, icon: "💇", cat: "beauty" },
  { name: "로얄 성형외과 쿠폰", cash: 3500, mAllowed: true, icon: "💄", cat: "beauty" },
  { name: "체인지 로얄 헤어 쿠폰", cash: 5500, mAllowed: true, icon: "💇", cat: "beauty" },
  { name: "체인지 로얄 성형외과 쿠폰", cash: 3500, mAllowed: true, icon: "💄", cat: "beauty" },
  { name: "컬러링 프리즘", cash: 5900, mAllowed: true, icon: "🎨", cat: "beauty" },
  { name: "커스텀 믹스 염색 쿠폰", cash: 48000, mAllowed: true, icon: "🎨", cat: "beauty" },
  { name: "밸런스 믹스 염색 쿠폰", cash: 24000, mAllowed: true, icon: "🎨", cat: "beauty" },
  { name: "커스텀 믹스 컬러렌즈", cash: 24000, mAllowed: true, icon: "👁️", cat: "beauty" },
  { name: "밸런스 믹스 컬러렌즈", cash: 12000, mAllowed: true, icon: "👁️", cat: "beauty" },
  // --- 펫 ---
  { name: "원더베리", cash: 5400, mAllowed: false, icon: "🫐", cat: "pet" },
  { name: "루나 크리스탈", cash: 3900, mAllowed: false, icon: "🌙", cat: "pet" },
  { name: "프리미엄 생명의 물", cash: 1800, mAllowed: true, icon: "💧", cat: "pet" },
  // --- 코디·스타일 ---
  { name: "로얄 스타일 쿠폰", cash: 2200, mAllowed: false, icon: "🎀", cat: "style" },
  { name: "로얄 스타일 쿠폰 10개", cash: 22000, mAllowed: false, icon: "🎀", cat: "style" },
  { name: "로얄 스타일 쿠폰 20개", cash: 44000, mAllowed: false, icon: "🎀", cat: "style" },
  { name: "로얄 스타일 쿠폰 45개", cash: 99000, mAllowed: false, icon: "🎀", cat: "style" },
  { name: "플래티넘 애플", cash: 3500, mAllowed: false, icon: "🍎", cat: "style" },
  { name: "플래티넘 애플 33개", cash: 99000, mAllowed: false, icon: "🍎", cat: "style" },
  // --- 기타 ---
  { name: "미라클 서큘레이터", cash: 1900, mAllowed: true, icon: "🔄", cat: "etc" },
  { name: "확성기", cash: 990, mAllowed: true, icon: "📢", cat: "etc" },
];

// 공식 판매가와 묶음 단위의 근거는 docs/cash-shop-2026-12.md 참고.
export const DEFAULT_ITEMS = [
  ...CATALOG_JULY_2026,
  { name: "원더베리 11개", cash: 54000, mAllowed: false, icon: "🫐", cat: "pet" },
  { name: "프리미엄 마스터피스", cash: 1900, mAllowed: false, icon: "🧵", cat: "style" },
  { name: "초이스 헤어 쿠폰", cash: 3500, mAllowed: true, icon: "💇", cat: "beauty" },
  { name: "초이스 성형 쿠폰", cash: 2500, mAllowed: true, icon: "💄", cat: "beauty" },
  { name: "컬러링 프리즘 프로", cash: 25000, mAllowed: true, icon: "🎨", cat: "style" },
  { name: "무기 이펙트 프리즘", cash: 15000, mAllowed: true, icon: "🌈", cat: "style" },
  { name: "추가옵션 전승 스크롤", cash: 49000, mAllowed: false, icon: "📜", cat: "etc" },
  { name: "잠재능력 전승 스크롤", cash: 99000, mAllowed: false, icon: "📜", cat: "etc" },
];

// ===== 아이콘 이미지 호스트 allowlist (B-8) =====
// 아이콘 URL 은 클라우드로 동기화되는 **사용자 입력**이다. 임의 호스트를 허용하면
// 트래킹 픽셀·콘텐츠 스푸핑 표면이 된다(스크립트 실행은 아니지만 요청은 나간다).
// 신뢰 호스트만 <img> 로 로드하고, 나머지는 렌더하지 않는다.
// `public/_headers` 의 CSP `img-src` 도 같은 목록으로 좁혀 브라우저가 한 번 더 막는다.
export const ICON_HOSTS = ["maplestory.io"];

// https 만. 정확히 그 호스트이거나 그 호스트의 서브도메인이어야 한다
// (`evil-maplestory.io` 나 `maplestory.io.evil.com` 이 통과하면 안 된다).
export function isAllowedIconUrl(url) {
  if (typeof url !== "string" || !url) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return ICON_HOSTS.some((h) => host === h || host.endsWith("." + h));
}

export const MILEAGE_ACCRUAL = 0.05;

// MVP 등급은 '최근 13주 누적 넥슨캐시 사용액' 기준. 롤링 창의 길이(주).
// 창 합계는 [i-(N-1) … i] 로 정확히 N개 항이어야 한다.
export const WINDOW_WEEKS = 13;

// 거래 원장의 4개 버킷. 한 곳에서 정의해 병합·정규화·통계가 같은 목록을 쓴다.
export const LEDGER_BUCKETS = ["buys", "sells", "cashes", "spends"];

// 구버전(id 없는) 원장 행의 **결정적 id** 를 만들 때 쓰는 필드 (B-7).
// 로드 시점에 랜덤 id 를 주면, 같은 백업을 두 기기에서 열었을 때 같은 거래가 서로 다른 id 를 얻고
// 합집합 병합이 둘 다 보존해 통계가 2배가 된다. 내용에서 id 를 유도하면 두 기기가 같은 답을 낸다.
//
// 요율 스냅샷(_fee/_effD)은 넣지 않는다 — 구 데이터에는 없고, 나중에 붙어도 id 가 흔들리면 안 된다.
// 타입은 아래 표로 정규화한다("3" 과 3 이 다른 id 를 만들지 않게).
export const LEDGER_ID_FIELDS = {
  buys: [["date", "s"], ["item", "s"], ["qty", "n"], ["price", "n"], ["mil", "b"]],
  sells: [["date", "s"], ["item", "s"], ["qty", "n"], ["meso", "n"]],
  cashes: [["date", "s"], ["meso", "n"], ["rate", "n"], ["won", "n"]],
  spends: [["date", "s"], ["amount", "n"], ["memo", "s"]],
};

// ===== 자주 쓰는 아이템의 결정적 id (B-2b) =====
// **id 가 없는 아이템**(구 데이터·기본 목록)에 id 를 유도할 때 쓰는 필드. 아이템의 정체성은 이름이다.
// 이미 id 가 있으면 그대로 둔다 → 이름을 바꿔도 같은 아이템이다(id 는 한 번 정해지면 바뀌지 않는다).
// 그 규칙 덕에 이름 입력 중 React key 가 바뀌어 리마운트되는 일이 없다.
// 대가: 두 기기가 각자 새로 만든 같은 이름의 아이템은 id 가 달라 둘 다 남는다(표시 중복).
export const MY_ITEM_ID_FIELDS = [["name", "s"]];

// 아이템 삭제 표식은 거래 삭제 표식과 **같은 맵**(`ledger.deleted`)에 네임스페이스를 붙여 넣는다.
// 이유: (1) DB 스키마·JSONB 형태를 바꾸지 않는다, (2) 표식을 모르는 구버전 탭도 **모르는 키를 그대로 보존해
// 업로드하므로**, 신버전 기기가 만든 삭제가 구버전 탭을 거쳐도 살아남는다,
// (3) TTL·개수 상한·병합 로직을 그대로 재사용한다.
//
// ⚠️ (2)는 '구버전 탭이 만든 삭제도 전파된다'는 뜻이 **아니다**. 구버전 탭은 표식을 만들지 못하고
// 배열만 줄여 올리므로, 그 삭제는 합집합 병합에서 부활한다. B-2b 이전에도 결과는 같았다
// (그때는 my_items 가 LWW 였고 클라우드의 `[]` 는 '데이터 없음'으로 취급돼 로컬이 이겼다) → 회귀는 아니다.
// 구버전 탭은 서비스워커 자동 갱신으로 곧 사라진다.
//
// 대가: '원장 삭제 로그'에 아이템 삭제가 섞인다. 그래서 접두사로 분명히 구분한다.
export const ITEM_TOMBSTONE_PREFIX = "item:";

// 삭제 표식(tombstone) 보존 기간(일).
// 삭제는 '없음'이라서 id 합집합 병합으로는 표현할 수 없다 → 삭제된 id 를 명시적으로 기록해 전파한다.
// 영구 보존하면 원장 blob 이 무한히 커지므로 만료시킨다. 대가: 이 기간보다 오래 오프라인이던 기기가
// 삭제된 항목을 아직 들고 있으면 그 항목이 되살아난다. 1년이면 실사용에서 사실상 발생하지 않는다.
export const TOMBSTONE_TTL_DAYS = 365;

// 삭제 표식 개수 상한. TTL 정리는 신뢰 가능한 서버 시각이 있을 때만 하므로(기기 시계를 믿지 않는다),
// 클라우드 병합이 없는 게스트는 표식이 무한히 쌓인다. 개수 상한은 시계와 무관하게(상대 순서만 사용)
// 증가를 묶는다. 넘치면 오래된 것부터 버린다 — 오래된 표식일수록 아직 그 항목을 든 기기가 있을 확률이 낮다.
export const TOMBSTONE_MAX = 2000;

// ===== 게임 규칙(rules) =====
// 시세가 아니라 넥슨이 정하는 '규칙'이라 사용자가 편집하지 않는다. 따라서 settings(사용자 소유)가 아니라
// 순수 함수의 인자로 흘려보낸다 — 전역 상태를 읽지 않으므로 computeCalc/estGrade 는 순수하게 남는다.
// app_config.config.rules 로 덮어쓸 수 있고(재배포 없이 대응), fetch 실패·malformed 면 아래 기본값.
//   feeMvp  : MVP 실버 이상 또는 프리미엄 PC방일 때 경매장 수수료(%)
//   feeBase : 그 외 경매장 수수료(%)
//   mileageAccrual : 넥슨캐시 결제액 대비 마일리지 적립률(0~1)
//   mileageRate    : 아이템 가격 중 마일리지로 결제 가능한 비율(%). 넥슨이 정하는 상한이며
//                    사용자 취향이 아니다. 예전엔 settings 에 있어 사용자가 바꿀 수 있었고,
//                    바꾸는 순간 13주 누적 과금(cum)이 재계산되어 표시 등급까지 흔들렸다.
//   tiers   : MVP 등급별 13주 누적 기준액(오름차순)
export const DEFAULT_RULES = {
  feeMvp: 3,
  feeBase: 5,
  mileageAccrual: 0,
  mileageRate: 0,
  creditAccrual: 0.05,
  tiers: TIERS,
};

export const CREDIT_START = "2026-09-17";
export const MILEAGE_END = "2026-11-19";
const LEGACY_RULES = {
  ...DEFAULT_RULES,
  tiers: TIERS.map((tier) => tier.name === "블랙" ? { ...tier, amt: 3000000 } : tier),
  mileageRate: 30,
  mileageAccrual: MILEAGE_ACCRUAL,
  creditAccrual: 0,
};

// DB에서 온 rules 는 신뢰하지 않는다. 항목별로 검증해 통과한 것만 기본값 위에 얹는다.
// (하나라도 malformed 면 그 키만 버리고 나머지는 적용 — 전체를 버리면 DB 수정의 의미가 없다)
// -0 도 거부한다(`-0 >= 0` 은 true). 수수료·등급 금액에 음의 0이 들어가면 표시·계산이 이상해진다.
const posNum = (v, max) => typeof v === "number" && isFinite(v) && !Object.is(v, -0) && v >= 0 && v <= max;

// 한 벌의 규칙을 기본값 위에 얹는다(발효일은 여기서 다루지 않는다).
function resolveOne(cfg, base) {
  const r = { ...base };
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) return r;
  if (posNum(cfg.feeMvp, 100)) r.feeMvp = cfg.feeMvp;
  if (posNum(cfg.feeBase, 100)) r.feeBase = cfg.feeBase;
  if (posNum(cfg.creditAccrual, 1)) r.creditAccrual = cfg.creditAccrual;
  if (posNum(cfg.mileageAccrual, 1)) r.mileageAccrual = cfg.mileageAccrual;
  // 100% 는 buildPlan 의 achM = cash*(1-mileageR) 를 0으로 만들어 NaN/Infinity 를 유발한다 → 배제.
  if (posNum(cfg.mileageRate, 100) && cfg.mileageRate < 100) r.mileageRate = cfg.mileageRate;
  if (Array.isArray(cfg.tiers) && cfg.tiers.length) {
    // 등급 기준액은 0보다 커야 한다(0이면 무등급과 구분되지 않는다).
    const t = cfg.tiers.filter((x) => x && typeof x.name === "string" && posNum(x.amt, 1e12) && x.amt > 0);
    // estGrade 는 오름차순 순회로 '마지막 통과 등급'을 고른다.
    // 인접 등급 금액이 같으면 앞 등급은 어떤 값으로도 도달할 수 없는 죽은 등급이 되므로 엄격한 증가를 요구한다.
    const ascending = t.every((x, i) => i === 0 || t[i - 1].amt < x.amt);
    if (t.length === cfg.tiers.length && ascending) r.tiers = t;
  }
  return r;
}

// ===== 발효일 있는 규칙 이력 =====
// 넥슨이 수수료율·마일리지 비율을 바꾸면 그 시점 이후 거래만 새 규칙으로 계산해야 한다.
// 단일 규칙만 두면 규칙이 바뀌는 순간 **과거 기록까지 소급해서** 값이 변한다(B-5).
//
// app_config.config.rules 는 두 형태를 모두 받는다:
//   · 객체            → 항상 유효한 단일 규칙(하위 호환)
//   · 배열 [{effectiveFrom:"YYYY-MM-DD", ...}]  → 발효일 오름차순 이력
// 날짜 문자열은 fmtD 와 같은 zero-padded 형식이라 사전식 비교가 곧 시간순 비교다.
const EPOCH = "0000-01-01";
const isDateStr = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);

// 오늘 날짜(KST, zero-padded). util.js 의 todayStr 을 쓰지 않는 이유: util.js 가 constants.js 를 import 해 순환이 된다.
// tz.js 는 의존성이 없어 양쪽이 안전하게 쓴다.
const nowStr = () => tzDateStr();

export function resolveRuleHistory(cfgRules, today = nowStr()) {
  // 기존 단일 DB 설정은 개편 전 값이다. 공식 변경은 발효일부터 해당 필드에만 적용한다.
  // 운영자가 이후 날짜의 설정을 추가하면 그 날짜부터 새 설정을 우선한다.
  const configs = (Array.isArray(cfgRules) ? cfgRules : [cfgRules])
    .filter((entry) => entry && typeof entry === "object" && !Array.isArray(entry))
    .map((entry) => ({ date: isDateStr(entry.effectiveFrom) ? entry.effectiveFrom : EPOCH, entry }))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (configs.length && configs[0].date <= today && configs[0].date < CREDIT_START) {
    configs[0].date = EPOCH;
  }
  const dates = [...new Set([EPOCH, CREDIT_START, MILEAGE_END, ...configs.map((c) => c.date)])].sort();
  let current = LEGACY_RULES;
  return dates.map((date) => {
    if (date === CREDIT_START) {
      const tiers = current.tiers === LEGACY_RULES.tiers ? TIERS :
        current.tiers.map((tier) => tier.name === "블랙" && tier.amt === 3000000 ? { ...tier, amt: 2500000 } : tier);
      current = { ...current, tiers, creditAccrual: 0.05, mileageAccrual: 0 };
    }
    if (date === MILEAGE_END) current = { ...current, mileageRate: 0 };
    const baseline = date < CREDIT_START ? LEGACY_RULES :
      date < MILEAGE_END ? { ...DEFAULT_RULES, mileageRate: 30 } : DEFAULT_RULES;
    for (const config of configs) {
      if (config.date === date) current = resolveOne(config.entry, baseline);
    }
    return { effectiveFrom: date, ...current };
  });
}

// 그 날짜에 유효한 규칙. history 는 발효일 오름차순.
export function rulesAt(history, date) {
  if (!Array.isArray(history) || !history.length) return DEFAULT_RULES;
  const d = isDateStr(date) ? date : EPOCH;
  let found = history[0];
  for (const e of history) { if (e.effectiveFrom <= d) found = e; else break; }
  return found;
}

// 계산기('지금')가 쓰는 규칙. today 를 생략하면 오늘.
export function resolveRules(cfgRules, today = nowStr()) {
  return rulesAt(resolveRuleHistory(cfgRules, today), today);
}

export const SPLITS = [
  { label: "한 번에", n: 1, span: 1 },
  { label: "매달 (2회)", n: 2, span: 2 },
  { label: "매달 (3회)", n: 3, span: 3 },
  { label: "격주 (7회)", n: 7, span: 3 },
  { label: "매주 (13회)", n: 13, span: 3 },
];

export const WD_MVP = ["목", "금", "토", "일", "월", "화", "수"];
export const WD_SUN = ["일", "월", "화", "수", "목", "금", "토"];

// 구 운영 설정이 강제로 배포한 한 쌍에만 적용한다. 임의의 사용자 시세는 숫자 크기로 단위를 추측하지 않는다.
export function legacyMarketDefaults(values) {
  return values.giftMode == null && values.giftCashQuote == null &&
    +values.giftRatio === 7200 && +values.marketRatio === 2650;
}

// 기본 설정값
export const DEFAULT_SETTINGS = {
  chargeVersion: 2,
  includeCredit: true,
  creditBalance: "", creditCash: "", creditQuotes: {},
  mesoRate: 1800,
  giftCashQuote: 7200, // 1만 캐시당 받는 원
  marketRatio: 1e8 / 2650,
  mvpGrade: "0",
  pcRoom: "0",
  // mileageRate 는 넥슨 규칙이므로 여기 없다 → DEFAULT_RULES.mileageRate (app_config 로 덮어씀).
  // 구 저장본에 남아 있어도 parseCalcState 가 DEFAULT_SETTINGS 키만 복사하므로 무시된다.
  milAvail: 30000,
  milCap: 50000,
  goalVersion: 2,
  tierSel: "4",
  tierAmt: 1500000,
  curAchieved: 0,
  // '현재 누적 실적'을 어디서 가져오는가.
  //   "manual" — 사용자가 직접 입력한 curAchieved 를 그대로 쓴다(시나리오만 돌려보는 순수 계산).
  //   "ledger" — 거래 기록 탭의 13주 누적(cumNow)을 쓴다. curAchieved 는 보존만 하고 쓰지 않는다.
  // 기본이 "manual" 인 이유: 기록이 하나도 없는 첫 방문자가 "ledger" 로 시작하면 입력칸이 잠긴 채
  // 0원이 박혀 있어 계산기를 시험해 볼 수가 없다. 기록이 쌓이면 UI 가 전환을 안내한다.
  curSource: "manual",
  months: "0",
  splitAmounts: null, // null이면 균등 분할, 직접 입력하면 회차별 캐시 배열
};

export const DEFAULT_CHARGES = CHARGE_METHODS.slice(1, 5);
export const DEFAULT_CALC_ITEMS = [
  { name: "플래티넘 카르마의 가위", cash: 5900, sell: "", mAllowed: true, mil: false },
];

// 공식 가이드북과 적용 범위는 docs/nexon-cards.md 참고.
// rate는 우대율, baseRate는 한도 초과분, fallbackRate는 실적 미달 시의 적립률(%).
// cap은 월 우대 구간 보상, limit은 그 한도에 도달하는 결제액(원). 0은 무제한.
const edition2 = "https://card.nexon.com/apply/nx";
const maple = "https://card.nexon.com/apply/ms";
const legacy = "https://card.nexon.com/apply/ed1";
const registration = "최초 수령 등록월과 다음 달은 실적이 부족해도 적용돼요.";
const plusNote = "넥슨 PC·넥슨플레이 직접 충전 기준이에요. 월 실적 50만 원과 충전 5만/70만 원을 함께 채우면 다음 달 5천/2만 메이플크레딧을 받아요. 최초 수령 등록월과 다음 달에는 실적 미달 시 50만 원 구간을 선택하세요.";
const exclusions = " 상품권 구매와 무이자 할부는 제외돼요.";

export const NEXON_CARDS = [
  {
    id: "ed2-pack", name: "넥슨 현대카드 Edition2 넥슨팩", minSpend: 300000,
    rate: 10, cap: 20000, unit: "P", url: edition2,
    note: "넥슨 게임 결제액은 전월 실적에 포함돼요. " + registration,
  },
  {
    id: "maple", name: "메이플스토리 현대카드", minSpend: 300000, creditMinSpend: 300000,
    rate: 5, cap: 10000, unit: "넥슨캐시", url: maple,
    note: "넥슨 PC·넥슨플레이 직접 충전 기준이에요. 월 실적 30만 원과 충전 5만 원을 함께 채우면 다음 달 5천 메이플크레딧을 받아요. " + registration,
  },
  {
    id: "maple-plus-50", name: "메이플스토리 현대카드 Plus (50만 이상 100만 미만)", minSpend: 500000, creditMinSpend: 500000,
    rate: 7, cap: 20000, baseRate: 1.2, unit: "넥슨캐시", url: maple, note: plusNote,
  },
  {
    id: "maple-plus-100", name: "메이플스토리 현대카드 Plus (100만 이상)", minSpend: 1000000, creditMinSpend: 500000,
    rate: 7, cap: 50000, baseRate: 1.2, unit: "넥슨캐시", url: maple, note: plusNote,
  },
  {
    id: "ed2-mabi", name: "넥슨 현대카드 Edition2 마비노기 모바일팩", minSpend: 300000,
    rate: 1, cap: 2000, unit: "M캐시",
    url: "https://www.hyundaicard.com/upload/card/T_AWO-20260312-1446-67_가이드북_넥슨%20Ed2_V3.pdf#page=3",
    note: "넥슨 게임 100원당 마비노기 모바일 전용 1 M캐시가 쌓여요. 메이플에서는 쓸 수 없어요. " + registration,
  },
  {
    id: "ed1", name: "넥슨 현대카드 (구형)", minSpend: 300000,
    rate: 2, cap: 200000, baseRate: 0.5, fallbackRate: 0.5, unit: "P", url: legacy,
    note: "전체 가맹점 월 1천만 원까지 기본 0.5%와 추가 1.5%가 적용돼요. 넥슨 게임은 실적에서 빠져요. 신규 발급 다음 달까지는 2%가 적용돼요.",
  },
  {
    id: "unlimited", name: "넥슨 현대카드 UNLIMITED", minSpend: 1000000,
    rate: 3, cap: 0, fallbackRate: 1, unit: "P", url: legacy,
    note: "넥슨 게임 결제액은 전월 실적에서 빠져요. 신규 발급 다음 달까지는 3%가 적용돼요.",
  },
  {
    id: "check", name: "넥슨 현대카드 CHECK", minSpend: 0,
    rate: 0.5, cap: 2500, unit: "P", url: legacy,
    note: "국내 전체 가맹점의 월 이용액 50만 원까지 적립돼요.",
  },
].map(card => ({
  baseRate: 0, fallbackRate: 0, creditMinSpend: 0, ...card, limit: Math.ceil(card.cap * 100 / card.rate),
  note: card.note + exclusions,
}));

export const nexonCard = id => NEXON_CARDS.find(card => card.id === id);
const won = value => Number.isSafeInteger(Math.floor(+value)) && +value > 0 ? Math.floor(+value) : 0;

// 동일 월에 앞서 결제한 금액은 used에 넣는다. 한 회차를 한 건으로 간주한다.
export function cardPoints(id, amount, used = 0, eligible = true, awarded) {
  const card = nexonCard(id);
  const charge = won(amount);
  if (!card || !charge) return 0;
  if (!eligible && card.minSpend) return Math.round(charge * card.fallbackRate / 100);
  if (!card.cap) return Math.round(charge * card.rate / 100);
  const previous = won(used);
  // 회차별 반올림 합은 합산 결제액을 한 번 반올림한 값과 다를 수 있다.
  const previousPoints = awarded ?? Math.round(previous * card.rate / 100);
  const available = Math.max(0, card.cap - previousPoints);
  const excess = charge - Math.min(charge, Math.max(0, card.limit - previous));
  const extra = Math.min(available, Math.round((charge - excess) * card.rate / 100));
  return extra + Math.round(excess * card.baseRate / 100);
}

// 당월 실적과 당월 넥슨캐시 직접 충전액으로 다음 달 지급분을 계산한다.
// 최초 수령 등록월의 실적 미달 예외는 한 번만 적용한다.
export function cardCredit(id, monthlySpend, eligible = true, firstMonth = false) {
  const plus = id === "maple-plus-50" || id === "maple-plus-100";
  if (!plus && id !== "maple") return 0;
  if (!eligible) return firstMonth ? 5000 : 0;
  if (plus && won(monthlySpend) >= 700000) return 20000;
  return won(monthlySpend) >= 50000 ? 5000 : 0;
}

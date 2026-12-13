import { creditProceeds } from "./creditShop.js";
import { cardPoints, cardCredit, nexonCard } from "./nexonCards.js";
import { SPLITS, DEFAULT_RULES, normalizeCharge } from "./constants.js";
import { creditEligible } from "./creditEligibility.js";

// 음수·비유한 입력(구 백업, 편집 중 입력 등)은 유효한 금액으로 사용하지 않는다.
const amount = (v) => Number.isFinite(+v) && +v > 0 ? +v : 0;

// 저장본은 메소/메포, 게임 화면은 메포/1억 메소를 쓴다. 양방향 변환은 같은 역수식이다.
export const convertMarketQuote = (v) => amount(v) ? 1e8 / amount(v) : 0;

// ===== 기본 파라미터 =====
// 메소→원 환산 계수: (원/1억메소) / 1e8
export const mesoS = (mesoRate) => amount(mesoRate) / 1e8;

// 경매장 수수료(%): MVP 실버+ 또는 프리미엄 PC방이면 우대 수수료, 아니면 기본 수수료.
// 수수료율은 넥슨이 정하는 규칙이므로 rules 로 주입받는다(app_config 로 재배포 없이 변경 가능).
// 경매장 수수료 우대를 받는 조건. **이 판정의 진실 원천은 여기 하나뿐이다.**
// CalcTab 이 같은 조건을 재구현하고 있었다 — 한쪽만 고치면 화면의 설명과 실제 계산이 갈라진다.
export const hasFeeBenefit = (mvpGrade, pcRoom) => +mvpGrade >= 2 || +pcRoom === 1;

export function computeFeePct(mvpGrade, pcRoom, rules = DEFAULT_RULES) {
  return hasFeeBenefit(mvpGrade, pcRoom) ? rules.feeMvp : rules.feeBase;
}

// ===== 충전 배분 =====
// 실결제액 최소화가 우선. 즉시할인 → 적립 → 정가 순서. 포인트는 별도 집계한다.
export function allocateCharge(C, M, chargeRows) {
  const rows = (chargeRows || []).map(normalizeCharge).filter((r) => r && !r.disabled && Number.isFinite(+r.rate) && +r.rate >= 0 && +r.rate <= 100 && Number.isFinite(+(r.limit ?? 0)) && +(r.limit ?? 0) >= 0);
  if (!rows.length) return { realCash: C, discWon: 0, disc: 0, points: 0, pointUnit: "P", cardCreditTotal: 0, leftover: C, breakdown: [] };
  const rank = r => r.benefit === "points" && r.priority ? 3 : +r.rate <= 0 ? 0 : r.benefit === "points" ? 1 : 2;
  const sorted = rows.sort((a, b) => rank(b) - rank(a) || b.rate - a.rate);
  let points = 0;
  let left = C,
    discWon = 0;
  const bd = [];
  sorted.forEach((r) => {
    if (left <= 0) return;
    const card = r.benefit === "points" && r.cardId && r.cardId !== "custom" ? nexonCard(r.cardId) : null;
    const cap = !card && r.limit > 0 ? r.limit * M : Infinity;
    const use = Math.min(left, cap);
    if (use > 0) {
      const part = { name: r.name || "방식", use, rate: r.rate };
      if (r.benefit === "points") {
        part.unit = card?.unit || "P";
        part.eligible = r.eligible !== false;
        if (card) {
          const used = r._monthUsed || 0;
          const monthly = Math.floor(use / M);
          const bonus = spend => cardCredit(card.id, spend,
            r.creditEligible === true || spend >= card.creditMinSpend);
          part.points = cardPoints(card.id, monthly, used, part.eligible, r._monthPoints) * M;
          // 월 기준 지급액 차액만 더해 같은 달의 여러 회차에서 중복되지 않게 한다.
          part.cardCredit = (bonus(used + monthly) - bonus(used)) * M;
        } else part.points = Math.round(use * r.rate / 100);
        points += part.points;
      } else {
        discWon += use * r.rate / 100;
      }
      bd.push(part);
      left -= use;
    }
  });
  const dRate = C > 0 ? discWon / C : rank(sorted[0]) === 2 ? sorted[0].rate / 100 : 0;
  const pointUnit = bd.find(b => b.unit)?.unit ?? nexonCard(rows.find(r => r.benefit === "points")?.cardId)?.unit ?? "P";
  const cardCreditTotal = bd.reduce((sum, b) => sum + (b.cardCredit || 0), 0);
  return { realCash: C - discWon, discWon, points, pointUnit, cardCreditTotal, disc: dRate, leftover: Math.max(0, left), breakdown: bd };
}

// 1만원 실적당 순현금 (기초 방식: 비율 rate로 메소 회수)
export const costPer10k = (rate, disc, s) => 10000 * ((1 - disc) - rate * s);

// ===== 이번 달 최적 실행 플랜 =====
export function buildPlan(monthlyAch, availMil, f, s, bestBasic, giftBest, itemList, effD, mileageR, recoveryPerCash = 0) {
  const modes = [];
  modes.push({ label: (giftBest ? "선물식" : "메소마켓") + " 충전", costPerAch: bestBasic / 10000, milPerAch: 0, earnsCredit: creditEligible({ price: monthlyAch, gift: giftBest }), item: false });
  itemList.forEach((it) => {
    const recovered = it.sell * 1e8 * (1 - f) * s;
    modes.push({
      label: "경매장 되팔기 · " + it.name,
      costPerAch: (it.cash * (1 - effD) - recovered) / it.cash - (creditEligible({ price: it.cash }) ? recoveryPerCash : 0),
      milPerAch: 0, earnsCredit: creditEligible({ price: it.cash }), item: true,
    });
    if (it.useMil && mileageR > 0) {
      const achM = it.cash * (1 - mileageR);
      const costM = it.cash * (1 - mileageR) * (1 - effD) - recovered;
      const milM = it.cash * mileageR;
      modes.push({ label: "경매장 · " + it.name + " (마일리지)", costPerAch: costM / achM, milPerAch: milM / achM, earnsCredit: creditEligible({ price: it.cash }), item: true });
    }
  });
  modes.sort((a, b) => a.costPerAch - b.costPerAch);
  let achLeft = monthlyAch,
    milLeft = availMil,
    totalCost = 0,
    milUsed = 0;
  const steps = [];
  for (let i = 0; i < modes.length && achLeft > 1e-6; i++) {
    const m = modes[i];
    let achHere = achLeft;
    if (m.milPerAch > 0) achHere = Math.min(achHere, milLeft / m.milPerAch);
    if (achHere <= 1e-6) continue;
    const costHere = achHere * m.costPerAch,
      milHere = achHere * m.milPerAch;
    totalCost += costHere;
    milUsed += milHere;
    achLeft -= achHere;
    milLeft -= milHere;
    steps.push({ label: m.label, ach: achHere, cost: costHere, mil: milHere, item: m.item, earnsCredit: m.earnsCredit });
  }
  return { steps, totalCost, milUsed, achLeft };
}

// ===== 계산기 전체 파생값 =====
// settings: DEFAULT_SETTINGS 형태, charges: [{name,rate,limit}], items: [{name,cash,sell,mAllowed,mil}]
export function computeCalc(settings, charges, items, rules = DEFAULT_RULES) {
  const s = mesoS(settings.mesoRate);
  const feePct = computeFeePct(settings.mvpGrade, settings.pcRoom, rules);
  const f = feePct / 100;
  const sp = SPLITS[+settings.months || 0] || SPLITS[0];
  const months = sp.span,
    installments = sp.n;
  const target = amount(settings.tierAmt),
    cur = amount(settings.curAchieved);
  const remain = Math.max(0, target - cur);
  const alloc = allocateCharge(remain, months, charges);
  const effD = alloc.disc;
  // 마일리지 결제 비율은 넥슨 규칙(rules)이다. 사용자 설정이 아니다.
  const mileageR = (+rules.mileageRate || 0) / 100;

  const mr = amount(settings.marketRatio);
  const giftRecovery = amount(settings.giftCashQuote);
  const gift = 10000 * (1 - effD) - giftRecovery;
  const market = costPer10k(mr, effD, s);
  // 시세로 팔 수 있는 정수 수량만 환산한다. 거래 수수료는 creditProceeds에서 한 번만 뺀다.
  const purchaseCredits = creditEligible({price: remain / months}) ? remain * (rules.creditAccrual || 0) : 0;
  const creditMeso = mileageR > 0 ? 0 : creditProceeds(purchaseCredits, feePct, settings, items);
  const recoveryPerCash = remain ? creditMeso * s / remain : 0;
  const marketNet = market - recoveryPerCash * 10000;
  const giftBest = gift <= marketNet;
  const bestBasic = Math.min(gift, marketNet);
  const netRate = bestBasic / 100;
  const bestTotal = remain * bestBasic / 10000;

  // 아이템 행별 계산
  let sumAch = 0,
    sumCost = 0,
    bestPer = Infinity,
    bestName = "–",
    milNeed = 0;
  const itemList = [];
  const itemRows = items.map((it) => {
    const cash = amount(it.cash),
      sellEok = amount(it.sell);
    const useM = it.mAllowed !== false && !!it.mil;
    const nm = it.name || "(무명)";
    if (cash && sellEok > 0) itemList.push({ name: nm, cash, sell: sellEok, mAllowed: it.mAllowed !== false, useMil: useM });
    if (!cash) return { empty: true };
    const mRate = useM ? mileageR : 0;
    if (useM) milNeed += cash * mRate;
    const cashPortion = cash * (1 - mRate),
      realCost = cashPortion * (1 - effD),
      ach = cashPortion;
    const recoveredItem = sellEok * 1e8 * (1 - f) * s;
    const profit = recoveredItem - realCost;
    const breakEok = realCost / ((1 - f) * s) / 1e8;
    const creditPerCash = creditEligible({price: cash}) ? recoveryPerCash : 0;
    const rawPer = ach > 0 ? (realCost - recoveredItem) / ach * 10000 : NaN;
    const perCost = rawPer - creditPerCash * 10000;
    const recRate = realCost > 0 ? (recoveredItem / realCost) * 100 : NaN;
    sumAch += ach;
    sumCost += realCost - recoveredItem;
    return { empty: false, rawPer, earnsCredit: creditEligible({price: cash}), breakEok, recoveredItem, profit, perCost, recRate, name: nm, sellEok };
  });
  itemRows.forEach((r) => {
    if (!r.empty && r.sellEok > 0 && r.perCost < bestPer) {
      bestPer = r.perCost;
      bestName = r.name;
    }
  });
  itemRows.forEach((r) => {
    r.win = !r.empty && r.name === bestName && isFinite(bestPer) && r.perCost === bestPer;
  });

  // 마일리지
  const milCap = amount(settings.milCap),
    milAvail = amount(settings.milAvail);
  const monthlyCharge = remain / months;
  const rawMonth = monthlyCharge * rules.mileageAccrual;
  const capM = milCap > 0 ? milCap : Infinity;
  const earnPerMonth = Math.min(rawMonth, capM);

  // 이번 달 플랜
  const monthlyAch = remain / months;
  const plan = buildPlan(monthlyAch, milAvail, f, s, bestBasic, giftBest, itemList, effD, mileageR, recoveryPerCash);

  // 총비용·요약·월간 표가 같은 예산과 실행 방식을 사용하도록 월 플랜에서 집계한다.
  const optTotal = plan.totalCost * months;
  const optPer10k = remain > 0 ? optTotal / remain * 10000 : Math.min(bestBasic, bestPer);
  const useItem = plan.steps.some((step) => step.item);
  const basicName = giftBest ? "선물식" : "메소마켓";
  const optMethodName = plan.steps.length > 1 ? "혼합 구매" : plan.steps[0]?.label ?? (bestPer < bestBasic ? "경매장 되팔기 · " + bestName : basicName);
  // 메소마켓은 메포 지급 상품을 넥슨캐시로 직접 구매한다고 가정한다.
  // 보유 메포를 사용하거나 선물받은 상품을 쓰는 것 자체로는 적립되지 않는다.
  const creditBase = plan.steps.reduce((sum, step) => sum + (step.earnsCredit ? step.ach : 0), 0);
  const creditPerMonth = creditBase * (rules.creditAccrual || 0);
  const creditTotal = creditPerMonth * months;
  const netCreditMeso = creditTotal > 0 ? creditMeso : 0;
  const creditRecovery = netCreditMeso * s;
  const beforeCredit = optTotal + creditRecovery;

  return {
    marketNet, beforeCredit, creditRecovery, netCreditMeso, creditMeso,
    creditPerMonth, creditTotal, creditRate: rules.creditAccrual || 0,
    s, f, feePct, months, installments, target, cur, remain, alloc, effD, mileageR,
    gift, market, giftBest, bestBasic, giftRecovery, netRate, bestTotal,
    itemRows, sumAch, sumCost, bestPer, bestName, milNeed, itemList,
    useItem, optPer10k, optMethodName, optTotal,
    milCap, milAvail, monthlyCharge, rawMonth, capM, earnPerMonth, earnTotal: earnPerMonth * months,
    monthlyAch, plan,
  };
}

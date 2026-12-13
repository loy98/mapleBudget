import { computeCalc } from "./calc.js";
import { SPLITS, normalizeCharge } from "./constants.js";
import { addDays, fmtD, nowD } from "./util.js";

function paymentDate(today, count, index) {
  if (count === 7 || count === 13) return addDays(today, index * (count === 7 ? 14 : 7));
  // 매번 첫 결제일에서 계산해야 1/31 → 2/28 → 3/31이 된다.
  const date = new Date(today);
  date.setMonth(today.getMonth() + index + 1, 0);
  date.setDate(Math.min(today.getDate(), date.getDate()));
  return date;
}

export function installmentDates(months, today = nowD()) {
  const { n } = SPLITS[+months] || SPLITS[0];
  return Array.from({ length: n }, (_, i) => paymentDate(today, n, i));
}

const cash = (value) => Number.isFinite(+value) && +value > 0 ? Math.round(+value) : 0;

export function buildInstallments(settings, charges, items, rules, remain, today = nowD()) {
  const dates = installmentDates(settings.months, today);
  const n = dates.length;
  const total = cash(remain);
  const equal = Math.floor(total / n);
  const amounts = Array.isArray(settings.splitAmounts) ? settings.splitAmounts : [];
  const methods = (charges || []).map(normalizeCharge);
  let month;
  let used;
  let awarded;
  return dates.map((date, i) => {
    const amount = cash(amounts[i] ?? (i === n - 1 ? total - equal * i : equal));
    const key = fmtD(date).slice(0, 7);
    if (month !== key) {
      month = key;
      used = new Map();
      awarded = new Map();
    }

    // 같은 이름의 결제 수단도 별도 한도다. 배분 중에는 원본 행 번호로 식별한다.
    const available = methods.flatMap((row, index) => {
      if (!row) return [];
      if (row.benefit === "points" && row.cardId && row.cardId !== "custom") {
        return [{ ...row, name: String(index), _monthUsed: used.get(index) || 0, _monthPoints: awarded.get(index) || 0 }];
      }
      const limit = +row.limit > 0 ? +row.limit - (used.get(index) || 0) : row.limit;
      // allocateCharge에서 0은 무제한이므로 소진한 유한 한도는 행 자체를 뺀다.
      if (+row.limit > 0 && limit <= 0) return [];
      return [{ ...row, name: String(index), limit }];
    });
    const single = { ...settings, months: "0", tierAmt: amount, curAchieved: 0 };
    const calc = computeCalc(single, available, items, rules);
    for (const part of calc.alloc.breakdown) {
      const index = +part.name;
      used.set(index, (used.get(index) || 0) + part.use);
      if (part.points) awarded.set(index, (awarded.get(index) || 0) + part.points);
      part.name = methods[index].name || "방식";
    }
    return { date, amount, calc };
  });
}

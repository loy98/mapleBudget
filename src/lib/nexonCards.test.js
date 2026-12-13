import { describe, expect, it } from "vitest";
import { NEXON_CARDS, nexonCard, cardPoints, cardCredit } from "./nexonCards.js";

describe("넥슨 게임 카드 직접 충전", () => {
  it("공식 프리셋의 ID는 고유하고 미등록 카드는 자동 적립하지 않는다", () => {
    expect(NEXON_CARDS[0].id).toBe("ed2-pack");
    expect(new Set(NEXON_CARDS.map(c => c.id)).size).toEqual(NEXON_CARDS.length);
    expect(nexonCard("unknown")).toBeUndefined();
    expect(cardPoints("unknown", 100000)).toBe(0);
    expect(cardPoints("ed2-pack", -1)).toBe(0);
  });

  it("Edition2는 팩별 단위와 매출별 반올림, 공통 월 한도를 반영한다", () => {
    expect(cardPoints("ed2-pack", 10555)).toBe(1056);
    expect(cardPoints("ed2-mabi", 10555)).toBe(106);
    expect(cardPoints("ed2-pack", 800000)).toBe(20000);
    expect(cardPoints("ed2-mabi", 800000)).toBe(2000);
    expect(cardPoints("ed2-pack", 80000, 150000)).toBe(5000);
    expect(cardPoints("ed2-pack", 80000, 0, false)).toBe(0);
    expect(cardCredit("ed2-pack", 800000)).toBe(0);
  });

  it("구형 신용카드의 실적 미달·초과분 기본률과 체크카드의 국내 월 한도를 반영한다", () => {
    expect(cardPoints("ed1", 1000000, 9500000)).toBe(12500);
    expect(cardPoints("ed1", 1000000, 0, false)).toBe(5000);
    expect(cardPoints("unlimited", 15000000)).toBe(450000);
    expect(cardPoints("unlimited", 15000000, 0, false)).toBe(150000);
    expect(cardPoints("check", 600000, 0, false)).toBe(2500);
  });

  it("메이플 일반은 한도 초과분 미적립, Plus는 우대 한도 이후 1.2%를 적립한다", () => {
    expect(cardPoints("maple", 800000)).toBe(10000);
    expect(cardPoints("maple-plus-50", 800000)).toBe(26171);
    expect(cardPoints("maple-plus-100", 800000)).toBe(51029);
    expect(cardPoints("maple-plus-50", 80000, 400000)).toBe(960);
    expect(cardPoints("maple-plus-50", 80000, 400000, false)).toBe(0);
  });

  it("다음 달 메이플크레딧은 당월 실적·충전액으로 판정하며 두 구간을 중복하지 않는다", () => {
    expect(cardCredit("maple", 49999)).toBe(0);
    expect(cardCredit("maple", 50000)).toBe(5000);
    expect(cardCredit("maple", 700000)).toBe(5000);
    expect(cardCredit("maple-plus-50", 699999)).toBe(5000);
    expect(cardCredit("maple-plus-50", 700000)).toBe(20000);
    expect(cardCredit("maple-plus-100", 700000, false)).toBe(0);
    expect(cardCredit("maple", 0, false, true)).toBe(5000);
    expect(cardCredit("maple-plus-50", 700000, false, true)).toBe(5000);
  });
});

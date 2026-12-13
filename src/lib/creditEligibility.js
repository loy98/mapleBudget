import { CREDIT_START } from "./constants.js";

// https://maplestory.nexon.com/Guide/N23GameInformation/Articles/148024
// 10캐시 기준은 묶어서 결제한 총액이 아닌 각 상품의 표시 가격이다.
// 날짜를 생략하는 계산기는 현행 기준, 원장은 거래일 기준으로 판단한다.
export function creditEligible({ price, gift = false, credit = false, date }) {
  return (date === undefined || date >= CREDIT_START)
    && !gift && !credit && Number.isFinite(+price) && +price >= 10;
}

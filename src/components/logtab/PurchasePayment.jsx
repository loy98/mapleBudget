import { NumInput } from "../ui.jsx";
import { CREDIT_START } from "../../lib/constants.js";

function paymentFields(method) {
  return { credit: method === "credit", mil: method === "mil", gift: method === "gift" };
}

export default function PurchasePayment({ row, date, allowMileage, onChange }) {
  const allowCredit = date >= CREDIT_START;
  const value = allowCredit && row.credit ? "credit" : allowMileage && row.mil ? "mil" : row.gift ? "gift" : "cash";
  return (
    <>
      <select style={{ minWidth: 122 }} aria-label="구매 결제 방식" value={value} onChange={(event) => onChange(paymentFields(event.target.value))}>
        <option value="cash">넥슨캐시</option>
        <option value="gift">선물</option>
        {allowCredit && <option value="credit">크레딧 전액</option>}
        {allowMileage && <option value="mil">마일리지 혼합</option>}
      </select>
      {value === "gift" && (
        <label>받은 현금 총액 (원)
          <NumInput noStepper value={row.giftWon ?? ""} onChange={(giftWon) => onChange({ giftWon })} />
        </label>
      )}
    </>
  );
}

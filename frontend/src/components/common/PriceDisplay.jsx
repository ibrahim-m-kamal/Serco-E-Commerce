import { formatMoney } from "../../utils/money.js";

export function PriceDisplay({ amount, currency = "EGP", locale = "ar", className = "" }) {
  return (
    <span className={className} data-testid="price-display">
      {formatMoney(amount, { currency, locale })}
    </span>
  );
}

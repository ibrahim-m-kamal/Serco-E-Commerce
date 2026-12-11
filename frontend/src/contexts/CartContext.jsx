/**
 * CartContext foundation (WP-F01).
 *
 * Strictly minimal safe interface only — backend cart operations, guest cart
 * persistence, cart merge, and checkout belong to WP-F04.
 */
import { createContext, useContext, useMemo, useState } from "react";

const INITIAL_CART_STATE = {
  itemCount: 0,
  lineCount: 0,
};

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const [cartSummary] = useState(INITIAL_CART_STATE);

  const value = useMemo(() => ({ ...cartSummary }), [cartSummary]);

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within CartProvider.");
  }
  return ctx;
}

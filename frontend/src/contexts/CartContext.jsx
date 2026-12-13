/**
 * CartContext (WP-F04): Unified guest + authenticated customer cart state & safe merge orchestration.
 *
 * - Guest cart persisted in localStorage (`toolhub_guest_cart_v1`) with non-sensitive fields only.
 * - Customer cart backed by API-042..046 (server-authoritative pricing & availability).
 * - Admin users cannot add to or manage a customer cart (`canUseCart = false`).
 * - Merge safety: single in-flight guard, never blind auto-retry on network/5xx; on uncertain
 *   merge outcome, fetches GET /api/v1/cart/ and surfaces manual reconciliation controls.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

import {
  addCartItem,
  addGuestCartItem,
  clearGuestCartStorage,
  getCart,
  getGuestCartServerSnapshot,
  getGuestCartSnapshot,
  mergeGuestCart,
  readGuestCart,
  removeCartItem,
  removeGuestCartItem,
  subscribeGuestCart,
  updateCartItem,
  updateGuestCartItemQuantity,
} from "../services/cartService.js";
import { useAuth } from "./AuthContext.jsx";

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const { isInitializing, isAuthenticated, role, account } = useAuth();
  const isCustomer = isAuthenticated && role === "CUSTOMER";
  const isAdmin = isAuthenticated && role === "ADMIN";
  const canUseCart = !isAdmin;

  const guestItems = useSyncExternalStore(
    subscribeGuestCart,
    getGuestCartSnapshot,
    getGuestCartServerSnapshot
  );
  const [prevIsCustomer, setPrevIsCustomer] = useState(isCustomer);
  const [serverCart, setServerCart] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [mergeNotice, setMergeNotice] = useState(null);
  const [mergeUncertain, setMergeUncertain] = useState(false);

  const mergeInFlightRef = useRef(false);
  const lastSyncedAccountIdRef = useRef(null);

  if (prevIsCustomer !== isCustomer) {
    setPrevIsCustomer(isCustomer);
    if (!isCustomer) {
      setServerCart(null);
      setMergeUncertain(false);
      setMergeNotice(null);
      setError(null);
    }
  }

  const refreshCart = useCallback(async () => {
    if (!isCustomer) return null;
    setIsLoading(true);
    setError(null);
    try {
      const cart = await getCart();
      setServerCart(cart);
      return cart;
    } catch (err) {
      setError(err);
      return null;
    } finally {
      setIsLoading(false);
    }
  }, [isCustomer]);

  const executeMerge = useCallback(async (itemsToMerge) => {
    if (mergeInFlightRef.current || !itemsToMerge.length) return null;
    mergeInFlightRef.current = true;
    setIsLoading(true);
    setError(null);
    try {
      const result = await mergeGuestCart(itemsToMerge);
      clearGuestCartStorage();
      setServerCart(result?.cart || null);
      setMergeUncertain(false);
      const dropped = Array.isArray(result?.dropped) ? result.dropped : [];
      const capped = Array.isArray(result?.capped) ? result.capped : [];
      if (dropped.length > 0 || capped.length > 0) {
        setMergeNotice({ dropped, capped });
      } else {
        setMergeNotice(null);
      }
      return result;
    } catch (err) {
      // Never blindly retry or discard guest cart on uncertain failure; fetch server cart for reconciliation.
      setMergeUncertain(true);
      setError(err);
      try {
        const current = await getCart();
        setServerCart(current);
      } catch {
        // Keep existing serverCart state if fallback read also fails.
      }
      return null;
    } finally {
      mergeInFlightRef.current = false;
      setIsLoading(false);
    }
  }, []);

  // Synchronize authenticated customer cart & trigger one-shot guest cart merge on login.
  useEffect(() => {
    if (isInitializing) return;

    if (!isCustomer) {
      lastSyncedAccountIdRef.current = null;
      return;
    }

    const accountKey = account?.id ?? "customer";
    if (lastSyncedAccountIdRef.current === accountKey) return;
    lastSyncedAccountIdRef.current = accountKey;

    const pendingGuest = readGuestCart();
    if (pendingGuest.length > 0) {
      void Promise.resolve().then(() => executeMerge(pendingGuest));
    } else {
      void Promise.resolve().then(() => refreshCart());
    }
  }, [isInitializing, isCustomer, account?.id, executeMerge, refreshCart]);

  const addItem = useCallback(
    async ({ product_id, sku, quantity = 1, name, image_url }) => {
      if (!canUseCart) return null;
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1) return null;

      if (isCustomer) {
        setError(null);
        const updated = await addCartItem({ sku, quantity: qty });
        setServerCart(updated);
        return updated;
      }

      const next = addGuestCartItem(readGuestCart(), {
        product_id,
        sku,
        quantity: qty,
        name,
        image_url,
      });
      return next;
    },
    [canUseCart, isCustomer]
  );

  const updateQuantity = useCallback(
    async (idOrProductId, quantity) => {
      if (!canUseCart) return null;
      const qty = Number(quantity);
      if (!Number.isInteger(qty) || qty < 1) return null;

      if (isCustomer) {
        setError(null);
        const updated = await updateCartItem(idOrProductId, { quantity: qty });
        setServerCart(updated);
        return updated;
      }

      return updateGuestCartItemQuantity(readGuestCart(), idOrProductId, qty);
    },
    [canUseCart, isCustomer]
  );

  const removeItem = useCallback(
    async (idOrProductId) => {
      if (!canUseCart) return null;

      if (isCustomer) {
        setError(null);
        const updated = await removeCartItem(idOrProductId);
        setServerCart(updated);
        return updated;
      }

      return removeGuestCartItem(readGuestCart(), idOrProductId);
    },
    [canUseCart, isCustomer]
  );

  const retryGuestMerge = useCallback(async () => {
    if (!isCustomer) return null;
    const pending = readGuestCart();
    if (!pending.length) {
      setMergeUncertain(false);
      return refreshCart();
    }
    return executeMerge(pending);
  }, [isCustomer, executeMerge, refreshCart]);

  const dismissGuestCart = useCallback(() => {
    clearGuestCartStorage();
    setMergeUncertain(false);
    setError(null);
  }, []);

  const clearMergeNotice = useCallback(() => {
    setMergeNotice(null);
  }, []);

  const clearAfterCheckout = useCallback(() => {
    setServerCart((prev) =>
      prev
        ? {
            ...prev,
            lines: [],
            item_count: 0,
            subtotal: "0.00",
            vat_amount: "0.00",
            total: "0.00",
          }
        : null
    );
  }, []);

  const lines = useMemo(() => {
    if (isCustomer) {
      return Array.isArray(serverCart?.lines) ? serverCart.lines : [];
    }
    return guestItems;
  }, [isCustomer, serverCart, guestItems]);

  const lineCount = lines.length;
  const itemCount = useMemo(() => {
    if (isCustomer && typeof serverCart?.item_count === "number") {
      return serverCart.item_count;
    }
    return lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
  }, [isCustomer, serverCart, lines]);

  const value = useMemo(
    () => ({
      isGuest: !isAuthenticated,
      isCustomer,
      canUseCart,
      lines,
      guestItems,
      serverCart,
      itemCount,
      lineCount,
      isLoading,
      error,
      mergeNotice,
      mergeUncertain,
      addItem,
      updateQuantity,
      removeItem,
      refreshCart,
      retryGuestMerge,
      dismissGuestCart,
      clearMergeNotice,
      clearAfterCheckout,
    }),
    [
      isAuthenticated,
      isCustomer,
      canUseCart,
      lines,
      guestItems,
      serverCart,
      itemCount,
      lineCount,
      isLoading,
      error,
      mergeNotice,
      mergeUncertain,
      addItem,
      updateQuantity,
      removeItem,
      refreshCart,
      retryGuestMerge,
      dismissGuestCart,
      clearMergeNotice,
      clearAfterCheckout,
    ]
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) {
    throw new Error("useCart must be used within CartProvider.");
  }
  return ctx;
}

/**
 * Route metadata and rendering boundary registry (WP-F01).
 */
export const ROUTE_BOUNDARIES = {
  PUBLIC_SSR: "PUBLIC_SSR",
  PRIVATE_CSR: "PRIVATE_CSR",
};

export const PRIVATE_ROUTE_PREFIXES = [
  "/account",
  "/cart",
  "/checkout",
  "/orders",
  "/quotations",
  "/invoices",
  "/admin",
  "/signin",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/reactivate",
];

export function isPrivatePath(pathname) {
  const stripped = (pathname || "/").replace(/^\/(ar|en)/, "") || "/";
  return PRIVATE_ROUTE_PREFIXES.some((prefix) => stripped.startsWith(prefix));
}

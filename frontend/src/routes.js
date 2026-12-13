import { index, route } from "@react-router/dev/routes";

export default [
  index("route-modules/root-redirect.jsx"),
  route(":lang", "route-modules/language-layout.jsx", [
    index("route-modules/storefront/home.jsx"),
    route("products", "route-modules/storefront/products.jsx"),
    route("products/*", "route-modules/storefront/product-detail.jsx"),
    route("cart", "route-modules/storefront/cart.jsx"),
    route("checkout", "route-modules/customer/checkout.jsx"),
    route("orders", "route-modules/customer/orders.jsx"),
    route("orders/:orderNumber", "route-modules/customer/order-detail.jsx"),
    route("invoices", "route-modules/customer/invoices.jsx"),
    route("invoices/:invoiceNumber", "route-modules/customer/invoice-detail.jsx"),
    route("signin", "route-modules/auth/signin.jsx"),
    route("register", "route-modules/auth/register.jsx"),
    route("forgot-password", "route-modules/auth/forgot-password.jsx"),
    route("reset-password/:token", "route-modules/auth/reset-password.jsx"),
    route("confirm-email-change/:token", "route-modules/auth/confirm-email-change.jsx"),
    route("reactivate", "route-modules/auth/reactivate.jsx"),
    route("account/security", "route-modules/customer/account-security.jsx"),
    route("forbidden", "route-modules/errors/forbidden.jsx"),
    route("server-error", "route-modules/errors/server-error.jsx"),
    route("*", "route-modules/errors/not-found.jsx", { id: "localized-not-found" }),
  ]),
  route("*", "route-modules/errors/not-found.jsx", { id: "root-not-found" }),
];

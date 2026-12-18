import { index, layout, route } from "@react-router/dev/routes";

export default [
  index("route-modules/root-redirect.jsx"),
  route(":lang", "route-modules/language-layout.jsx", [
    index("route-modules/storefront/home.jsx"),
    route("checkout", "route-modules/customer/checkout.jsx"),
    layout("route-modules/customer/customer-layout.jsx", [
      route("account", "route-modules/customer/account-overview.jsx"),
      route("products", "route-modules/storefront/products.jsx"),
      route("products/*", "route-modules/storefront/product-detail.jsx"),
      route("cart", "route-modules/storefront/cart.jsx"),
      route("orders", "route-modules/customer/orders.jsx"),
      route("orders/:orderNumber", "route-modules/customer/order-detail.jsx"),
      route("invoices", "route-modules/customer/invoices.jsx"),
      route("invoices/:invoiceNumber", "route-modules/customer/invoice-detail.jsx"),
      route("quotations", "route-modules/customer/quotations.jsx"),
      route("quotations/new", "route-modules/customer/quotation-new.jsx"),
      route("quotations/:quotationNumber", "route-modules/customer/quotation-detail.jsx"),
      route("account/security", "route-modules/customer/account-security.jsx"),
    ]),
    route("signin", "route-modules/auth/signin.jsx"),
    route("register", "route-modules/auth/register.jsx"),
    route("forgot-password", "route-modules/auth/forgot-password.jsx"),
    route("reset-password/:token", "route-modules/auth/reset-password.jsx"),
    route("accept-admin-invitation", "route-modules/auth/accept-admin-invitation.jsx"),
    route("accept-admin-invitation/:token", "route-modules/auth/accept-admin-invitation.jsx", {
      id: "accept-admin-invitation-param",
    }),
    route("confirm-email-change/:token", "route-modules/auth/confirm-email-change.jsx"),
    route("reactivate", "route-modules/auth/reactivate.jsx"),
    route("admin", "route-modules/admin/admin-layout.jsx", [
      index("route-modules/admin/dashboard.jsx"),
      route("products", "route-modules/admin/products.jsx"),
      route("products/new", "route-modules/admin/product-new.jsx"),
      route("products/*", "route-modules/admin/product-detail.jsx"),
      route("categories", "route-modules/admin/categories.jsx"),
      route("inventory", "route-modules/admin/inventory.jsx"),
      route("orders", "route-modules/admin/orders.jsx"),
      route("orders/:orderNumber", "route-modules/admin/order-detail.jsx"),
      route("quotations", "route-modules/admin/quotations.jsx"),
      route("quotations/:quotationNumber", "route-modules/admin/quotation-detail.jsx"),
      route("invoices", "route-modules/admin/invoices.jsx"),
      route("invoices/:invoiceNumber", "route-modules/admin/invoice-detail.jsx"),
      route("customers", "route-modules/admin/customers.jsx", {
        id: "admin-customers",
      }),
      route("customers/:profileId", "route-modules/admin/customer-detail.jsx", {
        id: "admin-customer-detail",
      }),
      route("applications", "route-modules/admin/applications.jsx", {
        id: "admin-applications",
      }),
      route("accounts", "route-modules/admin/accounts.jsx", {
        id: "admin-accounts",
      }),
      route("audit-log", "route-modules/admin/audit-log.jsx", {
        id: "admin-audit-log",
      }),
      route("settings", "route-modules/admin/settings.jsx", {
        id: "admin-settings",
      }),
      route("*", "route-modules/errors/not-found.jsx", { id: "admin-not-found" }),
    ]),
    route("forbidden", "route-modules/errors/forbidden.jsx"),
    route("server-error", "route-modules/errors/server-error.jsx"),
    route("*", "route-modules/errors/not-found.jsx", { id: "localized-not-found" }),
  ]),
  route("*", "route-modules/errors/not-found.jsx", { id: "root-not-found" }),
];

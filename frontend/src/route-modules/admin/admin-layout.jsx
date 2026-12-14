import { useState } from "react";
import { Link, NavLink, Outlet } from "react-router";

import { RequireAuth } from "../../app/RequireAuth.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";

function AdminShellContent() {
  const { locale, t } = useLocale();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems = [
    {
      to: `/${locale}/admin`,
      label: t("admin.nav.dashboard"),
      end: true,
      testId: "admin-nav-dashboard",
    },
    {
      to: `/${locale}/admin/products`,
      label: t("admin.nav.products"),
      end: false,
      testId: "admin-nav-products",
    },
    {
      to: `/${locale}/admin/categories`,
      label: t("admin.nav.categories"),
      end: false,
      testId: "admin-nav-categories",
    },
    {
      to: `/${locale}/admin/inventory`,
      label: t("admin.nav.inventory"),
      end: false,
      testId: "admin-nav-inventory",
    },
    {
      to: `/${locale}/admin/orders`,
      label: t("admin.nav.orders"),
      end: false,
      testId: "admin-nav-orders",
    },
    {
      to: `/${locale}/admin/quotations`,
      label: t("admin.nav.quotations"),
      end: false,
      testId: "admin-nav-quotations",
    },
    {
      to: `/${locale}/admin/invoices`,
      label: t("admin.nav.invoices"),
      end: false,
      testId: "admin-nav-invoices",
    },
    {
      to: `/${locale}/admin/customers`,
      label: t("admin.nav.customers"),
      end: false,
      testId: "admin-nav-customers",
    },
    {
      to: `/${locale}/admin/applications`,
      label: t("admin.nav.applications"),
      end: false,
      testId: "admin-nav-applications",
    },
    {
      to: `/${locale}/admin/accounts`,
      label: t("admin.nav.accounts"),
      end: false,
      testId: "admin-nav-accounts",
    },
    {
      to: `/${locale}/admin/audit-log`,
      label: t("admin.nav.auditLog"),
      end: false,
      testId: "admin-nav-audit-log",
    },
    {
      to: `/${locale}/admin/settings`,
      label: t("admin.nav.settings"),
      end: false,
      testId: "admin-nav-settings",
    },
  ];

  return (
    <div className="th-admin-shell" data-testid="admin-layout">
      <aside className="th-admin-sidebar">
        <div className="d-flex align-items-center justify-content-between mb-3">
          <span className="fw-bold text-dark">{t("admin.shellTitle")}</span>
          <button
            type="button"
            className="btn btn-outline-secondary btn-sm d-lg-none"
            aria-expanded={mobileMenuOpen}
            aria-controls="admin-sidebar-nav"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            data-testid="admin-mobile-toggle"
          >
            {t("admin.toggleMenu")}
          </button>
        </div>

        <nav
          id="admin-sidebar-nav"
          aria-label={t("admin.sidebarLabel")}
          className={`${mobileMenuOpen ? "d-flex" : "d-none"} d-lg-flex flex-column gap-1`}
        >
          {navItems.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              onClick={() => setMobileMenuOpen(false)}
              className={({ isActive }) => `th-admin-nav-link${isActive ? " active" : ""}`}
              data-testid={item.testId}
            >
              {item.label}
            </NavLink>
          ))}
          <hr className="my-2" />
          <Link
            to={`/${locale}/`}
            className="th-admin-nav-link small text-muted"
            data-testid="admin-back-storefront"
          >
            {t("admin.backToStorefront")}
          </Link>
        </nav>
      </aside>

      <div className="min-w-0">
        <Outlet />
      </div>
    </div>
  );
}

export default function AdminLayoutRoute() {
  return (
    <RequireAuth allowedRoles={["ADMIN", "SUPER_ADMIN"]}>
      <AdminShellContent />
    </RequireAuth>
  );
}

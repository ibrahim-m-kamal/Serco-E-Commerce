import { useQuery } from "@tanstack/react-query";
import { motion, MotionConfig, useReducedMotion } from "motion/react";
import { Suspense, useState } from "react";
import {
  FiBox,
  FiClipboard,
  FiFileText,
  FiGlobe,
  FiGrid,
  FiLogOut,
  FiMenu,
  FiPackage,
  FiShield,
  FiShoppingCart,
} from "react-icons/fi";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";

import { NavDrawer } from "../../components/common/NavDrawer.jsx";
import { ThemeSwitcher } from "../../components/common/ThemeSwitcher.jsx";
import { PageSkeleton } from "../../components/skeletons/Skeletons.jsx";
import { AppButton } from "../../components/ui/AppButton.jsx";
import { useAuth } from "../../contexts/AuthContext.jsx";
import { useCart } from "../../contexts/CartContext.jsx";
import { useLocale } from "../../contexts/LocaleContext.jsx";
import { useTheme } from "../../contexts/ThemeContext.jsx";
import { fetchQuotationEligibility, quotationQueryKeys } from "../../services/quotationService.js";
import { notify } from "../../utils/notify.js";

function resolveCustomerDisplayName(user, fallbackLabel) {
  const full = user?.full_name?.trim();
  if (full) return full;
  const combined = [user?.first_name, user?.last_name]
    .map((part) => (typeof part === "string" ? part.trim() : ""))
    .filter(Boolean)
    .join(" ");
  if (combined) return combined;
  const name = user?.name?.trim();
  if (name) return name;
  return fallbackLabel;
}

export default function CustomerLayout() {
  const { locale, t, otherLocale, switchLocale } = useLocale();
  const { preference, resolvedTheme, setPreference } = useTheme();
  const { isAuthenticated, role, user, logout } = useAuth();
  const { itemCount, canUseCart } = useCart();
  const location = useLocation();
  const navigate = useNavigate();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const userId = user?.id ?? null;
  const isCustomer = isAuthenticated && role === "CUSTOMER";

  const eligibilityQuery = useQuery({
    queryKey: [...quotationQueryKeys.eligibility(), userId],
    queryFn: fetchQuotationEligibility,
    enabled: Boolean(isCustomer && userId !== null),
    retry: false,
    staleTime: 60_000,
  });

  const canAccessQuotations = Boolean(
    isCustomer && userId !== null && eligibilityQuery.data?.isEligible
  );

  // Guests & non-customers render outlet directly (preserves Storefront for guests & Admin layout)
  if (!isCustomer) {
    return <Outlet />;
  }

  const themeLabels = {
    group: t("theme.label"),
    light: t("theme.light"),
    dark: t("theme.dark"),
    system: t("theme.system"),
  };

  const navGroups = [
    {
      key: "main",
      label: t("customerPortal.groups.main"),
      items: [
        {
          to: `/${locale}/account`,
          label: t("customerPortal.nav.overview"),
          Icon: FiGrid,
          end: true,
          testId: "customer-nav-overview",
        },
        {
          to: `/${locale}/products`,
          label: t("customerPortal.nav.products"),
          Icon: FiBox,
          end: false,
          testId: "customer-nav-products",
        },
        ...(canUseCart
          ? [
              {
                to: `/${locale}/cart`,
                label: t("customerPortal.nav.cart"),
                Icon: FiShoppingCart,
                end: true,
                badge: itemCount,
                testId: "customer-nav-cart",
              },
            ]
          : []),
      ],
    },
    {
      key: "purchases",
      label: t("customerPortal.groups.purchases"),
      items: [
        {
          to: `/${locale}/orders`,
          label: t("customerPortal.nav.orders"),
          Icon: FiPackage,
          end: false,
          testId: "customer-nav-orders",
        },
        {
          to: `/${locale}/invoices`,
          label: t("customerPortal.nav.invoices"),
          Icon: FiFileText,
          end: false,
          testId: "customer-nav-invoices",
        },
      ],
    },
    ...(canAccessQuotations
      ? [
          {
            key: "business",
            label: t("customerPortal.groups.business"),
            items: [
              {
                to: `/${locale}/quotations`,
                label: t("customerPortal.nav.quotations"),
                Icon: FiClipboard,
                end: false,
                testId: "customer-nav-quotations",
              },
            ],
          },
        ]
      : []),
    {
      key: "account",
      label: t("customerPortal.groups.account"),
      items: [
        {
          to: `/${locale}/account/security`,
          label: t("customerPortal.nav.security"),
          Icon: FiShield,
          end: false,
          testId: "customer-nav-security",
        },
      ],
    },
  ];

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    setDrawerOpen(false);
    try {
      await logout();
      notify.success(t("common.toast.logoutSuccess"));
      navigate(`/${locale}/signin`);
    } finally {
      setSigningOut(false);
    }
  }

  function handleLanguageSwitch() {
    const currentPathWithQuery = `${location.pathname}${location.search || ""}`;
    switchLocale(otherLocale, currentPathWithQuery);
  }

  const customerDisplayName = resolveCustomerDisplayName(
    user,
    t("customerPortal.defaultCustomerName")
  );

  function renderNavContent(onNavigate) {
    return (
      <>
        <div className="th-customer-identity">
          <p className="th-customer-identity__name" data-testid="customer-sidebar-name">
            {customerDisplayName}
          </p>
        </div>

        <nav className="th-customer-nav" aria-label={t("customerPortal.title")}>
          {navGroups.map((group) => (
            <div key={group.key} className="th-customer-nav-group">
              <div className="th-customer-nav-group__label">{group.label}</div>
              {group.items.map(({ to, label, Icon, end, badge, testId }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  className="th-customer-nav-link"
                  data-testid={testId}
                  onClick={onNavigate}
                >
                  <Icon size={15} aria-hidden="true" />
                  <span className="flex-grow-1">{label}</span>
                  {typeof badge === "number" && (
                    <span
                      className="th-customer-nav-badge th-tabular"
                      data-testid="customer-nav-cart-count"
                    >
                      {badge}
                    </span>
                  )}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>

        <div className="th-customer-sidebar__utilities">
          <ThemeSwitcher
            preference={preference}
            resolvedTheme={resolvedTheme}
            onChange={setPreference}
            labels={themeLabels}
            testId="portal-theme-switcher"
          />
          <button
            type="button"
            className="th-locale-btn flex-grow-1 justify-content-center"
            onClick={handleLanguageSwitch}
            data-testid="portal-locale-switcher"
          >
            <FiGlobe size={14} aria-hidden="true" />
            <span>{t("nav.switchLanguage")}</span>
          </button>
        </div>
      </>
    );
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="th-portal-shell" data-testid="customer-layout">
        {/* Top Navbar: HAZET Logo + Serco Customer Portal + Sign Out */}
        <header className="th-portal-topbar" data-testid="customer-portal-topbar">
          <div className="th-portal-topbar__inner">
            <div className="d-flex align-items-center gap-2 min-w-0">
              <button
                type="button"
                className="btn btn-outline-secondary btn-sm d-lg-none d-inline-flex align-items-center"
                onClick={() => setDrawerOpen(true)}
                aria-label={t("customerPortal.menuToggle")}
                data-testid="customer-mobile-drawer-toggle"
              >
                <FiMenu size={18} aria-hidden="true" />
              </button>
              <Link
                to={`/${locale}/account`}
                className="th-brand-logo-link d-inline-flex align-items-center gap-2 min-w-0"
                aria-label={t("customerPortal.title")}
              >
                <img
                  src="/images/Hazet-Logo.png"
                  alt={t("brand.name")}
                  className="th-brand-logo-img"
                />
                <span className="th-portal-topbar__title">{t("customerPortal.title")}</span>
              </Link>
            </div>

            <AppButton
              variant="outline-secondary"
              size="sm"
              loading={signingOut}
              disabled={signingOut}
              onClick={handleSignOut}
              icon={<FiLogOut size={14} />}
              data-testid="customer-topbar-signout"
            >
              {t("nav.signOut")}
            </AppButton>
          </div>
        </header>

        {/* Permanent Desktop Sidebar + Main Content (No Footer) */}
        <div className="th-portal-body">
          <aside className="th-portal-sidebar" data-testid="customer-sidebar">
            {renderNavContent(undefined)}
          </aside>

          <div className="th-portal-content-col">
            <main id="main-content" className="th-customer-main">
              <Suspense fallback={<PageSkeleton />}>
                <motion.div
                  key={location.pathname}
                  initial={prefersReducedMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={prefersReducedMotion ? { duration: 0 } : { duration: 0.2 }}
                >
                  <Outlet />
                </motion.div>
              </Suspense>
            </main>
          </div>
        </div>

        {/* Mobile Responsive Drawer */}
        <NavDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={t("customerPortal.title")}
          testId="customer-mobile-drawer"
        >
          {renderNavContent(() => setDrawerOpen(false))}
        </NavDrawer>
      </div>
    </MotionConfig>
  );
}

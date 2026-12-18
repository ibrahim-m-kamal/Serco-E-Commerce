import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FilterBar } from "../../src/components/common/FilterBar.jsx";
import { NavDrawer } from "../../src/components/common/NavDrawer.jsx";
import { PageHeader } from "../../src/components/common/PageHeader.jsx";
import { StatCard } from "../../src/components/common/StatCard.jsx";
import { StatusBadge } from "../../src/components/common/StatusBadge.jsx";

describe("Phase 4.2: HAZET Design System & Shared Components", () => {
  it("StatusBadge renders HAZET-derived semantic tones and distinct visual indicators", () => {
    const { rerender } = render(<StatusBadge status="PAID" label="Paid" />);
    const paid = screen.getByText("Paid").closest(".th-status-badge");
    expect(paid).toHaveAttribute("data-status-tone", "success");
    expect(paid.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="PENDING_REVIEW" label="Pending Review" />);
    const pending = screen.getByText("Pending Review").closest(".th-status-badge");
    expect(pending).toHaveAttribute("data-status-tone", "warning");
    expect(pending.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="REJECTED" label="Rejected" />);
    const rejected = screen.getByText("Rejected").closest(".th-status-badge");
    expect(rejected).toHaveAttribute("data-status-tone", "danger");
    expect(rejected.querySelector("svg")).toBeInTheDocument();

    rerender(<StatusBadge status="QUOTED" label="Quoted" />);
    const quoted = screen.getByText("Quoted").closest(".th-status-badge");
    expect(quoted).toHaveAttribute("data-status-tone", "info");
    expect(quoted.querySelector("svg")).toBeInTheDocument();
  });

  it("PageHeader renders title, description, breadcrumbs, badge, and actions", () => {
    render(
      <PageHeader
        title="Admin Dashboard"
        description="Operational overview"
        breadcrumbs={<span>Admin / Dashboard</span>}
        badge={<span>Live</span>}
        actions={<button type="button">Export</button>}
      />
    );

    expect(screen.getByRole("heading", { name: "Admin Dashboard" })).toBeInTheDocument();
    expect(screen.getByText("Operational overview")).toBeInTheDocument();
    expect(screen.getByText("Admin / Dashboard")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });

  it("StatCard renders label, tabular value, description, and accent variant", () => {
    render(
      <StatCard
        label="Total Orders"
        value="1,240"
        description="+12% this month"
        accent
        testId="stat-orders"
      />
    );

    const card = screen.getByTestId("stat-orders");
    expect(card).toHaveClass("th-stat-card--accent");
    expect(screen.getByText("Total Orders")).toBeInTheDocument();
    expect(screen.getByText("1,240")).toBeInTheDocument();
    expect(screen.getByText("+12% this month")).toBeInTheDocument();
  });

  it("FilterBar supports form submission and action slots", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn((e) => e.preventDefault());

    render(
      <FilterBar
        onSubmit={onSubmit}
        actions={<button type="submit">Apply</button>}
        testId="demo-filter-bar"
      >
        <input aria-label="Search" />
      </FilterBar>
    );

    await user.click(screen.getByRole("button", { name: "Apply" }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("NavDrawer enforces initial focus, Tab/Shift+Tab focus trap, focus restoration, inert background, scroll lock, and cleanup", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    document.body.style.overflow = "auto";

    const { rerender, unmount } = render(
      <div>
        <main data-testid="bg-main">
          <button type="button" data-testid="open-trigger">
            Open Menu
          </button>
        </main>
        <NavDrawer open={false} onClose={onClose} title="Navigation" closeLabel="Close menu">
          <a href="#catalog">Catalog</a>
          <a href="#orders">Orders</a>
        </NavDrawer>
      </div>
    );

    const trigger = screen.getByTestId("open-trigger");
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    // Open drawer -> initial focus moves inside, background becomes inert, body scroll locked
    rerender(
      <div>
        <main data-testid="bg-main">
          <button type="button" data-testid="open-trigger">
            Open Menu
          </button>
        </main>
        <NavDrawer open onClose={onClose} title="Navigation" closeLabel="Close menu">
          <a href="#catalog">Catalog</a>
          <a href="#orders">Orders</a>
        </NavDrawer>
      </div>
    );

    const dialog = screen.getByRole("dialog", { name: "Navigation" });
    const closeBtn = screen.getByRole("button", { name: "Close menu" });
    const catalogLink = screen.getByRole("link", { name: "Catalog" });
    const ordersLink = screen.getByRole("link", { name: "Orders" });

    expect(document.activeElement).toBe(closeBtn);
    expect(screen.getByTestId("bg-main")).toHaveAttribute("inert");
    expect(screen.getByTestId("bg-main")).toHaveAttribute("aria-hidden", "true");
    expect(document.body.style.overflow).toBe("hidden");

    // Clicking inside dialog does NOT close
    await user.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Tab wraps from last -> first; Shift+Tab wraps from first -> last
    ordersLink.focus();
    await user.tab();
    expect(document.activeElement).toBe(closeBtn);

    await user.tab({ shift: true });
    expect(document.activeElement).toBe(ordersLink);

    // Clicking backdrop closes; Escape closes
    await user.click(screen.getByTestId("nav-drawer-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(catalogLink).toBeInTheDocument();

    // Closing restores focus, background inert state, and exact previous body overflow
    rerender(
      <div>
        <main data-testid="bg-main">
          <button type="button" data-testid="open-trigger">
            Open Menu
          </button>
        </main>
        <NavDrawer open={false} onClose={onClose} title="Navigation" closeLabel="Close menu">
          <a href="#catalog">Catalog</a>
        </NavDrawer>
      </div>
    );

    expect(document.activeElement).toBe(trigger);
    expect(screen.getByTestId("bg-main")).not.toHaveAttribute("inert");
    expect(screen.getByTestId("bg-main")).not.toHaveAttribute("aria-hidden");
    expect(document.body.style.overflow).toBe("auto");

    // Unmount cleanup safety
    unmount();
    expect(document.body.style.overflow).toBe("auto");
  });
});

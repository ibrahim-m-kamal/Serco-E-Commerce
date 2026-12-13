import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { OrderPaymentsSection } from "../../src/route-modules/customer/OrderPaymentsSection.jsx";
import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import { isSafeStripeCheckoutUrl } from "../../src/services/billingService.js";
import { formatMoney } from "../../src/utils/money.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderSection({ order, initialEntry = "/en/orders/TH-ORD-2026-000101", locale = "en", onRefreshOrder = vi.fn(), onRedirect = vi.fn() }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[initialEntry]}>
        <LocaleProvider locale={locale}>
          <OrderPaymentsSection
            order={order}
            onRefreshOrder={onRefreshOrder}
            onRedirect={onRedirect}
          />
        </LocaleProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe("WP-F05-5 Task 5: Stripe Payments & Refunds Frontend Integration", () => {
  it("validates safe Stripe Checkout URLs strictly against checkout.stripe.com", () => {
    expect(isSafeStripeCheckoutUrl("https://checkout.stripe.com/c/pay/cs_test_123")).toBe(true);
    expect(isSafeStripeCheckoutUrl("http://checkout.stripe.com/c/pay/cs_test_123")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://evil.example.com/pay")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://checkout.stripe.com.evil.example/pay")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://evil-checkout.stripe.com/pay")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://stripe.com/c/pay/cs_test_123")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://user:pass@checkout.stripe.com/c/pay/cs_test_123")).toBe(false);
    expect(isSafeStripeCheckoutUrl("https://checkout.stripe.com:8443/c/pay/cs_test_123")).toBe(false);
    expect(isSafeStripeCheckoutUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeStripeCheckoutUrl("data:text/html,hi")).toBe(false);
    expect(isSafeStripeCheckoutUrl("/relative/path")).toBe(false);
    expect(isSafeStripeCheckoutUrl("")).toBe(false);
  });

  it("formats USD by default and preserves historical EGP without conversion", () => {
    expect(formatMoney("100.00", { currency: "USD", locale: "en" })).toContain("$100.00");
    expect(formatMoney("30.00", { currency: "EGP", locale: "en" })).toContain("30.00");
    expect(formatMoney(Infinity, { currency: "USD", locale: "en" })).toBe("");
    expect(formatMoney("", { currency: "USD", locale: "en" })).toBe("");
  });

  it("initiates Stripe Checkout with empty body and redirects to validated HTTPS URL", async () => {
    const user = userEvent.setup();
    let capturedBody = null;
    const onRedirect = vi.fn();

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000101/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000101/payments/stripe/checkout-session/", async ({ request }) => {
        capturedBody = await request.json();
        return HttpResponse.json(
          {
            payment_id: 10,
            order_number: "TH-ORD-2026-000101",
            session_id: "cs_test_frontend_001",
            checkout_url: "https://checkout.stripe.com/c/pay/cs_test_frontend_001",
            status: "PENDING",
            amount: "120.00",
            currency: "USD",
          },
          { status: 201 }
        );
      })
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000101",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      onRedirect,
    });

    const payBtn = await screen.findByTestId("pay-with-stripe-btn");
    await user.click(payBtn);

    await waitFor(() => {
      expect(onRedirect).toHaveBeenCalledWith("https://checkout.stripe.com/c/pay/cs_test_frontend_001");
    });
    expect(capturedBody).toEqual({});
  });

  it("rejects unsafe checkout_url without redirecting", async () => {
    const user = userEvent.setup();
    const onRedirect = vi.fn();

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000101/payments/", () => HttpResponse.json([])),
      http.post("/api/v1/orders/TH-ORD-2026-000101/payments/stripe/checkout-session/", () =>
        HttpResponse.json({ checkout_url: "https://phishing.example.com/steal" }, { status: 201 })
      )
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000101",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      onRedirect,
    });

    await user.click(await screen.findByTestId("pay-with-stripe-btn"));
    expect(await screen.findByTestId("stripe-checkout-error")).toBeInTheDocument();
    expect(onRedirect).not.toHaveBeenCalled();
  });

  it("does not declare payment paid from ?checkout=success while backend is UNPAID", async () => {
    const user = userEvent.setup();
    const onRefreshOrder = vi.fn();

    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000101/payments/", () => HttpResponse.json([]))
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000101",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000101?checkout=success",
      onRefreshOrder,
    });

    expect(await screen.findByTestId("checkout-return-processing")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-confirmed")).not.toBeInTheDocument();

    await user.click(screen.getByTestId("refresh-payment-status-btn"));
    expect(onRefreshOrder).toHaveBeenCalledTimes(1);
  });

  it("renders Payment History and read-only Refund History for historical EGP and Arabic locale", async () => {
    server.use(
      http.get("/api/v1/orders/TH-SBX-26-7E7FE7/payments/", () =>
        HttpResponse.json([
          {
            id: 55,
            reference: "cs_test_legacy_egp",
            method: "STRIPE_CHECKOUT",
            amount: "30.00",
            currency: "EGP",
            status: "REFUNDED",
            paid_at: "2026-12-13T16:28:00Z",
          },
        ])
      ),
      http.get("/api/v1/payments/55/refunds/", () =>
        HttpResponse.json([
          {
            refund_number: "TH-RFD-2026-000001",
            payment_id: 55,
            amount: "30.00",
            currency: "EGP",
            status: "COMPLETED",
            reason: "Full refund",
            completed_at: "2026-12-13T16:32:00Z",
          },
        ])
      )
    );

    renderSection({
      order: {
        order_number: "TH-SBX-26-7E7FE7",
        status: "CONFIRMED",
        payment_status: "REFUNDED",
        currency: "EGP",
      },
      initialEntry: "/ar/orders/TH-SBX-26-7E7FE7",
      locale: "ar",
    });

    expect(await screen.findByTestId("payment-row-55")).toBeInTheDocument();
    expect(await screen.findByTestId("refund-row-TH-RFD-2026-000001")).toBeInTheDocument();
    expect(screen.queryByTestId("pay-with-stripe-btn")).not.toBeInTheDocument();
  });

  it("ignores arbitrary ?checkout=failed and unknown query params, and shows failure only from authoritative backend state", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000101/payments/", () => HttpResponse.json([]))
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000101",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000101?checkout=failed",
    });

    expect(await screen.findByTestId("payments-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-failed")).not.toBeInTheDocument();

    // Authoritative backend FAILED payment displays failed alert
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000102/payments/", () =>
        HttpResponse.json([
          {
            id: 77,
            reference: "cs_test_failed_77",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "FAILED",
            created_at: "2026-12-13T17:00:00Z",
          },
        ])
      )
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000102",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000102",
    });

    expect(await screen.findByTestId("checkout-return-failed")).toBeInTheDocument();
  });

  it("shows no contradictory cancellation alert when backend already confirms PAID", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000103/payments/", () => HttpResponse.json([]))
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000103",
        status: "CONFIRMED",
        payment_status: "PAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000103?checkout=cancelled",
    });

    expect(await screen.findByTestId("payments-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-cancelled")).not.toBeInTheDocument();
    expect(screen.queryByTestId("pay-with-stripe-btn")).not.toBeInTheDocument();
  });

  it("M-1 Test 1: does not show stale failure alert when older payment FAILED and newer payment is PENDING", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000201/payments/", () =>
        HttpResponse.json([
          {
            id: 201,
            reference: "cs_test_old_failed",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "FAILED",
            created_at: "2026-12-13T17:00:00Z",
          },
          {
            id: 202,
            reference: "cs_test_new_pending",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "PENDING",
            created_at: "2026-12-13T17:05:00Z",
          },
        ])
      )
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000201",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000201",
    });

    expect(await screen.findByTestId("payment-row-201")).toBeInTheDocument();
    expect(screen.getByTestId("payment-row-202")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-failed")).not.toBeInTheDocument();
  });

  it("M-1 Test 2: does not show stale failure alert when older payment FAILED and newer payment is COMPLETED", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000202/payments/", () =>
        HttpResponse.json([
          {
            id: 203,
            reference: "cs_test_old_failed_2",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "FAILED",
            created_at: "2026-12-13T17:00:00Z",
          },
          {
            id: 204,
            reference: "cs_test_new_completed",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "COMPLETED",
            paid_at: "2026-12-13T17:10:00Z",
            created_at: "2026-12-13T17:09:00Z",
          },
        ])
      ),
      http.get("/api/v1/payments/204/refunds/", () => HttpResponse.json([]))
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000202",
        status: "CONFIRMED",
        payment_status: "PAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000202",
    });

    expect(await screen.findByTestId("payment-row-203")).toBeInTheDocument();
    expect(screen.getByTestId("payment-row-204")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-failed")).not.toBeInTheDocument();
  });

  it("M-1 Test 3: shows failure alert when older payment is PENDING and latest payment FAILED", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000203/payments/", () =>
        HttpResponse.json([
          {
            id: 205,
            reference: "cs_test_old_pending",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "PENDING",
            created_at: "2026-12-13T17:00:00Z",
          },
          {
            id: 206,
            reference: "cs_test_latest_failed",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "FAILED",
            created_at: "2026-12-13T17:05:00Z",
          },
        ])
      )
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000203",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000203",
    });

    expect(await screen.findByTestId("payment-row-205")).toBeInTheDocument();
    expect(screen.getByTestId("payment-row-206")).toBeInTheDocument();
    expect(await screen.findByTestId("checkout-return-failed")).toBeInTheDocument();
  });

  it("M-1 Test 4: handles empty payments list cleanly with no failure alert", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000204/payments/", () => HttpResponse.json([]))
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000204",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000204",
    });

    expect(await screen.findByTestId("payments-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("checkout-return-failed")).not.toBeInTheDocument();
  });

  it("M-1 Test 5: shows failure alert for a single FAILED payment", async () => {
    server.use(
      http.get("/api/v1/orders/TH-ORD-2026-000205/payments/", () =>
        HttpResponse.json([
          {
            id: 207,
            reference: "cs_test_single_failed",
            method: "STRIPE_CHECKOUT",
            amount: "120.00",
            currency: "USD",
            status: "FAILED",
            created_at: "2026-12-13T17:00:00Z",
          },
        ])
      )
    );

    renderSection({
      order: {
        order_number: "TH-ORD-2026-000205",
        status: "CONFIRMED",
        payment_status: "UNPAID",
        currency: "USD",
      },
      initialEntry: "/en/orders/TH-ORD-2026-000205",
    });

    expect(await screen.findByTestId("payment-row-207")).toBeInTheDocument();
    expect(await screen.findByTestId("checkout-return-failed")).toBeInTheDocument();
  });
});

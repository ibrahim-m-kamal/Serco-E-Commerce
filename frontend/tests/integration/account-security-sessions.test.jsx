import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import AccountSecurityRoute from "../../src/route-modules/customer/account-security.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";

const DEFAULT_EMPTY_CART = {
  id: 1,
  currency: "EGP",
  item_count: 0,
  subtotal: "0.00",
  vat_rate: "0.1400",
  vat_amount: "0.00",
  shipping_fee: "0.00",
  total: "0.00",
  lines: [],
};

const server = setupServer(http.get("/api/v1/cart/", () => HttpResponse.json(DEFAULT_EMPTY_CART)));

const AUTH_ACCOUNT = {
  id: "u-100",
  email: "customer@serco.eg",
  full_name: "Ahmed Serco",
  role: "CUSTOMER",
  must_change_password: false,
};

function setupAuthenticatedHandlers(sessionHandler, revokeHandler) {
  const handlers = [
    http.post("/api/v1/auth/refresh/", () =>
      HttpResponse.json({
        access: "valid-jwt",
        access_expires_at: "2026-12-12T12:15:00Z",
        idle_expires_at: "2026-12-13T12:00:00Z",
        absolute_expires_at: "2026-12-19T12:00:00Z",
      })
    ),
    http.get("/api/v1/auth/me/", () => HttpResponse.json(AUTH_ACCOUNT)),
    sessionHandler,
  ];
  if (revokeHandler) {
    handlers.push(revokeHandler);
  }
  server.use(...handlers);
}

function renderAccountSecurity(locale = "en") {
  return render(
    <MemoryRouter initialEntries={[`/${locale}/account/security`]}>
      <AppProviders locale={locale}>
        <Routes>
          <Route path={`/${locale}/account/security`} element={<AccountSecurityRoute />} />
          <Route path={`/${locale}/signin`} element={<div>Sign In</div>} />
        </Routes>
      </AppProviders>
    </MemoryRouter>
  );
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("WP-F02 FE-01: Account Security Session Management", () => {
  it("shows loading state while sessions request is pending, then renders bare-array sessions", async () => {
    let resolveSessions;
    let sessionsStarted = false;

    setupAuthenticatedHandlers(
      http.get(
        "/api/v1/auth/sessions/",
        () =>
          new Promise((resolve) => {
            resolveSessions = () =>
              resolve(
                HttpResponse.json([
                  {
                    id: 10,
                    device_label: "Chrome on Windows",
                    is_current: true,
                    last_used_at: "2026-12-12T03:00:00Z",
                  },
                  {
                    id: 11,
                    device_label: "Safari on iPhone",
                    is_current: false,
                    last_used_at: "2026-12-11T18:30:00Z",
                  },
                ])
              );
            sessionsStarted = true;
          })
      )
    );

    renderAccountSecurity("en");

    try {
      await waitFor(() => {
        expect(sessionsStarted).toBe(true);
      });
      expect(await screen.findByLabelText("Loading table")).toBeInTheDocument();
      expect(typeof resolveSessions).toBe("function");
      resolveSessions();

      expect(await screen.findByText("Chrome on Windows")).toBeInTheDocument();
      expect(screen.queryByLabelText("Loading table")).not.toBeInTheDocument();
      expect(screen.getByText("Current device")).toBeInTheDocument();
      expect(screen.getByText("Safari on iPhone")).toBeInTheDocument();
      expect(screen.getAllByRole("button", { name: "Revoke" })).toHaveLength(1);
    } finally {
      resolveSessions?.();
    }
  });

  it("renders empty state when backend returns an empty sessions array", async () => {
    setupAuthenticatedHandlers(http.get("/api/v1/auth/sessions/", () => HttpResponse.json([])));

    renderAccountSecurity("en");

    expect(await screen.findByText("No items to display.")).toBeInTheDocument();
  });

  it("handles session-list API failure and recovers on Retry", async () => {
    const user = userEvent.setup();
    let attempts = 0;

    setupAuthenticatedHandlers(
      http.get("/api/v1/auth/sessions/", () => {
        attempts += 1;
        if (attempts === 1) {
          return HttpResponse.json(
            {
              error: { code: "SERVER_ERROR", message: "Sessions service unavailable", details: {} },
            },
            { status: 500 }
          );
        }
        return HttpResponse.json([
          {
            id: 21,
            device_label: "Edge on Windows",
            is_current: true,
            last_used_at: "2026-12-12T03:10:00Z",
          },
        ]);
      })
    );

    renderAccountSecurity("en");

    expect(await screen.findByText("Sessions service unavailable")).toBeInTheDocument();
    const retryBtn = screen.getByRole("button", { name: "Retry" });
    await user.click(retryBtn);

    expect(await screen.findByText("Edge on Windows")).toBeInTheDocument();
    expect(screen.queryByText("Sessions service unavailable")).not.toBeInTheDocument();
    expect(attempts).toBe(2);
  });

  it("revokes a selected session, updates the UI, and prevents duplicate/conflicting revocation clicks", async () => {
    const user = userEvent.setup();
    const revokedIds = [];
    let resolveDelete;

    setupAuthenticatedHandlers(
      http.get("/api/v1/auth/sessions/", () =>
        HttpResponse.json([
          {
            id: 30,
            device_label: "Current Laptop",
            is_current: true,
            last_used_at: "2026-12-12T03:00:00Z",
          },
          {
            id: 31,
            device_label: "Old Android Phone",
            is_current: false,
            last_used_at: "2026-12-10T10:00:00Z",
          },
          {
            id: 32,
            device_label: "Office Desktop",
            is_current: false,
            last_used_at: "2026-12-09T09:00:00Z",
          },
        ])
      ),
      http.delete(
        "/api/v1/auth/sessions/:id/",
        ({ params }) =>
          new Promise((resolve) => {
            revokedIds.push(params.id);
            resolveDelete = () => resolve(new HttpResponse(null, { status: 204 }));
          })
      )
    );

    renderAccountSecurity("en");

    expect(await screen.findByText("Old Android Phone")).toBeInTheDocument();
    const revokeButtons = screen.getAllByRole("button", { name: "Revoke" });
    expect(revokeButtons).toHaveLength(2);

    await user.click(revokeButtons[0]);

    // While revocation is in flight, all revoke buttons are disabled to prevent duplicate/conflicting requests.
    await waitFor(() => {
      for (const btn of screen.getAllByRole("button", { name: "Revoke" })) {
        expect(btn).toBeDisabled();
      }
    });
    await user.click(revokeButtons[1]);
    expect(revokedIds).toEqual(["31"]);

    resolveDelete();

    await waitFor(() => {
      expect(screen.queryByText("Old Android Phone")).not.toBeInTheDocument();
    });
    expect(screen.getByText("Current Laptop")).toBeInTheDocument();
    expect(screen.getByText("Office Desktop")).toBeInTheDocument();
  });

  it("displays user feedback and keeps session in list when revocation fails", async () => {
    const user = userEvent.setup();

    setupAuthenticatedHandlers(
      http.get("/api/v1/auth/sessions/", () =>
        HttpResponse.json([
          {
            id: 40,
            device_label: "Current Device",
            is_current: true,
            last_used_at: "2026-12-12T03:00:00Z",
          },
          {
            id: 41,
            device_label: "Tablet Session",
            is_current: false,
            last_used_at: "2026-12-11T12:00:00Z",
          },
        ])
      ),
      http.delete("/api/v1/auth/sessions/:id/", () =>
        HttpResponse.json(
          { error: { code: "NOT_FOUND", message: "Session already revoked", details: {} } },
          { status: 404 }
        )
      )
    );

    renderAccountSecurity("en");

    expect(await screen.findByText("Tablet Session")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Session already revoked");
    expect(screen.getByText("Tablet Session")).toBeInTheDocument();
  });

  it("defensively handles wrapped { results: [...] } session-list responses", async () => {
    setupAuthenticatedHandlers(
      http.get("/api/v1/auth/sessions/", () =>
        HttpResponse.json({
          results: [
            {
              id: 50,
              device_label: "Firefox on Linux",
              is_current: true,
              last_used_at: "2026-12-12T03:05:00Z",
            },
          ],
        })
      )
    );

    renderAccountSecurity("en");

    expect(await screen.findByText("Firefox on Linux")).toBeInTheDocument();
  });
});

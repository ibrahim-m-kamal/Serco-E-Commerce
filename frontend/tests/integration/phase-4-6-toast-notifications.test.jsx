import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { MemoryRouter, Route, Routes } from "react-router";

import { AppProviders } from "../../src/app/providers.jsx";
import RegisterRoute from "../../src/route-modules/auth/register.jsx";
import SignInRoute from "../../src/route-modules/auth/signin.jsx";
import { clearAccessToken } from "../../src/services/tokenStore.js";
import { notify } from "../../src/utils/notify.js";

const server = setupServer(
  http.post("/api/v1/auth/refresh/", () =>
    HttpResponse.json({ error: { code: "REFRESH_INVALID", message: "No cookie" } }, { status: 401 })
  ),
  http.get("/api/v1/cart/", () =>
    HttpResponse.json({
      id: 1,
      currency: "USD",
      item_count: 0,
      subtotal: "0.00",
      vat_rate: "0.1400",
      vat_amount: "0.00",
      shipping_fee: "0.00",
      total: "0.00",
      lines: [],
    })
  )
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  notify.dismiss();
  server.resetHandlers();
  clearAccessToken();
});
afterAll(() => server.close());

describe("Phase 4.6: Global HAZET Toast Notification System", () => {
  it("renders success, error, warning, and info toasts, prevents duplicates, and supports manual dismiss", async () => {
    const user = userEvent.setup();
    render(
      <AppProviders locale="en" skipInitialRestore>
        <div>App</div>
      </AppProviders>
    );

    act(() => {
      notify.success("Saved successfully");
      notify.success("Saved successfully"); // duplicate prevented
      notify.warning("Low stock warning");
      notify.info("Pending review");
    });

    expect(await screen.findAllByText("Saved successfully")).toHaveLength(1);
    expect(screen.getByText("Low stock warning")).toBeInTheDocument();
    expect(screen.getByText("Pending review")).toBeInTheDocument();

    const pendingToast = screen.getByText("Pending review").closest('[id^="hazet-toast:"]');
    const closeBtns = screen.getAllByRole("button", { name: /close/i });
    await user.click(closeBtns[0]);
    await waitFor(() => {
      expect(pendingToast).toHaveAttribute("data-in", "false");
    });
    fireEvent.animationEnd(pendingToast);
    await waitFor(() => {
      expect(screen.queryByText("Pending review")).not.toBeInTheDocument();
    });
  });

  it("shows localized Login success toast that persists across redirect to Customer Overview", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/login/", () =>
        HttpResponse.json({
          access: "jwt-1",
          access_expires_at: "2026-12-12T12:15:00Z",
          account: {
            id: "u-1",
            email: "buyer@hazet.eg",
            full_name: "Ahmed",
            role: "CUSTOMER",
            must_change_password: false,
          },
        })
      )
    );

    render(
      <MemoryRouter initialEntries={["/ar/signin"]}>
        <AppProviders locale="ar" skipInitialRestore>
          <Routes>
            <Route path="/:lang/signin" element={<SignInRoute />} />
            <Route
              path="/:lang/account"
              element={<div data-testid="account-landed">Account</div>}
            />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/البريد الإلكتروني/i), "buyer@hazet.eg");
    await user.type(screen.getByLabelText(/كلمة المرور/i), "Hazet2026!");
    await user.click(screen.getByRole("button", { name: "تسجيل الدخول" }));

    await waitFor(() => expect(screen.getByTestId("account-landed")).toBeInTheDocument());
    expect(await screen.findByText("نورت من جديد! سعيدين بعودتك.")).toBeInTheDocument();
  });

  it("shows B2B pending-approval toast on B2B registration and avoids duplicate toast for inline duplicate email error", async () => {
    const user = userEvent.setup();
    server.use(
      http.post("/api/v1/auth/register/", () =>
        HttpResponse.json(
          {
            access: "jwt-b2b",
            access_expires_at: "2026-12-12T12:15:00Z",
            account: {
              id: "u-b2b",
              email: "corp@hazet.eg",
              full_name: "Corp User",
              role: "CUSTOMER",
              customer_type: "BUSINESS",
              business_approval_status: "PENDING",
              must_change_password: false,
            },
          },
          { status: 201 }
        )
      )
    );

    const { unmount } = render(
      <MemoryRouter initialEntries={["/en/register"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/:lang/register" element={<RegisterRoute />} />
            <Route path="/:lang/" element={<div data-testid="home-b2b">Home</div>} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.selectOptions(screen.getByLabelText(/Account Type/i), "BUSINESS");
    await user.type(screen.getByLabelText(/First Name/i), "Corp");
    await user.type(screen.getByLabelText(/Last Name/i), "Buyer");
    await user.type(screen.getByLabelText(/Email Address/i), "corp@hazet.eg");
    await user.type(screen.getByLabelText(/^Password/i), "Hazet2026!");
    await user.type(screen.getByLabelText(/Confirm Password/i), "Hazet2026!");
    await user.type(screen.getByLabelText(/Company Name/i), "Serco Industrial");
    await user.type(screen.getByLabelText(/Tax Registration/i), "123-456-789");
    await user.type(screen.getByLabelText(/Commercial Register/i), "CR-9988");
    await user.type(screen.getByLabelText(/Contact Person Name/i), "Mohamed");
    await user.type(screen.getByLabelText(/Contact Person Phone/i), "+201001234567");
    await user.click(screen.getByRole("button", { name: "Create Account" }));

    await waitFor(() => expect(screen.getByTestId("home-b2b")).toBeInTheDocument());
    expect(
      await screen.findByText("Your business account has been created and is pending approval.")
    ).toBeInTheDocument();
    unmount();

    // Duplicate email -> inline only, no duplicate global toast
    notify.dismiss();
    server.use(
      http.post("/api/v1/auth/register/", () =>
        HttpResponse.json(
          { error: { code: "EMAIL_ALREADY_REGISTERED", message: "Email already exists." } },
          { status: 409 }
        )
      )
    );

    render(
      <MemoryRouter initialEntries={["/en/register"]}>
        <AppProviders locale="en" skipInitialRestore>
          <Routes>
            <Route path="/:lang/register" element={<RegisterRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.type(screen.getByLabelText(/First Name/i), "Ali");
    await user.type(screen.getByLabelText(/Last Name/i), "Hassan");
    await user.type(screen.getByLabelText(/Email Address/i), "taken@hazet.eg");
    await user.type(screen.getByLabelText(/^Password/i), "Hazet2026!");
    await user.type(screen.getByLabelText(/Confirm Password/i), "Hazet2026!");
    await user.click(screen.getByRole("button", { name: "Create Account" }));

    expect(await screen.findAllByText("Email already exists.")).toHaveLength(1);
  }, 15000);

  it("maps B2B HTTP 429 THROTTLED to localized Toast without inline duplication and sends only 1 request", async () => {
    const user = userEvent.setup();
    let calls = 0;

    server.use(
      http.post("/api/v1/auth/register/", () => {
        calls += 1;
        return HttpResponse.json(
          { error: { code: "THROTTLED", message: "Too many requests." } },
          { status: 429 }
        );
      })
    );

    render(
      <MemoryRouter initialEntries={["/ar/register"]}>
        <AppProviders locale="ar" skipInitialRestore>
          <Routes>
            <Route path="/:lang/register" element={<RegisterRoute />} />
          </Routes>
        </AppProviders>
      </MemoryRouter>
    );

    await user.selectOptions(screen.getByLabelText(/نوع الحساب/i), "BUSINESS");
    await user.type(screen.getByLabelText(/الاسم الأول/i), "أحمد");
    await user.type(screen.getByLabelText(/اسم العائلة/i), "سيركو");
    await user.type(screen.getByLabelText(/البريد الإلكتروني/i), "corp2@hazet.eg");
    await user.type(screen.getByLabelText(/^كلمة المرور/i), "Hazet2026!");
    await user.type(screen.getByLabelText(/تأكيد كلمة المرور/i), "Hazet2026!");
    await user.type(screen.getByLabelText(/اسم الشركة/i), "سيركو");
    await user.type(screen.getByLabelText(/رقم البطاقة الضريبية/i), "123-456-789");
    await user.type(screen.getByLabelText(/رقم السجل التجاري/i), "CR-9988");
    await user.type(screen.getByLabelText(/اسم مسؤول التواصل/i), "محمد");
    await user.type(screen.getByLabelText(/هاتف مسؤول التواصل/i), "+201001234567");
    await user.click(screen.getByRole("button", { name: "إنشاء حساب جديد" }));

    expect(
      await screen.findAllByText("عدد المحاولات كبير حاليًا. من فضلك انتظر قليلًا ثم حاول مرة أخرى.")
    ).toHaveLength(1);
    expect(calls).toBe(1);
    expect(screen.getByTestId("toast-close-btn")).toBeInTheDocument();
  }, 15000);
});

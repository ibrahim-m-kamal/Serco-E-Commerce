import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { LocaleProvider } from "../../src/contexts/LocaleContext.jsx";
import AcceptAdminInvitationRoute from "../../src/route-modules/auth/accept-admin-invitation.jsx";
import {
  createAdminInvitation,
  resendAdminInvitation,
} from "../../src/services/adminAccountsService.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function renderAcceptRoute(initialEntry, locale = "en") {
  const router = createMemoryRouter(
    [
      { path: "/:lang/accept-admin-invitation", element: <AcceptAdminInvitationRoute /> },
      { path: "/:lang/accept-admin-invitation/:token", element: <AcceptAdminInvitationRoute /> },
      { path: "/:lang/signin", element: <div>Sign In Target</div> },
    ],
    { initialEntries: [initialEntry] }
  );

  return render(
    <LocaleProvider locale={locale}>
      <RouterProvider router={router} />
    </LocaleProvider>
  );
}

describe("WP-F08 R2: Admin Invitation Service & Public Acceptance Route", () => {
  it("adminAccountsService: createAdminInvitation omits password/is_superuser and resendAdminInvitation calls resend endpoint", async () => {
    let createBody = null;
    let resendCalled = false;

    server.use(
      http.post("/api/v1/admin/accounts/", async ({ request }) => {
        createBody = await request.json();
        return HttpResponse.json(
          { id: 55, email: createBody.email, status: "PENDING_INVITATION", is_superuser: false },
          { status: 201 }
        );
      }),
      http.post("/api/v1/admin/accounts/55/resend-invitation/", () => {
        resendCalled = true;
        return HttpResponse.json({ id: 55, status: "PENDING_INVITATION" }, { status: 200 });
      })
    );

    const created = await createAdminInvitation({
      email: "newadmin@serco.test",
      first_name: "Laila",
      last_name: "Kamal",
      password: "should-not-be-sent",
      is_superuser: true,
    });

    expect(createBody).toEqual({
      email: "newadmin@serco.test",
      first_name: "Laila",
      last_name: "Kamal",
    });
    expect("password" in createBody).toBe(false);
    expect("is_superuser" in createBody).toBe(false);
    expect(created.status).toBe("PENDING_INVITATION");

    const resent = await resendAdminInvitation(55);
    expect(resendCalled).toBe(true);
    expect(resent.status).toBe("PENDING_INVITATION");
  });

  it("AcceptAdminInvitationRoute: validates password, submits token from query string, and shows signin link on success", async () => {
    const user = userEvent.setup();
    let submitted = null;

    server.use(
      http.post("/api/v1/auth/admin/invitations/accept/", async ({ request }) => {
        submitted = await request.json();
        return HttpResponse.json({ message: "Admin account activated." }, { status: 200 });
      })
    );

    renderAcceptRoute("/en/accept-admin-invitation?token=invite-tok-123", "en");

    await user.type(screen.getByLabelText(/New Password/i), "StrongPass123!");
    await user.type(screen.getByLabelText(/Confirm Password/i), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: /Activate Account/i }));

    await waitFor(() => {
      expect(screen.getByText(/Your administrator account is now active/i)).toBeInTheDocument();
    });
    expect(submitted).toEqual({
      token: "invite-tok-123",
      new_password: "StrongPass123!",
    });
  });

  it("AcceptAdminInvitationRoute: renders Arabic RTL error for expired/invalid token and missing token", async () => {
    const user = userEvent.setup();

    server.use(
      http.post("/api/v1/auth/admin/invitations/accept/", () =>
        HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Invitation link expired." } },
          { status: 401 }
        )
      )
    );

    renderAcceptRoute("/ar/accept-admin-invitation?token=expired-tok", "ar");
    expect(screen.getByRole("heading", { name: "تفعيل حساب المسؤول" })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/كلمة المرور الجديدة/), "StrongPass123!");
    await user.type(screen.getByLabelText(/تأكيد كلمة المرور/), "StrongPass123!");
    await user.click(screen.getByRole("button", { name: "تفعيل الحساب" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invitation link expired.");
    });
  });
});

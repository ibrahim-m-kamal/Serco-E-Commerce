import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import {
  apiClient,
  broadcastAuthEvent,
  createAuthBroadcastChannel,
  performSingleFlightRefresh,
  registerAuthEventHandlers,
} from "../../src/services/apiClient.js";
import {
  closeCustomerAccount,
  loginAccount,
  requestPasswordReset,
} from "../../src/services/authService.js";
import { clearAccessToken, getAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
  registerAuthEventHandlers({ onSessionInvalidated: null, onPasswordChangeRequired: null });
  vi.restoreAllMocks();
});
afterAll(() => server.close());

describe("WP-F02 Auth API Client, Token Store, and Single-Flight Refresh", () => {
  it("keeps access token strictly in JS memory and never in storage or cookies", () => {
    setAccessToken("mem-token-123");
    expect(getAccessToken()).toBe("mem-token-123");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");

    clearAccessToken();
    expect(getAccessToken()).toBeNull();
  });

  it("attaches Authorization Bearer header and X-Requested-With on cookie auth endpoints", async () => {
    let capturedAuth = null;
    let capturedXrw = null;

    server.use(
      http.post("/api/v1/auth/login/", ({ request }) => {
        capturedXrw = request.headers.get("x-requested-with");
        return HttpResponse.json({
          access: "fresh-jwt",
          account: { id: "u1", email: "user@serco.eg", role: "CUSTOMER" },
        });
      }),
      http.post("/api/v1/me/close/", ({ request }) => {
        capturedAuth = request.headers.get("authorization");
        return new HttpResponse(null, { status: 204 });
      })
    );

    const loginRes = await loginAccount({ email: "user@serco.eg", password: "Password123!" });
    expect(loginRes.access).toBe("fresh-jwt");
    expect(capturedXrw).toBe("XMLHttpRequest");

    setAccessToken(loginRes.access);
    await closeCustomerAccount({ current_password: "Password123!" });
    expect(capturedAuth).toBe("Bearer fresh-jwt");
  });

  it("coalesces concurrent 401 TOKEN_EXPIRED responses into one single-flight refresh and replays once", async () => {
    setAccessToken("expired-jwt");
    let refreshCalls = 0;

    server.use(
      http.post("/api/v1/auth/refresh/", ({ request }) => {
        refreshCalls += 1;
        expect(request.headers.get("x-requested-with")).toBe("XMLHttpRequest");
        return HttpResponse.json({
          access: "rotated-jwt",
          access_expires_at: "2026-12-12T12:15:00Z",
          idle_expires_at: "2026-12-13T12:00:00Z",
          absolute_expires_at: "2026-12-19T12:00:00Z",
        });
      }),
      http.get("/api/v1/auth/me/", ({ request }) => {
        if (request.headers.get("authorization") === "Bearer rotated-jwt") {
          return HttpResponse.json({ id: "u1", email: "user@serco.eg", role: "CUSTOMER" });
        }
        return HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Access token expired", details: {} } },
          { status: 401 }
        );
      }),
      http.get("/api/v1/auth/sessions/", ({ request }) => {
        if (request.headers.get("authorization") === "Bearer rotated-jwt") {
          return HttpResponse.json({ results: [] });
        }
        return HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Access token expired", details: {} } },
          { status: 401 }
        );
      })
    );

    const [meRes, sessionsRes] = await Promise.all([
      apiClient.get("/auth/me/"),
      apiClient.get("/auth/sessions/"),
    ]);

    expect(refreshCalls).toBe(1);
    expect(getAccessToken()).toBe("rotated-jwt");
    expect(meRes.email).toBe("user@serco.eg");
    expect(sessionsRes.results).toEqual([]);
  });

  it("clears token and invokes onSessionInvalidated when refresh fails with REFRESH_INVALID", async () => {
    setAccessToken("stale-jwt");
    const onSessionInvalidated = vi.fn();
    registerAuthEventHandlers({ onSessionInvalidated });

    server.use(
      http.get("/api/v1/auth/me/", () =>
        HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Expired", details: {} } },
          { status: 401 }
        )
      ),
      http.post("/api/v1/auth/refresh/", () =>
        HttpResponse.json(
          { error: { code: "REFRESH_INVALID", message: "Invalid refresh", details: {} } },
          { status: 401 }
        )
      )
    );

    await expect(apiClient.get("/auth/me/")).rejects.toMatchObject({
      status: 401,
      code: "REFRESH_INVALID",
    });
    expect(getAccessToken()).toBeNull();
    expect(onSessionInvalidated).toHaveBeenCalledTimes(1);
  });

  it("invokes onPasswordChangeRequired on 403 PASSWORD_CHANGE_REQUIRED without clearing valid token", async () => {
    setAccessToken("valid-admin-jwt");
    const onPasswordChangeRequired = vi.fn();
    registerAuthEventHandlers({ onPasswordChangeRequired });

    server.use(
      http.post("/api/v1/auth/password/reset/", () =>
        HttpResponse.json(
          {
            error: {
              code: "PASSWORD_CHANGE_REQUIRED",
              message: "Must change password",
              details: {},
            },
          },
          { status: 403 }
        )
      )
    );

    await expect(requestPasswordReset("admin@serco.eg")).rejects.toMatchObject({
      status: 403,
      code: "PASSWORD_CHANGE_REQUIRED",
    });
    expect(getAccessToken()).toBe("valid-admin-jwt");
    expect(onPasswordChangeRequired).toHaveBeenCalledTimes(1);
  });

  it("discards stale refresh response when logout/clearAccessToken occurs while refresh is pending", async () => {
    setAccessToken("old-jwt");
    let resolveRefresh;
    server.use(
      http.post(
        "/api/v1/auth/refresh/",
        () =>
          new Promise((resolve) => {
            resolveRefresh = () => resolve(HttpResponse.json({ access: "stale-refreshed-jwt" }));
          })
      )
    );

    const refreshPromise = performSingleFlightRefresh();
    await new Promise((r) => setTimeout(r, 10));
    clearAccessToken(); // Simulates logout while refresh is in flight.
    resolveRefresh();

    await expect(refreshPromise).rejects.toMatchObject({ code: "STALE_REFRESH" });
    expect(getAccessToken()).toBeNull();
  });

  it("discards stale refresh response when a newer login sets a new token while refresh is pending", async () => {
    setAccessToken("old-jwt");
    let resolveRefresh;
    server.use(
      http.post(
        "/api/v1/auth/refresh/",
        () =>
          new Promise((resolve) => {
            resolveRefresh = () => resolve(HttpResponse.json({ access: "stale-refreshed-jwt" }));
          })
      )
    );

    const refreshPromise = performSingleFlightRefresh();
    await new Promise((r) => setTimeout(r, 10));
    setAccessToken("newer-login-jwt");
    resolveRefresh();

    await expect(refreshPromise).rejects.toMatchObject({ code: "STALE_REFRESH" });
    expect(getAccessToken()).toBe("newer-login-jwt");
  });

  it("never broadcasts access tokens over BroadcastChannel and handles throwing constructors", () => {
    const posted = [];
    const OriginalBC = window.BroadcastChannel;

    class MockBroadcastChannel {
      constructor() {}
      postMessage(msg) {
        posted.push(msg);
      }
      close() {}
    }
    window.BroadcastChannel = MockBroadcastChannel;

    broadcastAuthEvent("SESSION_CHANGED", { reason: "LOGIN", access: "MUST-NOT-BE-SENT" });
    expect(posted).toHaveLength(1);
    expect(posted[0]).toMatchObject({ type: "SESSION_CHANGED", reason: "LOGIN" });
    expect(posted[0].access).toBeUndefined();

    window.BroadcastChannel = function ThrowingBC() {
      throw new Error("Blocked in private context");
    };
    expect(() => broadcastAuthEvent("SESSION_CLEARED", { code: "LOGOUT" })).not.toThrow();
    const cleanup = createAuthBroadcastChannel(() => {});
    expect(() => cleanup()).not.toThrow();

    window.BroadcastChannel = OriginalBC;
  });

  it("uses Web Locks API when available to serialize cross-tab refresh calls", async () => {
    const lockCalls = [];
    const originalLocks = navigator.locks;
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      value: {
        request: async (name, cb) => {
          lockCalls.push(name);
          return cb();
        },
      },
    });

    server.use(
      http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "locked-jwt" }))
    );

    await performSingleFlightRefresh();
    expect(lockCalls).toEqual(["toolhub_auth_refresh"]);
    expect(getAccessToken()).toBe("locked-jwt");

    Object.defineProperty(navigator, "locks", { configurable: true, value: originalLocks });
  });
});

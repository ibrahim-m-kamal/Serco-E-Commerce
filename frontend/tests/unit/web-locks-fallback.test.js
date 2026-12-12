import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";

import { apiClient, performSingleFlightRefresh } from "../../src/services/apiClient.js";
import { clearAccessToken, getAccessToken, setAccessToken } from "../../src/services/tokenStore.js";

const server = setupServer();
const originalLocksDescriptor = Object.getOwnPropertyDescriptor(navigator, "locks");

function disableWebLocks() {
  Object.defineProperty(navigator, "locks", {
    configurable: true,
    value: undefined,
  });
}

function restoreWebLocks() {
  if (originalLocksDescriptor) {
    Object.defineProperty(navigator, "locks", originalLocksDescriptor);
  } else {
    delete navigator.locks;
  }
}

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
beforeEach(() => {
  disableWebLocks();
});
afterEach(() => {
  server.resetHandlers();
  clearAccessToken();
  restoreWebLocks();
});
afterAll(() => server.close());

describe("WP-F02 FE-04: Web Locks Fallback Reliability (navigator.locks unavailable)", () => {
  it("A. executes fallback refresh cleanly when navigator.locks is unavailable", async () => {
    expect(navigator.locks).toBeUndefined();
    server.use(
      http.post("/api/v1/auth/refresh/", () => HttpResponse.json({ access: "fallback-jwt-1" }))
    );

    const data = await performSingleFlightRefresh();
    expect(data.access).toBe("fallback-jwt-1");
    expect(getAccessToken()).toBe("fallback-jwt-1");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("B. coalesces concurrent same-tab 401 TOKEN_EXPIRED requests into one refresh without Web Locks", async () => {
    expect(navigator.locks).toBeUndefined();
    setAccessToken("expired-jwt");
    let refreshCount = 0;
    let releaseRefresh;

    server.use(
      http.post(
        "/api/v1/auth/refresh/",
        () =>
          new Promise((resolve) => {
            refreshCount += 1;
            releaseRefresh = () =>
              resolve(HttpResponse.json({ access: "single-flight-rotated-jwt" }));
          })
      ),
      http.get("/api/v1/auth/me/", ({ request }) => {
        if (request.headers.get("authorization") === "Bearer single-flight-rotated-jwt") {
          return HttpResponse.json({ id: "u1", email: "user@serco.eg", role: "CUSTOMER" });
        }
        return HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Expired", details: {} } },
          { status: 401 }
        );
      }),
      http.get("/api/v1/auth/sessions/", ({ request }) => {
        if (request.headers.get("authorization") === "Bearer single-flight-rotated-jwt") {
          return HttpResponse.json([]);
        }
        return HttpResponse.json(
          { error: { code: "TOKEN_EXPIRED", message: "Expired", details: {} } },
          { status: 401 }
        );
      })
    );

    const p1 = apiClient.get("/auth/me/");
    const p2 = apiClient.get("/auth/sessions/");

    await new Promise((r) => setTimeout(r, 15));
    expect(refreshCount).toBe(1);
    releaseRefresh();

    const [me, sessions] = await Promise.all([p1, p2]);
    expect(refreshCount).toBe(1);
    expect(me.email).toBe("user@serco.eg");
    expect(sessions).toEqual([]);
    expect(getAccessToken()).toBe("single-flight-rotated-jwt");
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe("");
  });

  it("C. discards stale refresh response if logout/clearAccessToken occurs while refresh is held", async () => {
    expect(navigator.locks).toBeUndefined();
    setAccessToken("initial-jwt");
    let releaseRefresh;

    server.use(
      http.post(
        "/api/v1/auth/refresh/",
        () =>
          new Promise((resolve) => {
            releaseRefresh = () => resolve(HttpResponse.json({ access: "stale-jwt-after-logout" }));
          })
      )
    );

    const pending = performSingleFlightRefresh();
    await new Promise((r) => setTimeout(r, 15));
    clearAccessToken();
    releaseRefresh();

    await expect(pending).rejects.toMatchObject({ code: "STALE_REFRESH" });
    expect(getAccessToken()).toBeNull();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
  });

  it("D. discards stale refresh response if a newer auth state sets a new token while refresh is held", async () => {
    expect(navigator.locks).toBeUndefined();
    setAccessToken("initial-jwt");
    let releaseRefresh;

    server.use(
      http.post(
        "/api/v1/auth/refresh/",
        () =>
          new Promise((resolve) => {
            releaseRefresh = () => resolve(HttpResponse.json({ access: "stale-jwt-old-session" }));
          })
      )
    );

    const pending = performSingleFlightRefresh();
    await new Promise((r) => setTimeout(r, 15));
    setAccessToken("newer-session-jwt");
    releaseRefresh();

    await expect(pending).rejects.toMatchObject({ code: "STALE_REFRESH" });
    expect(getAccessToken()).toBe("newer-session-jwt");
  });
});

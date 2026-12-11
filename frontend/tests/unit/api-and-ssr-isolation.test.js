import { createQueryClient } from "../../src/app/queryClient.js";
import { apiClient } from "../../src/services/apiClient.js";
import { normalizeApiError } from "../../src/services/apiErrors.js";
import { getInternalApiBaseUrl } from "../../src/services/serverApiClient.js";

describe("API client, error normalization, and SSR QueryClient isolation", () => {
  it("configures shared browser Axios instance with relative /api/v1 and credentials", () => {
    expect(apiClient.defaults.baseURL).toBe("/api/v1");
    expect(apiClient.defaults.withCredentials).toBe(true);
    expect(apiClient.defaults.timeout).toBe(15000);
  });

  it("normalizes canonical DRF error envelopes and network failures", () => {
    const conflict = normalizeApiError({
      response: {
        status: 409,
        data: { error: { code: "INSUFFICIENT_STOCK", message: "Short", details: { available: 1 } } },
      },
    });
    expect(conflict).toEqual({
      status: 409,
      code: "INSUFFICIENT_STOCK",
      message: "Short",
      details: { available: 1 },
      isNetworkError: false,
    });

    const netErr = normalizeApiError({ message: "Network Error" });
    expect(netErr.isNetworkError).toBe(true);
    expect(netErr.code).toBe("NETWORK_ERROR");
    expect(netErr.status).toBe(0);
  });

  it("forbids calling serverApiClient in the browser", () => {
    expect(() => getInternalApiBaseUrl()).toThrow(/never be called in the browser/i);
  });

  it("creates independent QueryClient instances per SSR request with zero cache leakage", () => {
    const req1Client = createQueryClient();
    const req2Client = createQueryClient();
    expect(req1Client).not.toBe(req2Client);

    req1Client.setQueryData(["public-catalog"], [{ sku: "HAZET-1" }]);
    expect(req1Client.getQueryData(["public-catalog"])).toEqual([{ sku: "HAZET-1" }]);
    expect(req2Client.getQueryData(["public-catalog"])).toBeUndefined();
  });
});

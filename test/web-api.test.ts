import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError } from "../web/src/api.js";

describe("WebUI API error parsing", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("preserves structured error details for the UI", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      error: {
        code: "UPSTREAM_RATE_LIMIT",
        message: "请求被限流，请稍后重试。",
        reason: "upstream HTTP 429 (rate_limit_exceeded)",
        possible_causes: ["请求过于频繁"],
        solutions: ["等待 10 秒后重试"],
        retryable: true,
        upstream_code: "rate_limit_exceeded",
        request_id: "req-web-123",
        retry_after_seconds: 10,
      },
    }), {
      status: 429,
      headers: { "content-type": "application/json" },
    })));

    try {
      await api("/api/test");
      throw new Error("expected API failure");
    } catch (caught) {
      expect(caught).toBeInstanceOf(ApiError);
      const error = caught as ApiError;
      expect(error).toMatchObject({
        code: "UPSTREAM_RATE_LIMIT",
        status: 429,
        retryable: true,
        reason: "upstream HTTP 429 (rate_limit_exceeded)",
        possibleCauses: ["请求过于频繁"],
        solutions: ["等待 10 秒后重试"],
        upstreamCode: "rate_limit_exceeded",
        requestId: "req-web-123",
        retryAfterSeconds: 10,
      });
    }
  });
});

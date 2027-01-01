import { describe, expect, it } from "vitest";
import {
  StudioError,
  networkReason,
  safeRequestId,
  safeUpstreamCode,
  studioErrorPayload,
} from "../src/core/errors.js";
import { mapHttpError } from "../src/core/client.js";

describe("structured errors", () => {
  it("maps rate limits to actionable guidance and safe request metadata", () => {
    const error = mapHttpError(429, "rate_limit_exceeded", "host_login", {
      requestId: "req-123",
      retryAfterSeconds: 12,
    });
    const payload = studioErrorPayload(error);

    expect(payload).toMatchObject({
      code: "UPSTREAM_RATE_LIMIT",
      retryable: true,
      status: 429,
      upstream_code: "rate_limit_exceeded",
      request_id: "req-123",
      retry_after_seconds: 12,
    });
    expect(payload.reason).toContain("HTTP 429");
    expect(payload.possible_causes.length).toBeGreaterThan(0);
    expect(payload.solutions).toContain("等待 12 秒后重试");
  });

  it("maps quota-exhausted 429 responses to a non-retryable quota error", () => {
    const error = mapHttpError(429, "insufficient_quota", "host_login", {
      requestId: "req-quota-123",
      retryAfterSeconds: 30,
    });

    expect(error).toMatchObject({
      code: "UPSTREAM_QUOTA",
      retryable: false,
      status: 429,
      upstreamCode: "insufficient_quota",
      requestId: "req-quota-123",
    });
    expect(studioErrorPayload(error).solutions).toContain("补充额度后再重试");
  });

  it.each([502, 504])("maps HTTP %i to a retryable unavailable error", (status) => {
    const error = mapHttpError(status, "server_error", "host_login");

    expect(error).toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      retryable: true,
      status,
      upstreamCode: "server_error",
    });
  });

  it("never serializes internal causes or arbitrary details", () => {
    const error = new StudioError("INTERNAL", "发生内部错误，请稍后重试。", {
      cause: new Error("host-secret stack trace"),
      details: { authorization: "Bearer host-secret" },
    });
    const serialized = JSON.stringify(studioErrorPayload(error));

    expect(serialized).not.toContain("host-secret");
    expect(serialized).not.toContain("stack trace");
    expect(serialized).not.toContain("authorization");
  });

  it("rejects unsafe request ids and upstream codes", () => {
    expect(safeRequestId("req-123")).toBe("req-123");
    expect(safeRequestId("req-123\nsecret")).toBeUndefined();
    expect(safeRequestId("a".repeat(129))).toBeUndefined();
    expect(safeUpstreamCode("rate_limit_exceeded")).toBe("rate_limit_exceeded");
    expect(safeUpstreamCode("raw error message")).toBeUndefined();
  });

  it("keeps network reasons categorical instead of exposing raw errors", () => {
    expect(networkReason(Object.assign(new Error("raw host-secret"), { code: "ETIMEDOUT" }))).toBe(
      "network timeout (ETIMEDOUT)",
    );
    expect(networkReason(new Error("raw host-secret"))).toBeUndefined();
  });
});

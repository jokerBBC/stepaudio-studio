import { describe, expect, it } from "vitest";
import { ApiError } from "../web/src/api.js";
import { presentApiError } from "../web/src/error-presentation.js";

describe("ErrorMessage presentation", () => {
  it("prefers the server message and structured guidance", () => {
    const error = new ApiError("该官方音色 ID 在当前区域不可用，请手动选择其他音色。", "INVALID_INPUT", 400, {
      possibleCauses: ["必填参数缺失"],
      solutions: ["按错误消息中的字段名修正输入"],
      reason: "region mismatch",
      requestId: "req-safe-1",
    });
    const zh = presentApiError(error, "zh");
    expect(zh.message).toBe("该官方音色 ID 在当前区域不可用，请手动选择其他音色。");
    expect(zh.causes).toEqual(["必填参数缺失"]);
    expect(zh.solutions).toEqual(["按错误消息中的字段名修正输入"]);
    expect(zh.hasDetails).toBe(true);
    const en = presentApiError(error, "en");
    expect(en.message).toBe("This official voice ID is unavailable in the current region. Choose another voice manually.");
    expect(en.causes).toEqual(["A required parameter is missing"]);
    expect(en.solutions).toEqual(["Correct the input using the field name in the error message"]);
  });

  it("falls back to static guidance only when server arrays are empty", () => {
    const error = new ApiError("请求参数无效，请按字段名修正输入。", "INVALID_INPUT", 400);
    const presentation = presentApiError(error, "en");
    expect(presentation.message).toBe("The request is invalid. Correct the input using the field name.");
    expect(presentation.causes).toEqual(["Parameter format or value is invalid"]);
    expect(presentation.solutions).toEqual(["Correct the input and retry"]);
  });
});

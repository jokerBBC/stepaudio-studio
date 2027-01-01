import { describe, expect, it } from "vitest";
import { formatBytes, formatDate, formatDuration, translate, translatePlural, translateText, translateWarnings } from "../web/src/i18n.js";

describe("WebUI internationalization", () => {
  it("translates typed messages and interpolation without reloading", () => {
    expect(translate("zh", "语音合成")).toBe("语音合成");
    expect(translate("en", "语音合成")).toBe("Speech");
    expect(translate("en", "{count} 个音色", { count: 7 })).toBe("7 voices");
    expect(translatePlural("zh", 4, "{count} 个音色")).toBe("4 个音色");
    expect(translatePlural("en", 0, "{count} 个音色")).toBe("0 voices");
    expect(translatePlural("en", 1, "{count} 个音色")).toBe("1 voice");
    expect(translatePlural("en", 2, "{count} 个音色")).toBe("2 voices");
    expect(translatePlural("en", 1, "{count} 条")).toBe("1 item");
    expect(translatePlural("en", 2, "{count} 条")).toBe("2 items");
    expect(translatePlural("en", 1, "个音频分片")).toBe("audio chunk");
    expect(translatePlural("en", 2, "个音频分片")).toBe("audio chunks");
    expect(translatePlural("en", 2, "候选")).toBe("Candidate");
  });

  it("localizes dynamic backend warnings and preserves unknown data", () => {
    expect(translateText("en", "成功保存 2 个候选，1 个候选失败；失败请求可能已计费。"))
      .toBe("Saved 2 candidates; 1 failed. Failed requests may already have been billed.");
    expect(translateText("en", "upstream HTTP 402")).toBe("upstream HTTP 402");
  });

  it("translates warning lists with locale-aware separators", () => {
    expect(translateWarnings("en", [
      "多个候选由独立请求生成，可能分别计费；取消本地等待不保证上游不计费。",
      "浏览器无法启动增量播放，请使用下方完整音频播放器。",
    ])).toBe("Candidates are separate requests and may be billed individually. Cancelling locally does not guarantee upstream billing stops; The browser could not start incremental playback. Use the complete audio player below.");
    expect(translateWarnings("zh", ["剩余候选未继续提交，以避免进一步费用。"]))
      .toBe("剩余候选未继续提交，以避免进一步费用。");
  });

  it("translates music unknown-state and composite warnings", () => {
    expect(translateText("en", "音乐提交响应缺少 task_id。"))
      .toBe("The music submission response is missing task_id.");
    expect(translateText("en", "音乐提交超时或连接中断；上游可能已受理但没有返回 task_id。 已保存结果不明占位，请不要重复提交。"))
      .toBe("The music submission timed out or disconnected; upstream may have accepted it without returning task_id. An unknown-result placeholder was saved; do not submit again.");
    expect(translateText("en", "音乐任务失败（upstream）。"))
      .toBe("The music task failed (upstream).");
  });

  it("translates upstream suffixes, HTTP failures, and dynamic solutions", () => {
    expect(translateText("en", "请求被限流，请稍后重试。（rate_limit_exceeded）"))
      .toBe("The request was rate-limited. Try again later. (rate_limit_exceeded)");
    expect(translateText("en", "Step Code 登录态已过期。请重载会话或重启 Step Code 后重试。"))
      .toBe("The Step Code sign-in has expired. Reload the session or restart Step Code, then retry.");
    expect(translateText("en", "StepAudio 请求失败（HTTP 400）。"))
      .toBe("The StepAudio request failed (HTTP 400).");
    expect(translateText("en", "等待 9 秒后重试"))
      .toBe("Wait about 9 seconds before retrying.");
    expect(translateText("en", "降低并发或请求频率"))
      .toBe("Reduce concurrency or request frequency");
    expect(translateText("en", "补充额度后再重试"))
      .toBe("Top up the quota and retry");
  });

  it("retranslates raw warning arrays after a locale switch", () => {
    const warnings = ["浏览器无法启动增量播放，请使用下方完整音频播放器。"];
    expect(translateWarnings("en", warnings)).toBe("The browser could not start incremental playback. Use the complete audio player below.");
    expect(translateWarnings("zh", warnings)).toBe("浏览器无法启动增量播放，请使用下方完整音频播放器。");
  });

  it("formats dates, durations, and byte units for the active locale", () => {
    expect(formatBytes("en", 1024)).toContain("KB");
    expect(formatDuration("zh", 65)).toBe("1:05");
    expect(formatDuration("en", 65)).toBe("1m 5s");
    expect(formatDate("en", "2027-01-01T00:00:00.000Z")).toContain("2027");
  });
});

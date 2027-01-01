import { describe, expect, it } from "vitest";
import type { AuthSnapshot, PublicConfig } from "../src/shared/types.js";
import { buildSettingsPayload, effectiveSettingsRegion, preservesConfiguredBaseUrl } from "../web/src/settings-payload.js";

describe("WebUI settings payload", () => {
  it("preserves independent API mode and a custom Base URL", () => {
    const config: PublicConfig = {
      version: "0.3.5",
      credentialStored: true,
      authMode: "independent_api",
      route: "pay_as_you_go",
      region: "overseas",
      baseUrl: "https://api.stepfun.ai/v1",
      outputDir: "D:/audio",
      defaults: { voice: "nuanxinlizi", responseFormat: "mp3", sampleRate: 24000 },
    };

    expect(buildSettingsPayload(config, {
      route: "pay_as_you_go",
      region: "overseas",
      outputDir: " D:/audio ",
      voice: " nuanxinlizi ",
      responseFormat: "wav",
      sampleRate: 48000,
    })).toEqual({
      auth_mode: "independent_api",
      route: "pay_as_you_go",
      region: "overseas",
      base_url: "https://api.stepfun.ai/v1",
      output_dir: "D:/audio",
      defaults: { voice: "nuanxinlizi", response_format: "wav", sample_rate: 48000 },
    });
    expect(preservesConfiguredBaseUrl(config, { route: "pay_as_you_go", region: "overseas" })).toBe(true);
    expect(preservesConfiguredBaseUrl(config, { route: "step_plan", region: "overseas" })).toBe(false);
    expect(buildSettingsPayload(config, {
      route: "step_plan",
      region: "overseas",
      outputDir: "D:/audio",
      voice: "nuanxinlizi",
      responseFormat: "wav",
      sampleRate: 48000,
    })).toMatchObject({ route: "step_plan", base_url: null });
    const auth: AuthSnapshot = {
      configured: true,
      authMode: "independent_api",
      route: "pay_as_you_go",
      configuredRegion: "auto",
      region: "overseas",
      regionSource: "config",
      baseUrl: "https://api.stepfun.ai/v1",
      source: "independent",
    };
    const autoConfig: PublicConfig = { ...config, region: "auto" };
    expect(effectiveSettingsRegion(autoConfig, auth, { route: "pay_as_you_go", region: "auto" })).toBe("overseas");
    expect(effectiveSettingsRegion(autoConfig, auth, { route: "step_plan", region: "auto" })).toBe("domestic");
  });
});

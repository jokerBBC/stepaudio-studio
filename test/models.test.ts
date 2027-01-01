import { describe, expect, it } from "vitest";
import {
  ASR_MODEL_OPTIONS,
  GEN_MODEL_OPTIONS,
  MUSIC_MODEL_OPTIONS,
  TTS_MODEL_OPTIONS,
  VOICE_CLONE_MODEL_OPTIONS,
} from "../web/src/models.js";

describe("WebUI model catalog", () => {
  it("contains only the currently supported StepAudio 3 models", () => {
    const ids = [
      ...TTS_MODEL_OPTIONS,
      ...GEN_MODEL_OPTIONS,
      ...MUSIC_MODEL_OPTIONS,
      ...ASR_MODEL_OPTIONS,
      ...VOICE_CLONE_MODEL_OPTIONS,
    ].map((option) => option.id);

    expect(ids).toContain("stepaudio-3-tts");
    expect(ids).toContain("stepaudio-3-gen");
    expect(ids).toContain("stepaudio-3-music");
    expect(ids).toContain("stepaudio-3-asr-max");
    expect(ids).toContain("stepaudio-3-asr");
    expect(ids.some((id) => id.includes("2.5"))).toBe(false);
  });

  it("provides domestic and overseas pricing for every model option", () => {
    for (const option of [...TTS_MODEL_OPTIONS, ...GEN_MODEL_OPTIONS, ...MUSIC_MODEL_OPTIONS, ...ASR_MODEL_OPTIONS, ...VOICE_CLONE_MODEL_OPTIONS]) {
      expect(option.pricing.domestic).toBeTruthy();
      expect(option.pricing.overseas).toBeTruthy();
    }
  });

  it("offers both ASR tiers with Max as the default", () => {
    expect(ASR_MODEL_OPTIONS.map((option) => option.id)).toEqual([
      "stepaudio-3-asr-max",
      "stepaudio-3-asr",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import type { Voice } from "../src/shared/types.js";
import { voiceGroupLabel, voiceLanguageLabel, voiceMoodLabel, voiceSearchText, voiceTagLabel } from "../web/src/voice-display.js";

const voice: Voice = {
  id: "voice-warm-female",
  name: "温暖女声",
  nameEn: "Warm Female",
  description: "亲切自然，适合旁白与有声书。",
  descriptionEn: "Warm and natural, ideal for narration and audiobooks.",
  languages: ["zh"],
  tags: ["warm"],
  groups: ["audiobook"],
  sampleText: "欢迎来到 StepAudio 工作台。",
  source: "builtin",
};

describe("voice display and search", () => {
  it("localizes known labels and preserves unknown values", () => {
    expect(voiceMoodLabel("zh", "warm")).toBe("温暖");
    expect(voiceMoodLabel("en", "warm")).toBe("Warm");
    expect(voiceGroupLabel("zh", "audiobook")).toBe("有声书");
    expect(voiceGroupLabel("en", "audiobook")).toBe("Audiobook");
    expect(voiceLanguageLabel("zh", "ja")).toBe("日语");
    expect(voiceLanguageLabel("en", "ko")).toBe("Korean");
    expect(voiceGroupLabel("zh", "future-group")).toBe("future-group");
    expect(voiceTagLabel("zh", "voice-design")).toBe("声音设计");
    expect(voiceTagLabel("en", "voice-clone")).toBe("Voice clone");
  });

  it("includes bilingual mood, scenario, and language labels in search", () => {
    const searchable = voiceSearchText(voice);
    for (const term of ["温暖", "warm", "有声书", "故事", "audiobook", "中文", "chinese"]) {
      expect(searchable).toContain(term);
    }
  });

  it("matches displayed English scenario labels and Chinese aliases", () => {
    const education: Voice = { ...voice, groups: ["education"] };
    const narration: Voice = { ...voice, groups: ["narration"] };
    const podcast: Voice = { ...voice, groups: ["podcast"] };
    expect(voiceSearchText(education)).toContain("education & training");
    expect(voiceSearchText(narration)).toContain("解说");
    expect(voiceSearchText(narration)).toContain("voice-over & news");
    expect(voiceSearchText(podcast)).toContain("radio & podcasts");
  });
});

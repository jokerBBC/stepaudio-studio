export interface LocalizedText {
  zh: string;
  en: string;
}

export interface ModelPricing {
  domestic: LocalizedText;
  overseas: LocalizedText;
  note?: LocalizedText;
}

export interface ModelOption {
  id: string;
  label: string;
  description?: LocalizedText;
  pricing: ModelPricing;
}

export const PRICING_VERIFIED_AT = "2027-01-01";

export const PRICING_SOURCES = {
  domestic: "https://platform.stepfun.com/docs/zh/guides/pricing/details",
  overseas: "https://platform.stepfun.ai/docs/en/guides/pricing/details",
} as const;

const textPricing: ModelPricing = {
  domestic: { zh: "¥95 / 百万输入文本计费字符", en: "¥95 / 1M billable input text characters" },
  overseas: { zh: "$14 / 百万输入文本计费字符", en: "$14 / 1M billable input text characters" },
  note: {
    zh: "汉字按 3 个计费字符；英文字母、数字、标点、空格按 1 个；日文字符按 2.5 个。",
    en: "Han characters count as 3 billable characters; letters, digits, punctuation, and spaces count as 1; Japanese characters count as 2.5.",
  },
};

export const TTS_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-tts",
    label: "StepAudio 3 TTS",
    description: { zh: "自然语音合成", en: "Natural speech synthesis" },
    pricing: textPricing,
  },
];

export const GEN_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-gen",
    label: "StepAudio 3 Gen",
    description: { zh: "角色、对白、音效与 BGM 综合场景音频", en: "Scene audio with roles, dialogue, effects, and BGM" },
    pricing: textPricing,
  },
];

export const MUSIC_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-music",
    label: "StepAudio 3 Music",
    description: { zh: "歌曲与纯音乐创作", en: "Song and instrumental creation" },
    pricing: {
      domestic: { zh: "¥16 / 输出音频小时（无音频输入）", en: "¥16 / output audio hour (no audio input)" },
      overseas: { zh: "$2.40 / 输出音频小时（无音频输入）", en: "$2.40 / output audio hour (no audio input)" },
      note: { zh: "当前仅使用 text_to_music 第一档；按实际输出时长计费。", en: "Only the first text_to_music tier is used. Billing follows actual output duration." },
    },
  },
];

export const ASR_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-asr-max",
    label: "StepAudio 3 ASR Max",
    description: { zh: "最高准确率，适合复杂音频与专业领域", en: "Highest accuracy for complex audio and specialist domains" },
    pricing: {
      domestic: { zh: "¥7.50 / 音频小时", en: "¥7.50 / audio hour" },
      overseas: { zh: "$0.60 / 音频小时", en: "$0.60 / audio hour" },
      note: { zh: "按输入音频时长计费。", en: "Billed by input audio duration." },
    },
  },
  {
    id: "stepaudio-3-asr",
    label: "StepAudio 3 ASR",
    description: { zh: "标准准确率，成本更低", en: "Standard accuracy at lower cost" },
    pricing: {
      domestic: { zh: "¥0.35 / 音频小时", en: "¥0.35 / audio hour" },
      overseas: { zh: "官方未列出，以海外控制台为准", en: "Not listed officially; Global console pricing prevails" },
      note: { zh: "按输入音频时长计费。", en: "Billed by input audio duration." },
    },
  },
];

export const VOICE_CLONE_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-tts",
    label: "StepAudio 3 TTS",
    description: { zh: "音色克隆试听与正式音色", en: "Voice cloning previews and formal voices" },
    pricing: {
      domestic: { zh: "合成 ¥95 / 百万计费字符；正式克隆 ¥10 / 音色", en: "Synthesis ¥95 / 1M chars; formal cloning ¥10 / voice" },
      overseas: { zh: "合成 $14 / 百万计费字符；正式克隆 $1.50 / 音色", en: "Synthesis $14 / 1M chars; formal cloning $1.50 / voice" },
      note: { zh: "试听只收合成费；正式加入语音库时另收音色创建费。", en: "Previews incur synthesis charges only; adding a formal voice to the library incurs a creation fee." },
    },
  },
];

export function findModelOption(options: ModelOption[], id: string): ModelOption {
  return options.find((option) => option.id === id) ?? options[0]!;
}

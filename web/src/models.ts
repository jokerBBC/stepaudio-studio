export interface ModelPricing {
  domestic: string;
  overseas: string;
  note?: string;
}

export interface ModelOption {
  id: string;
  label: string;
  description?: string;
  pricing: ModelPricing;
}

export const PRICING_VERIFIED_AT = "2027-01-01";

export const PRICING_SOURCES = {
  domestic: "https://platform.stepfun.com/docs/zh/guides/pricing/details",
  overseas: "https://platform.stepfun.ai/docs/en/guides/pricing/details",
} as const;

const textPricing: ModelPricing = {
  domestic: "¥95 / 百万输入文本计费字符",
  overseas: "$14 / 1M billable input text characters",
  note: "汉字按 3 个计费字符；英文字母、数字、标点、空格按 1 个；日文字符按 2.5 个。",
};

export const TTS_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-tts",
    label: "StepAudio 3 TTS",
    description: "自然语音合成",
    pricing: textPricing,
  },
];

export const GEN_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-gen",
    label: "StepAudio 3 Gen",
    description: "角色、对白、音效与 BGM 综合场景音频",
    pricing: textPricing,
  },
];

export const MUSIC_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-music",
    label: "StepAudio 3 Music",
    description: "歌曲与纯音乐创作",
    pricing: {
      domestic: "¥16 / 输出音频小时（无音频输入）",
      overseas: "$2.40 / output audio hour (no audio input)",
      note: "当前仅使用 text_to_music 第一档；按实际输出时长计费。",
    },
  },
];

export const ASR_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-asr-max",
    label: "StepAudio 3 ASR Max",
    description: "最高准确率，适合复杂音频与专业领域",
    pricing: {
      domestic: "¥7.50 / 音频小时",
      overseas: "$0.60 / audio hour",
      note: "按输入音频时长计费。",
    },
  },
  {
    id: "stepaudio-3-asr",
    label: "StepAudio 3 ASR",
    description: "标准准确率，成本更低",
    pricing: {
      domestic: "¥0.35 / 音频小时",
      overseas: "官方未列出，以海外控制台为准",
      note: "按输入音频时长计费。",
    },
  },
];

export const VOICE_CLONE_MODEL_OPTIONS: ModelOption[] = [
  {
    id: "stepaudio-3-tts",
    label: "StepAudio 3 TTS",
    description: "音色克隆试听与正式音色",
    pricing: {
      domestic: "合成 ¥95 / 百万计费字符；正式克隆 ¥10 / 音色",
      overseas: "Synthesis $14 / 1M chars; cloning $1.50 / voice",
      note: "试听只收合成费；正式加入语音库时另收音色创建费。",
    },
  },
];

export function findModelOption(options: ModelOption[], id: string): ModelOption {
  return options.find((option) => option.id === id) ?? options[0]!;
}

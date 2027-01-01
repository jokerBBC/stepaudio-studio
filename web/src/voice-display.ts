import type { Voice, VoiceGroup, VoiceMood } from "../../src/shared/types.js";
import { translate, type Locale, type MessageKey } from "./i18n.js";

export const VOICE_GROUP_LABELS: Record<VoiceGroup, MessageKey> = {
  assistant: "语音助手",
  "customer-service": "客服与业务办理",
  marketing: "营销",
  audiobook: "有声书",
  companionship: "情感陪伴",
  video: "视频配音",
  education: "教育与培训",
  narration: "口播与新闻",
  conversation: "自然对话",
  documentary: "纪录片配音",
  podcast: "电台与播客",
};

export const VOICE_MOOD_LABELS: Record<VoiceMood, MessageKey> = {
  clear: "清晰",
  friendly: "亲切",
  lively: "活力",
  expressive: "有表现力",
  warm: "温暖",
  patient: "耐心",
  professional: "专业",
  natural: "自然",
  calm: "沉稳",
};

const VOICE_TAG_LABELS: Record<string, MessageKey> = {
  "voice-design": "声音设计",
  "voice-clone": "声音克隆",
};

const LANGUAGE_LABELS: Record<string, MessageKey> = {
  zh: "中文",
  en: "英文",
  ja: "日语",
  ko: "韩语",
};

const GROUP_SEARCH_ALIASES: Record<string, string> = {
  audiobook: "故事 story",
  education: "education & training",
  narration: "解说 voice-over & news",
  podcast: "radio & podcasts",
};

export function voiceMoodLabel(locale: Locale, tag: string): string {
  return Object.hasOwn(VOICE_MOOD_LABELS, tag)
    ? translate(locale, VOICE_MOOD_LABELS[tag as VoiceMood])
    : tag;
}

export function voiceTagLabel(locale: Locale, tag: string): string {
  if (Object.hasOwn(VOICE_MOOD_LABELS, tag)) return voiceMoodLabel(locale, tag);
  return Object.hasOwn(VOICE_TAG_LABELS, tag)
    ? translate(locale, VOICE_TAG_LABELS[tag]!)
    : tag;
}

export function voiceGroupLabel(locale: Locale, group: string): string {
  return Object.hasOwn(VOICE_GROUP_LABELS, group)
    ? translate(locale, VOICE_GROUP_LABELS[group as VoiceGroup])
    : group;
}

export function voiceLanguageLabel(locale: Locale, language: string): string {
  return Object.hasOwn(LANGUAGE_LABELS, language)
    ? translate(locale, LANGUAGE_LABELS[language]!)
    : language;
}

export function voiceSearchText(voice: Voice): string {
  const labels = (values: string[], mapper: (value: string) => string) =>
    values.flatMap((value) => [value, mapper(value)]);
  return [
    voice.id,
    voice.upstreamId,
    voice.name,
    voice.nameEn,
    voice.description,
    voice.descriptionEn,
    ...labels(voice.tags, (tag) => [
      voiceTagLabel("zh", tag),
      voiceTagLabel("en", tag),
    ].join(" ")),
    ...labels(voice.groups ?? [], (group) => [
      voiceGroupLabel("zh", group),
      voiceGroupLabel("en", group),
      GROUP_SEARCH_ALIASES[group] ?? "",
    ].join(" ")),
    ...labels(voice.languages, (language) => [
      voiceLanguageLabel("zh", language),
      voiceLanguageLabel("en", language),
    ].join(" ")),
  ].filter(Boolean).join(" ").toLowerCase();
}

export function voiceName(voice: Voice, locale: Locale): string {
  return locale === "zh" ? voice.name : (voice.nameEn ?? voice.name);
}

export function voiceDescription(voice: Voice, locale: Locale): string {
  return locale === "zh" ? voice.description : (voice.descriptionEn ?? voice.description);
}

import voiceData from "../../data/voices.json" with { type: "json" };
import type { ResolvedRegion, Voice, VoiceGroup, VoiceMood } from "../shared/types.js";

interface RegionalVoiceData {
  name: string;
  nameEn: string;
  description: string;
  descriptionEn: string;
  languages: string[];
  tags: VoiceMood[];
  groups: VoiceGroup[];
  models: string[];
  officialScenarios: string[];
  sampleText: string;
  previewUrl?: string;
}

interface CanonicalVoiceData {
  id: string;
  regions: {
    domestic: RegionalVoiceData;
    overseas?: RegionalVoiceData;
  };
}

interface VoiceCatalogData {
  source: {
    domestic: string;
    overseas: string;
    retrievedAt: string;
  };
  voices: CanonicalVoiceData[];
}

const catalog = voiceData as VoiceCatalogData;

const MOOD_SEARCH_ALIASES: Record<VoiceMood, string> = {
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

const GROUP_SEARCH_ALIASES: Record<VoiceGroup, string> = {
  assistant: "语音助手 voice assistant",
  "customer-service": "客服与业务办理 customer service",
  marketing: "营销 marketing",
  audiobook: "有声书 故事 audiobook story",
  companionship: "情感陪伴 emotional companionship",
  video: "视频配音 video dubbing",
  education: "教育与培训 education & training",
  narration: "口播与新闻 解说 新闻 voice-over & news",
  conversation: "自然对话 natural conversation",
  documentary: "纪录片配音 documentary voice-over",
  podcast: "电台与播客 电台 播客 radio & podcasts",
};

const LANGUAGE_SEARCH_ALIASES: Record<string, string> = {
  zh: "中文 汉语 chinese",
  en: "英文 英语 english",
  ja: "日语 日文 japanese",
  ko: "韩语 韩文 korean",
};

export class VoiceCatalog {
  readonly voices: Voice[] = catalog.voices.map((voice) => this.#toVoice(voice, "domestic"));

  list(query = "", region: ResolvedRegion = "domestic"): Voice[] {
    const needle = query.trim().toLocaleLowerCase();
    return catalog.voices
      .filter((voice) => Boolean(voice.regions[region]))
      .map((voice) => this.#toVoice(voice, region))
      .filter((voice) => !needle || [
        voice.id,
        voice.upstreamId,
        voice.name,
        voice.nameEn,
        voice.description,
        voice.descriptionEn,
        ...voice.tags,
        ...voice.tags.map((tag) => MOOD_SEARCH_ALIASES[tag as VoiceMood] ?? tag),
        ...voice.languages,
        ...voice.languages.map((language) => LANGUAGE_SEARCH_ALIASES[language] ?? language),
        ...(voice.groups ?? []),
        ...(voice.groups ?? []).map((group) => GROUP_SEARCH_ALIASES[group]),
      ].filter(Boolean).join(" ").toLocaleLowerCase().includes(needle));
  }

  get(id: string, region: ResolvedRegion = "domestic"): Voice | undefined {
    const voice = catalog.voices.find((item) => item.id === id && item.regions[region]);
    return voice ? this.#toVoice(voice, region) : undefined;
  }

  contains(id: string): boolean {
    return catalog.voices.some((voice) => voice.id === id);
  }

  officialPreviewUrl(id: string, region: ResolvedRegion): string | undefined {
    return this.get(id, region)?.previewUrl;
  }

  #toVoice(voice: CanonicalVoiceData, region: ResolvedRegion): Voice {
    const data = voice.regions[region];
    if (!data) throw new Error(`Voice ${voice.id} is not available in ${region}`);
    return {
      id: voice.id,
      upstreamId: voice.id,
      name: data.name,
      nameEn: data.nameEn,
      description: data.description,
      descriptionEn: data.descriptionEn,
      languages: data.languages,
      tags: data.tags,
      groups: data.groups,
      sampleText: data.sampleText,
      source: "builtin",
      region,
      models: data.models,
      ...(data.previewUrl ? { previewUrl: data.previewUrl } : {}),
    };
  }
}

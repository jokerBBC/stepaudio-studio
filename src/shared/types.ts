export const TTS_MODEL = "stepaudio-3-tts" as const;
export const GEN_MODEL = "stepaudio-3-gen" as const;
export const MUSIC_MODEL = "stepaudio-3-music" as const;
export const ASR_MODELS = ["stepaudio-3-asr-max", "stepaudio-3-asr"] as const;

export const RESPONSE_FORMATS = ["mp3", "wav", "flac", "opus", "pcm"] as const;
export const SAMPLE_RATES = [8000, 16000, 22050, 24000, 48000] as const;
export const TEXT_NORMALIZATIONS = ["standard", "enhanced"] as const;

export type ResponseFormat = (typeof RESPONSE_FORMATS)[number];
export type SampleRate = (typeof SAMPLE_RATES)[number];
export type TextNormalization = (typeof TEXT_NORMALIZATIONS)[number];
export type TtsStreamTransport = "sse" | "websocket";
export type AuthMode = "host_login" | "independent_api";
export type Route = "step_plan" | "pay_as_you_go";
export type Region = "auto" | "domestic" | "overseas";
export type ResolvedRegion = "domestic" | "overseas";
export type ArtifactKind = "tts" | "gen" | "music";
export type AudioModel = typeof TTS_MODEL | typeof GEN_MODEL | typeof MUSIC_MODEL;
export type MusicStatus = "PENDING" | "RUNNING" | "SUCCESS" | "FAILED" | "UNKNOWN";
export type AsrModel = (typeof ASR_MODELS)[number];
export type VoiceSource = "builtin" | "designed" | "cloned";
export type VoiceGroup =
  | "assistant"
  | "customer-service"
  | "marketing"
  | "audiobook"
  | "companionship"
  | "video"
  | "education"
  | "narration"
  | "conversation"
  | "documentary"
  | "podcast";
export type VoiceMood = "clear" | "friendly" | "lively" | "expressive" | "warm" | "patient" | "professional" | "natural" | "calm";

export interface StudioConfig {
  authMode: AuthMode;
  route: Route;
  region: Region;
  baseUrl?: string | undefined;
  outputDir: string;
  defaults: {
    voice: string;
    responseFormat: ResponseFormat;
    sampleRate: SampleRate;
  };
}

export interface PublicConfig extends StudioConfig {
  version: string;
  credentialStored: boolean;
}

export interface Voice {
  id: string;
  upstreamId?: string;
  name: string;
  nameEn?: string;
  description: string;
  descriptionEn?: string;
  languages: string[];
  tags: string[];
  groups?: VoiceGroup[];
  sampleText: string;
  source: VoiceSource;
  usableForTts?: boolean;
  previewAvailable?: boolean;
  createdAt?: string;
  previewUrl?: string;
  region?: ResolvedRegion;
  models?: string[];
}

export interface CustomVoiceRecord {
  id: string;
  upstreamId?: string;
  name: string;
  description: string;
  sampleText: string;
  source: "designed" | "cloned";
  usableForTts: boolean;
  language: string;
  createdAt: string;
  region?: ResolvedRegion;
  accountFingerprint?: string;
}

export interface TtsInput {
  text: string;
  voice: string;
  instruction?: string;
  responseFormat: ResponseFormat;
  speed: number;
  volume: number;
  sampleRate: SampleRate;
  textNormalization: TextNormalization;
  pronunciationMap?: Record<string, string[]>;
  markdownFilter?: boolean;
  returnUrl: boolean;
  timestamp: boolean;
  streamFormat: "audio" | "sse";
  streamTransport?: TtsStreamTransport;
  candidateCount: 1 | 2 | 3;
  outputPath?: string;
  confirmPaidApi: boolean;
}

export interface TtsSubtitleItem {
  text: string;
  startTime: number;
  endTime: number;
}

export interface TtsSubtitle {
  requestId: string;
  text: string;
  items: TtsSubtitleItem[];
  timestamp?: number;
}

export interface GenRole {
  name: string;
  description: string;
}

export interface GenScript {
  speaker?: string;
  text: string;
}

export interface GenInput {
  instruction?: string;
  roles: GenRole[];
  scripts: GenScript[];
  responseFormat: ResponseFormat;
  speed: number;
  volume: number;
  sampleRate: SampleRate;
  pronunciationMap?: Record<string, string[]>;
  textNormalization: TextNormalization;
  streamFormat: "audio" | "sse";
  returnUrl: boolean;
  outputPath?: string;
  confirmPaidApi: boolean;
}

export interface MusicInput {
  caption: string;
  lyrics?: string;
  title?: string;
  instrumental: boolean;
  responseFormat: ResponseFormat;
  sampleRate: 0 | SampleRate;
  bitRate?: number;
  lyricsRewrite: boolean;
  disableCaptionRewrite: boolean;
  maxTokens: number;
  temperature: number;
  topK: number;
  topP: number;
  repetitionPenalty: number;
  confirmPaidApi: boolean;
}

export interface MusicJob {
  id: string;
  taskId?: string;
  status: MusicStatus;
  model: typeof MUSIC_MODEL;
  route: Route;
  authMode: AuthMode;
  region: ResolvedRegion;
  baseUrl: string;
  accountId?: string;
  fingerprint: string;
  caption: string;
  lyrics?: string;
  title?: string;
  instrumental: boolean;
  responseFormat: ResponseFormat;
  sampleRate: 0 | SampleRate;
  createdAt: string;
  updatedAt: string;
  artifactId?: string;
  rewrittenCaption?: string;
  rewrittenLyrics?: string;
  failureStage?: string;
  error?: string;
}

export type PublicMusicJob = Omit<MusicJob, "accountId" | "fingerprint">;

export interface AsrSegment {
  text: string;
  startTime?: number;
  endTime?: number;
}

export interface TranscriptRecord {
  id: string;
  text: string;
  segments: AsrSegment[];
  usage?: Record<string, unknown>;
  model: AsrModel;
  language: string;
  sourceName: string;
  bytes: number;
  route: Route;
  authMode: AuthMode;
  region: ResolvedRegion;
  createdAt: string;
}

export interface ArtifactMetadata {
  id: string;
  path: string;
  mimeType: string;
  bytes: number;
  model: AudioModel;
  kind?: ArtifactKind;
  route: Route;
  authMode: AuthMode;
  region?: ResolvedRegion;
  requestId?: string;
  createdAt: string;
  voice?: string;
  voiceName?: string;
  text?: string;
  title?: string;
  caption?: string;
  lyrics?: string;
  candidateIndex: number;
  request: {
    responseFormat: ResponseFormat;
    sampleRate: number;
    speed: number;
    volume: number;
    textCharacters: number;
    instructionCharacters: number;
  };
}

export interface ArtifactResult {
  artifact: ArtifactMetadata;
  warnings: string[];
}

export interface AuthSnapshot {
  configured: boolean;
  authMode: AuthMode;
  route: Route;
  configuredRegion: Region;
  region: ResolvedRegion;
  regionSource: "host" | "config" | "manual" | "fallback";
  baseUrl: string;
  source: "host" | "independent" | "none";
}

export interface WorkbenchStatus {
  running: boolean;
  url?: string;
  auth: AuthSnapshot;
}

import type {
  ArtifactMetadata,
  AuthSnapshot,
  CustomVoiceRecord,
  PublicMusicJob,
  PublicConfig,
  TtsSubtitle,
  TranscriptRecord,
  Voice,
} from "../../src/shared/types.js";

export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly reason: string | undefined;
  readonly possibleCauses: string[];
  readonly solutions: string[];
  readonly upstreamCode: string | undefined;
  readonly requestId: string | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    message: string,
    code: string,
    status: number,
    details: {
      retryable?: boolean | undefined;
      reason?: string | undefined;
      possibleCauses?: string[] | undefined;
      solutions?: string[] | undefined;
      upstreamCode?: string | undefined;
      requestId?: string | undefined;
      retryAfterSeconds?: number | undefined;
    } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.retryable = details.retryable ?? false;
    this.reason = details.reason;
    this.possibleCauses = details.possibleCauses ?? [];
    this.solutions = details.solutions ?? [];
    this.upstreamCode = details.upstreamCode;
    this.requestId = details.requestId;
    this.retryAfterSeconds = details.retryAfterSeconds;
  }
}

interface ApiErrorBody {
  message?: string;
  code?: string;
  retryable?: boolean;
  reason?: string;
  possible_causes?: string[];
  solutions?: string[];
  upstream_code?: string;
  request_id?: string;
  retry_after_seconds?: number;
  status?: number;
}

function apiErrorFromBody(error: ApiErrorBody | undefined, status: number): ApiError {
  return new ApiError(
    error?.message ?? `请求失败（HTTP ${status}）`,
    error?.code ?? "INTERNAL",
    error?.status ?? status,
    {
      retryable: error?.retryable,
      reason: error?.reason,
      possibleCauses: Array.isArray(error?.possible_causes)
        ? error.possible_causes.filter((item): item is string => typeof item === "string")
        : [],
      solutions: Array.isArray(error?.solutions)
        ? error.solutions.filter((item): item is string => typeof item === "string")
        : [],
      upstreamCode: error?.upstream_code,
      requestId: error?.request_id,
      retryAfterSeconds: error?.retry_after_seconds,
    },
  );
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined) headers.set("content-type", "application/json");
  const response = await fetch(path, {
    credentials: "same-origin",
    ...init,
    headers,
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => undefined)) as
      | {
          error?: ApiErrorBody;
        }
      | undefined;
    throw apiErrorFromBody(payload?.error, response.status);
  }
  return (await response.json()) as T;
}

export async function exchangeSession(token: string): Promise<void> {
  await api("/api/session", {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export interface StatusResponse {
  auth: AuthSnapshot;
  config: PublicConfig;
}

export interface ArtifactsResponse {
  artifacts: ArtifactMetadata[];
}

export interface TtsResponse {
  model: string;
  route: string;
  artifacts: ArtifactMetadata[];
  warnings: string[];
}

export type TtsStreamEvent =
  | { type: "audio"; candidate_index: number; sequence: number; audio: string }
  | { type: "subtitle"; candidate_index: number; subtitle: TtsSubtitle }
  | { type: "complete"; artifacts: ArtifactMetadata[]; warnings: string[] }
  | {
      type: "error";
      error: {
        message?: string;
        code?: string;
        retryable?: boolean;
        reason?: string;
        possible_causes?: string[];
        solutions?: string[];
        upstream_code?: string;
        request_id?: string;
        retry_after_seconds?: number;
        status?: number;
      };
    };

function streamApiError(event: Extract<TtsStreamEvent, { type: "error" }>): ApiError {
  return apiErrorFromBody(event.error, event.error.status ?? 500);
}

export async function streamTts(
  payload: Record<string, unknown>,
  onEvent: (event: TtsStreamEvent) => void | Promise<void>,
  signal?: AbortSignal,
): Promise<TtsResponse> {
  const response = await fetch("/api/tts/stream", {
    method: "POST",
    credentials: "same-origin",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
    ...(signal ? { signal } : {}),
  });
  if (!response.ok || !response.body) {
    const body = await response.json().catch(() => undefined) as { error?: ApiErrorBody } | undefined;
    throw apiErrorFromBody(body?.error, response.status);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let completed: TtsResponse | undefined;
  const consume = async (block: string) => {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart())
      .join("\n");
    if (!data) return;
    const event = JSON.parse(data) as TtsStreamEvent;
    await onEvent(event);
    if (event.type === "error") throw streamApiError(event);
    if (event.type === "complete") {
      completed = { model: "stepaudio-3-tts", route: "", artifacts: event.artifacts, warnings: event.warnings };
    }
  };
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, match.index);
        buffer = buffer.slice(match.index + match[0].length);
        await consume(block);
      }
    }
    if (buffer.trim()) await consume(buffer);
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (!completed) throw new ApiError("流式连接在完成前结束。", "UPSTREAM_UNAVAILABLE", 502, { retryable: true });
  return completed;
}

export interface GenResponse {
  model: string;
  route: string;
  artifact: ArtifactMetadata;
  warnings: string[];
}

export interface MusicSubmitResponse {
  job: PublicMusicJob;
  reused: boolean;
  warning?: string;
}

export interface MusicQueryResponse {
  job: PublicMusicJob;
  pollAfterSeconds: number;
}

export interface MusicJobsResponse {
  jobs: PublicMusicJob[];
}

export interface TranscriptsResponse {
  transcripts: TranscriptRecord[];
}

export interface VoiceClonePreviewResponse {
  voice: CustomVoiceRecord;
  fileId: string;
}

export async function loadStatus(): Promise<StatusResponse> {
  return api<StatusResponse>("/api/status");
}

export async function loadVoices(query = ""): Promise<Voice[]> {
  const suffix = query ? `?query=${encodeURIComponent(query)}` : "";
  const result = await api<{ voices: Voice[] }>(`/api/voices${suffix}`);
  return result.voices;
}

export async function loadArtifacts(): Promise<ArtifactMetadata[]> {
  const result = await api<ArtifactsResponse>("/api/artifacts");
  return result.artifacts;
}

export async function saveSettings(payload: Record<string, unknown>): Promise<PublicConfig> {
  return api<PublicConfig>("/api/settings", {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

export async function generateGen(payload: Record<string, unknown>): Promise<GenResponse> {
  return api<GenResponse>("/api/gen", { method: "POST", body: JSON.stringify(payload) });
}

export async function submitMusic(payload: Record<string, unknown>): Promise<MusicSubmitResponse> {
  return api<MusicSubmitResponse>("/api/music/submit", { method: "POST", body: JSON.stringify(payload) });
}

export async function queryMusic(jobId: string): Promise<MusicQueryResponse> {
  return api<MusicQueryResponse>("/api/music/query", {
    method: "POST",
    body: JSON.stringify({ job_id: jobId }),
  });
}

export async function loadMusicJobs(): Promise<PublicMusicJob[]> {
  return (await api<MusicJobsResponse>("/api/music/jobs")).jobs;
}

export async function transcribeAudio(payload: Record<string, unknown>): Promise<TranscriptRecord> {
  return api<TranscriptRecord>("/api/asr/transcribe", { method: "POST", body: JSON.stringify(payload) });
}

export async function loadTranscripts(): Promise<TranscriptRecord[]> {
  return (await api<TranscriptsResponse>("/api/transcripts")).transcripts;
}

export async function cloneVoicePreview(payload: Record<string, unknown>): Promise<VoiceClonePreviewResponse> {
  return api<VoiceClonePreviewResponse>("/api/voices/clone/preview", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function cloneVoiceCreate(payload: Record<string, unknown>): Promise<CustomVoiceRecord> {
  return api<CustomVoiceRecord>("/api/voices/clone/create", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function designVoicePreview(payload: Record<string, unknown>): Promise<CustomVoiceRecord> {
  return api<CustomVoiceRecord>("/api/voices/design/preview", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function testCustomVoice(voiceId: string, payload: Record<string, unknown>): Promise<CustomVoiceRecord> {
  return api<CustomVoiceRecord>(`/api/voices/${encodeURIComponent(voiceId)}/test`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export async function deleteCustomVoice(id: string): Promise<void> {
  await api(`/api/voices/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export async function deleteCloneDraft(id: string): Promise<void> {
  await api(`/api/voices/${encodeURIComponent(id)}?draft=1`, { method: "DELETE" });
}

export function audioUrl(id: string): string {
  return `/api/artifacts/${encodeURIComponent(id)}/audio`;
}

export function downloadUrl(id: string): string {
  return `/api/artifacts/${encodeURIComponent(id)}/download`;
}

export function voicePreviewUrl(id: string): string {
  return `/api/voices/${encodeURIComponent(id)}/preview`;
}

export function officialVoicePreviewUrl(id: string): string {
  return `/api/voices/${encodeURIComponent(id)}/official-preview`;
}

import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import type {
  ArtifactMetadata,
  ArtifactKind,
  AuthSnapshot,
  CustomVoiceRecord,
  MusicJob,
  PublicConfig,
  TranscriptRecord,
  Voice,
} from "../src/shared/types";

const PREVIEW_VERSION = "0.4.1-preview";

interface PreviewState {
  config: PublicConfig;
  auth: AuthSnapshot;
  voices: Voice[];
  customVoices: CustomVoiceRecord[];
  artifacts: ArtifactMetadata[];
  transcripts: TranscriptRecord[];
  musicJobs: MusicJob[];
}

function createSilentWav(seconds = 1, sampleRate = 16000): Buffer {
  const samples = seconds * sampleRate;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  return buffer;
}

const MOCK_AUDIO = createSilentWav();
const MOCK_PCM = Buffer.alloc(16000 * 2);

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-stepaudio-preview": "mock",
  });
  res.end(JSON.stringify(body));
}

function sendAudio(res: ServerResponse, downloadName?: string): void {
  res.writeHead(200, {
    "content-type": "audio/wav",
    "content-length": MOCK_AUDIO.length,
    "cache-control": "no-store",
    "x-stepaudio-preview": "mock",
    ...(downloadName
      ? { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(downloadName)}` }
      : {}),
  });
  res.end(MOCK_AUDIO);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 2 * 1024 * 1024) throw new Error("Preview request body is too large");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function number(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function updateEndpoint(state: PreviewState): void {
  const origin = state.auth.region === "overseas" ? "https://api.stepfun.ai" : "https://api.stepfun.com";
  state.auth.baseUrl = state.auth.route === "step_plan" ? `${origin}/step_plan/v1` : `${origin}/v1`;
}

function applyRefererOptions(state: PreviewState, referer: string | undefined): void {
  if (!referer) return;
  let url: URL;
  try {
    url = new URL(referer);
  } catch {
    return;
  }
  const region = url.searchParams.get("region");
  if (region === "domestic" || region === "overseas") {
    state.auth.region = region;
    state.auth.configuredRegion = "auto";
    state.auth.regionSource = "host";
    state.config.region = "auto";
  }
  const route = url.searchParams.get("route");
  if (route === "step_plan" || route === "pay_as_you_go") {
    state.auth.route = route;
    state.config.route = route;
  }
  updateEndpoint(state);
}

function makeArtifact(
  state: PreviewState,
  kind: ArtifactKind,
  input: { id?: string; title?: string; text?: string; caption?: string; lyrics?: string; voice?: string; voiceName?: string; candidateIndex?: number } = {},
): ArtifactMetadata {
  const id = input.id ?? `preview-${kind}-${randomUUID()}`;
  const model = kind === "tts" ? "stepaudio-3-tts" : kind === "gen" ? "stepaudio-3-gen" : "stepaudio-3-music";
  return {
    id,
    path: `mock://${id}.wav`,
    mimeType: "audio/wav",
    bytes: MOCK_AUDIO.length,
    model,
    kind,
    route: state.auth.route,
    authMode: "host_login",
    region: state.auth.region,
    createdAt: new Date().toISOString(),
    candidateIndex: input.candidateIndex ?? 0,
    request: {
      responseFormat: "wav",
      sampleRate: 16000,
      speed: 1,
      volume: 1,
      textCharacters: Array.from(input.text ?? input.caption ?? "").length,
      instructionCharacters: 0,
    },
    ...(input.title ? { title: input.title } : {}),
    ...(input.text ? { text: input.text } : {}),
    ...(input.caption ? { caption: input.caption } : {}),
    ...(input.lyrics ? { lyrics: input.lyrics } : {}),
    ...(input.voice ? { voice: input.voice } : {}),
    ...(input.voiceName ? { voiceName: input.voiceName } : {}),
  };
}

function createInitialState(): PreviewState {
  const config: PublicConfig = {
    authMode: "host_login",
    route: "step_plan",
    region: "auto",
    outputDir: "preview/artifacts",
    defaults: { voice: "voice-warm-female", responseFormat: "mp3", sampleRate: 24000 },
    version: PREVIEW_VERSION,
    credentialStored: true,
  };
  const auth: AuthSnapshot = {
    configured: true,
    authMode: "host_login",
    route: "step_plan",
    configuredRegion: "auto",
    region: "domestic",
    regionSource: "host",
    baseUrl: "https://api.stepfun.com/step_plan/v1",
    source: "host",
  };
  const voices: Voice[] = [
    { id: "voice-warm-female", upstreamId: "voice-warm-female", name: "温暖女声", nameEn: "Warm Female", description: "亲切自然，适合旁白、客服与故事内容。", descriptionEn: "Warm and natural, ideal for narration, customer service, and stories.", languages: ["zh", "en"], tags: ["warm", "natural"], groups: ["narration", "customer-service", "audiobook"], sampleText: "欢迎来到 StepAudio 工作台，希望今天创作顺利。", source: "builtin", usableForTts: true, previewAvailable: true, region: "domestic" },
    { id: "voice-story-male", upstreamId: "voice-story-male", name: "故事男声", nameEn: "Story Male", description: "低沉沉稳，适合有声书与纪录片。", descriptionEn: "Deep and steady, ideal for audiobooks and documentaries.", languages: ["zh"], tags: ["calm", "expressive"], groups: ["audiobook", "documentary"], sampleText: "夜色落下，城市的故事才刚刚开始。", source: "builtin", usableForTts: true, previewAvailable: true, region: "domestic" },
    { id: "voice-bright-female", upstreamId: "voice-bright-female", name: "明亮少女", nameEn: "Bright Girl", description: "轻快明亮，适合短视频与互动内容。", descriptionEn: "Bright and lively, ideal for short videos and interactive content.", languages: ["zh", "en"], tags: ["lively", "natural"], groups: ["video", "conversation"], sampleText: "今天也要元气满满，一起出发吧！", source: "builtin", usableForTts: true, previewAvailable: true, region: "domestic" },
    { id: "voice-radio-host", upstreamId: "voice-radio-host", name: "深夜电台", description: "温暖低沉，语速偏慢，像深夜电台主持人。", languages: ["zh"], tags: ["warm", "calm"], sampleText: "今晚，想和你聊聊那些慢慢变好的小事。", source: "designed", usableForTts: false, previewAvailable: true },
    { id: "voice-travel-vlogger", upstreamId: "voice-travel-vlogger", name: "旅行 Vlogger", description: "清爽年轻，自然亲切，略带笑意。", languages: ["zh", "en"], tags: ["natural", "lively"], sampleText: "下一站，我们去看海。", source: "designed", usableForTts: false, previewAvailable: true },
    { id: "voice-clone-demo", upstreamId: "voice-clone-demo", name: "我的声音", description: "由参考音频创建的自定义音色。", languages: ["zh"], tags: ["voice-clone"], sampleText: "这是用我的声音生成的一段测试。", source: "cloned", usableForTts: true, previewAvailable: true },
    { id: "voice-clone-draft", name: "克隆试听草稿", description: "尚未创建为正式音色的克隆试听。", languages: ["zh"], tags: ["voice-clone"], sampleText: "这是一段克隆试听草稿。", source: "cloned", usableForTts: false, previewAvailable: true, createdAt: "2027-01-02T03:00:00.000Z" },
  ];
  const state: PreviewState = { config, auth, voices, customVoices: [], artifacts: [], transcripts: [], musicJobs: [] };
  state.artifacts.push(
    makeArtifact(state, "tts", { id: "preview-tts-welcome", text: "欢迎来到 StepAudio 工作台，希望今天创作顺利。", voice: "voice-warm-female", voiceName: "温暖女声" }),
    makeArtifact(state, "gen", { id: "preview-gen-rain", caption: "雨夜便利店，门口风铃与雨声，温暖安静。" }),
    makeArtifact(state, "music", { id: "preview-music-folk", title: "晚风与民谣", caption: "温暖的原声民谣，木吉他与轻手鼓。", lyrics: "[Verse]\n晚风轻轻吹\n[Chorus]\n把今天唱成歌" }),
  );
  state.transcripts.push({
    id: "preview-transcript-1",
    text: "欢迎使用 StepAudio Studio，这是一条用于界面预览的模拟转写结果。",
    segments: [{ text: "欢迎使用 StepAudio Studio，", startTime: 0, endTime: 1.8 }, { text: "这是一条用于界面预览的模拟转写结果。", startTime: 1.8, endTime: 4.2 }],
    model: "stepaudio-3-asr-max",
    language: "zh",
    sourceName: "preview-demo.wav",
    bytes: 32044,
    route: "step_plan",
    authMode: "host_login",
    region: "domestic",
    createdAt: new Date().toISOString(),
  });
  state.musicJobs.push({
    id: "preview-music-job-success",
    taskId: "preview-task-success",
    status: "SUCCESS",
    model: "stepaudio-3-music",
    route: "step_plan",
    authMode: "host_login",
    region: "domestic",
    baseUrl: auth.baseUrl,
    fingerprint: "preview",
    caption: "温暖的原声民谣，木吉他与轻手鼓。",
    title: "晚风与民谣",
    instrumental: false,
    responseFormat: "wav",
    sampleRate: 48000,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    artifactId: "preview-music-folk",
  });
  return state;
}

function addCustomVoice(state: PreviewState, record: CustomVoiceRecord): void {
  state.customVoices.push(record);
  state.voices.push({
    id: record.id,
    ...(record.upstreamId ? { upstreamId: record.upstreamId } : {}),
    name: record.name,
    description: record.description,
    sampleText: record.sampleText,
    languages: [record.language],
    tags: [record.source === "designed" ? "voice-design" : "voice-clone"],
    source: record.source,
    usableForTts: record.usableForTts,
    createdAt: record.createdAt,
    previewAvailable: true,
  });
}

function makeCustomVoice(
  body: Record<string, unknown>,
  source: "designed" | "cloned",
): CustomVoiceRecord {
  const officialId = text(body.official_voice_id).trim();
  return {
    id: `preview-${source}-${randomUUID()}`,
    ...(officialId ? { upstreamId: officialId } : {}),
    name: text(body.name, source === "designed" ? "设计角色" : "我的声音"),
    description: text(body.description),
    sampleText: text(body.sample_text, text(body.text, "这是用于界面预览的模拟试听。")),
    source,
    usableForTts: source === "cloned" || Boolean(officialId),
    language: text(body.language, "zh"),
    createdAt: new Date().toISOString(),
  };
}

async function handlePreviewRequest(
  req: IncomingMessage,
  res: ServerResponse,
  state: PreviewState,
): Promise<boolean> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  if (!url.pathname.startsWith("/api/")) return false;
  applyRefererOptions(state, req.headers.referer);
  const method = req.method ?? "GET";
  const pathname = url.pathname.replace(/\/+$/u, "") || "/";

  if (pathname === "/api/session" && method === "POST") {
    sendJson(res, 200, { ok: true });
    return true;
  }

  if (pathname === "/api/status" && method === "GET") {
    sendJson(res, 200, { auth: state.auth, config: state.config });
    return true;
  }

  if (pathname === "/api/settings" && method === "GET") {
    sendJson(res, 200, state.config);
    return true;
  }

  if (pathname === "/api/settings" && method === "PUT") {
    const body = await readJson(req);
    const route = body.route === "pay_as_you_go" ? "pay_as_you_go" : "step_plan";
    const region = body.region === "domestic" || body.region === "overseas" ? body.region : "auto";
    const defaults = body.defaults && typeof body.defaults === "object"
      ? (body.defaults as Record<string, unknown>)
      : {};
    const format = text(defaults.response_format);
    const responseFormat = (["mp3", "wav", "flac", "opus", "pcm"] as const).includes(
      format as PublicConfig["defaults"]["responseFormat"],
    )
      ? (format as PublicConfig["defaults"]["responseFormat"])
      : state.config.defaults.responseFormat;
    const sampleRate = number(defaults.sample_rate, state.config.defaults.sampleRate);
    const validSampleRate = ([8000, 16000, 22050, 24000, 48000] as const).includes(
      sampleRate as PublicConfig["defaults"]["sampleRate"],
    )
      ? (sampleRate as PublicConfig["defaults"]["sampleRate"])
      : state.config.defaults.sampleRate;
    state.config = {
      ...state.config,
      route,
      region,
      outputDir: text(body.output_dir, state.config.outputDir),
      defaults: {
        voice: text(defaults.voice, state.config.defaults.voice),
        responseFormat,
        sampleRate: validSampleRate,
      },
    };
    state.auth.route = route;
    state.auth.configuredRegion = region;
    if (region !== "auto") {
      state.auth.region = region;
      state.auth.regionSource = "manual";
    }
    updateEndpoint(state);
    sendJson(res, 200, state.config);
    return true;
  }

  if (pathname === "/api/voices" && method === "GET") {
    const query = (url.searchParams.get("query") ?? "").trim().toLowerCase();
    const voices = query
      ? state.voices.filter((voice) =>
          [voice.id, voice.upstreamId, voice.name, voice.description, ...voice.tags]
            .filter(Boolean)
            .join(" ")
            .toLowerCase()
            .includes(query),
        )
      : state.voices;
    sendJson(res, 200, { voices });
    return true;
  }

  const voicePreview = /^\/api\/voices\/([^/]+)\/preview$/u.exec(pathname);
  if (voicePreview && method === "GET") {
    sendAudio(res);
    return true;
  }

  if (pathname === "/api/voices/clone/preview" && method === "POST") {
    const body = await readJson(req);
    const voice = makeCustomVoice(body, "cloned");
    voice.usableForTts = false;
    addCustomVoice(state, voice);
    sendJson(res, 200, { voice, fileId: `preview-file-${randomUUID()}` });
    return true;
  }

  if (pathname === "/api/voices/clone/create" && method === "POST") {
    const body = await readJson(req);
    const rawPreviewId = body.preview_voice_id;
    if (rawPreviewId !== undefined && (typeof rawPreviewId !== "string" || rawPreviewId.length < 1 || rawPreviewId.length > 200)) {
      sendJson(res, 400, { error: { code: "INVALID_INPUT", message: "preview_voice_id 必须是尚未绑定的克隆试听音色。" } });
      return true;
    }
    if (typeof rawPreviewId === "string") {
      const previewId = rawPreviewId;
      const record = state.customVoices.find((item) => item.id === previewId);
      const listed = state.voices.find((item) => item.id === previewId && item.source !== "builtin");
      if (!record && !listed) {
        sendJson(res, 404, { error: { code: "ARTIFACT_NOT_FOUND", message: "未找到自定义音色。" } });
        return true;
      }
      const source = record?.source ?? listed?.source;
      const usable = record?.usableForTts ?? listed?.usableForTts ?? false;
      const upstreamId = record?.upstreamId ?? listed?.upstreamId;
      if (source !== "cloned" || usable || upstreamId) {
        sendJson(res, 400, { error: { code: "INVALID_INPUT", message: "preview_voice_id 必须是尚未绑定的克隆试听音色。" } });
        return true;
      }
      const target: CustomVoiceRecord = record ?? {
        id: previewId,
        name: listed?.name ?? "我的声音",
        description: listed?.description ?? "",
        sampleText: listed?.sampleText ?? "",
        source: "cloned",
        usableForTts: false,
        language: listed?.languages[0] ?? "zh",
        createdAt: listed?.createdAt ?? new Date().toISOString(),
      };
      target.name = text(body.name, target.name);
      target.description = text(body.description, target.description);
      target.sampleText = text(body.sample_text, target.sampleText);
      target.language = text(body.language, target.language);
      target.upstreamId = `preview-voice-${randomUUID()}`;
      target.usableForTts = true;
      if (!record) state.customVoices.push(target);
      if (listed) {
        listed.name = target.name;
        listed.description = target.description;
        listed.sampleText = target.sampleText;
        listed.languages = [target.language];
        listed.upstreamId = target.upstreamId;
        listed.usableForTts = true;
      } else {
        state.voices.push({
          id: target.id,
          ...(target.upstreamId ? { upstreamId: target.upstreamId } : {}),
          name: target.name,
          description: target.description,
          sampleText: target.sampleText,
          languages: [target.language],
          tags: ["voice-clone"],
          source: target.source,
          usableForTts: target.usableForTts,
          createdAt: target.createdAt,
          previewAvailable: true,
        });
      }
      sendJson(res, 200, target);
      return true;
    }
    const voice = makeCustomVoice(body, "cloned");
    addCustomVoice(state, voice);
    sendJson(res, 200, voice);
    return true;
  }

  if (pathname === "/api/voices/design/preview" && method === "POST") {
    const body = await readJson(req);
    const voice = makeCustomVoice(body, "designed");
    addCustomVoice(state, voice);
    sendJson(res, 200, voice);
    return true;
  }

  const voiceTest = /^\/api\/voices\/([^/]+)\/test$/u.exec(pathname);
  if (voiceTest && method === "POST") {
    const id = decodeURIComponent(voiceTest[1] ?? "");
    const voice = state.customVoices.find((item) => item.id === id);
    if (!voice) {
      sendJson(res, 404, { error: { code: "VOICE_NOT_FOUND", message: "预览音色不存在。" } });
      return true;
    }
    const body = await readJson(req);
    voice.sampleText = text(body.sample_text, voice.sampleText);
    sendJson(res, 200, voice);
    return true;
  }

  const voiceDelete = /^\/api\/voices\/([^/]+)$/u.exec(pathname);
  if (voiceDelete && method === "DELETE") {
    const id = decodeURIComponent(voiceDelete[1] ?? "");
    const record = state.customVoices.find((item) => item.id === id)
      ?? state.voices.find((item) => item.id === id && item.source !== "builtin");
    if (!record) {
      sendJson(res, 404, { error: { code: "ARTIFACT_NOT_FOUND", message: "未找到自定义音色。" } });
      return true;
    }
    if (url.searchParams.get("draft") === "1" && record.usableForTts) {
      sendJson(res, 400, { error: { code: "INVALID_INPUT", message: "只能删除尚未创建为正式音色的试听草稿。" } });
      return true;
    }
    state.customVoices = state.customVoices.filter((item) => item.id !== id);
    state.voices = state.voices.filter((item) => item.id !== id);
    sendJson(res, 200, { deleted: true });
    return true;
  }

  if (pathname === "/api/tts" && method === "POST") {
    const body = await readJson(req);
    const voiceId = text(body.voice, state.config.defaults.voice);
    const voice = state.voices.find((item) => (item.upstreamId ?? item.id) === voiceId);
    const count = body.candidate_count === 3 ? 3 : 1;
    const artifacts = Array.from({ length: count }, (_, index) =>
      makeArtifact(state, "tts", {
        text: text(body.text, "预览文本"),
        voice: voiceId,
        voiceName: voice?.name ?? voiceId,
        candidateIndex: index,
        ...(index ? { id: `preview-tts-${randomUUID()}` } : {}),
      }),
    );
    state.artifacts.unshift(...artifacts);
    sendJson(res, 200, {
      model: "stepaudio-3-tts",
      route: state.auth.route,
      artifacts,
      warnings: ["UI Preview Mock：未调用真实 API。"],
    });
    return true;
  }

  if (pathname === "/api/tts/stream" && method === "POST") {
    const body = await readJson(req);
    const voiceId = text(body.voice, state.config.defaults.voice);
    const voice = state.voices.find((item) => (item.upstreamId ?? item.id) === voiceId);
    const count = body.candidate_count === 3 ? 3 : 1;
    const artifacts = Array.from({ length: count }, (_, index) =>
      makeArtifact(state, "tts", {
        text: text(body.text, "预览文本"),
        voice: voiceId,
        voiceName: voice?.name ?? voiceId,
        candidateIndex: index,
        ...(index ? { id: `preview-tts-${randomUUID()}` } : {}),
      }),
    );
    state.artifacts.unshift(...artifacts);
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store",
      "x-stepaudio-preview": "mock",
    });
    const format = text(body.response_format, "wav");
    const payload = format === "pcm" ? MOCK_PCM : MOCK_AUDIO;
    const midpoint = Math.floor(payload.length / 2);
    const chunks = format === "pcm" || body.stream_transport === "websocket"
      ? [payload]
      : [payload.subarray(0, midpoint), payload.subarray(midpoint)];
    for (const [candidateIndex, artifact] of artifacts.entries()) {
      for (const [index, chunk] of chunks.entries()) {
        res.write(`data: ${JSON.stringify({
          type: "audio",
          candidate_index: candidateIndex,
          sequence: index + 1,
          audio: chunk.toString("base64"),
        })}\n\n`);
      }
    }
    res.write(`data: ${JSON.stringify({
      type: "complete",
      artifacts,
      warnings: ["UI Preview Mock：未调用真实 API。"],
    })}\n\n`);
    res.end();
    return true;
  }

  if (pathname === "/api/gen" && method === "POST") {
    const body = await readJson(req);
    const artifact = makeArtifact(state, "gen", {
      caption: text(body.instruction, "场景音频预览"),
      title: text(body.instruction, "场景音频预览"),
    });
    state.artifacts.unshift(artifact);
    sendJson(res, 200, {
      model: "stepaudio-3-gen",
      route: state.auth.route,
      artifact,
      warnings: ["UI Preview Mock：未调用真实 API。"],
    });
    return true;
  }

  if (pathname === "/api/music/submit" && method === "POST") {
    const body = await readJson(req);
    const now = new Date().toISOString();
    const job: MusicJob = {
      id: `preview-music-job-${randomUUID()}`,
      taskId: `preview-task-${randomUUID()}`,
      status: "PENDING",
      model: "stepaudio-3-music",
      route: state.auth.route,
      authMode: "host_login",
      region: state.auth.region,
      baseUrl: state.auth.baseUrl,
      fingerprint: "preview",
      caption: text(body.caption, "音乐创作预览"),
      instrumental: body.instrumental === true,
      responseFormat: (["wav", "mp3", "flac", "opus", "pcm"] as const).includes(
        text(body.response_format) as MusicJob["responseFormat"],
      )
        ? (text(body.response_format) as MusicJob["responseFormat"])
        : "wav",
      sampleRate: ([0, 8000, 16000, 22050, 24000, 48000] as const).includes(
        number(body.sample_rate, 48000) as MusicJob["sampleRate"],
      )
        ? (number(body.sample_rate, 48000) as MusicJob["sampleRate"])
        : 48000,
      createdAt: now,
      updatedAt: now,
      ...(text(body.title) ? { title: text(body.title) } : {}),
      ...(text(body.lyrics) ? { lyrics: text(body.lyrics) } : {}),
    };
    state.musicJobs.unshift(job);
    sendJson(res, 200, { job, reused: false, warning: "UI Preview Mock：不会调用真实 API。" });
    return true;
  }

  if (pathname === "/api/music/query" && method === "POST") {
    const body = await readJson(req);
    const job = state.musicJobs.find((item) => item.id === text(body.job_id));
    if (!job) {
      sendJson(res, 404, { error: { code: "MUSIC_JOB_NOT_FOUND", message: "预览音乐任务不存在。" } });
      return true;
    }
    if (job.status === "PENDING" || job.status === "RUNNING") {
      const artifact = makeArtifact(state, "music", {
        ...(job.title ? { title: job.title } : {}),
        caption: job.caption,
        ...(job.lyrics ? { lyrics: job.lyrics } : {}),
      });
      job.status = "SUCCESS";
      job.artifactId = artifact.id;
      job.updatedAt = new Date().toISOString();
      state.artifacts.unshift(artifact);
    }
    sendJson(res, 200, { job, pollAfterSeconds: 5 });
    return true;
  }

  if (pathname === "/api/music/jobs" && method === "GET") {
    sendJson(res, 200, { jobs: state.musicJobs });
    return true;
  }

  if (pathname === "/api/asr/transcribe" && method === "POST") {
    const body = await readJson(req);
    const record: TranscriptRecord = {
      id: `preview-transcript-${randomUUID()}`,
      text: "欢迎使用 StepAudio Studio，这是一条用于界面预览的模拟转写结果。",
      segments: [
        { text: "欢迎使用 StepAudio Studio，", startTime: 0, endTime: 1.8 },
        { text: "这是一条用于界面预览的模拟转写结果。", startTime: 1.8, endTime: 4.2 },
      ],
      model: body.model === "stepaudio-3-asr" ? "stepaudio-3-asr" : "stepaudio-3-asr-max",
      language: text(body.language, "zh"),
      sourceName: text(body.filename, "preview-audio.wav"),
      bytes: 32044,
      route: state.auth.route,
      authMode: "host_login",
      region: state.auth.region,
      createdAt: new Date().toISOString(),
    };
    state.transcripts.unshift(record);
    sendJson(res, 200, record);
    return true;
  }

  if (pathname === "/api/transcripts" && method === "GET") {
    sendJson(res, 200, { transcripts: state.transcripts });
    return true;
  }

  if (pathname === "/api/artifacts" && method === "GET") {
    sendJson(res, 200, { artifacts: state.artifacts });
    return true;
  }

  const artifactAudio = /^\/api\/artifacts\/([^/]+)\/audio$/u.exec(pathname);
  if (artifactAudio && method === "GET") {
    sendAudio(res);
    return true;
  }

  const artifactDownload = /^\/api\/artifacts\/([^/]+)\/download$/u.exec(pathname);
  if (artifactDownload && method === "GET") {
    sendAudio(res, "preview-demo.wav");
    return true;
  }

  const artifactDelete = /^\/api\/artifacts\/([^/]+)$/u.exec(pathname);
  if (artifactDelete && method === "DELETE") {
    const id = decodeURIComponent(artifactDelete[1] ?? "");
    state.artifacts = state.artifacts.filter((item) => item.id !== id);
    sendJson(res, 200, { deleted: true });
    return true;
  }

  sendJson(res, 404, { error: { code: "PREVIEW_NOT_FOUND", message: "预览接口不存在。" } });
  return true;
}

export function previewMockPlugin(): Plugin {
  const state = createInitialState();
  return {
    name: "stepaudio-preview-mock",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        void handlePreviewRequest(req, res, state)
          .then((handled) => {
            if (!handled) next();
          })
          .catch((error: unknown) => {
            if (!res.headersSent) {
              sendJson(res, 500, {
                error: {
                  code: "PREVIEW_INTERNAL",
                  message: error instanceof Error ? error.message : "预览接口异常。",
                },
              });
            } else {
              res.destroy();
            }
          });
      });
    },
  };
}

import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { copyFile, link, open, unlink } from "node:fs/promises";
import path from "node:path";
import { StudioError } from "./errors.js";
import { atomicWriteJson } from "./fs-utils.js";
import type { ArtifactStore } from "./config.js";
import {
  TTS_MODEL,
  type ArtifactKind,
  type ArtifactMetadata,
  type AudioModel,
  type AuthSnapshot,
  type ResponseFormat,
  type TtsInput,
} from "../shared/types.js";

const MIME_TYPES: Record<ResponseFormat, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  flac: "audio/flac",
  opus: "audio/ogg",
  pcm: "audio/pcm",
};

const COPY_FALLBACK_CODES = new Set(["EPERM", "ENOTSUP", "EXDEV", "ENOSYS", "EINVAL", "EACCES"]);

export function shouldUseCopyFallback(code: string | undefined): boolean {
  return code !== undefined && COPY_FALLBACK_CODES.has(code);
}

export function candidatePath(requested: string | undefined, extension: ResponseFormat, index: number): string | undefined {
  if (!requested || index === 0) return requested;
  const parsed = path.parse(requested);
  return path.join(parsed.dir, `${parsed.name}-candidate-${index + 1}${parsed.ext}`);
}

export async function saveAudioArtifact(options: {
  store: ArtifactStore;
  bytes: Uint8Array;
  responseFormat: ResponseFormat;
  sampleRate: number;
  speed: number;
  volume: number;
  text: string;
  instruction?: string;
  outputPath?: string;
  model: AudioModel;
  kind: ArtifactKind;
  auth: AuthSnapshot;
  requestId?: string;
  candidateIndex?: number;
  voice?: string;
  voiceName?: string;
  title?: string;
  caption?: string;
  lyrics?: string;
}): Promise<ArtifactMetadata> {
  const { store, bytes, auth } = options;
  if (bytes.byteLength === 0) {
    throw new StudioError("UPSTREAM_INVALID_RESPONSE", "上游返回了空音频。");
  }
  if (bytes.byteLength > 100 * 1024 * 1024) {
    throw new StudioError("RESULT_TOO_LARGE", "音频超过 100 MB，未保存。");
  }

  const candidateIndex = options.candidateIndex ?? 0;
  const target = await store.resolveTarget(
    candidatePath(options.outputPath, options.responseFormat, candidateIndex),
    options.responseFormat,
  );
  const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
  await handle.close();

  try {
    await link(temporary, target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "EEXIST") {
      await unlink(temporary).catch(() => undefined);
      throw new StudioError("PATH_NOT_ALLOWED", "输出文件已存在，请更换 output_path。");
    }
    if (shouldUseCopyFallback(code)) {
      try {
        await copyFile(temporary, target, constants.COPYFILE_EXCL);
      } catch (copyError) {
        await unlink(temporary).catch(() => undefined);
        if ((copyError as NodeJS.ErrnoException).code === "EEXIST") {
          throw new StudioError("PATH_NOT_ALLOWED", "输出文件已存在，请更换 output_path。");
        }
        await unlink(target).catch(() => undefined);
        throw copyError;
      }
    } else {
      await unlink(temporary).catch(() => undefined);
      throw error;
    }
  }
  await unlink(temporary).catch(() => undefined);

  const metadata: ArtifactMetadata = {
    id: randomUUID(),
    path: target,
    mimeType: MIME_TYPES[options.responseFormat],
    bytes: bytes.byteLength,
    model: options.model,
    kind: options.kind,
    route: auth.route,
    authMode: auth.authMode,
    region: auth.region,
    createdAt: new Date().toISOString(),
    text: options.text,
    candidateIndex,
    request: {
      responseFormat: options.responseFormat,
      sampleRate: options.sampleRate,
      speed: options.speed,
      volume: options.volume,
      textCharacters: Array.from(options.text).length,
      instructionCharacters: Array.from(options.instruction ?? "").length,
    },
    ...(options.requestId ? { requestId: options.requestId } : {}),
    ...(options.voice ? { voice: options.voice } : {}),
    ...(options.voiceName ? { voiceName: options.voiceName } : {}),
    ...(options.title ? { title: options.title } : {}),
    ...(options.caption ? { caption: options.caption } : {}),
    ...(options.lyrics ? { lyrics: options.lyrics } : {}),
  };

  try {
    await atomicWriteJson(`${target}.json`, metadata, 0o600);
  } catch (error) {
    await unlink(target).catch(() => undefined);
    throw error;
  }
  return metadata;
}

export async function saveTtsArtifact(options: {
  store: ArtifactStore;
  bytes: Uint8Array;
  input: TtsInput;
  auth: AuthSnapshot;
  requestId?: string;
  candidateIndex: number;
}): Promise<ArtifactMetadata> {
  return saveAudioArtifact({
    store: options.store,
    bytes: options.bytes,
    responseFormat: options.input.responseFormat,
    sampleRate: options.input.sampleRate,
    speed: options.input.speed,
    volume: options.input.volume,
    text: options.input.text,
    ...(options.input.instruction !== undefined ? { instruction: options.input.instruction } : {}),
    ...(options.input.outputPath !== undefined ? { outputPath: options.input.outputPath } : {}),
    model: TTS_MODEL,
    kind: "tts",
    auth: options.auth,
    candidateIndex: options.candidateIndex,
    voice: options.input.voice,
    ...(options.requestId ? { requestId: options.requestId } : {}),
  });
}

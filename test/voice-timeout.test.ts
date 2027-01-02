import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfigStore, CredentialStore } from "../src/core/config.js";
import { CustomVoiceStore } from "../src/core/custom-voices.js";
import { VoicePreviewStore } from "../src/core/previews.js";
import { VoiceTools } from "../src/core/voice-tools.js";

function hangingAudioResponse(signal: AbortSignal | null | undefined): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => {
        controller.error(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "audio/wav" } });
}

function hangingJsonResponse(signal: AbortSignal | null | undefined): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      signal?.addEventListener("abort", () => {
        controller.error(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
}

describe("VoiceTools timeout and cancellation", () => {
  let root: string;
  let config: ConfigStore;
  let credentials: CredentialStore;
  let customVoices: CustomVoiceStore;
  let customPreviews: VoicePreviewStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-voice-timeout-"));
    config = new ConfigStore(path.join(root, "home"));
    await config.update({
      baseUrl: "http://127.0.0.1:1/step_plan/v1",
      outputDir: path.join(root, "artifacts"),
    });
    credentials = new CredentialStore(config.credentialsPath);
    customVoices = new CustomVoiceStore(config.home);
    customPreviews = new VoicePreviewStore(config.home, "voice-previews");
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function createTools(
    timeoutMs: number,
    responseFactory: (signal: AbortSignal | null | undefined) => Response = hangingAudioResponse,
  ) {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => responseFactory(init?.signal));
    return new VoiceTools({
      config,
      credentials,
      customVoices,
      customPreviews,
      env: { STEPFUN_API_KEY: "voice-timeout-secret" },
      fetchImpl,
      timeoutMs,
    });
  }

  const input = {
    name: "超时音色",
    description: "温暖女声",
    sampleText: "你好。",
    language: "zh",
    confirmPaidApi: false,
  };
  const cloneInput = {
    fileId: "file-timeout",
    name: "超时克隆",
    description: "温暖",
    language: "zh",
    confirmCreate: true,
    confirmPaidApi: false,
  };

  it("keeps the timeout active while reading the response body", async () => {
    await expect(createTools(5).designPreview(input)).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      retryable: true,
      message: "StepAudio 请求超时，请稍后重试。",
    });
  });

  it("cancels a stalled response body when the caller aborts", async () => {
    const controller = new AbortController();
    const pending = createTools(1000).designPreview({ ...input, signal: controller.signal });
    const assertion = expect(pending).rejects.toMatchObject({ code: "CANCELLED", retryable: false });
    setTimeout(() => controller.abort(), 10);
    await assertion;
  });

  it("keeps JSON body reads inside the timeout lifecycle", async () => {
    await expect(createTools(5, hangingJsonResponse).cloneCreate(cloneInput)).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      retryable: true,
      message: "StepAudio 请求超时，请稍后重试。",
    });
  });

  it("does not swallow cancellation while reading a JSON body", async () => {
    const controller = new AbortController();
    const pending = createTools(1000, hangingJsonResponse).cloneCreate({
      ...cloneInput,
      signal: controller.signal,
    });
    const assertion = expect(pending).rejects.toMatchObject({ code: "CANCELLED", retryable: false });
    setTimeout(() => controller.abort(), 10);
    await assertion;
  });
});

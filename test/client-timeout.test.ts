import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactStore, ConfigStore, CredentialStore } from "../src/core/config.js";
import { StepAudioClient } from "../src/core/client.js";
import type { GenInput, TtsInput } from "../src/shared/types.js";

const ttsInput: TtsInput = {
  text: "超时测试",
  voice: "nuanxinlizi",
  responseFormat: "mp3",
  speed: 1,
  volume: 1,
  sampleRate: 24000,
  textNormalization: "standard",
  returnUrl: false,
  timestamp: false,
  streamFormat: "audio",
  candidateCount: 1,
  confirmPaidApi: false,
};

const genInput: GenInput = {
  roles: [],
  scripts: [{ text: "超时测试" }],
  responseFormat: "mp3",
  speed: 1,
  volume: 1,
  sampleRate: 24000,
  textNormalization: "standard",
  streamFormat: "audio",
  returnUrl: false,
  confirmPaidApi: false,
};

describe("StepAudio client timeout mapping", () => {
  let root: string;
  let config: ConfigStore;
  let credentials: CredentialStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-client-timeout-"));
    config = new ConfigStore(path.join(root, "home"));
    await config.update({
      baseUrl: "http://127.0.0.1:1/step_plan/v1",
      outputDir: path.join(root, "artifacts"),
    });
    credentials = new CredentialStore(config.credentialsPath);
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  function createClient() {
    const fetchImpl = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (!signal) {
        reject(new Error("missing abort signal"));
        return;
      }
      if (signal.aborted) {
        reject(signal.reason);
        return;
      }
      signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    }));
    return new StepAudioClient({
      config,
      credentials,
      artifacts: (outputDir, kind) => new ArtifactStore(outputDir, kind),
      env: { STEPFUN_API_KEY: "timeout-host-secret" },
      fetchImpl,
      timeoutMs: 5,
    });
  }

  it("marks TTS timeouts as retryable upstream unavailability", async () => {
    await expect(createClient().synthesize(ttsInput)).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      retryable: true,
      message: "StepAudio 请求超时。",
    });
  });

  it("marks Gen timeouts as retryable upstream unavailability", async () => {
    await expect(createClient().generateGen(genInput)).rejects.toMatchObject({
      code: "UPSTREAM_UNAVAILABLE",
      retryable: true,
      message: "StepAudio Gen 请求超时。",
    });
  });
});

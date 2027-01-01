import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "../src/core/studio.js";
import { StudioError, studioErrorPayload } from "../src/core/errors.js";
import { normalizeBaseUrl } from "../src/core/fs-utils.js";

interface CapturedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: Record<string, string | string[] | undefined>;
  body: unknown;
}

const audioBytes = Buffer.from("ID3\u0004mock-stepaudio-audio");

describe("M1 core", () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let requests: CapturedRequest[];
  let responseStatus: number;
  let responseBody: Buffer;
  let responseContentType: string;
  let responseHeaders: Record<string, string>;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-studio-test-"));
    requests = [];
    responseStatus = 200;
    responseBody = audioBytes;
    responseContentType = "audio/mpeg";
    responseHeaders = {};
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString("utf8");
      requests.push({
        method: request.method,
        url: request.url,
        headers: request.headers,
        body: text ? JSON.parse(text) : undefined,
      });
      response.writeHead(responseStatus, {
        "content-type": responseContentType,
        "x-request-id": "req-mock-123",
        ...responseHeaders,
      });
      response.end(responseBody);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("Mock server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}/step_plan/v1`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(root, { recursive: true, force: true });
  });

  async function createStudio(env: NodeJS.ProcessEnv = { STEPFUN_API_KEY: "host-secret" }) {
    const studio = new Studio({ home: path.join(root, "home"), env });
    await studio.initialize();
    await studio.updateSettings({
      base_url: baseUrl,
      output_dir: path.join(root, "artifacts"),
    });
    return studio;
  }

  it("uses the host credential and Step Plan speech endpoint, then saves audio atomically", async () => {
    const studio = await createStudio();
    const results = await studio.synthesize({
      text: "欢迎来到 StepAudio 工作台。",
      candidate_count: 1,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/speech");
    expect(requests[0]?.method).toBe("POST");
    expect(requests[0]?.headers["authorization"]).toBe("Bearer host-secret");
    expect(requests[0]?.body).toMatchObject({
      model: "stepaudio-3-tts",
      input: "欢迎来到 StepAudio 工作台。",
      voice: "nuanxinlizi",
      response_format: "mp3",
      sample_rate: 24000,
      speed: 1,
      volume: 1,
      stream_format: "audio",
      return_url: false,
    });
    expect(requests[0]?.body).not.toHaveProperty("candidate_count");
    expect(requests[0]?.body).not.toHaveProperty("voice_label");

    const artifact = results[0]!.artifact;
    expect(artifact.path.startsWith(await realpath(path.join(root, "artifacts")))).toBe(true);
    expect(artifact.mimeType).toBe("audio/mpeg");
    expect(artifact.bytes).toBe(audioBytes.byteLength);
    expect(artifact.route).toBe("step_plan");
    expect(artifact.requestId).toBe("req-mock-123");
    expect(artifact.text).toBe("欢迎来到 StepAudio 工作台。");
    expect(await readFile(artifact.path)).toEqual(audioBytes);
    const sidecar = await readFile(`${artifact.path}.json`, "utf8");
    expect(sidecar).not.toContain("host-secret");
    expect(JSON.stringify(results)).not.toContain("host-secret");
    expect(await studio.listArtifacts()).toHaveLength(1);
  });

  it("generates three candidates only when requested", async () => {
    const studio = await createStudio();
    const results = await studio.synthesize({
      text: "三个候选",
      voice: "kailangqingnian",
      candidate_count: 3,
      output_path: "welcome.mp3",
    });
    expect(requests).toHaveLength(3);
    expect(results).toHaveLength(3);
    expect(new Set(results.map((result) => result.artifact.path)).size).toBe(3);
    expect(results[0]?.artifact.path.endsWith("welcome.mp3")).toBe(true);
    expect(results[1]?.artifact.path.endsWith("welcome-candidate-2.mp3")).toBe(true);
    expect(results.every((result) => result.warnings.length > 0)).toBe(true);
  });

  it("keeps artifacts addressable by id beyond the history list limit", async () => {
    const studio = await createStudio();
    const created = [];
    for (let index = 0; index < 101; index += 1) {
      const results = await studio.synthesize({ text: `历史资产 ${index}` });
      created.push(results[0]!.artifact);
    }

    const listed = await studio.listArtifacts();
    expect(listed).toHaveLength(100);
    const listedIds = new Set(listed.map((artifact) => artifact.id));
    const omitted = created.find((artifact) => !listedIds.has(artifact.id));
    expect(omitted).toBeDefined();
    await expect(studio.getArtifact(omitted!.id)).resolves.toMatchObject({ id: omitted!.id });
  });

  it("lists and resolves artifacts saved in an output subdirectory", async () => {
    const studio = await createStudio();
    const results = await studio.synthesize({ text: "子目录资产", output_path: "nested/scene.mp3" });
    const artifact = results[0]!.artifact;

    expect((await studio.listArtifacts()).map((item) => item.id)).toContain(artifact.id);
    await expect(studio.getArtifact(artifact.id)).resolves.toMatchObject({ id: artifact.id, path: artifact.path });
  });

  it("generates Gen audio with the official roles and scripts structure", async () => {
    const studio = await createStudio();
    const result = await studio.generateGen({
      instruction: "雨夜便利店，轻松温暖",
      roles: [{ name: "店员", description: "年轻女声，亲切自然" }],
      scripts: [
        { text: "[雨声与店门风铃]" },
        { speaker: "店员", text: "（轻声）欢迎光临，今天辛苦了。" },
      ],
      response_format: "mp3",
      output_path: "scene.mp3",
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/generate");
    expect(requests[0]?.body).toMatchObject({
      model: "stepaudio-3-gen",
      task: "text_to_audio",
      roles: [{ name: "店员", description: "年轻女声，亲切自然" }],
      scripts: [
        { text: "[雨声与店门风铃]" },
        { speaker: "店员", text: "（轻声）欢迎光临，今天辛苦了。" },
      ],
      stream_format: "audio",
      return_url: false,
    });
    expect(requests[0]?.body).not.toHaveProperty("voice");
    expect(requests[0]?.body).not.toHaveProperty("voice_label");
    expect(requests[0]?.body).not.toHaveProperty("timestamp");
    expect(result.artifact.kind).toBe("gen");
    expect(result.artifact.model).toBe("stepaudio-3-gen");
    expect(result.artifact.path).toContain(`${path.sep}gen${path.sep}`);
    expect(result.artifact.text).toContain("店员：（轻声）欢迎光临");
  });

  it("rejects invalid Gen role and script combinations before upstream calls", async () => {
    const studio = await createStudio();
    const invalidInputs: unknown[] = [
      { roles: [], scripts: [] },
      { scripts: [{ speaker: "不存在", text: "你好" }] },
      { scripts: [{ text: "你好" }], voice_label: "温柔" },
      {
        roles: Array.from({ length: 6 }, (_, index) => ({ name: `角色${index}`, description: "描述" })),
        scripts: [{ text: "你好" }],
      },
    ];
    for (const input of invalidInputs) {
      await expect(studio.generateGen(input)).rejects.toBeInstanceOf(StudioError);
    }
    expect(requests).toHaveLength(0);
  });

  it("does not call upstream when host login is missing", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const studio = new Studio({ home: path.join(root, "home"), env: {}, fetchImpl });
    await studio.initialize();
    await expect(studio.synthesize({ text: "你好" })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects invalid and unsupported TTS parameters before upstream calls", async () => {
    const studio = await createStudio();
    const invalidInputs: unknown[] = [
      { text: "a".repeat(1001) },
      { text: "你好", instruction: "a".repeat(501) },
      { text: "你好", speed: 2.1 },
      { text: "你好", volume: 0.05 },
      { text: "你好", sample_rate: 44100 },
      { text: "你好", voice_label: "温柔" },
      { text: "你好", timestamp: true },
      { text: "你好", return_url: true },
      { text: "你好", stream_format: "audio", stream_transport: "websocket" },
    ];
    for (const input of invalidInputs) {
      await expect(studio.synthesize(input)).rejects.toBeInstanceOf(StudioError);
    }
    expect(requests).toHaveLength(0);
  });

  it("rejects path traversal before spending an upstream request", async () => {
    const studio = await createStudio();
    await expect(
      studio.synthesize({ text: "你好", output_path: "../escape.mp3" }),
    ).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
    expect(requests).toHaveLength(0);
  });

  it("requires explicit confirmation for pay-as-you-go and never falls back", async () => {
    const studio = await createStudio({ STEPFUN_API_KEY: "host-secret" });
    await studio.updateSettings({
      auth_mode: "host_login",
      route: "pay_as_you_go",
      region: "domestic",
      base_url: baseUrl.replace("/step_plan/v1", "/v1"),
    });
    await expect(studio.synthesize({ text: "你好" })).rejects.toMatchObject({
      code: "PAID_API_CONFIRMATION_REQUIRED",
    });
    expect(requests).toHaveLength(0);
    await studio.synthesize({ text: "你好", confirm_paid_api: true });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/v1/audio/speech");
    expect(requests[0]?.headers["authorization"]).toBe("Bearer host-secret");
  });

  it("maps 401 to a reload-session error without leaking credentials", async () => {
    responseStatus = 401;
    responseBody = Buffer.from(JSON.stringify({ error: { type: "invalid_api_key", message: "host-secret" } }));
    responseContentType = "application/json";
    const studio = await createStudio();
    await expect(studio.synthesize({ text: "你好" })).rejects.toMatchObject({
      code: "AUTH_EXPIRED",
      message: expect.stringContaining("重载会话或重启 Step Code"),
    });
    try {
      await studio.synthesize({ text: "你好" });
    } catch (error) {
      expect(String(error)).not.toContain("host-secret");
    }
  });

  it("preserves safe upstream details and retry guidance without leaking the raw response", async () => {
    responseStatus = 429;
    responseBody = Buffer.from(JSON.stringify({
      error: { type: "rate_limit_exceeded", message: "host-secret raw upstream detail" },
    }));
    responseContentType = "application/json";
    responseHeaders = { "retry-after": "9" };
    const studio = await createStudio();

    try {
      await studio.synthesize({ text: "你好" });
      throw new Error("expected rate limit failure");
    } catch (error) {
      expect(error).toBeInstanceOf(StudioError);
      const normalized = error as StudioError;
      expect(normalized).toMatchObject({
        code: "UPSTREAM_RATE_LIMIT",
        retryable: true,
        requestId: "req-mock-123",
        retryAfterSeconds: 9,
        upstreamCode: "rate_limit_exceeded",
      });
      const payload = studioErrorPayload(normalized);
      expect(payload.reason).toContain("HTTP 429");
      expect(payload.solutions).toContain("等待 9 秒后重试");
      expect(JSON.stringify(payload)).not.toContain("host-secret");
      expect(JSON.stringify(payload)).not.toContain("raw upstream detail");
    }
  });

  it("searches the built-in voice catalog", async () => {
    const studio = await createStudio();
    expect(studio.listVoices({ query: "温暖" })).toHaveLength(1);
    expect(studio.listVoices({ query: "不存在" })).toHaveLength(0);
  });

  it("keeps output outside the plugin package", async () => {
    const studio = await createStudio();
    await expect(
      studio.updateSettings({ output_dir: path.resolve("plugins/stepaudio-studio/output") }),
    ).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
  });

  it("selects domestic and overseas URLs for both billing routes", () => {
    expect(normalizeBaseUrl(undefined, "step_plan", "domestic")).toBe(
      "https://api.stepfun.com/step_plan/v1",
    );
    expect(normalizeBaseUrl(undefined, "pay_as_you_go", "domestic")).toBe(
      "https://api.stepfun.com/v1",
    );
    expect(normalizeBaseUrl(undefined, "step_plan", "overseas")).toBe(
      "https://api.stepfun.ai/step_plan/v1",
    );
    expect(normalizeBaseUrl(undefined, "pay_as_you_go", "overseas")).toBe(
      "https://api.stepfun.ai/v1",
    );
    expect(() => normalizeBaseUrl("https://api.stepfun.com/v1", "step_plan", "domestic")).toThrow(
      /step_plan/,
    );
  });

  it("auto-detects an overseas account from the Step Code host region hint", async () => {
    const studio = new Studio({
      home: path.join(root, "home-auto-overseas"),
      env: {
        STEPFUN_API_KEY: "host-secret",
        STEPFUN_API_BASE_URL: "https://platform.stepfun.ai",
      },
    });
    await studio.initialize();

    expect(studio.authSnapshot()).toMatchObject({
      configured: true,
      configuredRegion: "auto",
      region: "overseas",
      regionSource: "host",
      baseUrl: "https://api.stepfun.ai/step_plan/v1",
    });
    expect((await studio.publicConfig()).region).toBe("auto");

    await studio.updateSettings({ route: "pay_as_you_go" });
    expect(studio.authSnapshot().baseUrl).toBe("https://api.stepfun.ai/v1");
  });

  it("auto-detects a domestic account from the Step Code host region hint", async () => {
    const studio = new Studio({
      home: path.join(root, "home-auto-domestic"),
      env: {
        STEPFUN_API_KEY: "host-secret",
        STEPFUN_API_BASE_URL: "https://platform.stepfun.com",
      },
    });
    await studio.initialize();

    expect(studio.authSnapshot()).toMatchObject({
      region: "domestic",
      regionSource: "host",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
    });
  });

  it("supports the login profile endpoint as a region hint", async () => {
    const studio = new Studio({
      home: path.join(root, "home-profile-hint"),
      env: {
        STEPFUN_API_KEY: "host-secret",
        STEP_LOGIN_PROFILE_API_URL: "https://api.stepfun.ai/step_plan",
      },
    });
    await studio.initialize();

    expect(studio.authSnapshot()).toMatchObject({
      region: "overseas",
      regionSource: "host",
      baseUrl: "https://api.stepfun.ai/step_plan/v1",
    });
  });

  it("lets a manual region override the host hint", async () => {
    const studio = new Studio({
      home: path.join(root, "home-manual-region"),
      env: {
        STEPFUN_API_KEY: "host-secret",
        STEPFUN_API_BASE_URL: "https://platform.stepfun.ai",
      },
    });
    await studio.initialize();
    await studio.updateSettings({ region: "domestic" });

    expect(studio.authSnapshot()).toMatchObject({
      configuredRegion: "domestic",
      region: "domestic",
      regionSource: "manual",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
    });
  });

  it("derives an automatic region from an explicit official Base URL", async () => {
    const studio = new Studio({
      home: path.join(root, "home-base-url-region"),
      env: { STEPFUN_API_KEY: "host-secret" },
    });
    await studio.initialize();
    await studio.updateSettings({ base_url: "https://api.stepfun.ai/step_plan/v1" });

    expect(studio.authSnapshot()).toMatchObject({
      region: "overseas",
      regionSource: "config",
      baseUrl: "https://api.stepfun.ai/step_plan/v1",
    });
  });

  it("falls back to domestic when no reliable region hint is available", async () => {
    const studio = new Studio({
      home: path.join(root, "home-region-fallback"),
      env: { STEPFUN_API_KEY: "host-secret" },
    });
    await studio.initialize();

    expect(studio.authSnapshot()).toMatchObject({
      configuredRegion: "auto",
      region: "domestic",
      regionSource: "fallback",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
    });
  });

  it("ignores deceptive or non-official host region hints", async () => {
    const studio = new Studio({
      home: path.join(root, "home-untrusted-region-hint"),
      env: {
        STEPFUN_API_KEY: "host-secret",
        STEPFUN_API_BASE_URL: "https://platform.stepfun.ai@evil.example",
      },
    });
    await studio.initialize();

    expect(studio.authSnapshot()).toMatchObject({
      region: "domestic",
      regionSource: "fallback",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
    });
  });
});

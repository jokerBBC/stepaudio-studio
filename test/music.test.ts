import { createServer, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Studio } from "../src/core/studio.js";

interface MockResponse {
  status: number;
  body: unknown;
  headers?: Record<string, string>;
}

describe("Music async tasks", () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let requests: { url: string | undefined; body: unknown; authorization: string | undefined }[];
  let responses: MockResponse[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-music-test-"));
    requests = [];
    responses = [];
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString("utf8");
      requests.push({
        url: request.url,
        body: text ? JSON.parse(text) : undefined,
        authorization: request.headers.authorization,
      });
      const next = responses.shift() ?? { status: 500, body: { error: { type: "server_error" } } };
      response.writeHead(next.status, { "content-type": "application/json", ...(next.headers ?? {}) });
      response.end(JSON.stringify(next.body));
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

  async function createStudio() {
    const studio = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "music-host-secret" } });
    await studio.initialize();
    await studio.updateSettings({ base_url: baseUrl, output_dir: path.join(root, "artifacts") });
    return studio;
  }

  it("persists task_id immediately and reuses an identical pending submission", async () => {
    responses.push({ status: 200, body: { task_id: "task-music-123" } });
    const studio = await createStudio();
    const first = await studio.submitMusic({ caption: "温暖的原声民谣", lyrics: "晚风轻轻吹" });
    expect(first.job.taskId).toBe("task-music-123");
    expect(first.job.status).toBe("PENDING");
    expect(first.reused).toBe(false);
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/music/submit");
    expect(requests[0]?.authorization).toBe("Bearer music-host-secret");
    expect(requests[0]?.body).toMatchObject({
      task: "text_to_music",
      model_id: "stepaudio-3-music",
      caption: "温暖的原声民谣",
      lyrics: "晚风轻轻吹",
      response_format: "wav",
    });
    const stored = JSON.parse(await readFile(path.join(root, "home", "jobs.json"), "utf8"));
    expect(stored[0].taskId).toBe("task-music-123");

    const restarted = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "music-host-secret" },
    });
    await restarted.initialize();
    expect(restarted.listMusicJobs()[0]?.taskId).toBe("task-music-123");

    const second = await studio.submitMusic({ caption: "温暖的原声民谣", lyrics: "晚风轻轻吹" });
    expect(second.reused).toBe(true);
    expect(second.job.id).toBe(first.job.id);
    expect(requests).toHaveLength(1);
  });

  it("polls the original task and saves Base64 audio only on SUCCESS", async () => {
    const audio = Buffer.from("ID3mock-music-audio");
    responses.push({ status: 200, body: { task_id: "task-music-456" } });
    const studio = await createStudio();
    const submitted = await studio.submitMusic({ caption: "电影感弦乐", instrumental: true });

    responses.push({ status: 200, body: { status: "RUNNING" } });
    const running = await studio.queryMusic({ job_id: submitted.job.id });
    expect(running.job.status).toBe("RUNNING");
    expect(running.pollAfterSeconds).toBe(5);
    expect(requests[1]?.url).toBe("/step_plan/v1/audio/music/query");
    expect(requests[1]?.body).toEqual({ task_id: "task-music-456" });

    responses.push({
      status: 200,
      body: {
        status: "SUCCESS",
        audio: audio.toString("base64"),
        rewritten_caption: "电影感弦乐，缓慢推进",
      },
    });
    const success = await studio.queryMusic({ job_id: submitted.job.id });
    expect(success.job.status).toBe("SUCCESS");
    expect(success.pollAfterSeconds).toBe(0);
    expect(success.job.rewrittenCaption).toContain("电影感弦乐");
    const artifact = await studio.getArtifact(success.job.artifactId!);
    expect(artifact.kind).toBe("music");
    expect(artifact.model).toBe("stepaudio-3-music");
    expect(artifact.path).toContain(`${path.sep}music${path.sep}`);
    expect(await readFile(artifact.path)).toEqual(audio);
  });

  it("treats HTTP 200 FAILED as a terminal failure and persists the stage", async () => {
    responses.push({ status: 200, body: { task_id: "task-music-failed" } });
    const studio = await createStudio();
    const submitted = await studio.submitMusic({ caption: "测试失败终态" });
    responses.push({ status: 200, body: { status: "FAILED", stage: "censor" } });
    await expect(studio.queryMusic({ job_id: submitted.job.id })).rejects.toMatchObject({
      code: "TASK_FAILED",
      details: { jobId: submitted.job.id, stage: "censor" },
    });
    expect(studio.listMusicJobs()[0]).toMatchObject({ status: "FAILED", failureStage: "censor" });
  });

  it("refuses to query a task after the account region or channel changes", async () => {
    responses.push({ status: 200, body: { task_id: "task-music-bound" } });
    const studio = await createStudio();
    const submitted = await studio.submitMusic({ caption: "绑定测试" });
    await studio.updateSettings({ region: "overseas", base_url: null });
    await expect(studio.queryMusic({ job_id: submitted.job.id })).rejects.toMatchObject({
      code: "TASK_BINDING_MISMATCH",
    });
    expect(requests).toHaveLength(1);
  });

  it("requires explicit confirmation for pay-as-you-go music", async () => {
    const studio = await createStudio();
    await studio.updateSettings({
      auth_mode: "host_login",
      route: "pay_as_you_go",
      region: "domestic",
      base_url: baseUrl.replace("/step_plan/v1", "/v1"),
    });
    await expect(studio.submitMusic({ caption: "付费测试" })).rejects.toMatchObject({
      code: "PAID_API_CONFIRMATION_REQUIRED",
    });
    expect(requests).toHaveLength(0);
    responses.push({ status: 200, body: { task_id: "task-music-paid" } });
    await studio.submitMusic({ caption: "付费测试", confirm_paid_api: true });
    expect(requests[0]?.url).toBe("/v1/audio/music/submit");
  });

  it("keeps request id and retry guidance on submit failures", async () => {
    responses.push({
      status: 429,
      headers: { "x-request-id": "req-music-429", "retry-after": "15" },
      body: { error: { type: "rate_limit_exceeded", message: "music-host-secret" } },
    });
    const studio = await createStudio();

    await expect(studio.submitMusic({ caption: "限流测试" })).rejects.toMatchObject({
      code: "UPSTREAM_RATE_LIMIT",
      requestId: "req-music-429",
      retryAfterSeconds: 15,
      upstreamCode: "rate_limit_exceeded",
    });
    expect(studio.listMusicJobs()).toHaveLength(0);
  });

  it("does not invent a task when submit omits task_id", async () => {
    responses.push({ status: 200, body: {} });
    const studio = await createStudio();
    await expect(studio.submitMusic({ caption: "结果不明" })).rejects.toMatchObject({
      code: "UPSTREAM_INVALID_RESPONSE",
    });
    expect(studio.listMusicJobs()).toHaveLength(0);
  });
});

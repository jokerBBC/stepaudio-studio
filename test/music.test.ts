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
  delayMs?: number;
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
      if (next.delayMs) await new Promise((resolve) => setTimeout(resolve, next.delayMs));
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
    expect(studio.listMusicJobs()[0]).not.toHaveProperty("accountId");
    expect(studio.listMusicJobs()[0]).not.toHaveProperty("fingerprint");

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

  it("persists an UNKNOWN placeholder when submit omits task_id and blocks blind retries", async () => {
    responses.push({ status: 200, body: {} });
    const studio = await createStudio();
    const first = await studio.submitMusic({ caption: "结果不明" });
    expect(first.job.status).toBe("UNKNOWN");
    expect(first.job.taskId).toBeUndefined();
    expect(first.warning).toContain("不要重复提交");
    const second = await studio.submitMusic({ caption: "结果不明" });
    expect(second.reused).toBe(true);
    expect(second.job.id).toBe(first.job.id);
    expect(requests).toHaveLength(1);
    await expect(studio.queryMusic({ job_id: first.job.id })).rejects.toMatchObject({
      code: "UPSTREAM_INVALID_RESPONSE",
    });
  });

  it("does not create an UNKNOWN placeholder when submit is cancelled before dispatch", async () => {
    const studio = await createStudio();
    const controller = new AbortController();
    controller.abort();

    await expect(studio.submitMusic({ caption: "取消提交" }, controller.signal)).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(requests).toHaveLength(0);
    expect(studio.listMusicJobs()).toHaveLength(0);
  });

  it("does not query upstream when query is cancelled before dispatch", async () => {
    responses.push({ status: 200, body: { task_id: "task-cancel-query" } });
    const studio = await createStudio();
    const submitted = await studio.submitMusic({ caption: "取消查询" });
    const controller = new AbortController();
    controller.abort();

    await expect(studio.queryMusic({ job_id: submitted.job.id }, controller.signal)).rejects.toMatchObject({
      code: "CANCELLED",
    });
    expect(requests).toHaveLength(1);
    expect(studio.listMusicJobs()[0]).toMatchObject({ id: submitted.job.id, status: "PENDING" });
  });

  it("does not reuse or query tasks across accounts in the same region", async () => {
    responses.push({ status: 200, body: { task_id: "task-account-a" } });
    const studioA = await createStudio();
    const submitted = await studioA.submitMusic({ caption: "same prompt" });

    const studioB = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "other-account-key" } });
    await studioB.initialize();
    responses.push({ status: 200, body: { task_id: "task-account-b" } });
    const reused = await studioB.submitMusic({ caption: "same prompt" });
    expect(reused.reused).toBe(false);
    expect(reused.job.id).not.toBe(submitted.job.id);
    expect(requests).toHaveLength(2);

    await expect(studioB.queryMusic({ job_id: submitted.job.id })).rejects.toMatchObject({
      code: "TASK_BINDING_MISMATCH",
    });
    expect(requests).toHaveLength(2);
  });

  it("includes every generation parameter in the deduplication fingerprint", async () => {
    responses.push({ status: 200, body: { task_id: "task-default" } });
    const studio = await createStudio();
    const first = await studio.submitMusic({ caption: "same prompt", temperature: 0.8 });
    responses.push({ status: 200, body: { task_id: "task-rewritten" } });
    const second = await studio.submitMusic({ caption: "same prompt", temperature: 1.2, lyrics_rewrite: true });
    expect(second.reused).toBe(false);
    expect(second.job.id).not.toBe(first.job.id);
    expect(requests).toHaveLength(2);
  });

  it("does not reuse a pending job when only the local title changes", async () => {
    responses.push({ status: 200, body: { task_id: "task-title-a" } });
    const studio = await createStudio();
    const first = await studio.submitMusic({ caption: "same prompt", title: "标题 A" });
    responses.push({ status: 200, body: { task_id: "task-title-b" } });
    const second = await studio.submitMusic({ caption: "same prompt", title: "标题 B" });
    expect(second.reused).toBe(false);
    expect(second.job.id).not.toBe(first.job.id);
    expect(second.job.title).toBe("标题 B");
    expect(requests).toHaveLength(2);
  });

  it("coalesces concurrent identical submissions into one upstream request", async () => {
    responses.push({ status: 200, body: { task_id: "task-concurrent" }, delayMs: 100 });
    const studio = await createStudio();
    const [first, second] = await Promise.all([
      studio.submitMusic({ caption: "concurrent prompt" }),
      studio.submitMusic({ caption: "concurrent prompt" }),
    ]);
    expect(first.job.id).toBe(second.job.id);
    expect([first.reused, second.reused].sort()).toEqual([false, true]);
    expect(requests).toHaveLength(1);
    expect(studio.listMusicJobs()).toHaveLength(1);
  });

  it("coalesces concurrent queries and saves one music artifact", async () => {
    const audio = Buffer.from("ID3mock-music-query-race");
    responses.push({ status: 200, body: { task_id: "task-query-race" } });
    const studio = await createStudio();
    const submitted = await studio.submitMusic({ caption: "query race" });
    responses.push({ status: 200, body: { status: "SUCCESS", audio: audio.toString("base64") }, delayMs: 100 });
    const [first, second] = await Promise.all([
      studio.queryMusic({ job_id: submitted.job.id }),
      studio.queryMusic({ job_id: submitted.job.id }),
    ]);
    expect(first.job.artifactId).toBe(second.job.artifactId);
    const artifacts = await studio.listArtifacts();
    expect(artifacts.filter((artifact) => artifact.kind === "music")).toHaveLength(1);
  });
});

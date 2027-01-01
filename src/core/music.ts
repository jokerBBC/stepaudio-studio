import { createHash, randomUUID } from "node:crypto";
import { StudioError, retryAfterSeconds, safeRequestId } from "./errors.js";
import { errorType, mapHttpError, upstreamUnavailable } from "./client.js";
import { requireApiKey, type ArtifactStore, type ConfigStore, type CredentialStore } from "./config.js";
import type { JobStore } from "./jobs.js";
import { saveAudioArtifact } from "./artifacts.js";
import { MUSIC_MODEL, type ArtifactKind, type AuthSnapshot, type MusicInput, type MusicJob } from "../shared/types.js";

interface MusicClientOptions {
  config: ConfigStore;
  credentials: CredentialStore;
  jobs: JobStore;
  artifacts: (outputDir: string, kind?: ArtifactKind) => ArtifactStore;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function safeStage(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-z0-9_.-]{1,80}$/i.test(value) ? value : undefined;
}

function accountFingerprint(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

type MusicSubmitResult = { job: MusicJob; warning?: string };
type MusicQueryResult = { job: MusicJob; pollAfterSeconds: number };

export class MusicClient {
  readonly #config: ConfigStore;
  readonly #credentials: CredentialStore;
  readonly #jobs: JobStore;
  readonly #artifacts: (outputDir: string, kind?: ArtifactKind) => ArtifactStore;
  readonly #env: NodeJS.ProcessEnv;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;
  readonly #submitInFlight = new Map<string, Promise<MusicSubmitResult>>();
  readonly #queryInFlight = new Map<string, Promise<MusicQueryResult>>();

  constructor(options: MusicClientOptions) {
    this.#config = options.config;
    this.#credentials = options.credentials;
    this.#jobs = options.jobs;
    this.#artifacts = options.artifacts;
    this.#env = options.env ?? process.env;
    this.#fetch = options.fetchImpl ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 120_000;
  }

  async submit(input: MusicInput, signal?: AbortSignal): Promise<{ job: MusicJob; reused: boolean; warning?: string }> {
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    if (snapshot.route === "pay_as_you_go" && !input.confirmPaidApi) {
      throw new StudioError(
        "PAID_API_CONFIRMATION_REQUIRED",
        "按量付费 API 可能产生真实费用；请显式设置 confirm_paid_api=true 后重试。",
      );
    }
    if (signal?.aborted) {
      throw new StudioError("CANCELLED", "请求已取消；未提交音乐任务。");
    }

    const body: Record<string, unknown> = {
      task: "text_to_music",
      model_id: MUSIC_MODEL,
      caption: input.caption,
      instrumental: input.instrumental,
      response_format: input.responseFormat,
      sample_rate: input.sampleRate,
      lyrics_rewrite: input.lyricsRewrite,
      disable_caption_rewrite: input.disableCaptionRewrite,
      max_tokens: input.maxTokens,
      temperature: input.temperature,
      top_k: input.topK,
      top_p: input.topP,
      repetition_penalty: input.repetitionPenalty,
    };
    if (input.lyrics !== undefined) body["lyrics"] = input.lyrics;
    if (input.bitRate !== undefined) body["bit_rate"] = input.bitRate;

    const accountId = accountFingerprint(apiKey);
    const fingerprint = createHash("sha256")
      .update(JSON.stringify({
        body,
        title: input.title ?? null,
        accountId,
        authMode: snapshot.authMode,
        route: snapshot.route,
        region: snapshot.region,
        baseUrl: snapshot.baseUrl,
      }))
      .digest("hex");

    const existing = this.#jobs.findPendingByFingerprint(fingerprint);
    if (existing && this.#isBound(existing, snapshot, accountId)) {
      return {
        job: existing,
        reused: true,
        warning: existing.status === "UNKNOWN"
          ? "相同参数的提交结果不明，已返回原占位任务；请不要重复提交。"
          : "已有相同参数的未完成任务，已返回原任务；请使用 music_query 查询，不要重复提交。",
      };
    }

    const inFlight = this.#submitInFlight.get(fingerprint);
    if (inFlight) {
      const result = await inFlight;
      return {
        job: result.job,
        reused: true,
        warning: result.warning ?? "相同参数的提交正在处理中，已返回同一任务；请不要重复提交。",
      };
    }

    const task = this.#submitNew(input, body, apiKey, snapshot, accountId, fingerprint, signal);
    this.#submitInFlight.set(fingerprint, task);
    try {
      const result = await task;
      return { job: result.job, reused: false, ...(result.warning ? { warning: result.warning } : {}) };
    } finally {
      if (this.#submitInFlight.get(fingerprint) === task) this.#submitInFlight.delete(fingerprint);
    }
  }

  #isBound(job: MusicJob, snapshot: AuthSnapshot, accountId: string): boolean {
    return job.accountId === accountId &&
      job.route === snapshot.route &&
      job.authMode === snapshot.authMode &&
      job.region === snapshot.region &&
      job.baseUrl === snapshot.baseUrl;
  }

  async #submitNew(
    input: MusicInput,
    body: Record<string, unknown>,
    apiKey: string,
    snapshot: AuthSnapshot,
    accountId: string,
    fingerprint: string,
    signal?: AbortSignal,
  ): Promise<MusicSubmitResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal?.aborted) {
        throw new StudioError("CANCELLED", "请求已取消；未提交音乐任务。");
      }
      const response = await this.#fetch(`${snapshot.baseUrl}/audio/music/submit`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      const parsed = asRecord(await response.json().catch(() => undefined));
      const data = asRecord(parsed?.["data"]);
      const taskId = parsed?.["task_id"] ?? data?.["task_id"];
      if (typeof taskId !== "string" || !taskId.trim()) {
        return this.#createUnknown(input, snapshot, accountId, fingerprint, "音乐提交响应缺少 task_id。");
      }
      const now = new Date().toISOString();
      const job = await this.#createJob({
        id: `music-${createHash("sha256").update(`${taskId}:${now}`).digest("hex").slice(0, 24)}`,
        taskId: taskId.trim(),
        status: "PENDING",
        model: MUSIC_MODEL,
        route: snapshot.route,
        authMode: snapshot.authMode,
        region: snapshot.region,
        baseUrl: snapshot.baseUrl,
        accountId,
        fingerprint,
        caption: input.caption,
        instrumental: input.instrumental,
        responseFormat: input.responseFormat,
        sampleRate: input.sampleRate,
        createdAt: now,
        updatedAt: now,
        ...(input.lyrics !== undefined ? { lyrics: input.lyrics } : {}),
        ...(input.title !== undefined ? { title: input.title } : {}),
      });
      return { job };
    } catch (error) {
      if (error instanceof StudioError) throw error;
      const message = controller.signal.aborted || isAbortError(error)
        ? "音乐提交超时或连接中断；上游可能已受理但没有返回 task_id。"
        : "音乐提交连接异常；上游可能已受理但没有返回 task_id。";
      return this.#createUnknown(input, snapshot, accountId, fingerprint, message);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  async #createUnknown(
    input: MusicInput,
    snapshot: AuthSnapshot,
    accountId: string,
    fingerprint: string,
    message: string,
  ): Promise<MusicSubmitResult> {
    const now = new Date().toISOString();
    const job = await this.#createJob({
      id: `music-${randomUUID()}`,
      status: "UNKNOWN",
      model: MUSIC_MODEL,
      route: snapshot.route,
      authMode: snapshot.authMode,
      region: snapshot.region,
      baseUrl: snapshot.baseUrl,
      accountId,
      fingerprint,
      caption: input.caption,
      instrumental: input.instrumental,
      responseFormat: input.responseFormat,
      sampleRate: input.sampleRate,
      createdAt: now,
      updatedAt: now,
      error: message,
      ...(input.lyrics !== undefined ? { lyrics: input.lyrics } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
    });
    return { job, warning: `${message} 已保存结果不明占位，请不要重复提交。` };
  }

  async #createJob(job: MusicJob): Promise<MusicJob> {
    try {
      return await this.#jobs.create(job);
    } catch (error) {
      if (error instanceof StudioError) throw error;
      throw new StudioError("INTERNAL", "音乐任务记录保存失败。", { cause: error });
    }
  }

  async #updateJob(id: string, patch: Partial<MusicJob>): Promise<MusicJob> {
    try {
      return await this.#jobs.update(id, patch);
    } catch (error) {
      if (error instanceof StudioError) throw error;
      throw new StudioError("INTERNAL", "音乐任务状态保存失败。", { cause: error });
    }
  }

  async query(jobId: string, signal?: AbortSignal): Promise<{ job: MusicJob; pollAfterSeconds: number }> {
    if (signal?.aborted) {
      throw new StudioError("CANCELLED", "查询已取消；音乐任务仍保留。");
    }
    const job = this.#jobs.get(jobId);
    const config = this.#config.get();
    const { apiKey, snapshot } = requireApiKey(config, this.#env, this.#credentials.getKey());
    const accountId = accountFingerprint(apiKey);
    if (!this.#isBound(job, snapshot, accountId)) {
      throw new StudioError(
        "TASK_BINDING_MISMATCH",
        job.accountId
          ? "该音乐任务属于其他账户、区域或计费渠道；请切回原渠道后再查询。"
          : "该音乐任务由旧版本创建，未绑定账户；为避免跨账户查询，已停止查询。",
      );
    }
    if (job.status === "UNKNOWN" || !job.taskId) {
      throw new StudioError(
        "UPSTREAM_INVALID_RESPONSE",
        "音乐提交结果不明，没有可查询的 task_id；请不要重复提交。",
        { details: { jobId: job.id } },
      );
    }
    if (job.status === "FAILED") {
      throw new StudioError("TASK_FAILED", job.error ?? "音乐任务失败。", {
        details: { jobId: job.id, stage: job.failureStage },
      });
    }
    if (job.status === "SUCCESS" && job.artifactId) {
      return { job, pollAfterSeconds: 0 };
    }

    const inFlight = this.#queryInFlight.get(jobId);
    if (inFlight) return inFlight;

    const task = this.#queryNew(job, config.outputDir, apiKey, snapshot, signal);
    this.#queryInFlight.set(jobId, task);
    try {
      return await task;
    } finally {
      if (this.#queryInFlight.get(jobId) === task) this.#queryInFlight.delete(jobId);
    }
  }

  async #queryNew(job: MusicJob, outputDir: string, apiKey: string, snapshot: AuthSnapshot, signal?: AbortSignal): Promise<MusicQueryResult> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("timeout")), this.#timeoutMs);
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) onAbort();
    else signal?.addEventListener("abort", onAbort, { once: true });
    try {
      if (signal?.aborted) {
        throw new StudioError("CANCELLED", "查询已取消；音乐任务仍保留。");
      }
      const response = await this.#fetch(`${snapshot.baseUrl}/audio/music/query`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${apiKey}`,
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ task_id: job.taskId }),
        signal: controller.signal,
      });
      const requestId = safeRequestId(response.headers.get("x-request-id"));
      if (!response.ok) {
        throw mapHttpError(response.status, errorType(await response.text().catch(() => "")), snapshot.authMode, {
          requestId,
          retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after")),
        });
      }
      const parsed = asRecord(await response.json().catch(() => undefined));
      const data = asRecord(parsed?.["data"]);
      const payload = data ?? parsed;
      const rawStatus = payload?.["status"];
      const status = typeof rawStatus === "string" ? rawStatus.toUpperCase() : undefined;
      if (status === "FAILED") {
        const stage = safeStage(payload?.["stage"] ?? payload?.["failure_stage"]);
        const failed = await this.#updateJob(job.id, {
          status: "FAILED",
          error: stage ? `音乐任务失败（${stage}）。` : "音乐任务失败。",
          ...(stage ? { failureStage: stage } : {}),
        });
        throw new StudioError("TASK_FAILED", failed.error ?? "音乐任务失败。", {
          details: { jobId: job.id, ...(stage ? { stage } : {}) },
          reason: stage ? `music task failed at ${stage}` : "music task failed",
          requestId,
        });
      }
      if (status === "PENDING" || status === "RUNNING") {
        const updated = await this.#updateJob(job.id, { status });
        return { job: updated, pollAfterSeconds: 5 };
      }
      if (status !== "SUCCESS") {
        throw new StudioError("UPSTREAM_INVALID_RESPONSE", "音乐查询响应状态无效。", { requestId });
      }
      const audio = payload?.["audio"];
      if (typeof audio !== "string" || audio.length === 0 || audio.length > 140_000_000) {
        throw new StudioError("UPSTREAM_INVALID_RESPONSE", "音乐成功响应缺少有效音频。", { requestId });
      }
      const bytes = Buffer.from(audio, "base64");
      if (bytes.byteLength === 0 || bytes.byteLength > 100 * 1024 * 1024) {
        throw new StudioError("RESULT_TOO_LARGE", "音乐音频为空或超过 100 MB。");
      }
      const store = this.#artifacts(outputDir, "music");
      let artifact;
      try {
        artifact = await saveAudioArtifact({
          store,
          bytes,
          responseFormat: job.responseFormat,
          sampleRate: job.sampleRate || 48000,
          speed: 1,
          volume: 1,
          text: job.lyrics ?? job.caption,
          model: MUSIC_MODEL,
          kind: "music",
          auth: snapshot,
          ...(job.title !== undefined ? { title: job.title } : {}),
          caption: job.caption,
          ...(job.lyrics !== undefined ? { lyrics: job.lyrics } : {}),
        });
      } catch (error) {
        if (error instanceof StudioError) throw error;
        throw new StudioError("INTERNAL", "音乐音频已取回但本地保存失败；请不要盲目重试。", { cause: error });
      }
      const rewrittenCaption = payload?.["rewritten_caption"];
      const rewrittenLyrics = payload?.["rewritten_lyrics"];
      const updated = await this.#updateJob(job.id, {
        status: "SUCCESS",
        artifactId: artifact.id,
        ...(typeof rewrittenCaption === "string" ? { rewrittenCaption: rewrittenCaption.slice(0, 5000) } : {}),
        ...(typeof rewrittenLyrics === "string" ? { rewrittenLyrics: rewrittenLyrics.slice(0, 10000) } : {}),
      });
      return { job: updated, pollAfterSeconds: 0 };
    } catch (error) {
      if (error instanceof StudioError) throw error;
      if (controller.signal.aborted) {
        throw new StudioError("UPSTREAM_UNAVAILABLE", "音乐查询超时；任务仍保留，可稍后继续查询。", {
          reason: "request timeout or connection aborted",
          retryable: true,
        });
      }
      throw upstreamUnavailable("无法连接 StepAudio Music 服务，请检查网络后重试。", error);
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }
}

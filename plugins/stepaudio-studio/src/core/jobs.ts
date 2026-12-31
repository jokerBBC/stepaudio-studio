import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import { atomicWriteJson } from "./fs-utils.js";
import { RESPONSE_FORMATS, SAMPLE_RATES, type MusicJob, type MusicStatus } from "../shared/types.js";

const musicJobSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1),
    status: z.enum(["PENDING", "RUNNING", "SUCCESS", "FAILED"]),
    model: z.literal("stepaudio-3-music"),
    route: z.enum(["step_plan", "pay_as_you_go"]),
    authMode: z.enum(["host_login", "independent_api"]),
    region: z.enum(["domestic", "overseas"]),
    baseUrl: z.string().min(1),
    fingerprint: z.string().min(1),
    caption: z.string(),
    lyrics: z.string().optional(),
    title: z.string().optional(),
    instrumental: z.boolean(),
    responseFormat: z.enum(RESPONSE_FORMATS),
    sampleRate: z.union([
      z.literal(0),
      z.literal(8000),
      z.literal(16000),
      z.literal(22050),
      z.literal(24000),
      z.literal(48000),
    ]),
    createdAt: z.string(),
    updatedAt: z.string(),
    artifactId: z.string().optional(),
    rewrittenCaption: z.string().optional(),
    rewrittenLyrics: z.string().optional(),
    failureStage: z.string().optional(),
    error: z.string().optional(),
  })
  .strict();

export class JobStore {
  readonly filePath: string;
  #jobs = new Map<string, MusicJob>();

  constructor(home: string) {
    this.filePath = path.join(home, "jobs.json");
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.#jobs = new Map();
        return;
      }
      throw new StudioError("INVALID_CONFIG", "无法读取音乐任务记录。", { cause: error });
    }
    try {
      const parsed = z.array(musicJobSchema).max(1000).safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid jobs");
      this.#jobs = new Map(parsed.data.map((job) => [job.id, job as MusicJob]));
    } catch (error) {
      throw new StudioError("INVALID_CONFIG", "音乐任务记录格式无效。", { cause: error });
    }
  }

  list(): MusicJob[] {
    return [...this.#jobs.values()]
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map((job) => structuredClone(job));
  }

  get(id: string): MusicJob {
    const job = this.#jobs.get(id);
    if (!job) throw new StudioError("TASK_NOT_FOUND", "未找到音乐任务。");
    return structuredClone(job);
  }

  findPendingByFingerprint(fingerprint: string): MusicJob | undefined {
    const job = [...this.#jobs.values()].find(
      (item) => item.fingerprint === fingerprint && (item.status === "PENDING" || item.status === "RUNNING"),
    );
    return job ? structuredClone(job) : undefined;
  }

  async create(job: MusicJob): Promise<MusicJob> {
    const parsed = musicJobSchema.safeParse(job);
    if (!parsed.success) throw new StudioError("INVALID_INPUT", "音乐任务记录无效。");
    if (this.#jobs.has(job.id)) throw new StudioError("INVALID_INPUT", "音乐任务已存在。");
    this.#jobs.set(job.id, structuredClone(job));
    await this.#persist();
    return this.get(job.id);
  }

  async update(id: string, patch: Partial<MusicJob>): Promise<MusicJob> {
    const current = this.get(id);
    const merged = { ...current, ...patch, id: current.id, updatedAt: new Date().toISOString() };
    const parsed = musicJobSchema.safeParse(merged);
    if (!parsed.success) throw new StudioError("INVALID_INPUT", "音乐任务更新无效。");
    this.#jobs.set(id, structuredClone(merged));
    await this.#persist();
    return this.get(id);
  }

  async #persist(): Promise<void> {
    await atomicWriteJson(this.filePath, this.list(), 0o600);
  }
}

export type { MusicStatus };

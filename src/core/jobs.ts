import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import { atomicWriteJson, quarantineInvalidFile } from "./fs-utils.js";
import { RESPONSE_FORMATS, SAMPLE_RATES, type MusicJob, type MusicStatus } from "../shared/types.js";

const musicJobSchema = z
  .object({
    id: z.string().min(1),
    taskId: z.string().min(1).optional(),
    status: z.enum(["PENDING", "RUNNING", "SUCCESS", "FAILED", "UNKNOWN"]),
    model: z.literal("stepaudio-3-music"),
    route: z.enum(["step_plan", "pay_as_you_go"]),
    authMode: z.enum(["host_login", "independent_api"]),
    region: z.enum(["domestic", "overseas"]),
    baseUrl: z.string().min(1),
    accountId: z.string().min(1).optional(),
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
  #persistQueue: Promise<void> = Promise.resolve();

  constructor(home: string) {
    this.filePath = path.join(home, "jobs.json");
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") await quarantineInvalidFile(this.filePath);
      this.#jobs = new Map();
      return;
    }
    try {
      const parsed = z.array(musicJobSchema).safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid jobs");
      const jobs = (parsed.data as MusicJob[])
        .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .slice(0, 1000);
      this.#jobs = new Map(jobs.map((job) => [job.id, job]));
    } catch (error) {
      await quarantineInvalidFile(this.filePath);
      this.#jobs = new Map();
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
      (item) => item.fingerprint === fingerprint &&
        (item.status === "PENDING" || item.status === "RUNNING" || item.status === "UNKNOWN"),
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

  #persist(): Promise<void> {
    const jobs = this.list().slice(0, 1000);
    const ids = new Set(jobs.map((job) => job.id));
    this.#jobs = new Map([...this.#jobs].filter(([id]) => ids.has(id)));
    const write = this.#persistQueue.then(() => atomicWriteJson(this.filePath, jobs, 0o600));
    this.#persistQueue = write.catch(() => undefined);
    return write;
  }
}

export type { MusicStatus };

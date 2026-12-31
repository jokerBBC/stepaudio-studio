import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import { atomicWriteJson } from "./fs-utils.js";
import { ASR_MODELS, type TranscriptRecord } from "../shared/types.js";

const segmentSchema = z
  .object({
    text: z.string(),
    startTime: z.number().optional(),
    endTime: z.number().optional(),
  })
  .strict();

const transcriptSchema = z
  .object({
    id: z.string().min(1),
    text: z.string(),
    segments: z.array(segmentSchema).max(10_000),
    usage: z.record(z.string(), z.unknown()).optional(),
    model: z.enum(ASR_MODELS),
    language: z.string(),
    sourceName: z.string(),
    bytes: z.number().int().nonnegative(),
    route: z.enum(["step_plan", "pay_as_you_go"]),
    authMode: z.enum(["host_login", "independent_api"]),
    region: z.enum(["domestic", "overseas"]),
    createdAt: z.string(),
  })
  .strict();

export class TranscriptStore {
  readonly filePath: string;
  #records: TranscriptRecord[] = [];

  constructor(home: string) {
    this.filePath = path.join(home, "transcripts.json");
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        this.#records = [];
        return;
      }
      throw new StudioError("INVALID_CONFIG", "无法读取转写记录。", { cause: error });
    }
    try {
      const parsed = z.array(transcriptSchema).max(1000).safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid transcripts");
      this.#records = parsed.data as TranscriptRecord[];
    } catch (error) {
      throw new StudioError("INVALID_CONFIG", "转写记录格式无效。", { cause: error });
    }
  }

  list(): TranscriptRecord[] {
    return structuredClone(this.#records);
  }

  get(id: string): TranscriptRecord {
    const record = this.#records.find((item) => item.id === id);
    if (!record) throw new StudioError("ARTIFACT_NOT_FOUND", "未找到转写记录。");
    return structuredClone(record);
  }

  async add(input: Omit<TranscriptRecord, "id" | "createdAt">): Promise<TranscriptRecord> {
    const record: TranscriptRecord = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    const parsed = transcriptSchema.safeParse(record);
    if (!parsed.success) throw new StudioError("INVALID_INPUT", "转写记录无效。");
    this.#records = [record, ...this.#records].slice(0, 200);
    await atomicWriteJson(this.filePath, this.#records, 0o600);
    return structuredClone(record);
  }

  async remove(id: string): Promise<void> {
    this.get(id);
    this.#records = this.#records.filter((record) => record.id !== id);
    await atomicWriteJson(this.filePath, this.#records, 0o600);
  }
}

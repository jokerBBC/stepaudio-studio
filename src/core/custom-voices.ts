import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import { atomicWriteJson } from "./fs-utils.js";
import type { CustomVoiceRecord } from "../shared/types.js";

const customVoiceSchema = z
  .object({
    id: z.string().min(1),
    upstreamId: z.string().min(1).optional(),
    name: z.string().min(1).max(100),
    description: z.string().max(1000),
    sampleText: z.string().max(1000),
    source: z.enum(["designed", "cloned"]),
    usableForTts: z.boolean(),
    language: z.string().min(1).max(20),
    createdAt: z.string(),
  })
  .strict();

export class CustomVoiceStore {
  readonly filePath: string;
  #records: CustomVoiceRecord[] = [];

  constructor(home: string) {
    this.filePath = path.join(home, "voices.json");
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
      throw new StudioError("INVALID_CONFIG", "无法读取自定义音色记录。", { cause: error });
    }
    try {
      const parsed = z.array(customVoiceSchema).max(1000).safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid custom voices");
      this.#records = parsed.data as CustomVoiceRecord[];
    } catch (error) {
      throw new StudioError("INVALID_CONFIG", "自定义音色记录格式无效。", { cause: error });
    }
  }

  list(): CustomVoiceRecord[] {
    return structuredClone(this.#records);
  }

  get(id: string): CustomVoiceRecord {
    const record = this.#records.find((item) => item.id === id);
    if (!record) throw new StudioError("ARTIFACT_NOT_FOUND", "未找到自定义音色。");
    return structuredClone(record);
  }

  async add(record: CustomVoiceRecord): Promise<CustomVoiceRecord> {
    const parsed = customVoiceSchema.safeParse(record);
    if (!parsed.success) throw new StudioError("INVALID_INPUT", "自定义音色记录无效。");
    if (record.upstreamId) {
      const existing = this.#records.find((item) => item.upstreamId === record.upstreamId);
      if (existing) return structuredClone(existing);
    }
    this.#records = [record, ...this.#records].slice(0, 500);
    await this.#persist();
    return structuredClone(record);
  }

  async update(id: string, patch: Partial<CustomVoiceRecord>): Promise<CustomVoiceRecord> {
    const current = this.get(id);
    const merged = { ...current, ...patch, id: current.id };
    const parsed = customVoiceSchema.safeParse(merged);
    if (!parsed.success) throw new StudioError("INVALID_INPUT", "自定义音色更新无效。");
    this.#records = this.#records.map((record) => (record.id === id ? merged : record));
    await this.#persist();
    return structuredClone(merged);
  }

  async remove(id: string): Promise<void> {
    this.get(id);
    this.#records = this.#records.filter((record) => record.id !== id);
    await this.#persist();
  }

  async #persist(): Promise<void> {
    await atomicWriteJson(this.filePath, this.#records, 0o600);
  }
}

import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { StudioError } from "./errors.js";
import { atomicWriteJson, quarantineInvalidFile } from "./fs-utils.js";
import type { CustomVoiceRecord, ResolvedRegion } from "../shared/types.js";

export interface VoiceScope {
  region: ResolvedRegion;
  accountFingerprint: string;
}

export function accountFingerprint(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

export function recordMatchesScope(record: CustomVoiceRecord, scope: VoiceScope): boolean {
  return record.region === scope.region && record.accountFingerprint === scope.accountFingerprint;
}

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
    region: z.enum(["domestic", "overseas"]).optional(),
    accountFingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict();

export class CustomVoiceStore {
  readonly filePath: string;
  #records: CustomVoiceRecord[] = [];
  #queue: Promise<void> = Promise.resolve();

  constructor(home: string) {
    this.filePath = path.join(home, "voices.json");
  }

  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.filePath, "utf8");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") await quarantineInvalidFile(this.filePath);
      this.#records = [];
      return;
    }
    try {
      const parsed = z.array(customVoiceSchema).max(1000).safeParse(JSON.parse(raw));
      if (!parsed.success) throw new Error("invalid custom voices");
      this.#records = parsed.data as CustomVoiceRecord[];
    } catch (error) {
      await quarantineInvalidFile(this.filePath);
      this.#records = [];
    }
  }

  list(): CustomVoiceRecord[] {
    return structuredClone(this.#records);
  }

  find(id: string): CustomVoiceRecord | undefined {
    const record = this.#records.find((item) => item.id === id);
    return record ? structuredClone(record) : undefined;
  }

  findByUpstream(upstreamId: string, scope: VoiceScope): CustomVoiceRecord | undefined {
    const record = this.#records.find((item) => item.upstreamId === upstreamId && recordMatchesScope(item, scope));
    return record ? structuredClone(record) : undefined;
  }

  get(id: string): CustomVoiceRecord {
    const record = this.#records.find((item) => item.id === id);
    if (!record) throw new StudioError("ARTIFACT_NOT_FOUND", "未找到自定义音色。");
    return structuredClone(record);
  }

  add(record: CustomVoiceRecord): Promise<CustomVoiceRecord> {
    return this.#enqueue(async () => {
      const parsed = customVoiceSchema.safeParse(record);
      if (!parsed.success) throw new StudioError("INVALID_INPUT", "自定义音色记录无效。");
      if (record.upstreamId) {
        const existing = this.#records.find(
          (item) =>
            item.upstreamId === record.upstreamId &&
            item.region === record.region &&
            item.accountFingerprint === record.accountFingerprint,
        );
        if (existing) return structuredClone(existing);
      }
      const previous = this.#records;
      this.#records = [record, ...this.#records].slice(0, 500);
      try {
        await atomicWriteJson(this.filePath, this.#records, 0o600);
      } catch (error) {
        this.#records = previous;
        throw error;
      }
      return structuredClone(record);
    });
  }

  update(id: string, patch: Partial<CustomVoiceRecord>): Promise<CustomVoiceRecord> {
    return this.#enqueue(async () => {
      const current = this.get(id);
      const merged = { ...current, ...patch, id: current.id };
      const parsed = customVoiceSchema.safeParse(merged);
      if (!parsed.success) throw new StudioError("INVALID_INPUT", "自定义音色更新无效。");
      const previous = this.#records;
      this.#records = this.#records.map((record) => (record.id === id ? merged : record));
      try {
        await atomicWriteJson(this.filePath, this.#records, 0o600);
      } catch (error) {
        this.#records = previous;
        throw error;
      }
      return structuredClone(merged);
    });
  }

  remove(id: string, options: { draftOnly?: boolean } = {}): Promise<void> {
    return this.#enqueue(async () => {
      const current = this.get(id);
      if (options.draftOnly && current.usableForTts) {
        throw new StudioError("INVALID_INPUT", "只能删除尚未创建为正式音色的试听草稿。");
      }
      const previous = this.#records;
      this.#records = this.#records.filter((record) => record.id !== id);
      try {
        await atomicWriteJson(this.filePath, this.#records, 0o600);
      } catch (error) {
        this.#records = previous;
        throw error;
      }
    });
  }

  #enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#queue.then(task);
    this.#queue = run.then(() => undefined, () => undefined);
    return run;
  }
}

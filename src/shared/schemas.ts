import { z } from "zod";
import {
  ASR_MODELS,
  RESPONSE_FORMATS,
  SAMPLE_RATES,
  TEXT_NORMALIZATIONS,
} from "./types.js";

const characterCount = (value: string): number => Array.from(value).length;
const boundedText = (max: number, allowEmpty = false) =>
  z.string().superRefine((value, ctx) => {
    const count = characterCount(value);
    if (!allowEmpty && value.trim().length === 0) {
      ctx.addIssue({ code: "custom", message: "不能为空" });
    }
    if (count > max) {
      ctx.addIssue({
        code: "custom",
        message: `最多 ${max} 个字符，当前 ${count} 个`,
      });
    }
  });

const sampleRateSchema = z.union([
  z.literal(8000),
  z.literal(16000),
  z.literal(22050),
  z.literal(24000),
  z.literal(48000),
]);

export const ttsInputSchema = z
  .object({
    text: boundedText(1000),
    voice: z.string().trim().min(1).max(200).optional(),
    instruction: boundedText(500, true).optional(),
    response_format: z.enum(RESPONSE_FORMATS).optional(),
    speed: z.number().min(0.5).max(2).default(1),
    volume: z.number().min(0.1).max(2).default(1),
    sample_rate: z
      .union([z.literal(8000), z.literal(16000), z.literal(22050), z.literal(24000), z.literal(48000)])
      .optional(),
    text_normalization: z.enum(TEXT_NORMALIZATIONS).default("standard"),
    pronunciation_map: z
      .record(z.string(), z.array(z.string().min(1)))
      .optional(),
    markdown_filter: z.boolean().optional(),
    return_url: z.boolean().default(false),
    timestamp: z.boolean().default(false),
    stream_format: z.enum(["audio", "sse"]).default("audio"),
    stream_transport: z.enum(["sse", "websocket"]).default("sse"),
    candidate_count: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(1),
    output_path: z.string().min(1).max(4096).optional(),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.timestamp && !value.return_url && value.stream_format !== "sse") {
      ctx.addIssue({
        code: "custom",
        path: ["timestamp"],
        message: "timestamp=true 时必须同时开启 return_url=true 或 stream_format=sse",
      });
    }
    if (value.stream_format !== "sse" && value.stream_transport !== "sse") {
      ctx.addIssue({
        code: "custom",
        path: ["stream_transport"],
        message: "stream_transport 仅在 stream_format=sse 时使用",
      });
    }
  });

export type TtsInputDto = z.infer<typeof ttsInputSchema>;

export const genInputSchema = z
  .object({
    instruction: boundedText(500, true).optional(),
    roles: z
      .array(
        z
          .object({
            name: z.string().trim().min(1).max(20),
            description: boundedText(480),
          })
          .strict(),
      )
      .max(5)
      .default([]),
    scripts: z
      .array(
        z
          .object({
            speaker: z.string().trim().min(1).max(20).optional(),
            text: boundedText(1000),
          })
          .strict(),
      )
      .max(100)
      .default([]),
    response_format: z.enum(RESPONSE_FORMATS).default("mp3"),
    speed: z.number().min(0.5).max(2).default(1),
    volume: z.number().min(0.1).max(2).default(1),
    sample_rate: sampleRateSchema.default(24000),
    pronunciation_map: z.record(z.string(), z.array(z.string().min(1))).optional(),
    text_normalization: z.enum(TEXT_NORMALIZATIONS).default("standard"),
    stream_format: z.enum(["audio", "sse"]).default("audio"),
    return_url: z.boolean().default(false),
    output_path: z.string().min(1).max(4096).optional(),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.instruction?.trim() && value.scripts.length === 0) {
      ctx.addIssue({ code: "custom", message: "instruction 与 scripts 至少填写一个" });
    }
    const roleCharacters = value.roles.reduce(
      (total, role) => total + characterCount(role.name) + characterCount(role.description),
      0,
    );
    if (roleCharacters > 500) {
      ctx.addIssue({ code: "custom", path: ["roles"], message: "roles 的 name 与 description 合计最多 500 字符" });
    }
    const scriptCharacters = value.scripts.reduce(
      (total, script) => total + characterCount(script.text),
      0,
    );
    if (scriptCharacters > 1000) {
      ctx.addIssue({ code: "custom", path: ["scripts"], message: "scripts 文本合计最多 1000 字符" });
    }
    const roleNames = new Set(value.roles.map((role) => role.name));
    for (const [index, script] of value.scripts.entries()) {
      if (script.speaker && !roleNames.has(script.speaker)) {
        ctx.addIssue({
          code: "custom",
          path: ["scripts", index, "speaker"],
          message: `speaker 必须匹配 roles.name：${script.speaker}`,
        });
      }
    }
  });

export type GenInputDto = z.infer<typeof genInputSchema>;

export const musicSubmitSchema = z
  .object({
    task: z.literal("text_to_music").default("text_to_music"),
    caption: boundedText(500),
    lyrics: boundedText(5000, true).optional(),
    title: z.string().trim().max(100).optional(),
    instrumental: z.boolean().default(false),
    response_format: z.enum(RESPONSE_FORMATS).default("wav"),
    sample_rate: z.union([z.literal(0), sampleRateSchema]).default(48000),
    bit_rate: z.number().int().min(32).max(320).optional(),
    lyrics_rewrite: z.boolean().default(false),
    disable_caption_rewrite: z.boolean().default(false),
    max_tokens: z.number().int().min(1).max(32000).default(16000),
    temperature: z.number().gt(0).max(2).default(0.85),
    top_k: z.number().int().min(1).max(1000).default(80),
    top_p: z.number().min(0).max(1).default(0.92),
    repetition_penalty: z.number().min(0.5).max(2).default(1.08),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.instrumental && value.lyrics?.trim()) {
      ctx.addIssue({ code: "custom", path: ["lyrics"], message: "纯音乐模式不能填写 lyrics" });
    }
    if (value.disable_caption_rewrite && value.lyrics_rewrite) {
      ctx.addIssue({
        code: "custom",
        message: "disable_caption_rewrite=true 不能与 lyrics_rewrite=true 同时使用",
      });
    }
  });

export type MusicSubmitDto = z.infer<typeof musicSubmitSchema>;

export const musicQuerySchema = z
  .object({
    job_id: z.string().min(1).max(200),
  })
  .strict();

const asrOptions = {
  model: z.enum(ASR_MODELS).default("stepaudio-3-asr-max"),
  language: z.string().trim().min(1).max(20).default("zh"),
  hotwords: z.array(z.string().trim().min(1).max(100)).max(100).default([]),
  enable_itn: z.boolean().default(true),
  enable_timestamp: z.boolean().default(false),
  disable_vad: z.boolean().default(false),
  format_type: z.enum(["ogg", "mp3", "wav", "pcm", "m4a"]).optional(),
  pcm_rate: sampleRateSchema.default(16000),
  pcm_bits: z.union([z.literal(8), z.literal(16), z.literal(24), z.literal(32)]).default(16),
  pcm_channel: z.union([z.literal(1), z.literal(2)]).default(1),
  confirm_paid_api: z.boolean().default(false),
};

export const asrFileSchema = z
  .object({
    file_path: z.string().min(1).max(4096),
    ...asrOptions,
  })
  .strict();

export const asrWebSchema = z
  .object({
    audio_base64: z.string().min(1).max(140_000_000),
    filename: z.string().min(1).max(255),
    ...asrOptions,
  })
  .strict();

export type AsrFileDto = z.infer<typeof asrFileSchema>;
export type AsrWebDto = z.infer<typeof asrWebSchema>;

const cloneLanguageSchema = z
  .enum(["zh", "en"], { message: "克隆音色仅支持 zh、en 语言。" })
  .default("zh");

const voiceCloneFields = {
  text: boundedText(1000, true).optional(),
  sample_text: boundedText(500),
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(1000),
  language: cloneLanguageSchema,
  confirm_paid_api: z.boolean().default(false),
};

export const voiceCloneFileSchema = z
  .object({
    file_path: z.string().min(1).max(4096),
    ...voiceCloneFields,
  })
  .strict();

export const voiceCloneWebSchema = z
  .object({
    audio_base64: z.string().min(1).max(180_000_000),
    filename: z.string().min(1).max(255),
    ...voiceCloneFields,
  })
  .strict();

export const voiceCloneCreateSchema = z
  .object({
    file_id: z.string().min(1).max(500),
    text: boundedText(1000, true).optional(),
    name: z.string().trim().min(1).max(100),
    description: z.string().trim().max(1000),
    language: cloneLanguageSchema,
    preview_voice_id: z.string().min(1).max(200).optional(),
    confirm_create: z.literal(true),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict();

export const voiceDesignSchema = z
  .object({
    name: z.string().trim().min(1).max(20),
    description: boundedText(480),
    sample_text: boundedText(500),
    language: z.string().trim().min(1).max(20).default("zh"),
    official_voice_id: z.string().trim().min(1).max(200).optional(),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict();

export const voiceTestSchema = z
  .object({
    voice_id: z.string().min(1).max(200),
    sample_text: boundedText(1000),
    confirm_paid_api: z.boolean().default(false),
  })
  .strict();

export const voicesQuerySchema = z
  .object({
    query: z.string().trim().max(100).optional(),
  })
  .strict();

export const settingsInputSchema = z
  .object({
    auth_mode: z.enum(["host_login", "independent_api"]).optional(),
    route: z.enum(["step_plan", "pay_as_you_go"]).optional(),
    region: z.enum(["auto", "domestic", "overseas"]).optional(),
    base_url: z.string().min(1).nullable().optional(),
    output_dir: z.string().min(1).optional(),
    defaults: z
      .object({
        voice: z.string().trim().min(1).max(200).optional(),
        response_format: z.enum(RESPONSE_FORMATS).optional(),
        sample_rate: z
          .union([
            z.literal(8000),
            z.literal(16000),
            z.literal(22050),
            z.literal(24000),
            z.literal(48000),
          ])
          .optional(),
      })
      .strict()
      .optional(),
    api_key: z.string().min(1).max(4096).optional(),
    clear_api_key: z.boolean().optional(),
  })
  .strict();

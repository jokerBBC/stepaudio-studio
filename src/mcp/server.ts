import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { asStudioError, studioErrorPayload, StudioError } from "../core/errors.js";
import type { Studio } from "../core/studio.js";
import {
  asrFileSchema,
  genInputSchema,
  musicQuerySchema,
  musicSubmitSchema,
  voiceCloneCreateSchema,
  voiceCloneFileSchema,
  voiceDesignSchema,
  voiceTestSchema,
  ttsInputSchema,
  voicesQuerySchema,
} from "../shared/schemas.js";
import { GEN_MODEL, TTS_MODEL } from "../shared/types.js";
import { WorkbenchManager } from "./workbench.js";

export interface StudioMcpServer {
  mcp: McpServer;
  workbench: WorkbenchManager;
  close: () => Promise<void>;
}

function jsonResult(value: Record<string, unknown>) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value) }],
    structuredContent: value,
  };
}

function errorResult(error: unknown) {
  const normalized = asStudioError(error);
  const payload = studioErrorPayload(normalized);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: JSON.stringify({ error: payload }),
      },
    ],
    structuredContent: { error: payload },
  };
}

export async function createStudioMcpServer(studio: Studio): Promise<StudioMcpServer> {
  const mcp = new McpServer(
    { name: "stepaudio-studio", version: "0.4.1" },
    { maxToolInputElements: 10_000 },
  );
  const workbench = new WorkbenchManager(studio);

  mcp.registerTool(
    "tts_synthesize",
    {
      title: "StepAudio 3 语音合成",
      description:
        "使用 StepAudio 3 TTS 生成语音并原子保存为本地文件。支持 SSE/WebSocket 上游流式合成；默认复用 Step Code 登录态并走 Step Plan，不会返回 Base64。",
      inputSchema: ttsInputSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const results = await studio.synthesize(args, extra.signal);
        return jsonResult({
          model: TTS_MODEL,
          route: studio.authSnapshot().route,
          artifacts: results.map((result) => result.artifact),
          warnings: [...new Set(results.flatMap((result) => result.warnings))],
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "gen_generate_audio",
    {
      title: "StepAudio 3 场景音频生成",
      description:
        "使用角色、台词、音效与 BGM 描述生成综合场景音频，并原子保存为本地文件。不支持 voice、voice_label 或 timestamp。",
      inputSchema: genInputSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const result = await studio.generateGen(args, extra.signal);
        return jsonResult({
          model: GEN_MODEL,
          route: studio.authSnapshot().route,
          artifact: result.artifact,
          warnings: result.warnings,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "music_submit",
    {
      title: "提交 StepAudio 3 音乐任务",
      description:
        "提交 text_to_music 歌曲或纯音乐任务，保存 upstream task_id 并立即返回。结果不明时不要重复提交。",
      inputSchema: musicSubmitSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const result = await studio.submitMusic(args, extra.signal);
        return jsonResult({
          job_id: result.job.id,
          ...(result.job.taskId ? { task_id: result.job.taskId } : {}),
          status: result.job.status,
          poll_after_seconds: result.job.status === "UNKNOWN" ? 0 : 5,
          reused: result.reused,
          ...(result.warning ? { warnings: [result.warning] } : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "music_query",
    {
      title: "查询 StepAudio 3 音乐任务",
      description: "按本地 job_id 查询原任务；成功后取回音频并保存，至少间隔 5 秒再查询。",
      inputSchema: musicQuerySchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const result = await studio.queryMusic(args, extra.signal);
        const artifact = result.job.artifactId
          ? await studio.getArtifact(result.job.artifactId).catch(() => undefined)
          : undefined;
        const warnings = result.job.artifactId && !artifact ? ["任务状态为成功，但本地音频资产缺失。"] : [];
        return jsonResult({
          job_id: result.job.id,
          ...(result.job.taskId ? { task_id: result.job.taskId } : {}),
          status: result.job.status,
          poll_after_seconds: result.pollAfterSeconds,
          ...(result.job.artifactId ? { artifact_id: result.job.artifactId } : {}),
          ...(artifact ? { artifact } : {}),
          ...(result.job.failureStage ? { stage: result.job.failureStage } : {}),
          ...(warnings.length ? { warnings } : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "asr_transcribe",
    {
      title: "StepAudio 3 语音识别",
      description:
        "读取本地音频文件并通过 ASR SSE 转写。支持 ogg、mp3、wav、pcm、m4a；单文件小于 100 MB。",
      inputSchema: asrFileSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const transcript = await studio.transcribeFile(args, extra.signal);
        return jsonResult({
          transcript_id: transcript.id,
          text: transcript.text,
          segments: transcript.segments,
          model: transcript.model,
          language: transcript.language,
          sourceName: transcript.sourceName,
          bytes: transcript.bytes,
          route: transcript.route,
          ...(transcript.usage ? { usage: transcript.usage } : {}),
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "voice_clone_preview",
    {
      title: "音色克隆试听",
      description: "上传本地 mp3/wav 参考音频并生成克隆试听，不创建正式音色资产。",
      inputSchema: voiceCloneFileSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const result = await studio.cloneVoicePreviewFile(args, extra.signal);
        const preview = await studio.customPreviews.get(result.voice.id);
        return jsonResult({
          voice_id: result.voice.id,
          file_id: result.fileId,
          name: result.voice.name,
          source: result.voice.source,
          usable_for_tts: result.voice.usableForTts,
          preview_path: preview.path,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "voice_clone_create",
    {
      title: "创建正式克隆音色",
      description: "在试听确认后创建正式克隆音色；必须显式确认可能收费。",
      inputSchema: voiceCloneCreateSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const voice = await studio.cloneVoiceCreate(args, extra.signal);
        return jsonResult({
          voice_id: voice.id,
          upstream_voice_id: voice.upstreamId,
          name: voice.name,
          source: voice.source,
          usable_for_tts: voice.usableForTts,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "voice_design_preview",
    {
      title: "音色设计试听",
      description: "用自然语言描述生成音色试听；未提供官方音色 ID 时仅保存试听，不创建可复用 TTS 音色。",
      inputSchema: voiceDesignSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const voice = await studio.designVoicePreview(args, extra.signal);
        const preview = await studio.customPreviews.get(voice.id);
        return jsonResult({
          voice_id: voice.id,
          upstream_voice_id: voice.upstreamId,
          name: voice.name,
          source: voice.source,
          usable_for_tts: voice.usableForTts,
          preview_path: preview.path,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "voice_test",
    {
      title: "测试自定义音色",
      description: "使用已创建的自定义音色生成新的试听文本，并更新音色库试听。",
      inputSchema: voiceTestSchema,
      annotations: { readOnlyHint: false, openWorldHint: true },
    },
    async (args, extra) => {
      try {
        const voice = await studio.testCustomVoice(args, extra.signal);
        const preview = await studio.customPreviews.get(voice.id);
        return jsonResult({
          voice_id: voice.id,
          upstream_voice_id: voice.upstreamId,
          name: voice.name,
          source: voice.source,
          preview_path: preview.path,
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "voices_list",
    {
      title: "列出音色",
      description: "按当前账号区域搜索官方音色与本地自定义音色，返回场景、情绪、区域名称、官方 ID 与试听信息。",
      inputSchema: voicesQuerySchema,
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async (args) => {
      try {
        const voices = studio.listVoices(args);
        return jsonResult({
          voices,
          count: voices.length,
          source: voices.some((voice) => voice.source !== "builtin") ? "mixed" : "builtin",
          note: "官方音色按当前解析区域过滤；同一 ID 在不同区域可能使用不同展示名称。调用 TTS 请使用 id 或 upstreamId，不要使用展示名称。",
        });
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "workbench_open",
    {
      title: "打开本地工作台",
      description: "按需启动仅监听 127.0.0.1 的 WebUI，并返回带一次性票据的 URL。",
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async () => {
      try {
        return jsonResult(await workbench.open());
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "workbench_status",
    {
      title: "工作台状态",
      description: "查看本地工作台是否运行，以及当前认证来源、渠道和 Base URL；不返回密钥。",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      try {
        return jsonResult(workbench.status() as unknown as Record<string, unknown>);
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.registerTool(
    "workbench_stop",
    {
      title: "停止工作台",
      description: "停止本地 WebUI 并使已有会话票据失效。",
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    async () => {
      try {
        return jsonResult(await workbench.stop());
      } catch (error) {
        return errorResult(error);
      }
    },
  );

  mcp.server.onclose = () => {
    void workbench.stop().catch(() => undefined);
  };

  return {
    mcp,
    workbench,
    close: async () => {
      await workbench.stop();
      await mcp.close();
    },
  };
}

export { StudioError };

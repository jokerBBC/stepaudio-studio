import { createServer, type Server } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { accountFingerprint, CustomVoiceStore } from "../src/core/custom-voices.js";
import { Studio } from "../src/core/studio.js";
import { listenOnAllowedPort } from "./helpers/http-server.js";

const previewAudio = Buffer.from("RIFFmock-voice-preview");
const generatedAudio = Buffer.from("ID3mock-design-preview");

describe("Voice design and clone", () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let requests: { url: string | undefined; authorization: string | undefined; body: Buffer }[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-voice-test-"));
    requests = [];
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      requests.push({ url: request.url, authorization: request.headers.authorization, body });
      if (request.url === "/v1/files") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ id: "file-voice-123", object: "file" }));
        return;
      }
      if (request.url === "/step_plan/v1/audio/voices/preview") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ sample_audio: previewAudio.toString("base64"), request_id: "preview-1" }));
        return;
      }
      if (request.url === "/step_plan/v1/audio/voices") {
        response.writeHead(200, { "content-type": "application/json" });
        response.end(JSON.stringify({ id: "voice-upstream-123", object: "audio.voice" }));
        return;
      }
      if (request.url === "/step_plan/v1/audio/generate" || request.url === "/step_plan/v1/audio/speech") {
        response.writeHead(200, { "content-type": "audio/mpeg" });
        response.end(body.toString("utf8").includes("第二轮") ? Buffer.from("ID3second-design-audio") : generatedAudio);
        return;
      }
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: { type: "invalid_request_error" } }));
    });
    baseUrl = `http://127.0.0.1:${await listenOnAllowedPort(server)}/step_plan/v1`;
  });

  afterEach(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await rm(root, { recursive: true, force: true });
  });

  async function createStudio() {
    const studio = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "voice-host-secret" } });
    await studio.initialize();
    await studio.updateSettings({ base_url: baseUrl, output_dir: path.join(root, "artifacts") });
    return studio;
  }

  it("uploads and previews a clone without creating a formal voice or history item", async () => {
    const reference = Buffer.from("mock-reference-audio");
    const referencePath = path.join(root, "reference.mp3");
    await writeFile(referencePath, reference);
    const studio = await createStudio();
    const result = await studio.cloneVoicePreviewFile({
      file_path: referencePath,
      text: "参考音频文本",
      sample_text: "你好，这是克隆试听。",
      name: "我的克隆音色",
      description: "温暖自然",
    });
    expect(result.fileId).toBe("file-voice-123");
    expect(result.voice).toMatchObject({ source: "cloned", usableForTts: false, name: "我的克隆音色" });
    expect(requests.map((request) => request.url)).toEqual([
      "/v1/files",
      "/step_plan/v1/audio/voices/preview",
    ]);
    expect(requests[0]?.body.toString("utf8")).toContain("storage");
    expect(requests[1]?.authorization).toBe("Bearer voice-host-secret");
    const preview = await studio.customPreviews.get(result.voice.id);
    expect(await readFile(preview.path)).toEqual(previewAudio);
    expect(await studio.listArtifacts()).toHaveLength(0);
    expect(studio.listVoices({ query: "我的克隆音色" })[0]).toMatchObject({
      source: "cloned",
      usableForTts: false,
      previewAvailable: true,
    });
  });

  it("requires explicit confirmation before creating a formal cloned voice", async () => {
    const studio = await createStudio();
    await expect(
      studio.cloneVoiceCreate({
        file_id: "file-voice-123",
        name: "正式克隆",
        description: "温暖",
        confirm_create: false,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(requests).toHaveLength(0);

    const voice = await studio.cloneVoiceCreate({
      file_id: "file-voice-123",
      name: "正式克隆",
      description: "温暖",
      confirm_create: true,
    });
    expect(voice).toMatchObject({ source: "cloned", usableForTts: true, upstreamId: "voice-upstream-123" });
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/voices");
  });

  it("keeps custom voices isolated by account and region", async () => {
    const studio = await createStudio();
    const voice = await studio.designVoicePreview({
      name: "国内设计音色",
      description: "温暖女声",
      sample_text: "你好。",
    });
    expect(voice).toMatchObject({ region: "domestic" });
    expect(studio.listVoices({ query: "国内设计音色" }).some((item) => item.id === voice.id)).toBe(true);

    const otherRegion = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "voice-host-secret", STEPFUN_REGION: "overseas" },
    });
    await otherRegion.initialize();
    expect(otherRegion.listVoices({ query: "国内设计音色" }).some((item) => item.id === voice.id)).toBe(false);

    const otherAccount = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "other-host-secret" },
    });
    await otherAccount.initialize();
    expect(otherAccount.listVoices({ query: "国内设计音色" }).some((item) => item.id === voice.id)).toBe(false);
    await expect(otherAccount.voicePreview(voice.id)).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    await expect(otherAccount.deleteCustomVoice(voice.id)).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    const requestCount = requests.length;
    await expect(otherAccount.testCustomVoice({ voice_id: voice.id, sample_text: "你好。" }))
      .rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    await expect(otherAccount.cloneVoiceCreate({
      file_id: "file-voice-123",
      name: "跨账号克隆",
      description: "测试",
      preview_voice_id: voice.id,
      confirm_create: true,
    })).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    expect(requests).toHaveLength(requestCount);
  });

  it("rejects missing or non-clone previews before contacting upstream", async () => {
    const studio = await createStudio();
    await expect(studio.cloneVoiceCreate({
      file_id: "file-voice-123",
      name: "正式克隆",
      description: "温暖",
      preview_voice_id: "voice-missing",
      confirm_create: true,
    })).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    expect(requests).toHaveLength(0);

    const designed = await studio.designVoicePreview({
      name: "设计音色",
      description: "温暖女声",
      sample_text: "你好。",
    });
    const requestCount = requests.length;
    await expect(studio.cloneVoiceCreate({
      file_id: "file-voice-123",
      name: "正式克隆",
      description: "温暖",
      preview_voice_id: designed.id,
      confirm_create: true,
    })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(requests).toHaveLength(requestCount);
  });

  it("binds a formal clone to its preview and rejects duplicate creation", async () => {
    const referencePath = path.join(root, "reference.mp3");
    await writeFile(referencePath, Buffer.from("mock-reference-audio"));
    const studio = await createStudio();
    const preview = await studio.cloneVoicePreviewFile({
      file_path: referencePath,
      sample_text: "你好，这是克隆试听。",
      name: "我的克隆音色",
      description: "温暖自然",
    });

    const created = await studio.cloneVoiceCreate({
      file_id: preview.fileId,
      name: "正式克隆",
      description: "温暖",
      preview_voice_id: preview.voice.id,
      confirm_create: true,
    });
    expect(created).toMatchObject({
      id: preview.voice.id,
      source: "cloned",
      usableForTts: true,
      upstreamId: "voice-upstream-123",
    });
    const requestCount = requests.length;
    await expect(studio.cloneVoiceCreate({
      file_id: preview.fileId,
      name: "重复创建",
      description: "温暖",
      preview_voice_id: preview.voice.id,
      confirm_create: true,
    })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(requests).toHaveLength(requestCount);
  });

  it("creates a design preview through Gen and marks it as preview-only", async () => {
    const studio = await createStudio();
    const name = "三十岁左右的女声，温暖低沉，语速偏慢，像";
    const voice = await studio.designVoicePreview({
      name,
      description: "三十岁，声音微哑，成熟温暖",
      sample_text: "欢迎收听深夜电台。",
    });
    expect(voice).toMatchObject({ name, source: "designed", usableForTts: false });
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/generate");
    const payload = JSON.parse(requests[0]?.body.toString("utf8") ?? "{}");
    expect(payload).toMatchObject({
      model: "stepaudio-3-gen",
      task: "text_to_audio",
      roles: [{ name: "音色", description: "三十岁，声音微哑，成熟温暖" }],
      scripts: [{ speaker: "音色", text: "欢迎收听深夜电台。" }],
    });
    const preview = await studio.customPreviews.get(voice.id);
    expect(await readFile(preview.path)).toEqual(generatedAudio);
  });

  it("can bind a design preview to an official voice ID for TTS use", async () => {
    const studio = await createStudio();
    const voice = await studio.designVoicePreview({
      name: "官方音色设计",
      description: "温暖女声",
      sample_text: "你好。",
      official_voice_id: "official-voice-123",
    });
    expect(voice).toMatchObject({ source: "designed", usableForTts: true, upstreamId: "official-voice-123" });
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/speech");
    const payload = JSON.parse(requests[0]?.body.toString("utf8") ?? "{}");
    expect(payload).toMatchObject({ model: "stepaudio-3-tts", voice: "official-voice-123", input: "你好。" });
  });

  it("regenerates a custom voice preview with new test text", async () => {
    const studio = await createStudio();
    const voice = await studio.designVoicePreview({
      name: "官方音色设计",
      description: "温暖女声",
      sample_text: "你好。",
      official_voice_id: "official-voice-123",
    });
    const updated = await studio.testCustomVoice({
      voice_id: voice.id,
      sample_text: "这是一段新的测试文本。",
    });
    expect(updated.id).toBe(voice.id);
    expect(requests[1]?.url).toBe("/step_plan/v1/audio/speech");
    const payload = JSON.parse(requests[1]?.body.toString("utf8") ?? "{}");
    expect(payload).toMatchObject({
      model: "stepaudio-3-tts",
      voice: "official-voice-123",
      input: "这是一段新的测试文本。",
    });
  });

  it("rejects unsupported clone media before uploading", async () => {
    const referencePath = path.join(root, "reference.txt");
    await writeFile(referencePath, Buffer.from("not audio"));
    const studio = await createStudio();
    await expect(
      studio.cloneVoicePreviewFile({
        file_path: referencePath,
        sample_text: "试听",
        name: "测试",
        description: "测试",
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_MEDIA_TYPE" });
    expect(requests).toHaveLength(0);
  });

  it("rejects clone languages outside zh and en before contacting upstream", async () => {
    const studio = await createStudio();
    await expect(
      studio.cloneVoicePreviewFile({
        file_path: path.join(root, "reference.mp3"),
        sample_text: "试听",
        name: "日语克隆",
        description: "测试",
        language: "ja",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await expect(
      studio.cloneVoiceCreate({
        file_id: "file-voice-123",
        name: "韩语克隆",
        description: "测试",
        language: "ko",
        confirm_create: true,
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(requests).toHaveLength(0);
  });

  it("does not contact upstream when a voice request is already cancelled", async () => {
    const studio = await createStudio();
    const controller = new AbortController();
    controller.abort();

    await expect(studio.designVoicePreview({
      name: "取消设计",
      description: "温暖女声",
      sample_text: "你好。",
    }, controller.signal)).rejects.toMatchObject({ code: "CANCELLED" });
    expect(requests).toHaveLength(0);
  });

  it("persists custom voice deletion before removing its preview", async () => {
    const studio = await createStudio();
    const voice = await studio.designVoicePreview({
      name: "待删除音色",
      description: "温暖女声",
      sample_text: "你好。",
    });

    await studio.deleteCustomVoice(voice.id);
    await expect(studio.customPreviews.get(voice.id)).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    const restarted = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "voice-host-secret" } });
    await restarted.initialize();
    expect(restarted.customVoices.list()).toHaveLength(0);
  });

  it("stores custom voice previews in a separate directory and migrates legacy entries", async () => {
    const studio = await createStudio();
    const voice = await studio.designVoicePreview({
      name: "目录测试",
      description: "温暖女声",
      sample_text: "你好。",
    });
    expect(studio.previews.has(voice.id)).toBe(false);
    expect(studio.customPreviews.has(voice.id)).toBe(true);
    expect(path.basename(path.dirname((await studio.customPreviews.get(voice.id)).path))).toBe("voice-previews");

    const home = path.join(root, "legacy-home");
    const legacy = new Studio({ home, env: { STEPFUN_API_KEY: "voice-host-secret" } });
    await legacy.initialize();
    const legacyId = "voice-11111111-2222-3333-4444-555555555555";
    await legacy.previews.save(legacyId, "wav", Buffer.from("legacy-preview"));

    const migrated = new Studio({ home, env: { STEPFUN_API_KEY: "voice-host-secret" } });
    await migrated.initialize();
    expect(migrated.previews.has(legacyId)).toBe(false);
    expect(migrated.customPreviews.has(legacyId)).toBe(true);
    expect(await readFile((await migrated.customPreviews.get(legacyId)).path)).toEqual(Buffer.from("legacy-preview"));
  });

  it("does not serve custom-style previews without a matching scoped record", async () => {
    const studio = await createStudio();
    const orphanId = "voice-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
    await studio.customPreviews.save(orphanId, "wav", Buffer.from("orphan-preview"));
    await expect(studio.voicePreview(orphanId)).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    await expect(studio.voicePreview("unknown-voice-id")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
  });

  it("reuses the scoped design record and refreshes its preview instead of leaving an orphan", async () => {
    const studio = await createStudio();
    const first = await studio.designVoicePreview({
      name: "第一次设计",
      description: "温暖女声",
      sample_text: "你好。",
      official_voice_id: "official-voice-123",
    });
    const second = await studio.designVoicePreview({
      name: "第二次设计",
      description: "第二轮描述",
      sample_text: "再见。",
      official_voice_id: "official-voice-123",
    });
    expect(second.id).toBe(first.id);
    expect(second).toMatchObject({
      name: "第二次设计",
      description: "第二轮描述",
      sampleText: "再见。",
      usableForTts: true,
      upstreamId: "official-voice-123",
    });
    expect(studio.customVoices.list()).toHaveLength(1);
    expect(studio.customPreviews.keys()).toEqual([first.id]);
    expect(await readFile((await studio.customPreviews.get(first.id)).path)).toEqual(Buffer.from("ID3second-design-audio"));

    const otherAccount = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "other-host-secret" } });
    await otherAccount.initialize();
    const otherAccountVoice = await otherAccount.designVoicePreview({
      name: "其他账号设计",
      description: "温暖女声",
      sample_text: "你好。",
      official_voice_id: "official-voice-123",
    });
    expect(otherAccountVoice.id).not.toBe(first.id);
    expect(otherAccount.customPreviews.has(otherAccountVoice.id)).toBe(true);

    const otherRegion = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "voice-host-secret", STEPFUN_REGION: "overseas" },
    });
    await otherRegion.initialize();
    const otherRegionVoice = await otherRegion.designVoicePreview({
      name: "其他区域设计",
      description: "温暖女声",
      sample_text: "你好。",
      official_voice_id: "official-voice-123",
    });
    expect(otherRegionVoice.id).not.toBe(first.id);
    expect(otherRegionVoice.id).not.toBe(otherAccountVoice.id);
  });

  it("keeps a single record and preview when the same design runs concurrently", async () => {
    const studio = await createStudio();
    const [first, second] = await Promise.all([
      studio.designVoicePreview({
        name: "并发设计一",
        description: "温暖女声",
        sample_text: "你好。",
        official_voice_id: "official-voice-concurrent",
      }),
      studio.designVoicePreview({
        name: "并发设计二",
        description: "温暖女声",
        sample_text: "你好。",
        official_voice_id: "official-voice-concurrent",
      }),
    ]);
    expect(first.id).toBe(second.id);
    expect(studio.customVoices.list()).toHaveLength(1);
    expect(studio.customPreviews.keys()).toEqual([first.id]);
  });

  it("rolls back the in-memory record when persisting a clone promotion fails", async () => {
    const studio = await createStudio();
    const referencePath = path.join(root, "reference-persist.mp3");
    await writeFile(referencePath, Buffer.from("mock-reference-audio"));
    const result = await studio.cloneVoicePreviewFile({
      file_path: referencePath,
      sample_text: "试听",
      name: "持久化失败",
      description: "测试",
    });
    const voice = result.voice;
    const voicesPath = path.join(root, "home", "voices.json");
    await rm(voicesPath, { force: true });
    await mkdir(voicesPath, { recursive: true });
    await expect(studio.cloneVoiceCreate({
      file_id: "file-voice-123",
      name: "正式音色",
      description: "测试",
      preview_voice_id: voice.id,
      confirm_create: true,
    })).rejects.toMatchObject({ code: "INTERNAL" });
    expect(studio.customVoices.get(voice.id)).toMatchObject({ usableForTts: false });
    expect(studio.customVoices.get(voice.id).upstreamId).toBeUndefined();
  });

  it("keeps the persisted custom voice list in sync under concurrent writes", async () => {
    const studio = await createStudio();
    const [first, second] = await Promise.all([
      studio.designVoicePreview({ name: "并发甲", description: "温暖女声", sample_text: "你好。" }),
      studio.designVoicePreview({ name: "并发乙", description: "温暖女声", sample_text: "你好。" }),
    ]);
    const third = await studio.designVoicePreview({ name: "并发丙", description: "温暖女声", sample_text: "你好。" });
    await Promise.all([studio.deleteCustomVoice(first.id), studio.deleteCustomVoice(second.id)]);
    const persisted = JSON.parse(await readFile(path.join(root, "home", "voices.json"), "utf8")) as { id: string }[];
    expect(persisted.map((item) => item.id)).toEqual([third.id]);
    expect(studio.customVoices.list().map((item) => item.id)).toEqual([third.id]);
  });

  it("serializes store mutations and restores the full record list when a write fails", async () => {
    const home = path.join(root, "store-transaction");
    await mkdir(home, { recursive: true });
    const store = new CustomVoiceStore(home);
    const base = {
      description: "测试",
      sampleText: "你好。",
      source: "designed" as const,
      usableForTts: false,
      language: "zh",
      createdAt: "2027-01-02T00:00:00.000Z",
      region: "domestic" as const,
      accountFingerprint: accountFingerprint("voice-host-secret"),
    };
    const seeded = Array.from({ length: 500 }, (_, index) => ({
      ...base,
      id: `voice-seed-${String(index).padStart(3, "0")}`,
      name: `种子${index}`,
    }));
    await writeFile(store.filePath, JSON.stringify(seeded));
    await store.load();
    await rm(store.filePath, { force: true });
    await mkdir(store.filePath, { recursive: true });
    const results = await Promise.allSettled([
      store.add({ ...base, id: "voice-fail-a", name: "失败甲" }),
      store.add({ ...base, id: "voice-fail-b", name: "失败乙" }),
    ]);
    expect(results.every((result) => result.status === "rejected")).toBe(true);
    expect(store.list()).toHaveLength(500);
    expect(store.list()[499]?.id).toBe("voice-seed-499");
    expect(store.list().some((item) => item.id === "voice-fail-a" || item.id === "voice-fail-b")).toBe(false);

    await rm(store.filePath, { recursive: true, force: true });
    await store.add({ ...base, id: "voice-ok", name: "成功" });
    const persisted = JSON.parse(await readFile(store.filePath, "utf8")) as { id: string }[];
    expect(persisted).toHaveLength(500);
    expect(persisted[0]?.id).toBe("voice-ok");
    expect(persisted.some((item) => item.id === "voice-seed-499")).toBe(false);
    expect(persisted.some((item) => item.id === "voice-fail-a" || item.id === "voice-fail-b")).toBe(false);
  });

  it("rejects a draft-only delete queued behind a clone promotion", async () => {
    const home = path.join(root, "store-draft-race");
    await mkdir(home, { recursive: true });
    const store = new CustomVoiceStore(home);
    await store.load();
    await store.add({
      id: "voice-draft-race",
      name: "草稿",
      description: "测试",
      sampleText: "你好。",
      source: "cloned",
      usableForTts: false,
      language: "zh",
      createdAt: "2027-01-02T00:00:00.000Z",
      region: "domestic",
      accountFingerprint: accountFingerprint("voice-host-secret"),
    });
    const promotion = store.update("voice-draft-race", { usableForTts: true, upstreamId: "voice-tone-race" });
    const deletion = store.remove("voice-draft-race", { draftOnly: true });
    await expect(deletion).rejects.toMatchObject({ code: "INVALID_INPUT" });
    await promotion;
    expect(store.get("voice-draft-race")).toMatchObject({ usableForTts: true, upstreamId: "voice-tone-race" });
  });
});

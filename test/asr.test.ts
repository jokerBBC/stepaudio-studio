import { createServer, type Server } from "node:http";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "../src/core/studio.js";

interface MockResponse {
  status: number;
  contentType: string;
  body: string;
}

describe("ASR SSE transcription", () => {
  let root: string;
  let server: Server;
  let baseUrl: string;
  let requests: { url: string | undefined; body: any; accept: string | undefined; authorization: string | undefined }[];
  let responses: MockResponse[];

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-asr-test-"));
    requests = [];
    responses = [];
    server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString("utf8");
      requests.push({
        url: request.url,
        body: text ? JSON.parse(text) : undefined,
        accept: request.headers.accept,
        authorization: request.headers.authorization,
      });
      const next = responses.shift() ?? { status: 500, contentType: "application/json", body: "{}" };
      response.writeHead(next.status, { "content-type": next.contentType });
      response.end(next.body);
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
    const studio = new Studio({ home: path.join(root, "home"), env: { STEPFUN_API_KEY: "asr-host-secret" } });
    await studio.initialize();
    await studio.updateSettings({ base_url: baseUrl, output_dir: path.join(root, "artifacts") });
    return studio;
  }

  it("uses authoritative done text and stores timestamps and usage", async () => {
    const audio = Buffer.from("mock-mp3-audio");
    const audioPath = path.join(root, "sample.mp3");
    await writeFile(audioPath, audio);
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: [
        'data: {"type":"transcript.text.delta","delta":"增量"}',
        '',
        'data: {"type":"transcript.text.done","text":"你好，世界。","segments":[{"text":"你好","start_time":0,"end_time":1.2},{"text":"世界","start_time":1.2,"end_time":2.4}],"usage":{"duration":2400}}',
        "",
        "data: [DONE]",
        "",
      ].join("\n"),
    });
    const studio = await createStudio();
    const result = await studio.transcribeFile({
      file_path: audioPath,
      model: "stepaudio-3-asr-max",
      language: "zh",
      hotwords: ["世界"],
      enable_timestamp: true,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe("/step_plan/v1/audio/asr/sse");
    expect(requests[0]?.accept).toBe("text/event-stream");
    expect(requests[0]?.authorization).toBe("Bearer asr-host-secret");
    expect(requests[0]?.body.audio.data).toBe(audio.toString("base64"));
    expect(requests[0]?.body.audio.input.format).toEqual({ type: "mp3" });
    expect(requests[0]?.body.audio.input.transcription).toMatchObject({
      model: "stepaudio-3-asr-max",
      language: "zh",
      hotwords: ["世界"],
      enable_timestamp: true,
    });
    expect(result.text).toBe("你好，世界。");
    expect(result.segments).toHaveLength(2);
    expect(result.usage).toEqual({ duration: 2400 });
    expect(studio.listTranscripts()[0]?.id).toBe(result.id);
  });

  it("builds PCM format details and accepts browser Base64 upload", async () => {
    const audio = Buffer.from("pcm-bytes");
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"type":"transcript.text.done","text":"PCM 测试"}\n\ndata: [DONE]\n\n',
    });
    const studio = await createStudio();
    const result = await studio.transcribeWeb({
      audio_base64: audio.toString("base64"),
      filename: "recording.pcm",
      format_type: "pcm",
      pcm_rate: 16000,
      pcm_bits: 16,
      pcm_channel: 1,
    });
    expect(result.text).toBe("PCM 测试");
    expect(requests[0]?.body.audio.input.format).toEqual({
      type: "pcm",
      codec: "pcm_s16le",
      rate: 16000,
      bits: 16,
      channel: 1,
    });
  });

  it("does not save delta-only output when the final done event is missing", async () => {
    const audioPath = path.join(root, "incomplete.mp3");
    await writeFile(audioPath, Buffer.from("audio"));
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: [
        'data: {"type":"transcript.text.delta","delta":"仅增量"}',
        "",
        "data: [DONE]",
        "",
      ].join("\n"),
    });
    const studio = await createStudio();

    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "UPSTREAM_INVALID_RESPONSE",
      message: expect.stringContaining("未保存转写"),
    });
    expect(studio.listTranscripts()).toHaveLength(0);
  });

  it("does not save a done event that lacks final text", async () => {
    const audioPath = path.join(root, "missing-text.mp3");
    await writeFile(audioPath, Buffer.from("audio"));
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"type":"transcript.text.done","segments":[]}\n\ndata: [DONE]\n\n',
    });
    const studio = await createStudio();

    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "UPSTREAM_INVALID_RESPONSE",
      message: expect.stringContaining("未保存转写"),
    });
    expect(studio.listTranscripts()).toHaveLength(0);
  });

  it("reports local transcript persistence failures as internal errors", async () => {
    const audioPath = path.join(root, "persist-failure.mp3");
    await writeFile(audioPath, Buffer.from("audio"));
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"type":"transcript.text.done","text":"完整转写"}\n\ndata: [DONE]\n\n',
    });
    const studio = await createStudio();
    vi.spyOn(studio.transcripts, "add").mockRejectedValueOnce(new Error("disk-full-secret"));

    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "INTERNAL",
      message: "转写已完成但本地记录保存失败；请不要盲目重试。",
    });
    expect(studio.listTranscripts()).toHaveLength(0);
  });

  it("maps SSE error events to a safe failure", async () => {
    const audioPath = path.join(root, "sample.wav");
    await writeFile(audioPath, Buffer.from("wav-bytes"));
    responses.push({
      status: 200,
      contentType: "text/event-stream",
      body: 'data: {"type":"error","request_id":"req-asr-123","error":{"type":"invalid_request_error","message":"secret detail"}}\n\n',
    });
    const studio = await createStudio();
    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "UPSTREAM_BAD_REQUEST",
      message: "语音识别失败。",
      reason: "ASR stream error (invalid_request_error)",
      upstreamCode: "invalid_request_error",
      requestId: "req-asr-123",
    });
    expect(studio.listTranscripts()).toHaveLength(0);
  });

  it("rejects unsupported media before contacting upstream", async () => {
    const audioPath = path.join(root, "sample.txt");
    await writeFile(audioPath, Buffer.from("not audio"));
    const studio = await createStudio();
    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "UNSUPPORTED_MEDIA_TYPE",
    });
    expect(requests).toHaveLength(0);
  });

  it("does not contact upstream without login", async () => {
    const audioPath = path.join(root, "sample.mp3");
    await writeFile(audioPath, Buffer.from("audio"));
    const studio = new Studio({ home: path.join(root, "home-no-auth"), env: {} });
    await studio.initialize();
    await expect(studio.transcribeFile({ file_path: audioPath })).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    expect(requests).toHaveLength(0);
  });
});

import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Studio } from "../src/core/studio.js";
import { createWorkbenchApp, WorkbenchServer, type WorkbenchAppControls } from "../src/webui/server.js";

const host = "127.0.0.1:43123";
const origin = "http://127.0.0.1:43123";
const audioBytes = Buffer.from("ID3webui-range-test");

describe("WebUI security and API", () => {
  let root: string;
  let studio: Studio;
  let controls: WorkbenchAppControls;
  let cookie: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-webui-test-"));
    const staticDir = path.join(root, "web");
    await mkdir(staticDir, { recursive: true });
    await writeFile(path.join(staticDir, "index.html"), "<!doctype html><title>test</title>");
    const home = path.join(root, "home");
    const previewDir = path.join(home, "previews");
    await mkdir(previewDir, { recursive: true });
    await writeFile(path.join(previewDir, "nuanxinlizi.mp3"), audioBytes);
    await writeFile(
      path.join(previewDir, "manifest.json"),
      JSON.stringify({ nuanxinlizi: { file: "nuanxinlizi.mp3", mimeType: "audio/mpeg" } }),
    );
    const fetchImpl = vi.fn<typeof fetch>(async () =>
      new Response(audioBytes, {
        status: 200,
        headers: { "content-type": "audio/mpeg", "x-request-id": "webui-request" },
      }),
    );
    studio = new Studio({
      home,
      env: { STEPFUN_API_KEY: "webui-host-secret" },
      fetchImpl,
    });
    await studio.initialize();
    await studio.updateSettings({ output_dir: path.join(root, "artifacts") });
    controls = createWorkbenchApp({ studio, port: 43123, staticDir });
    cookie = "";
  });

  afterEach(async () => {
    await controls.app.close();
    await rm(root, { recursive: true, force: true });
  });

  async function exchangeTicket(): Promise<string> {
    const response = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host, origin },
      payload: { token: controls.issueTicket() },
    });
    expect(response.statusCode).toBe(200);
    const setCookie = response.headers["set-cookie"];
    const value = Array.isArray(setCookie) ? setCookie[0] : setCookie;
    expect(value).toContain("HttpOnly");
    expect(value).toContain("SameSite=Strict");
    return value!.split(";")[0]!;
  }

  it("rejects invalid Host and Origin before session exchange", async () => {
    const badHost = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host: "evil.example", origin },
      payload: { token: controls.issueTicket() },
    });
    expect(badHost.statusCode).toBe(403);

    const missingOrigin = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host },
      payload: { token: controls.issueTicket() },
    });
    expect(missingOrigin.statusCode).toBe(403);

    const badOrigin = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host, origin: "https://evil.example" },
      payload: { token: controls.issueTicket() },
    });
    expect(badOrigin.statusCode).toBe(403);
  });

  it("exchanges a one-time ticket for an HttpOnly session cookie", async () => {
    const token = controls.issueTicket();
    const first = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host, origin },
      payload: { token },
    });
    expect(first.statusCode).toBe(200);
    const second = await controls.app.inject({
      method: "POST",
      url: "/api/session",
      headers: { host, origin },
      payload: { token },
    });
    expect(second.statusCode).toBe(401);
  });

  it("requires a session for API routes and never returns the API key", async () => {
    const unauthorized = await controls.app.inject({ method: "GET", url: "/api/status", headers: { host } });
    expect(unauthorized.statusCode).toBe(401);

    cookie = await exchangeTicket();
    const response = await controls.app.inject({
      method: "GET",
      url: "/api/status",
      headers: { host, cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      auth: { configured: true, authMode: "host_login", route: "step_plan" },
    });
    expect(response.body).not.toContain("webui-host-secret");
  });

  it("treats malformed cookie encoding as unauthenticated without a 500", async () => {
    const malformed = await controls.app.inject({
      method: "GET",
      url: "/api/status",
      headers: { host, cookie: "stepaudio_session=%E0%A4%A" },
    });
    expect(malformed.statusCode).toBe(401);

    cookie = await exchangeTicket();
    const mixed = await controls.app.inject({
      method: "GET",
      url: "/api/status",
      headers: { host, cookie: `stepaudio_session=%E0%A4%A; ${cookie}` },
    });
    expect(mixed.statusCode).toBe(200);
  });

  it("serves imported voice previews with metadata and Range support", async () => {
    cookie = await exchangeTicket();
    const voices = await controls.app.inject({ method: "GET", url: "/api/voices", headers: { host, cookie } });
    expect(voices.json().voices.find((voice: { id: string }) => voice.id === "nuanxinlizi")).toMatchObject({
      previewAvailable: true,
    });
    const preview = await controls.app.inject({
      method: "GET",
      url: "/api/voices/nuanxinlizi/preview",
      headers: { host, cookie, range: "bytes=1-4" },
    });
    expect(preview.statusCode).toBe(206);
    expect(preview.headers["content-type"]).toBe("audio/mpeg");
    expect(preview.rawPayload).toEqual(audioBytes.subarray(1, 5));
  });

  it("omits account fingerprints from custom voice responses and removes deleted drafts", async () => {
    cookie = await exchangeTicket();
    const created = await controls.app.inject({
      method: "POST",
      url: "/api/voices/design/preview",
      headers: { host, origin, cookie },
      payload: { name: "草稿音色", description: "温暖女声", sample_text: "你好。" },
    });
    expect(created.statusCode).toBe(200);
    expect(created.body).not.toContain("accountFingerprint");
    const voice = created.json() as { id: string; name: string; source: string; usableForTts: boolean };
    expect(voice).toMatchObject({ name: "草稿音色", source: "designed", usableForTts: false });

    const listed = await controls.app.inject({ method: "GET", url: "/api/voices", headers: { host, cookie } });
    const draft = listed.json().voices.find((item: { id: string }) => item.id === voice.id);
    expect(draft).toMatchObject({ previewAvailable: true, usableForTts: false });
    expect(typeof draft.createdAt).toBe("string");

    const preview = await controls.app.inject({
      method: "GET",
      url: `/api/voices/${voice.id}/preview`,
      headers: { host, cookie },
    });
    expect(preview.statusCode).toBe(200);

    const deleted = await controls.app.inject({
      method: "DELETE",
      url: `/api/voices/${voice.id}?draft=1`,
      headers: { host, origin, cookie },
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ deleted: true });
    const missing = await controls.app.inject({
      method: "GET",
      url: `/api/voices/${voice.id}/preview`,
      headers: { host, cookie },
    });
    expect(missing.statusCode).toBe(404);

    const formal = await controls.app.inject({
      method: "POST",
      url: "/api/voices/design/preview",
      headers: { host, origin, cookie },
      payload: { name: "正式音色", description: "温暖女声", sample_text: "你好。", official_voice_id: "official-voice-1" },
    });
    expect(formal.statusCode).toBe(200);
    const formalId = (formal.json() as { id: string }).id;
    const rejected = await controls.app.inject({
      method: "DELETE",
      url: `/api/voices/${formalId}?draft=1`,
      headers: { host, origin, cookie },
    });
    expect(rejected.statusCode).toBe(400);
    const kept = await controls.app.inject({ method: "GET", url: "/api/voices", headers: { host, cookie } });
    expect(kept.json().voices.some((item: { id: string }) => item.id === formalId)).toBe(true);
  });

  it("proxies official voice samples without requiring generation", async () => {
    cookie = await exchangeTicket();
    const preview = await controls.app.inject({
      method: "GET",
      url: "/api/voices/qingshunvsheng/official-preview",
      headers: { host, cookie },
    });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers["content-type"]).toBe("audio/mpeg");
    expect(preview.headers["x-request-id"]).toBeUndefined();
    expect(preview.rawPayload).toEqual(audioBytes);
  });

  it("serves official voice sample ranges with private caching", async () => {
    cookie = await exchangeTicket();
    const preview = await controls.app.inject({
      method: "GET",
      url: "/api/voices/qingshunvsheng/official-preview",
      headers: { host, cookie, range: "bytes=2-6" },
    });
    expect(preview.statusCode).toBe(206);
    expect(preview.headers["content-type"]).toBe("audio/mpeg");
    expect(preview.headers["accept-ranges"]).toBe("bytes");
    expect(preview.headers["content-range"]).toBe(`bytes 2-6/${audioBytes.length}`);
    expect(preview.headers["cache-control"]).toBe("private, max-age=300");
    expect(preview.rawPayload).toEqual(audioBytes.subarray(2, 7));
  });

  it("does not cache official sample range errors or missing samples", async () => {
    cookie = await exchangeTicket();
    const invalidRange = await controls.app.inject({
      method: "GET",
      url: "/api/voices/qingshunvsheng/official-preview",
      headers: { host, cookie, range: "bytes=999-1000" },
    });
    expect(invalidRange.statusCode).toBe(416);
    expect(invalidRange.headers["cache-control"]).toBe("no-store");

    const missing = await controls.app.inject({
      method: "GET",
      url: "/api/voices/not-a-voice/official-preview",
      headers: { host, cookie },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.headers["cache-control"]).toBe("no-store");
  });

  it("generates TTS through the authenticated API and serves Range requests", async () => {
    cookie = await exchangeTicket();
    const generated = await controls.app.inject({
      method: "POST",
      url: "/api/tts",
      headers: { host, origin, cookie },
      payload: { text: "工作台合成测试", candidate_count: 1 },
    });
    expect(generated.statusCode).toBe(200);
    expect(generated.body).not.toContain("webui-host-secret");
    const artifact = generated.json().artifacts[0] as { id: string; path: string; text: string };
    expect(artifact.text).toBe("工作台合成测试");
    expect(await readFile(artifact.path)).toEqual(audioBytes);

    const ranged = await controls.app.inject({
      method: "GET",
      url: `/api/artifacts/${artifact.id}/audio`,
      headers: { host, cookie, range: "bytes=2-5" },
    });
    expect(ranged.statusCode).toBe(206);
    expect(ranged.headers["content-range"]).toBe(`bytes 2-5/${audioBytes.length}`);
    expect(ranged.rawPayload).toEqual(audioBytes.subarray(2, 6));

    const download = await controls.app.inject({
      method: "GET",
      url: `/api/artifacts/${artifact.id}/download`,
      headers: { host, cookie },
    });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-disposition"]).toContain("attachment");
  });

  it("generates Gen audio through the authenticated API", async () => {
    cookie = await exchangeTicket();
    const response = await controls.app.inject({
      method: "POST",
      url: "/api/gen",
      headers: { host, origin, cookie },
      payload: {
        instruction: "雨夜便利店",
        roles: [{ name: "店员", description: "亲切女声" }],
        scripts: [{ speaker: "店员", text: "（轻声）欢迎光临。" }],
      },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().artifact).toMatchObject({ kind: "gen", model: "stepaudio-3-gen" });
  });

  it("streams TTS audio events through the authenticated loopback endpoint", async () => {
    cookie = await exchangeTicket();
    const generated = await controls.app.inject({
      method: "POST",
      url: "/api/tts",
      headers: { host, origin, cookie },
      payload: { text: "流式端点测试" },
    });
    const artifact = generated.json().artifacts[0];
    const chunk = Buffer.from("streamed-webui-audio");
    vi.spyOn(studio, "synthesize").mockImplementation(async (_input, _signal, stream) => {
      await stream?.onAudio?.(chunk, 0, 1);
      return [{ artifact, warnings: [] }];
    });

    const response = await controls.app.inject({
      method: "POST",
      url: "/api/tts/stream",
      headers: { host, origin, cookie },
      payload: { text: "流式端点测试", stream_format: "sse", stream_transport: "websocket" },
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/event-stream");
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.body).toContain('"type":"audio"');
    expect(response.body).toContain(chunk.toString("base64"));
    expect(response.body).toContain('"type":"complete"');
    expect(response.body).not.toContain("webui-host-secret");
  });

  it("uses the same host credential for overseas pay-as-you-go without storing a key", async () => {
    cookie = await exchangeTicket();
    const saved = await controls.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { host, origin, cookie },
      payload: {
        auth_mode: "host_login",
        route: "pay_as_you_go",
        region: "overseas",
        base_url: null,
      },
    });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ credentialStored: false, route: "pay_as_you_go", region: "overseas" });
    const status = await controls.app.inject({ method: "GET", url: "/api/status", headers: { host, cookie } });
    expect(status.json()).toMatchObject({
      auth: {
        configured: true,
        authMode: "host_login",
        route: "pay_as_you_go",
        baseUrl: "https://api.stepfun.ai/v1",
        source: "host",
      },
    });

    const crossOrigin = await controls.app.inject({
      method: "PUT",
      url: "/api/settings",
      headers: { host, origin: "https://evil.example", cookie },
      payload: { output_dir: path.join(root, "other") },
    });
    expect(crossOrigin.statusCode).toBe(403);
  });

  it("returns HTTP 400 for invalid TTS input", async () => {
    cookie = await exchangeTicket();
    const response = await controls.app.inject({
      method: "POST",
      url: "/api/tts",
      headers: { host, origin, cookie },
      payload: { text: "a".repeat(1001) },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: "INVALID_INPUT",
        reason: expect.any(String),
        possible_causes: expect.any(Array),
        solutions: expect.any(Array),
      },
    });
  });

  it("serves the static shell with a restrictive CSP", async () => {
    const response = await controls.app.inject({ method: "GET", url: "/", headers: { host } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
    expect(response.headers["x-frame-options"]).toBe("DENY");
  });

  it("refuses non-loopback WorkbenchServer binding", () => {
    expect(() => new WorkbenchServer({ studio, host: "0.0.0.0" })).toThrow(/127\.0\.0\.1/);
  });
});

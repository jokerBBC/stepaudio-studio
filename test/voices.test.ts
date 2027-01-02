import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { accountFingerprint } from "../src/core/custom-voices.js";
import { Studio } from "../src/core/studio.js";
import { VoiceCatalog } from "../src/core/voices.js";

describe("Default voice catalog", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-voices-test-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("deduplicates canonical IDs while preserving regional names and recommendations", () => {
    const catalog = new VoiceCatalog();
    const domestic = catalog.list("", "domestic");
    const overseas = catalog.list("", "overseas");
    expect(domestic).toHaveLength(73);
    expect(overseas).toHaveLength(15);
    expect(new Set(domestic.map((voice) => voice.id)).size).toBe(domestic.length);
    expect(domestic.find((voice) => voice.id === "vibrant-youth")?.name).toBe("Rhys");
    expect(overseas.find((voice) => voice.id === "vibrant-youth")?.name).toBe("Vibrant Youth");
    for (const id of ["Alfie", "Ethan", "Matthew", "kailangqingnian", "linjiagege", "nuanxinlizi", "qingshunvsheng", "tianrunnvsheng"]) {
      expect(overseas.some((voice) => voice.id === id)).toBe(true);
    }
    expect(overseas.find((voice) => voice.id === "nuanxinlizi")?.name).toBe("Warm Chestnut");
  });

  it("searches localized mood, scenario, and language labels", () => {
    const catalog = new VoiceCatalog();
    expect(catalog.list("温暖", "domestic").length).toBeGreaterThan(0);
    expect(catalog.list("故事", "domestic").length).toBeGreaterThan(0);
    expect(catalog.list("中文", "domestic").length).toBeGreaterThan(0);
    expect(catalog.list("customer service", "overseas").length).toBeGreaterThan(0);
    expect(catalog.list("education & training", "overseas").length).toBeGreaterThan(0);
    expect(catalog.list("voice-over & news", "domestic").length).toBeGreaterThan(0);
    expect(catalog.list("radio & podcasts", "domestic").length).toBeGreaterThan(0);
    expect(catalog.list("解说", "domestic").length).toBeGreaterThan(0);
  });

  it("never exposes placeholder sample text", () => {
    const catalog = new VoiceCatalog();
    for (const region of ["domestic", "overseas"] as const) {
      for (const voice of catalog.list("", region)) {
        expect(voice.sampleText.trim()).not.toBe("");
        expect(voice.sampleText).not.toContain("Sample 1");
      }
    }
  });

  it("searches localized custom voice source tags", async () => {
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "voice-test-secret", STEPFUN_REGION: "domestic" },
    });
    await studio.initialize();
    await studio.customVoices.add({
      id: "custom-designed-1",
      name: "Designer One",
      description: "Custom designed voice",
      sampleText: "Hello",
      source: "designed",
      usableForTts: false,
      language: "en",
      createdAt: "2027-01-01T00:00:00.000Z",
      region: "domestic",
      accountFingerprint: accountFingerprint("voice-test-secret"),
    });
    expect(studio.listVoices({ query: "voice design" }).some((voice) => voice.id === "custom-designed-1")).toBe(true);
    expect(studio.listVoices({ query: "声音设计" }).some((voice) => voice.id === "custom-designed-1")).toBe(true);
  });

  it("filters the Studio catalog by the resolved account region", async () => {
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "voice-test-secret", STEPFUN_REGION: "overseas" },
    });
    await studio.initialize();
    const voices = studio.listVoices();
    expect(voices).toHaveLength(15);
    expect(voices.find((voice) => voice.id === "lively-girl")).toMatchObject({
      name: "Lively Girl",
      region: "overseas",
      groups: ["audiobook", "video"],
    });
  });

  it("prefers region-specific local previews while keeping shared previews as fallback", async () => {
    const overseas = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_REGION: "overseas" },
    });
    await overseas.initialize();
    await overseas.previews.save("zixinnansheng", "mp3", Buffer.from("domestic"));
    await overseas.previews.save("zixinnansheng__overseas", "mp3", Buffer.from("overseas"));
    expect(overseas.listVoices().find((voice) => voice.id === "zixinnansheng")?.previewAvailable).toBe(true);
    expect(path.basename((await overseas.voicePreview("zixinnansheng")).path)).toBe("zixinnansheng__overseas.mp3");

    const domestic = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_REGION: "domestic" },
    });
    await domestic.initialize();
    expect(path.basename((await domestic.voicePreview("zixinnansheng")).path)).toBe("zixinnansheng.mp3");
  });

  it("keeps official overseas previews as clean-install fallback until a regional local preview exists", async () => {
    const overseas = new Studio({
      home: path.join(root, "home-clean"),
      env: { STEPFUN_REGION: "overseas" },
    });
    await overseas.initialize();
    const clean = overseas.listVoices();
    expect(clean.find((voice) => voice.id === "elegantgentle-female")).toMatchObject({
      previewAvailable: false,
      previewUrl: "https://static-openapi.stepfun.com/static/platform-docs/resource/1764232963968_2lpzrh.wav",
    });
    expect(clean.find((voice) => voice.id === "livelybreezy-female")?.previewUrl)
      .toBe("https://static-openapi.stepfun.com/static/platform-docs/resource/1764227859773_6r0lga.wav");

    await overseas.previews.save("elegantgentle-female__overseas", "mp3", Buffer.from("english-preview"));
    const updated = overseas.listVoices().find((voice) => voice.id === "elegantgentle-female");
    expect(updated?.previewAvailable).toBe(true);
    expect(updated?.previewUrl).toBeUndefined();
    expect(path.basename((await overseas.voicePreview("elegantgentle-female")).path))
      .toBe("elegantgentle-female__overseas.mp3");
  });

  it("falls back when a regional preview entry has no readable file", async () => {
    const home = path.join(root, "home-missing");
    const previewDir = path.join(home, "previews");
    await mkdir(previewDir, { recursive: true });
    await writeFile(
      path.join(previewDir, "manifest.json"),
      JSON.stringify({
        "elegantgentle-female__overseas": { file: "elegantgentle-female__overseas.mp3", mimeType: "audio/mpeg" },
        "zixinnansheng__overseas": { file: "zixinnansheng__overseas.mp3", mimeType: "audio/mpeg" },
        "zixinnansheng": { file: "zixinnansheng.mp3", mimeType: "audio/mpeg" },
      }),
    );
    await writeFile(path.join(previewDir, "zixinnansheng.mp3"), Buffer.from("shared-preview"));
    const studio = new Studio({ home, env: { STEPFUN_REGION: "overseas" } });
    await studio.initialize();
    const voices = studio.listVoices();
    expect(voices.find((voice) => voice.id === "elegantgentle-female")).toMatchObject({
      previewAvailable: false,
      previewUrl: "https://static-openapi.stepfun.com/static/platform-docs/resource/1764232963968_2lpzrh.wav",
    });
    await expect(studio.voicePreview("elegantgentle-female")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    expect(voices.find((voice) => voice.id === "zixinnansheng")?.previewAvailable).toBe(true);
    expect(path.basename((await studio.voicePreview("zixinnansheng")).path)).toBe("zixinnansheng.mp3");
  });

  it("drops a regional preview after its file disappears and restores the official fallback", async () => {
    const studio = new Studio({
      home: path.join(root, "home-runtime"),
      env: { STEPFUN_REGION: "overseas" },
    });
    await studio.initialize();
    await studio.previews.save("elegantgentle-female__overseas", "mp3", Buffer.from("english-preview"));
    expect(studio.listVoices().find((voice) => voice.id === "elegantgentle-female")?.previewAvailable).toBe(true);
    await rm((await studio.previews.get("elegantgentle-female__overseas")).path);
    await expect(studio.voicePreview("elegantgentle-female")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    expect(studio.listVoices().find((voice) => voice.id === "elegantgentle-female")).toMatchObject({
      previewAvailable: false,
      previewUrl: "https://static-openapi.stepfun.com/static/platform-docs/resource/1764232963968_2lpzrh.wav",
    });
  });

  it("reports custom voice preview availability only when the preview file is readable", async () => {
    const studio = new Studio({
      home: path.join(root, "home-custom-missing"),
      env: { STEPFUN_API_KEY: "voice-test-secret", STEPFUN_REGION: "domestic" },
    });
    await studio.initialize();
    await studio.customVoices.add({
      id: "voice-custom-missing",
      name: "缺少试听",
      description: "test",
      sampleText: "hello",
      source: "designed",
      usableForTts: false,
      language: "zh",
      createdAt: "2027-01-02T00:00:00.000Z",
      region: "domestic",
      accountFingerprint: accountFingerprint("voice-test-secret"),
    });
    expect(studio.listVoices({ query: "缺少试听" })[0]).toMatchObject({ previewAvailable: false });
  });

  it("fetches official previews only from the static StepFun allowlist", async () => {
    const audio = Buffer.from("official-preview");
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(audio, {
      status: 200,
      headers: { "content-type": "audio/wav", "x-request-id": "not-forwarded" },
    }));
    const studio = new Studio({ home: path.join(root, "home"), env: {}, fetchImpl });
    await studio.initialize();
    const preview = await studio.officialVoicePreview("qingshunvsheng");
    expect(preview).toEqual({ bytes: audio, mimeType: "audio/wav" });
    expect(fetchImpl).toHaveBeenCalledWith(
      new URL("https://platform.stepfun.com/docs/audio/natural-chat/qingshunvsheng.wav"),
      expect.objectContaining({ redirect: "error", signal: expect.any(AbortSignal) }),
    );
  });

  it("caches successful official previews briefly", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("official-preview", {
      status: 200,
      headers: { "content-type": "audio/wav" },
    }));
    const studio = new Studio({ home: path.join(root, "home"), env: {}, fetchImpl });
    await studio.initialize();
    await studio.officialVoicePreview("qingshunvsheng");
    await studio.officialVoicePreview("qingshunvsheng");
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("rejects official preview URLs with credentials or non-default ports", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const studio = new Studio({ home: path.join(root, "home"), env: {}, fetchImpl });
    await studio.initialize();
    vi.spyOn(studio.voices, "officialPreviewUrl").mockReturnValue("https://static-openapi.stepfun.com:444/preview.wav");
    await expect(studio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "INVALID_CONFIG" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects non-audio and oversized official previews", async () => {
    const invalidMime = vi.fn<typeof fetch>(async () => new Response("not-audio", {
      status: 200,
      headers: { "content-type": "text/html" },
    }));
    const invalidStudio = new Studio({ home: path.join(root, "invalid-mime"), env: {}, fetchImpl: invalidMime });
    await invalidStudio.initialize();
    await expect(invalidStudio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });

    const oversized = vi.fn<typeof fetch>(async () => new Response(null, {
      status: 200,
      headers: { "content-type": "audio/wav", "content-length": String(10 * 1024 * 1024 + 1) },
    }));
    const oversizedStudio = new Studio({ home: path.join(root, "oversized"), env: {}, fetchImpl: oversized });
    await oversizedStudio.initialize();
    await expect(oversizedStudio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "RESULT_TOO_LARGE" });
  });

  it("maps official preview upstream HTTP failures without forwarding response data", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response("upstream-secret-body", {
      status: 503,
      headers: { "content-type": "text/plain", "x-request-id": "not-forwarded" },
    }));
    const studio = new Studio({ home: path.join(root, "upstream-failure"), env: {}, fetchImpl });
    await studio.initialize();
    await expect(studio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
  });

  it("cancels official preview response bodies on early rejection", async () => {
    let cancelled = false;
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
      },
      cancel() {
        cancelled = true;
      },
    }), { status: 503, headers: { "content-type": "text/plain" } }));
    const studio = new Studio({ home: path.join(root, "early-cancel"), env: {}, fetchImpl });
    await studio.initialize();
    await expect(studio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "UPSTREAM_UNAVAILABLE" });
    expect(cancelled).toBe(true);
  });

  it("stops reading an official preview when the streamed body exceeds 10 MB", async () => {
    let cancelled = false;
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(10 * 1024 * 1024 + 1));
      },
      cancel() {
        cancelled = true;
      },
    }), { status: 200, headers: { "content-type": "audio/wav" } }));
    const studio = new Studio({ home: path.join(root, "stream-oversized"), env: {}, fetchImpl });
    await studio.initialize();
    await expect(studio.officialVoicePreview("qingshunvsheng")).rejects.toMatchObject({ code: "RESULT_TOO_LARGE" });
    expect(cancelled).toBe(true);
  });

  it("propagates caller cancellation to the official preview request", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async (_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
    }));
    const studio = new Studio({ home: path.join(root, "cancelled"), env: {}, fetchImpl });
    await studio.initialize();
    const controller = new AbortController();
    const pending = studio.officialVoicePreview("qingshunvsheng", controller.signal);
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: "CANCELLED" });
  });

  it("rejects region-unavailable official previews before fetching", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_REGION: "overseas" },
      fetchImpl,
    });
    await studio.initialize();
    await expect(studio.officialVoicePreview("qingjuannvsheng")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rejects a known region-unavailable voice before any paid synthesis request", async () => {
    const fetchImpl = vi.fn<typeof fetch>();
    const studio = new Studio({
      home: path.join(root, "home"),
      env: { STEPFUN_API_KEY: "voice-test-secret", STEPFUN_REGION: "overseas" },
      fetchImpl,
    });
    await studio.initialize();
    await expect(studio.synthesize({ text: "Hello", voice: "qingjuannvsheng" }))
      .rejects.toMatchObject({ code: "INVALID_INPUT" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

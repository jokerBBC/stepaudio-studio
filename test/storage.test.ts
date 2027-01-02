import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ArtifactStore } from "../src/core/config.js";
import { JobStore } from "../src/core/jobs.js";
import { VoicePreviewStore } from "../src/core/previews.js";
import { Studio } from "../src/core/studio.js";
import type { MusicJob } from "../src/shared/types.js";

function configJson(outputDir: string, authMode: "host_login" | "independent_api" = "independent_api") {
  return {
    authMode,
    route: "step_plan",
    region: "domestic",
    outputDir,
    defaults: { voice: "nuanxinlizi", responseFormat: "mp3", sampleRate: 24000 },
  };
}

async function expectQuarantined(filePath: string): Promise<void> {
  const directory = path.dirname(filePath);
  const basename = path.basename(filePath);
  const entries = await readdir(directory);
  expect(entries.some((entry) => entry.startsWith(`${basename}.corrupt-`))).toBe(true);
  await expect(readFile(filePath, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
}

describe("Local store resilience and path validation", () => {
  let root: string;
  let home: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-storage-test-"));
    home = path.join(root, "home");
    await mkdir(path.join(home, "previews"), { recursive: true });
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("quarantines corrupt optional stores and still starts with an environment key", async () => {
    await writeFile(path.join(home, "config.json"), JSON.stringify(configJson(path.join(root, "artifacts"))));
    const corruptFiles = [
      path.join(home, "credentials.json"),
      path.join(home, "jobs.json"),
      path.join(home, "transcripts.json"),
      path.join(home, "voices.json"),
      path.join(home, "previews", "manifest.json"),
    ];
    for (const filePath of corruptFiles) await writeFile(filePath, "{not-json");
    const studio = new Studio({ home, env: { STEPAUDIO_API_KEY: "storage-host-secret" } });

    await expect(studio.initialize()).resolves.toBeUndefined();
    expect(studio.authSnapshot()).toMatchObject({
      configured: true,
      authMode: "independent_api",
      source: "independent",
    });
    expect(studio.credentials.hasStoredKey).toBe(false);
    expect(studio.listMusicJobs()).toEqual([]);
    expect(studio.listTranscripts()).toEqual([]);
    expect(studio.customVoices.list()).toEqual([]);
    for (const filePath of corruptFiles) await expectQuarantined(filePath);
  });

  it("does not read or quarantine credentials in host login mode", async () => {
    await writeFile(path.join(home, "config.json"), JSON.stringify(configJson(path.join(root, "artifacts"), "host_login")));
    const credentialsPath = path.join(home, "credentials.json");
    await writeFile(credentialsPath, "{corrupt-host-secret");
    const studio = new Studio({ home, env: { STEPFUN_API_KEY: "host-login-secret" } });

    await studio.initialize();
    expect(studio.authSnapshot()).toMatchObject({ configured: true, authMode: "host_login", source: "host" });
    expect(await readFile(credentialsPath, "utf8")).toBe("{corrupt-host-secret");
    expect((await readdir(home)).some((entry) => entry.startsWith("credentials.json.corrupt-"))).toBe(false);
  });

  it("quarantines optional store paths that are directories", async () => {
    await writeFile(path.join(home, "config.json"), JSON.stringify(configJson(path.join(root, "artifacts"))));
    await mkdir(path.join(home, "jobs.json"));
    const studio = new Studio({ home, env: { STEPAUDIO_API_KEY: "storage-host-secret" } });

    await expect(studio.initialize()).resolves.toBeUndefined();
    expect(studio.listMusicJobs()).toEqual([]);
    expect((await readdir(home)).some((entry) => entry.startsWith("jobs.json.corrupt-"))).toBe(true);
  });

  it("keeps only the newest 1000 persisted music jobs", async () => {
    const jobs: MusicJob[] = Array.from({ length: 1001 }, (_, index) => {
      const timestamp = new Date(Date.UTC(2026, 0, 1) + index * 1000).toISOString();
      return {
        id: `job-${index}`,
        taskId: `task-${index}`,
        status: "PENDING",
        model: "stepaudio-3-music",
        route: "step_plan",
        authMode: "host_login",
        region: "domestic",
        baseUrl: "https://api.stepfun.com/step_plan/v1",
        accountId: `account-${index}`,
        fingerprint: `fingerprint-${index}`,
        caption: `caption ${index}`,
        instrumental: false,
        responseFormat: "wav",
        sampleRate: 48000,
        createdAt: timestamp,
        updatedAt: timestamp,
      };
    });
    await writeFile(path.join(home, "jobs.json"), JSON.stringify(jobs));
    const store = new JobStore(home);

    await store.load();
    expect(store.list()).toHaveLength(1000);
    expect(store.list()[0]?.id).toBe("job-1000");
    expect(() => store.get("job-0")).toThrow(expect.objectContaining({ code: "TASK_NOT_FOUND" }));
  });

  it("serializes concurrent job updates so the final disk state is current", async () => {
    const timestamp = new Date().toISOString();
    const base = {
      model: "stepaudio-3-music",
      route: "step_plan",
      authMode: "host_login",
      region: "domestic",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
      accountId: "account-a",
      fingerprint: "fingerprint-a",
      caption: "concurrent updates",
      instrumental: false,
      responseFormat: "wav",
      sampleRate: 48000,
      createdAt: timestamp,
      updatedAt: timestamp,
    } as const;
    const store = new JobStore(home);
    await store.create({ ...base, id: "job-a", taskId: "task-a", status: "PENDING" });
    await store.create({ ...base, id: "job-b", taskId: "task-b", status: "PENDING", fingerprint: "fingerprint-b" });

    const writes: Promise<MusicJob>[] = [];
    for (let index = 0; index < 20; index += 1) {
      writes.push(store.update("job-a", { status: index % 2 === 0 ? "PENDING" : "RUNNING" }));
      writes.push(store.update("job-b", {
        status: index % 2 === 0 ? "RUNNING" : "SUCCESS",
        ...(index % 2 === 0 ? {} : { artifactId: "artifact-b" }),
      }));
    }
    await Promise.all(writes);

    const persisted = JSON.parse(await readFile(path.join(home, "jobs.json"), "utf8")) as MusicJob[];
    expect(persisted.find((job) => job.id === "job-a")?.status).toBe("RUNNING");
    expect(persisted.find((job) => job.id === "job-b")).toMatchObject({ status: "SUCCESS", artifactId: "artifact-b" });
  });

  it("rejects preview manifest paths that escape the preview directory", async () => {
    await writeFile(
      path.join(home, "previews", "manifest.json"),
      JSON.stringify({ "voice-escape": { file: "../secret.mp3", mimeType: "audio/mpeg" } }),
    );
    const store = new VoicePreviewStore(home);
    await store.load();

    await expect(store.get("voice-escape")).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
    await expect(store.remove("voice-escape")).rejects.toMatchObject({ code: "PATH_NOT_ALLOWED" });
  });

  it("ignores artifact sidecars that fail schema validation", async () => {
    const outputDir = path.join(root, "artifacts");
    const category = path.join(outputDir, "tts");
    await mkdir(category, { recursive: true });
    await writeFile(path.join(category, "orphan.mp3"), "audio");
    await writeFile(path.join(category, "orphan.mp3.json"), JSON.stringify({ id: "orphan" }));
    const store = new ArtifactStore(outputDir, "tts");

    await expect(store.list()).resolves.toEqual([]);
    await expect(store.get("orphan")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });
  });

  it("rejects a preview directory symlink that escapes the configured home", async () => {
    const previewDirectory = path.join(home, "previews");
    const outside = path.join(root, "outside-previews");
    await mkdir(outside, { recursive: true });
    await rm(previewDirectory, { recursive: true, force: true });
    await symlink(outside, previewDirectory, process.platform === "win32" ? "junction" : "dir");
    const store = new VoicePreviewStore(home);

    await expect(store.save("voice-escape", "mp3", Buffer.from("audio"))).rejects.toMatchObject({
      code: "PATH_NOT_ALLOWED",
    });
    expect(await readdir(outside)).toEqual([]);
    await writeFile(
      path.join(outside, "manifest.json"),
      JSON.stringify({ "voice-escape": { file: "secret.mp3", mimeType: "audio/mpeg" } }),
    );
    await store.load();
    expect(store.has("voice-escape")).toBe(false);
    await expect(store.get("voice-escape")).rejects.toMatchObject({ code: "ARTIFACT_NOT_FOUND" });

    await writeFile(path.join(outside, "manifest.json"), "{corrupt");
    await store.load();
    expect(await readFile(path.join(outside, "manifest.json"), "utf8")).toBe("{corrupt");
    expect(await readdir(outside)).toEqual(["manifest.json"]);
  });
});

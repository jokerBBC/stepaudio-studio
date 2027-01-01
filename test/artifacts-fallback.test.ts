import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    link: vi.fn(async () => {
      throw Object.assign(new Error("hard links unavailable"), { code: "EPERM" });
    }),
  };
});

import { saveAudioArtifact, shouldUseCopyFallback } from "../src/core/artifacts.js";
import { ArtifactStore } from "../src/core/config.js";
import type { AuthSnapshot } from "../src/shared/types.js";

describe("Artifact hard-link fallback", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-artifact-fallback-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("recognizes file systems that require the exclusive-copy fallback", () => {
    for (const code of ["EPERM", "ENOTSUP", "EXDEV", "ENOSYS", "EINVAL", "EACCES"]) {
      expect(shouldUseCopyFallback(code)).toBe(true);
    }
    expect(shouldUseCopyFallback("EEXIST")).toBe(false);
    expect(shouldUseCopyFallback(undefined)).toBe(false);
  });

  it("publishes audio with COPYFILE_EXCL when hard links are unavailable", async () => {
    const bytes = Buffer.from("ID3fallback-audio");
    const auth: AuthSnapshot = {
      configured: true,
      authMode: "host_login",
      route: "step_plan",
      configuredRegion: "auto",
      region: "domestic",
      regionSource: "host",
      baseUrl: "https://api.stepfun.com/step_plan/v1",
      source: "host",
    };
    const artifact = await saveAudioArtifact({
      store: new ArtifactStore(path.join(root, "artifacts"), "tts"),
      bytes,
      responseFormat: "mp3",
      sampleRate: 24000,
      speed: 1,
      volume: 1,
      text: "fallback",
      model: "stepaudio-3-tts",
      kind: "tts",
      auth,
      outputPath: "fallback.mp3",
    });

    expect(await readFile(artifact.path)).toEqual(bytes);
  });
});

import { access, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("../", import.meta.url));

describe("plugin manifest and resources", () => {
  it("declares a valid MCP server without overriding host credentials", async () => {
    const raw = await readFile(path.join(root, "step.plugin.json"), "utf8");
    const manifest = JSON.parse(raw) as {
      id: string;
      name: string;
      version: string;
      skills: string[];
      commands: string[];
      mcpServers: Record<string, { command: string; args: string[]; env?: unknown }>;
      entry?: unknown;
    };
    expect(manifest.id).toBe("stepaudio-studio");
    expect(manifest.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(manifest.skills).toEqual(["skills"]);
    expect(manifest.commands).toEqual(["commands"]);
    expect(manifest.entry).toBeUndefined();
    expect(manifest.mcpServers["stepaudio"]?.command).toBe("node");
    expect(manifest.mcpServers["stepaudio"]?.args).toEqual(["dist/mcp/server.mjs"]);
    expect(manifest.mcpServers["stepaudio"]?.env).toBeUndefined();
    expect(raw).not.toContain("STEPFUN_API_KEY");
    for (const declared of [...manifest.skills, ...manifest.commands]) {
      await access(path.join(root, declared));
    }
    const target = path.resolve(root, manifest.mcpServers["stepaudio"]!.args[0]!);
    expect(target.startsWith(path.resolve(root))).toBe(true);
  });

  it("keeps package and manifest versions aligned", async () => {
    const packageJson = JSON.parse(await readFile(path.join(root, "package.json"), "utf8")) as { version: string };
    const lock = JSON.parse(await readFile(path.join(root, "package-lock.json"), "utf8")) as { version: string; packages?: Record<string, { version?: string }> };
    const manifest = JSON.parse(await readFile(path.join(root, "step.plugin.json"), "utf8")) as { version: string };
    expect(packageJson.version).toBe(manifest.version);
    expect(lock.version).toBe(manifest.version);
    expect(lock.packages?.[""]?.version).toBe(manifest.version);
  });

  it("contains a discoverable Skill with matching frontmatter", async () => {
    const skillPath = path.join(root, "skills", "stepaudio-studio", "SKILL.md");
    const content = await readFile(skillPath, "utf8");
    const normalized = content.replace(/\r\n/g, "\n");
    const frontmatter = /^---\n([\s\S]*?)\n---\n/.exec(normalized);
    expect(frontmatter).not.toBeNull();
    expect(frontmatter?.[1]).toMatch(/^name: stepaudio-studio$/m);
    expect(frontmatter?.[1]).toMatch(/^description: .+/m);
    expect(content).toContain("tts_synthesize");
    expect(content).toContain("workbench_open");
  });

  it("contains Markdown slash-command templates", async () => {
    const directory = path.join(root, "commands");
    const files = (await readdir(directory)).filter((file) => file.endsWith(".md")).sort();
    expect(files).toEqual([
      "stepaudio-gen.md",
      "stepaudio-music.md",
      "stepaudio-transcribe.md",
      "stepaudio-tts.md",
      "stepaudio-voice-clone.md",
      "stepaudio-voice-design.md",
      "stepaudio-voices.md",
      "stepaudio-workbench.md",
    ]);
    for (const file of files) {
      const content = await readFile(path.join(directory, file), "utf8");
      const normalized = content.replace(/\r\n/g, "\n");
      expect(normalized).toMatch(/^---\n/);
      expect(normalized).toMatch(/^description: .+/m);
    }
  });

  it("ships a nonempty built-in voice fallback catalog", async () => {
    const catalog = JSON.parse(await readFile(path.join(root, "data", "voices.json"), "utf8")) as {
      voices: {
        id: string;
        regions: {
          domestic: { name: string; sampleText: string; previewUrl?: string };
          overseas?: { name: string; sampleText: string; previewUrl?: string };
        };
      }[];
    };
    expect(catalog.voices.length).toBeGreaterThan(0);
    expect(new Set(catalog.voices.map((voice) => voice.id)).size).toBe(catalog.voices.length);
    expect(catalog.voices.every((voice) => voice.id && voice.regions.domestic.name)).toBe(true);
    expect(catalog.voices.filter((voice) => voice.regions.overseas)).toHaveLength(15);
    for (const voice of catalog.voices) {
      for (const region of [voice.regions.domestic, voice.regions.overseas]) {
        if (!region) continue;
        expect(region.sampleText.trim()).not.toBe("");
        expect(region.sampleText).not.toContain("Sample 1");
        if (region.previewUrl) {
          const url = new URL(region.previewUrl);
          expect(url.protocol).toBe("https:");
          expect(["static-openapi.stepfun.com", "static-openapi.stepfun.ai", "platform.stepfun.com", "platform.stepfun.ai"]).toContain(url.hostname);
        }
      }
    }
  });
});

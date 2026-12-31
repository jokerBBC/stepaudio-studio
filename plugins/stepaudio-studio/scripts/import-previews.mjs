import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const source = process.argv[2];
if (!source) throw new Error("Usage: node scripts/import-previews.mjs <source-dir> [studio-home]");
const home = path.resolve(process.argv[3] ?? process.env.STEPAUDIO_HOME ?? path.join(homedir(), ".stepaudio-studio"));
const previewDir = path.join(home, "previews");
const voices = JSON.parse(await readFile(path.join(root, "data", "voices.json"), "utf8"));

await mkdir(previewDir, { recursive: true });
const manifest = {};
const hashes = new Map();
let imported = 0;

for (const voice of voices) {
  const sourceFile = path.join(source, `${voice.id}.mp3`);
  try {
    const data = await readFile(sourceFile);
    const target = path.join(previewDir, `${voice.id}.mp3`);
    await copyFile(sourceFile, target);
    manifest[voice.id] = { file: `${voice.id}.mp3`, mimeType: "audio/mpeg" };
    hashes.set(voice.id, { hash: createHash("sha256").update(data).digest("hex"), voice });
    imported += 1;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

await writeFile(path.join(previewDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

const artifactDir = path.join(home, "artifacts", "tts");
let backfilled = 0;
let entries = [];
try {
  entries = await readdir(artifactDir);
} catch (error) {
  if (error?.code !== "ENOENT") throw error;
}
for (const entry of entries) {
  if (!entry.endsWith(".mp3.json")) continue;
  const sidecar = path.join(artifactDir, entry);
  try {
    const metadata = JSON.parse(await readFile(sidecar, "utf8"));
    const preview = hashes.get(metadata.voice);
    if (!preview || !metadata.path) continue;
    const audio = await readFile(metadata.path);
    if (createHash("sha256").update(audio).digest("hex") !== preview.hash) continue;
    metadata.text = preview.voice.sampleText;
    metadata.voiceName = preview.voice.name;
    await writeFile(sidecar, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
    backfilled += 1;
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

console.log(`Imported ${imported} voice previews; backfilled ${backfilled} matching history sidecars.`);

import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const browser = process.argv[2];
const outputDir = process.argv[3];
if (!browser || !outputDir) {
  throw new Error("Usage: node scripts/visual-smoke.mjs <browser-exe> <output-dir>");
}

const profile = await mkdtemp(path.join(tmpdir(), "stepaudio-edge-profile-"));
await mkdir(outputDir, { recursive: true });
const server = spawn(process.execPath, [path.join(root, "dist/webui/server.mjs"), "--no-open"], {
  cwd: root,
  env: { ...process.env, STEPFUN_API_KEY: "visual-smoke-fake-key" },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverError = "";
server.stderr.on("data", (chunk) => {
  serverError += chunk.toString();
});

async function runBrowser(args) {
  await new Promise((resolve, reject) => {
    const child = spawn(browser, args, { stdio: "ignore" });
    child.once("error", reject);
    child.once("exit", (code) => (code === 0 ? resolve() : reject(new Error(`Browser exited ${code}`))));
  });
}

try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebUI startup timed out")), 10_000);
    const lines = createInterface({ input: server.stdout });
    lines.once("line", (line) => {
      clearTimeout(timer);
      lines.close();
      resolve(line);
    });
    server.once("exit", (code) => reject(new Error(`WebUI exited ${code}: ${serverError}`)));
  });
  const parsed = new URL(url);
  const token = new URLSearchParams(parsed.hash.slice(1)).get("token");
  const extra = process.env.VISUAL_QUERY ? `?${process.env.VISUAL_QUERY}` : "";
  const first = `${parsed.origin}/${extra}#token=${token}`;
  const common = [
    "--headless=new",
    "--disable-gpu",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--window-size=1600,1100",
    "--virtual-time-budget=6000",
    `--user-data-dir=${profile}`,
  ];
  await runBrowser([...common, `--screenshot=${path.join(outputDir, "tts.png")}`, first]);
  for (const tab of ["gen", "music", "asr", "history", "voices", "voice-design", "voice-clone", "settings"]) {
    await runBrowser([
      ...common,
      `--screenshot=${path.join(outputDir, `${tab}.png`)}`,
      `${parsed.origin}/${extra}${extra ? "&" : "?"}tab=${tab}`,
    ]);
  }
  console.log(`Visual smoke screenshots written to ${outputDir}`);
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => server.once("close", resolve));
  await rm(profile, { recursive: true, force: true });
}

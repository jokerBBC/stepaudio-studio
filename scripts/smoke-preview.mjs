import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const child = spawn(process.execPath, [path.join(root, "scripts/preview-ui.mjs"), "--no-open", "--port", "0"], {
  cwd: root,
  env: {
    ...process.env,
    STEPFUN_API_KEY: "preview-smoke-fake-key",
    STEPFUN_API_BASE_URL: "http://127.0.0.1:1",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("UI preview startup timed out")), 15_000);
    const lines = createInterface({ input: child.stdout });
    lines.on("line", (line) => {
      if (!line.startsWith("PREVIEW_URL=")) return;
      clearTimeout(timer);
      lines.close();
      resolve(line.slice("PREVIEW_URL=".length));
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`UI preview exited early (${code ?? "unknown"}): ${stderr}`));
    });
  });
  const parsed = new URL(url);
  if (parsed.hostname !== "127.0.0.1") throw new Error("UI preview did not bind to loopback");

  const status = await fetch(`${parsed.origin}/api/status`);
  if (status.headers.get("x-stepaudio-preview") !== "mock") throw new Error("Mock marker header is missing");
  const statusPayload = await status.json();
  if (!statusPayload.auth?.configured) throw new Error("Mock auth was not configured");
  if (statusPayload.config?.version !== "0.3.6-preview") throw new Error("Preview version marker is missing");

  for (const endpoint of ["/api/voices", "/api/artifacts", "/api/transcripts", "/api/music/jobs"]) {
    const response = await fetch(`${parsed.origin}${endpoint}`);
    if (!response.ok) throw new Error(`Mock endpoint failed: ${endpoint}`);
    await response.json();
  }

  const tts = await fetch(`${parsed.origin}/api/tts`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "预览测试", voice: "voice-warm-female", candidate_count: 1 }),
  });
  const ttsPayload = await tts.json();
  if (!ttsPayload.artifacts?.length) throw new Error("Mock TTS did not return an artifact");

  const stream = await fetch(`${parsed.origin}/api/tts/stream`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "流式预览测试", voice: "voice-warm-female", candidate_count: 3, stream_format: "sse", stream_transport: "websocket" }),
  });
  const streamBody = await stream.text();
  if (!stream.headers.get("content-type")?.includes("text/event-stream")) throw new Error("Mock TTS stream content type is wrong");
  if (!streamBody.includes('"type":"audio"') || !streamBody.includes('"type":"complete"')) {
    throw new Error("Mock TTS stream events are missing");
  }
  for (const candidateIndex of [0, 1, 2]) {
    if (!streamBody.includes(`"candidate_index":${candidateIndex}`)) throw new Error(`Mock TTS candidate ${candidateIndex} is missing`);
  }

  const submit = await fetch(`${parsed.origin}/api/music/submit`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ caption: "预览音乐", response_format: "wav", sample_rate: 48000 }),
  });
  const submitPayload = await submit.json();
  if (submitPayload.job?.status !== "PENDING") throw new Error("Mock music job did not start pending");
  const query = await fetch(`${parsed.origin}/api/music/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ job_id: submitPayload.job.id }),
  });
  const queryPayload = await query.json();
  if (queryPayload.job?.status !== "SUCCESS" || !queryPayload.job.artifactId) {
    throw new Error("Mock music job did not complete");
  }

  const audio = await fetch(`${parsed.origin}/api/artifacts/${encodeURIComponent(ttsPayload.artifacts[0].id)}/audio`);
  if (audio.headers.get("content-type") !== "audio/wav") throw new Error("Mock audio content type is wrong");
  if ((await audio.arrayBuffer()).byteLength < 44) throw new Error("Mock audio is not a WAV payload");

  console.log("UI preview smoke passed: loopback, mock APIs, TTS streaming, Music, and WAV playback payload.");
} finally {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGTERM");
    await new Promise((resolve) => {
      const timer = setTimeout(resolve, 3000);
      child.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

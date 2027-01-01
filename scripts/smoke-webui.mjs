import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";

const root = process.env.STEPAUDIO_SMOKE_ROOT
  ? path.resolve(process.env.STEPAUDIO_SMOKE_ROOT)
  : fileURLToPath(new URL("../", import.meta.url));
const home = await mkdtemp(path.join(tmpdir(), "stepaudio-webui-smoke-"));
const env = { ...process.env, STEPAUDIO_HOME: home, STEPFUN_API_KEY: "smoke-fake-host-key" };
delete env.STEPAUDIO_CONFIG_PATH;
delete env.STEPAUDIO_API_KEY;
const child = spawn(process.execPath, [path.join(root, "dist/webui/server.mjs"), "--no-open"], {
  cwd: root,
  env,
  stdio: ["ignore", "pipe", "pipe"],
});
let stderr = "";
child.stderr.on("data", (chunk) => {
  stderr += chunk.toString();
});

try {
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("WebUI startup timed out")), 10_000);
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => {
      clearTimeout(timer);
      lines.close();
      resolve(line);
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`WebUI exited early (${code ?? "unknown"}): ${stderr}`));
    });
  });
  const parsed = new URL(url);
  if (parsed.hostname !== "127.0.0.1") throw new Error("WebUI did not bind to loopback");
  const shell = await fetch(`${parsed.origin}/`);
  if (!shell.ok || !shell.headers.get("content-type")?.includes("text/html")) {
    throw new Error("WebUI static shell is missing");
  }
  const token = new URLSearchParams(parsed.hash.slice(1)).get("token");
  if (!token) throw new Error("WebUI URL did not contain a one-time ticket");
  const session = await fetch(`${parsed.origin}/api/session`, {
    method: "POST",
    headers: { origin: parsed.origin, "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  if (session.status !== 200) throw new Error("Ticket exchange failed");
  const cookie = session.headers.get("set-cookie")?.split(";")[0];
  if (!cookie) throw new Error("Session cookie was not set");
  const status = await fetch(`${parsed.origin}/api/status`, { headers: { cookie } });
  if (status.status !== 200) throw new Error("Authenticated status request failed");
  const payload = await status.json();
  if (!payload.auth?.configured) throw new Error("Host credential was not visible to WebUI");
  if (JSON.stringify(payload).includes("smoke-fake-host-key")) throw new Error("Credential leaked");
  console.log("WebUI stdio smoke passed: loopback bind, ticket exchange, session cookie, authenticated status.");
} finally {
  child.kill("SIGTERM");
  await new Promise((resolve) => child.once("close", resolve));
  await rm(home, { recursive: true, force: true });
}

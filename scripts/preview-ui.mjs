import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("../", import.meta.url));
const args = process.argv.slice(2);
let port = 4178;
let open = true;
let region = process.env["STEPAUDIO_PREVIEW_REGION"] ?? "domestic";
let route = process.env["STEPAUDIO_PREVIEW_ROUTE"] ?? "step_plan";
let tab;

for (let index = 0; index < args.length; index += 1) {
  const argument = args[index];
  if (argument === "--no-open") open = false;
  else if (argument === "--port") port = Number(args[++index]);
  else if (argument?.startsWith("--port=")) port = Number(argument.slice("--port=".length));
  else if (argument === "--region") region = args[++index] ?? region;
  else if (argument?.startsWith("--region=")) region = argument.slice("--region=".length);
  else if (argument === "--route") route = args[++index] ?? route;
  else if (argument?.startsWith("--route=")) route = argument.slice("--route=".length);
  else if (argument === "--tab") tab = args[++index];
  else if (argument?.startsWith("--tab=")) tab = argument.slice("--tab=".length);
  else throw new Error(`Unknown preview argument: ${argument}`);
}

if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be 0–65535");
if (region !== "domestic" && region !== "overseas") throw new Error("--region must be domestic or overseas");
if (route !== "step_plan" && route !== "pay_as_you_go") throw new Error("--route must be step_plan or pay_as_you_go");
if (tab && !/^[a-z][a-z-]{0,31}$/u.test(tab)) throw new Error("--tab must be a lowercase tab name");

function previewUrl(actualPort) {
  const url = new URL(`http://127.0.0.1:${actualPort}/`);
  url.searchParams.set("region", region);
  url.searchParams.set("route", route);
  if (tab) url.searchParams.set("tab", tab);
  return url.href;
}

function copyToClipboard(value) {
  if (process.platform !== "win32") return;
  const child = spawn("clip", [], { stdio: ["pipe", "ignore", "ignore"] });
  child.on("error", () => undefined);
  child.stdin.end(value);
}

function openBrowser(url) {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const childArgs = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, childArgs, { detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}

async function existingPreview() {
  if (port === 0) return undefined;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/status`, {
      signal: AbortSignal.timeout(1200),
    });
    if (response.ok && response.headers.get("x-stepaudio-preview") === "mock") {
      return previewUrl(port);
    }
  } catch {
    return undefined;
  }
  return undefined;
}

const runningUrl = await existingPreview();
if (runningUrl) {
  console.log(`PREVIEW_URL=${runningUrl}`);
  console.log("UI preview is already running; reused the existing Mock server.");
  copyToClipboard(runningUrl);
  if (open) openBrowser(runningUrl);
  process.exit(0);
}

const server = await createServer({
  configFile: path.join(root, "web", "vite.preview.config.ts"),
  root: path.join(root, "web"),
  server: { host: "127.0.0.1", port, strictPort: true, open: false },
});

await server.listen();
const address = server.httpServer?.address();
if (!address || typeof address === "string") throw new Error("UI preview did not expose a TCP address");
const url = previewUrl(address.port);
console.log(`PREVIEW_URL=${url}`);
console.log("UI Preview Mock is ready. No real StepAudio API calls will be made.");
copyToClipboard(url);
if (open) openBrowser(url);

let stopping = false;
const stop = async () => {
  if (stopping) return;
  stopping = true;
  await server.close();
  process.exit(0);
};
process.once("SIGINT", () => void stop());
process.once("SIGTERM", () => void stop());

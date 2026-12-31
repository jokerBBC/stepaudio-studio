import { spawn } from "node:child_process";
import { homedir } from "node:os";
import path from "node:path";
import { Studio } from "../core/studio.js";
import { WorkbenchServer } from "./server.js";

interface CliOptions {
  port: number;
  noOpen: boolean;
  profile?: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const options: CliOptions = { port: 0, noOpen: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]!;
    if (argument === "--no-open") options.noOpen = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (argument === "--port") {
      const value = Number(argv[++index]);
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error("--port 必须是 0–65535");
      options.port = value;
    } else if (argument.startsWith("--port=")) {
      const value = Number(argument.slice("--port=".length));
      if (!Number.isInteger(value) || value < 0 || value > 65535) throw new Error("--port 必须是 0–65535");
      options.port = value;
    } else if (argument === "--profile") {
      const value = argv[++index];
      if (!value) throw new Error("--profile 缺少值");
      options.profile = value;
    } else if (argument.startsWith("--profile=")) {
      options.profile = argument.slice("--profile=".length);
    } else {
      throw new Error(`未知参数：${argument}`);
    }
  }
  if (options.profile && !/^[a-zA-Z0-9_-]{1,64}$/.test(options.profile)) {
    throw new Error("--profile 只能包含字母、数字、下划线和连字符");
  }
  return options;
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url];
  const child = spawn(command, args, { detached: true, stdio: "ignore" });
  child.on("error", () => undefined);
  child.unref();
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("用法：node dist/webui/server.mjs [--port 0] [--no-open] [--profile name]");
    return;
  }
  const baseHome = process.env["STEPAUDIO_HOME"] ?? path.join(homedir(), ".stepaudio-studio");
  const configuredHome = process.env["STEPAUDIO_CONFIG_PATH"]
    ? path.dirname(path.resolve(process.env["STEPAUDIO_CONFIG_PATH"]))
    : undefined;
  const home = configuredHome ?? (options.profile ? path.join(baseHome, "profiles", options.profile) : baseHome);
  const studio = new Studio({ home });
  await studio.initialize();
  const server = new WorkbenchServer({ studio, port: options.port });
  await server.start();
  const url = server.openUrl();
  console.log(url);
  console.log("警告：URL 含一次性票据，请勿分享。工作台只监听 127.0.0.1。");
  if (!options.noOpen) openBrowser(url);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await server.stop();
    process.exit(0);
  };
  process.once("SIGINT", () => void stop());
  process.once("SIGTERM", () => void stop());
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "工作台启动失败。");
  process.exitCode = 1;
});

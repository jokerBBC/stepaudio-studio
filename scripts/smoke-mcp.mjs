import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = process.env.STEPAUDIO_SMOKE_ROOT
  ? path.resolve(process.env.STEPAUDIO_SMOKE_ROOT)
  : fileURLToPath(new URL("../", import.meta.url));
const home = await mkdtemp(path.join(tmpdir(), "stepaudio-mcp-smoke-"));
const fakeHostKey = "smoke-host-key-not-a-real-credential";
const baseEnv = { ...getDefaultEnvironment() };
delete baseEnv.STEPAUDIO_CONFIG_PATH;
delete baseEnv.STEPAUDIO_API_KEY;

async function withClient(env, run) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(root, "dist/mcp/server.mjs")],
    cwd: root,
    env,
    stderr: "pipe",
  });
  const client = new Client({ name: "stepaudio-smoke", version: "0.1.0" });
  try {
    await client.connect(transport);
    await run(client);
  } finally {
    await client.close();
  }
}

try {
  await withClient(
    { ...baseEnv, STEPAUDIO_HOME: home, STEPFUN_API_KEY: fakeHostKey },
    async (client) => {
      const tools = await client.listTools();
      const names = tools.tools.map((tool) => tool.name).sort();
      const expected = ["tts_synthesize", "gen_generate_audio", "music_submit", "music_query", "asr_transcribe", "voice_clone_preview", "voice_clone_create", "voice_design_preview", "voice_test", "voices_list", "workbench_open", "workbench_status", "workbench_stop"].sort();
      if (JSON.stringify(names) !== JSON.stringify(expected)) throw new Error("Unexpected MCP tool list");
      const status = await client.callTool({ name: "workbench_status", arguments: {} });
      if (status.isError) throw new Error("workbench_status failed");
      if (JSON.stringify(status).includes(fakeHostKey)) throw new Error("Credential leaked in tool result");
      if (!JSON.stringify(status).includes('"configured":true')) throw new Error("Host credential was not injected");
      const opened = await client.callTool({ name: "workbench_open", arguments: {} });
      if (opened.isError) throw new Error("workbench_open failed");
      const openedUrl = opened.structuredContent?.url;
      if (typeof openedUrl !== "string" || new URL(openedUrl).hostname !== "127.0.0.1") {
        throw new Error("workbench_open did not return a loopback URL");
      }
      const stopped = await client.callTool({ name: "workbench_stop", arguments: {} });
      if (!stopped.structuredContent?.stopped) throw new Error("workbench_stop failed");
    },
  );

  await withClient({ ...baseEnv, STEPAUDIO_HOME: home }, async (client) => {
    const result = await client.callTool({
      name: "tts_synthesize",
      arguments: { text: "未登录测试", candidate_count: 1 },
    });
    if (!result.isError || !JSON.stringify(result).includes("AUTH_REQUIRED")) {
      throw new Error("Missing-login path did not return AUTH_REQUIRED");
    }
  });

  console.log("MCP stdio smoke passed: initialize, tools/list, host env injection, missing-auth error.");
} finally {
  await rm(home, { recursive: true, force: true });
}

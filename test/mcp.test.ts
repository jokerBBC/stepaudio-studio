import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Studio } from "../src/core/studio.js";
import { createStudioMcpServer, type StudioMcpServer } from "../src/mcp/server.js";

describe("MCP handshake and M3 tools", () => {
  let root: string;
  let studio: Studio;
  let runtime: StudioMcpServer;
  let client: Client;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), "stepaudio-mcp-test-"));
    studio = new Studio({ home: path.join(root, "home"), env: {} });
    await studio.initialize();
    runtime = await createStudioMcpServer(studio);
    client = new Client({ name: "stepaudio-test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([runtime.mcp.connect(serverTransport), client.connect(clientTransport)]);
  });

  afterEach(async () => {
    await client.close();
    await runtime.close();
    await rm(root, { recursive: true, force: true });
  });

  it("initializes and lists exactly the M3 tools", async () => {
    const result = await client.listTools();
    expect(result.tools.map((tool) => tool.name).sort()).toEqual(
      ["tts_synthesize", "gen_generate_audio", "music_submit", "music_query", "asr_transcribe", "voice_clone_preview", "voice_clone_create", "voice_design_preview", "voice_test", "voices_list", "workbench_open", "workbench_status", "workbench_stop"].sort(),
    );
    expect(result.tools.find((tool) => tool.name === "tts_synthesize")?.inputSchema).toBeTruthy();
  });

  it("returns the built-in voice catalog without requiring login", async () => {
    const result = await client.callTool({ name: "voices_list", arguments: { query: "温暖" } });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({ count: 1, source: "builtin" });
  });

  it("returns a clear authentication error without contacting upstream", async () => {
    const result = await client.callTool({
      name: "tts_synthesize",
      arguments: { text: "你好", candidate_count: 1 },
    });
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: {
        code: "AUTH_REQUIRED",
        retryable: false,
        possible_causes: expect.any(Array),
        solutions: expect.any(Array),
      },
    });
    expect(JSON.stringify(result.structuredContent)).not.toContain("mcp-host-secret");
  });

  it("reports host authentication as configured without exposing the key", async () => {
    await runtime.close();
    studio = new Studio({
      home: path.join(root, "home-authenticated"),
      env: { STEPFUN_API_KEY: "mcp-host-secret" },
    });
    await studio.initialize();
    runtime = await createStudioMcpServer(studio);
    client = new Client({ name: "stepaudio-test-client", version: "0.1.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([runtime.mcp.connect(serverTransport), client.connect(clientTransport)]);

    const result = await client.callTool({ name: "workbench_status", arguments: {} });
    expect(result.structuredContent).toMatchObject({
      running: false,
      auth: { configured: true, authMode: "host_login", route: "step_plan", source: "host" },
    });
    expect(JSON.stringify(result)).not.toContain("mcp-host-secret");
  });

  it("opens a loopback workbench, exchanges its ticket, and stops it", async () => {
    const opened = await client.callTool({ name: "workbench_open", arguments: {} });
    expect(opened.isError).not.toBe(true);
    const structured = opened.structuredContent as { url?: unknown } | undefined;
    const url = structured?.url;
    expect(typeof url).toBe("string");
    const parsed = new URL(url as string);
    expect(parsed.hostname).toBe("127.0.0.1");
    const token = new URLSearchParams(parsed.hash.slice(1)).get("token");
    expect(token).toBeTruthy();

    const origin = parsed.origin;
    const session = await fetch(`${origin}/api/session`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    expect(session.status).toBe(200);
    const setCookie = session.headers.get("set-cookie");
    expect(setCookie).toContain("HttpOnly");
    const cookie = setCookie!.split(";")[0]!;
    const status = await fetch(`${origin}/api/status`, { headers: { cookie } });
    expect(status.status).toBe(200);

    const stopped = await client.callTool({ name: "workbench_stop", arguments: {} });
    expect(stopped.structuredContent).toMatchObject({ stopped: true, running: false });
    await expect(fetch(`${origin}/api/status`, { headers: { cookie } })).rejects.toThrow();
  });
});

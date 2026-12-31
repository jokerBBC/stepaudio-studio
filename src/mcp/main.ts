import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { asStudioError } from "../core/errors.js";
import { Studio } from "../core/studio.js";
import { createStudioMcpServer } from "./server.js";

async function main(): Promise<void> {
  const studio = new Studio();
  await studio.initialize();
  const runtime = await createStudioMcpServer(studio);
  await runtime.mcp.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  const normalized = asStudioError(error);
  console.error(`[stepaudio-studio] ${normalized.code}: ${normalized.message}`);
  process.exitCode = 1;
});

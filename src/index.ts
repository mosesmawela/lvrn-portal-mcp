#!/usr/bin/env node
/**
 * LVRN Portal MCP — stdio entry point (for Claude Desktop / Claude Code).
 * Talk to the label + artist portals: submissions, messages, planner, splits.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerAllTools } from "./core/tools.js";
import { getSupabase, READONLY } from "./core/supabase.js";

async function main(): Promise<void> {
  try {
    getSupabase(); // fail fast if env is missing
  } catch (e) {
    console.error(String(e));
    process.exit(1);
  }

  const server = new McpServer({ name: "lvrn-portal-mcp-server", version: "1.0.0" });
  registerAllTools(server);

  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`lvrn-portal MCP running via stdio${READONLY ? " [READ-ONLY]" : ""}`);
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});

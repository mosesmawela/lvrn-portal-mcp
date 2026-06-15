#!/usr/bin/env node
/**
 * LVRN Portal MCP — Streamable HTTP entry point.
 * For non-Claude / remote MCP clients (Gemini CLI, Cursor, hosted use, etc.).
 * Stateless: a fresh server + transport per request.
 *
 * Optional auth: set LVRN_MCP_TOKEN and clients must send
 *   Authorization: Bearer <token>
 */
import express, { type Request, type Response } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { registerAllTools } from "./core/tools.js";
import { getSupabase, READONLY } from "./core/supabase.js";

async function main(): Promise<void> {
  try {
    getSupabase();
  } catch (e) {
    console.error(String(e));
    process.exit(1);
  }

  const TOKEN = process.env.LVRN_MCP_TOKEN;
  const app = express();
  app.use(express.json());

  app.get("/health", (_req: Request, res: Response) => {
    res.json({ ok: true, readonly: READONLY });
  });

  app.post("/mcp", async (req: Request, res: Response) => {
    if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`) {
      res.status(401).json({ jsonrpc: "2.0", error: { code: -32001, message: "Unauthorized" }, id: null });
      return;
    }
    // New server + transport per request → stateless, no request-id collisions.
    const server = new McpServer({ name: "lvrn-portal-mcp-server", version: "1.0.0" });
    registerAllTools(server);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
    });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });

  const port = parseInt(process.env.PORT || "8787", 10);
  app.listen(port, () => {
    console.error(`lvrn-portal MCP (HTTP) on http://localhost:${port}/mcp${READONLY ? " [READ-ONLY]" : ""}${TOKEN ? " [token required]" : ""}`);
  });
}

main().catch((error) => {
  console.error("Server error:", error);
  process.exit(1);
});

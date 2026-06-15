# LVRN Portal MCP

Talk to the **LVRN A&R submission portal** straight from your AI — list and triage
submissions, reply to artists, schedule releases, manage splits. Works with
**Claude** (Desktop / Code) and **any other MCP-capable model** (Gemini CLI,
Cursor, etc.) via two transports that share the same tools.

> Backed by the portal's Supabase project using the **service-role key** — keep
> it local. Set `LVRN_MCP_READONLY=1` for a safe, read-only setup.

---

## What you can do

| Tool | What it does |
|---|---|
| `lvrn_list_submissions` | List the inbox (filter by status / portal / text) |
| `lvrn_get_submission` | Full detail of one submission (incl. EP/Album tracks + contributors) |
| `lvrn_set_status` | Move a submission: pending → reviewing → shortlisted → signed / rejected |
| `lvrn_score_submission` | Set A&R scores (song / branding / star / fit / viral) |
| `lvrn_list_messages` / `lvrn_reply_to_artist` | Read a thread; reply to the artist as LVRN A&R |
| `lvrn_list_plans` / `lvrn_add_plan` / `lvrn_delete_plan` | Release & marketing planner |
| `lvrn_list_catalog` / `lvrn_set_agreement_status` | Splits & publishing catalog |
| `lvrn_scoreboard` | Snapshot: totals, 7-day, in-queue, signed |

---

## 1. Install

```bash
git clone https://github.com/mosesmawela/lvrn-portal-mcp
cd lvrn-portal-mcp
npm install
npm run build
```

You'll need two values from **Supabase → Project Settings → API**:
`LVRN_SUPABASE_URL` and the **service_role** key (`LVRN_SUPABASE_SERVICE_KEY`).

---

## 2a. Use with **Claude Code** (CLI)

```bash
claude mcp add lvrn-portal \
  --env LVRN_SUPABASE_URL=https://YOUR-PROJECT.supabase.co \
  --env LVRN_SUPABASE_SERVICE_KEY=YOUR_SERVICE_ROLE_KEY \
  -- node /ABSOLUTE/PATH/lvrn-portal-mcp/dist/index.js
```

## 2b. Use with **Claude Desktop**

Settings → Developer → Edit Config, add to `mcpServers`:

```json
{
  "mcpServers": {
    "lvrn-portal": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/lvrn-portal-mcp/dist/index.js"],
      "env": {
        "LVRN_SUPABASE_URL": "https://YOUR-PROJECT.supabase.co",
        "LVRN_SUPABASE_SERVICE_KEY": "YOUR_SERVICE_ROLE_KEY"
      }
    }
  }
}
```
Restart Claude Desktop. (Add `"LVRN_MCP_READONLY": "1"` to that `env` block for read-only.)

## 2c. Use with **other models** (Gemini CLI, Cursor, …)

Any MCP client that runs a local command works the same way — point it at
`node /ABSOLUTE/PATH/lvrn-portal-mcp/dist/index.js` with the two env vars.

**Gemini CLI** — add to `~/.gemini/settings.json`:
```json
{ "mcpServers": { "lvrn-portal": {
  "command": "node",
  "args": ["/ABSOLUTE/PATH/lvrn-portal-mcp/dist/index.js"],
  "env": { "LVRN_SUPABASE_URL": "https://YOUR-PROJECT.supabase.co", "LVRN_SUPABASE_SERVICE_KEY": "YOUR_SERVICE_ROLE_KEY" }
}}}
```

**Hosted / HTTP** (shared endpoint for the whole team or remote clients):
```bash
cp .env.example .env   # fill in keys; optionally set LVRN_MCP_TOKEN + PORT
npm run start:http     # serves POST http://localhost:8787/mcp
```
Point an HTTP-capable MCP client at `http://<host>:8787/mcp` (send
`Authorization: Bearer <LVRN_MCP_TOKEN>` if you set one).

---

## Safety

- **Service-role key bypasses RLS** — only run this where you trust the operator.
- `LVRN_MCP_READONLY=1` disables every write tool (set status / reply / plans / splits).
- Destructive tools (`lvrn_delete_plan`) are flagged `destructiveHint` so clients can confirm first.

## Test
```bash
npx @modelcontextprotocol/inspector node dist/index.js
```

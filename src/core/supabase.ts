import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * Supabase client built from env. Uses the service-role key so the team can
 * read AND write across the portal (bypasses RLS). Keep the key local — it is
 * never read from anywhere but the process environment.
 *
 * Required env:
 *   LVRN_SUPABASE_URL          - https://<project>.supabase.co
 *   LVRN_SUPABASE_SERVICE_KEY  - service_role key (Project Settings → API)
 * Optional env:
 *   LVRN_MCP_READONLY=1        - hard-disable every write tool
 */
let _client: SupabaseClient | null = null;

export function getSupabase(): SupabaseClient {
  if (_client) return _client;
  const url = process.env.LVRN_SUPABASE_URL;
  const key = process.env.LVRN_SUPABASE_SERVICE_KEY;
  if (!url || !key) {
    throw new Error(
      "Missing LVRN_SUPABASE_URL or LVRN_SUPABASE_SERVICE_KEY. Set them in your environment (see .env.example)."
    );
  }
  _client = createClient(url, key, { auth: { persistSession: false } });
  return _client;
}

export const READONLY = process.env.LVRN_MCP_READONLY === "1";

/** Guard used by every write tool. Returns an error result if read-only. */
export function writeBlocked(): { content: { type: "text"; text: string }[] } | null {
  if (READONLY) {
    return {
      content: [
        { type: "text", text: "Error: this MCP is in READ-ONLY mode (LVRN_MCP_READONLY=1). Writes are disabled." },
      ],
    };
  }
  return null;
}

/** Uniform JSON-text result. (No structuredContent — tools don't declare an
 *  outputSchema, and returning structuredContent without one errors on some
 *  SDK versions.) */
export function ok(data: unknown, text?: string) {
  return { content: [{ type: "text" as const, text: text ?? JSON.stringify(data, null, 2) }] };
}

export function fail(message: string) {
  return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
}

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { getSupabase, ok, fail, writeBlocked } from "./supabase.js";

const STATUSES = ["pending", "reviewing", "shortlisted", "signed", "rejected"] as const;
const PLAN_TYPES = ["release", "content", "marketing", "milestone", "note", "event"] as const;
const PLAN_STATUSES = ["planned", "in-progress", "done", "cancelled"] as const;
const AGREEMENT = ["pending", "sent", "signed"] as const;

/** Flatten a submission row for compact output. */
function flattenSubmission(r: any) {
  const p = r.payload ?? {};
  return {
    id: r.id,
    createdAt: r.created_at,
    artist: r.artist_name ?? p.artistName,
    track: r.track_name ?? p.trackName,
    project: r.project_name ?? p.projectName ?? p.projectTitle,
    genre: r.genre ?? p.genre,
    portal: r.target_artist,
    status: r.status,
    releaseType: p.releaseType ?? p.productType ?? "Single",
    releaseDate: r.release_date ?? p.releaseDate,
    contactEmail: r.contact_email ?? p.contactEmail,
    scores: r.analysis?.scores ?? null,
  };
}

export function registerAllTools(server: McpServer): void {
  const sb = () => getSupabase();

  // ───────────────────────── Submissions ─────────────────────────
  server.registerTool(
    "lvrn_list_submissions",
    {
      title: "List submissions",
      description:
        "List submissions in the LVRN inbox, newest first. Filter by status, portal (artist slug), or a text query against artist/track. Returns compact rows; use lvrn_get_submission for full detail.",
      inputSchema: {
        status: z.enum(STATUSES).optional().describe("Filter by pipeline status"),
        portal: z.string().optional().describe("Filter by artist portal slug, e.g. 'ciza'"),
        q: z.string().optional().describe("Text search across artist + track name"),
        limit: z.number().int().min(1).max(200).default(50),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ status, portal, q, limit }) => {
      try {
        let query = sb().from("submissions").select("*").order("created_at", { ascending: false }).limit(limit);
        if (status) query = query.eq("status", status);
        if (portal) query = query.eq("target_artist", portal);
        const { data, error } = await query;
        if (error) return fail(error.message);
        let rows = (data ?? []).map(flattenSubmissionSafe);
        if (q) {
          const needle = q.toLowerCase();
          rows = rows.filter((r) => `${r.artist ?? ""} ${r.track ?? ""}`.toLowerCase().includes(needle));
        }
        return ok({ count: rows.length, submissions: rows });
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_get_submission",
    {
      title: "Get submission",
      description:
        "Get the full detail of one submission by id — including the complete payload (all form fields, EP/Album tracks, contributors) and any A&R analysis/scores.",
      inputSchema: { id: z.string().describe("Submission id (uuid)") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id }) => {
      try {
        const { data, error } = await sb().from("submissions").select("*").eq("id", id).single();
        if (error) return fail(error.message);
        return ok({ ...flattenSubmissionSafe(data), payload: data.payload ?? {}, analysis: data.analysis ?? null, audioUrl: data.audio_url ?? null });
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_set_status",
    {
      title: "Set submission status",
      description:
        "Move a submission through the A&R pipeline. Statuses: pending → reviewing → shortlisted → signed, or rejected. Optionally attach a short note (recorded in the submission's A&R notes).",
      inputSchema: {
        id: z.string().describe("Submission id (uuid)"),
        status: z.enum(STATUSES).describe("New pipeline status"),
        note: z.string().max(500).optional().describe("Optional A&R note about the decision"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, status, note }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      try {
        const patch: Record<string, unknown> = { status };
        if (note) {
          const { data: cur } = await sb().from("submissions").select("analysis").eq("id", id).single();
          const analysis = (cur?.analysis ?? {}) as Record<string, any>;
          const history = Array.isArray(analysis.history) ? analysis.history : [];
          history.push({ by: "MCP", at: new Date().toISOString(), status, note });
          patch.analysis = { ...analysis, history: history.slice(-50) };
        }
        const { error } = await sb().from("submissions").update(patch).eq("id", id);
        if (error) return fail(error.message);
        return ok({ id, status, note: note ?? null }, `✓ ${id} → ${status}${note ? ` (${note})` : ""}`);
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_score_submission",
    {
      title: "Score submission",
      description:
        "Set A&R scores (0–10) for a submission. Any omitted dimension is left unchanged. Dimensions: songQuality, branding, starPotential, marketFit, viralPotential.",
      inputSchema: {
        id: z.string(),
        songQuality: z.number().min(0).max(10).optional(),
        branding: z.number().min(0).max(10).optional(),
        starPotential: z.number().min(0).max(10).optional(),
        marketFit: z.number().min(0).max(10).optional(),
        viralPotential: z.number().min(0).max(10).optional(),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ id, ...scores }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      try {
        const { data: cur, error: e1 } = await sb().from("submissions").select("analysis").eq("id", id).single();
        if (e1) return fail(e1.message);
        const analysis = (cur?.analysis ?? {}) as Record<string, any>;
        const merged = { ...(analysis.scores ?? {}), ...Object.fromEntries(Object.entries(scores).filter(([, v]) => v !== undefined)) };
        const { error } = await sb().from("submissions").update({ analysis: { ...analysis, scores: merged } }).eq("id", id);
        if (error) return fail(error.message);
        return ok({ id, scores: merged });
      } catch (e) { return fail(String(e)); }
    }
  );

  // ───────────────────────── Messages ─────────────────────────
  server.registerTool(
    "lvrn_list_messages",
    {
      title: "List messages",
      description:
        "List the conversation for one thread. Provide EITHER submissionId (a per-submission thread) OR portalSlug (the artist's always-on portal chat). Oldest first.",
      inputSchema: {
        submissionId: z.string().optional(),
        portalSlug: z.string().optional(),
      },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ submissionId, portalSlug }) => {
      if (!submissionId && !portalSlug) return fail("Provide submissionId or portalSlug.");
      try {
        let q = sb().from("submission_messages").select("*").order("created_at", { ascending: true });
        q = submissionId ? q.eq("submission_id", submissionId) : q.eq("portal_slug", portalSlug!);
        const { data, error } = await q;
        if (error) return fail(error.message);
        return ok({ count: data?.length ?? 0, messages: (data ?? []).map((m: any) => ({ at: m.created_at, from: m.author_role, name: m.author_name, body: m.body, read: !!m.read_at })) });
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_reply_to_artist",
    {
      title: "Reply to artist",
      description:
        "Send a message to an artist as LVRN A&R. Provide EITHER submissionId OR portalSlug. The artist sees it instantly in their portal chat.",
      inputSchema: {
        body: z.string().min(1).max(2000).describe("Message text"),
        submissionId: z.string().optional(),
        portalSlug: z.string().optional(),
        authorName: z.string().optional().describe("Display name (default 'LVRN A&R')"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ body, submissionId, portalSlug, authorName }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      if (!submissionId && !portalSlug) return fail("Provide submissionId or portalSlug.");
      try {
        const { data, error } = await sb().from("submission_messages").insert({
          submission_id: submissionId ?? null,
          portal_slug: submissionId ? null : portalSlug,
          author_role: "ar",
          author_name: authorName ?? "LVRN A&R",
          body: body.trim(),
        }).select("*").single();
        if (error) return fail(error.message);
        return ok({ sent: true, id: data.id }, "✓ Reply sent to artist.");
      } catch (e) { return fail(String(e)); }
    }
  );

  // ───────────────────────── Planner ─────────────────────────
  server.registerTool(
    "lvrn_list_plans",
    {
      title: "List planner items",
      description: "List release/content/marketing planner items, by date. Optionally filter to one portal slug.",
      inputSchema: { portalSlug: z.string().optional() },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ portalSlug }) => {
      try {
        let q = sb().from("plans").select("*").order("date", { ascending: true }).limit(1000);
        if (portalSlug) q = q.eq("portal_slug", portalSlug);
        const { data, error } = await q;
        if (error) return fail(error.message);
        return ok({ count: data?.length ?? 0, plans: (data ?? []).map((p: any) => ({ id: p.id, date: p.date, type: p.type, title: p.title, status: p.status, portal: p.portal_slug, notes: p.notes })) });
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_add_plan",
    {
      title: "Add planner item",
      description: "Add a release/content/marketing item to the planner calendar for an artist on a given date.",
      inputSchema: {
        portalSlug: z.string().describe("Artist slug the item belongs to"),
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe("YYYY-MM-DD"),
        type: z.enum(PLAN_TYPES).default("release"),
        title: z.string().min(1),
        notes: z.string().optional(),
        status: z.enum(PLAN_STATUSES).default("planned"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async ({ portalSlug, date, type, title, notes, status }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      try {
        const { data, error } = await sb().from("plans").insert({
          portal_slug: portalSlug, date, type, title: title.trim(), notes: notes ?? null, status, created_by: "MCP",
        }).select("*").single();
        if (error) return fail(error.message);
        return ok({ id: data.id, title: data.title, date: data.date }, `✓ Added "${title}" on ${date}`);
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_delete_plan",
    {
      title: "Delete planner item",
      description: "Permanently delete a planner item by id. This cannot be undone.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ id }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      try {
        const { error } = await sb().from("plans").delete().eq("id", id);
        if (error) return fail(error.message);
        return ok({ deleted: id }, `✓ Deleted plan ${id}`);
      } catch (e) { return fail(String(e)); }
    }
  );

  // ───────────────────────── Splits ─────────────────────────
  server.registerTool(
    "lvrn_list_catalog",
    {
      title: "List splits catalog",
      description: "List songs in the Splits & Publishing catalog with their contributors and agreement status.",
      inputSchema: { artist: z.string().optional().describe("Filter by artist name (partial match)") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ artist }) => {
      try {
        const [{ data: songs, error: e1 }, { data: contribs, error: e2 }] = await Promise.all([
          sb().from("song_credits").select("*").order("artist_name"),
          sb().from("song_contributors").select("*"),
        ]);
        if (e1) return fail(e1.message);
        if (e2) return fail(e2.message);
        const bySong = new Map<string, any[]>();
        (contribs ?? []).forEach((c: any) => { (bySong.get(c.song_id) ?? bySong.set(c.song_id, []).get(c.song_id)!).push(c); });
        let list = (songs ?? []).map((s: any) => ({
          id: s.id, artist: s.artist_name, title: s.song_title, status: s.status,
          contributors: (bySong.get(s.id) ?? []).map((c: any) => ({ name: c.stage_name || c.legal_name, role: c.role, master: c.master_pct, pub: c.publishing_pct, agreement: c.agreement_status })),
        }));
        if (artist) { const n = artist.toLowerCase(); list = list.filter((s) => (s.artist ?? "").toLowerCase().includes(n)); }
        return ok({ count: list.length, songs: list });
      } catch (e) { return fail(String(e)); }
    }
  );

  server.registerTool(
    "lvrn_set_agreement_status",
    {
      title: "Set contributor agreement status",
      description: "Update one contributor's split-agreement status: pending, sent, or signed.",
      inputSchema: { contributorId: z.string(), status: z.enum(AGREEMENT) },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async ({ contributorId, status }) => {
      const blocked = writeBlocked(); if (blocked) return blocked;
      try {
        const { error } = await sb().from("song_contributors").update({ agreement_status: status }).eq("id", contributorId);
        if (error) return fail(error.message);
        return ok({ contributorId, status }, `✓ Agreement → ${status}`);
      } catch (e) { return fail(String(e)); }
    }
  );

  // ───────────────────────── Stats ─────────────────────────
  server.registerTool(
    "lvrn_scoreboard",
    {
      title: "Scoreboard",
      description: "A&R snapshot: total submissions, counts by status, in-queue (pending+reviewing), and signed count.",
      inputSchema: {},
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const { data, error } = await sb().from("submissions").select("status, created_at").limit(2000);
        if (error) return fail(error.message);
        const byStatus: Record<string, number> = {};
        const weekAgo = Date.now() - 7 * 864e5;
        let last7 = 0;
        for (const r of data ?? []) {
          byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
          if (+new Date(r.created_at) > weekAgo) last7++;
        }
        return ok({ total: data?.length ?? 0, last7, inQueue: (byStatus.pending ?? 0) + (byStatus.reviewing ?? 0), signed: byStatus.signed ?? 0, byStatus });
      } catch (e) { return fail(String(e)); }
    }
  );
}

// Safe wrapper so a malformed row never throws the whole list.
function flattenSubmissionSafe(r: any): ReturnType<typeof flattenSubmission> {
  try {
    return flattenSubmission(r);
  } catch {
    return { id: r?.id, createdAt: r?.created_at, artist: undefined, track: undefined, project: undefined, genre: undefined, portal: r?.target_artist, status: r?.status, releaseType: "Single", releaseDate: undefined, contactEmail: undefined, scores: null };
  }
}

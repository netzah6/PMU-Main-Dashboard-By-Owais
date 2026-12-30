import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken } from "@/lib/ghl-app";
import { normalizeOwnerKey } from "@/lib/normalizers";
import type { BoardWoman } from "@/lib/booking-women";

/* The studio's paying clients, read live from her GHL board (owner 12/30/2026,
   INBOX 390 → 393): every woman whose card sits in Deposit Collected, Session
   Done or 5 Stars Google Review — the same "real client" stages the Meta
   RealClient event uses (lib/stage-conversion). The owner counts clients this
   way; a woman whose calendar entry was cancelled or moved still paid, so the
   calendar alone undercounted (one studio: 36 by calendar, 46 on the board).
   Her kept calendar appointments since 06/01/2026 are added per woman as
   "N bookings". Read only: nothing is written anywhere. */

const BASE = "https://services.leadconnectorhq.com";
const SINCE = Date.UTC(2026, 5, 1);
const AHEAD_MS = 400 * 86400000;
const CHUNK_MS = 62 * 86400000; // GHL caps the events window at ~2 months
const MAX_PAGES = 20;           // 2,000 cards per stage
const PAYING_STAGE = /^\s*(deposit collected|session done|5 stars google review)/i;
const DROPPED = new Set(["cancelled", "canceled", "invalid"]);

export type BoardWomenResult =
  | { ok: true; women: BoardWoman[] }
  | { ok: false; error: string };

async function get(url: string, token: string, version: string): Promise<Response> {
  return fetch(url, { headers: { Authorization: `Bearer ${token}`, Version: version, Accept: "application/json" } });
}

const stageLabel = (name: string) =>
  /^\s*deposit/i.test(name) ? "Deposit collected" : /^\s*session/i.test(name) ? "Session done" : "5-star review";

export async function boardWomen(ownerName: string): Promise<BoardWomenResult> {
  // ghl_sync_status keys owners as the plain lower-case name (parentheses
  // kept: "client one (nickname)"); also try the normalized form.
  const keys = [...new Set([ownerName.trim().toLowerCase().replace(/\s+/g, " "), normalizeOwnerKey(ownerName)].filter(Boolean))];
  if (!keys.length) return { ok: false, error: "no owner" };
  const svc = createServiceClient();
  const { data: locRows, error } = await svc.from("ghl_sync_status").select("location_id").in("owner_key", keys).not("location_id", "is", null);
  if (error) return { ok: false, error: error.message };
  const locs = [...new Set(((locRows ?? []) as Array<{ location_id: string }>).map((r) => r.location_id))];
  if (!locs.length) return { ok: false, error: "no GHL account for this client" };

  const women = new Map<string, BoardWoman>();
  for (const loc of locs) {
    let tok = (await getAppLocationToken(loc)).token;
    if (!tok) return { ok: false, error: "no GHL access" };
    let pr = await get(`${BASE}/opportunities/pipelines?locationId=${loc}`, tok, "2021-07-28");
    if (pr.status === 401) {
      tok = (await getAppLocationToken(loc, true)).token;
      if (!tok) return { ok: false, error: "no GHL access" };
      pr = await get(`${BASE}/opportunities/pipelines?locationId=${loc}`, tok, "2021-07-28");
    }
    if (!pr.ok) return { ok: false, error: `pipelines ${pr.status}` };
    const pipelines = ((await pr.json()) as { pipelines?: Array<{ stages?: Array<{ id: string; name: string }> }> }).pipelines ?? [];
    const stages = pipelines.flatMap((p) => p.stages ?? []).filter((s) => PAYING_STAGE.test(s.name));
    // A board without these stages can't be counted this way — say so, never show 0.
    if (!stages.length) return { ok: false, error: "no paying stages on this board" };

    for (const st of stages) {
      let url = `${BASE}/opportunities/search?location_id=${loc}&pipeline_stage_id=${st.id}&limit=100`;
      for (let page = 0; page < MAX_PAGES && url; page++) {
        const r = await get(url, tok, "2021-07-28");
        if (!r.ok) return { ok: false, error: `cards ${r.status}` };
        const j = (await r.json()) as { opportunities?: Array<Record<string, unknown>>; meta?: { nextPageUrl?: string } };
        const opps = j.opportunities ?? [];
        for (const o of opps) {
          const status = String(o.status ?? "");
          if (status !== "open" && status !== "won") continue;
          const cid = String(o.contactId ?? "");
          if (!cid || women.has(cid)) continue;
          const c = (o.contact ?? {}) as Record<string, unknown>;
          women.set(cid, {
            contactId: cid,
            name: String(c.name ?? o.name ?? "").trim() || "—",
            stage: stageLabel(st.name),
            date: String(o.lastStageChangeAt ?? o.updatedAt ?? o.createdAt ?? ""),
            kept: 0,
            lastVisit: null,
          });
        }
        url = opps.length ? String(j.meta?.nextPageUrl ?? "") : "";
      }
    }

    // Kept appointments per woman (by contact, no phone look-ups needed).
    const cr = await get(`${BASE}/calendars/?locationId=${loc}`, tok, "2021-04-15");
    if (!cr.ok) continue; // the board count still stands; "N bookings" just stays 0
    const cals = ((await cr.json()) as { calendars?: Array<{ id: string }> }).calendars ?? [];
    const end = Date.now() + AHEAD_MS;
    for (const cal of cals) {
      for (let from = SINCE; from < end; from += CHUNK_MS) {
        const er = await get(`${BASE}/calendars/events?locationId=${loc}&calendarId=${cal.id}&startTime=${from}&endTime=${Math.min(from + CHUNK_MS, end)}`, tok, "2021-04-15");
        if (!er.ok) continue;
        for (const e of ((await er.json()) as { events?: Array<Record<string, unknown>> }).events ?? []) {
          const w = women.get(String(e.contactId ?? ""));
          if (!w) continue;
          if (DROPPED.has(String(e.appointmentStatus ?? e.appoinmentStatus ?? "").toLowerCase())) continue;
          w.kept++;
          const s = String(e.startTime ?? "");
          if (!w.lastVisit || s > w.lastVisit) w.lastVisit = s;
        }
      }
    }
  }
  return { ok: true, women: [...women.values()] };
}

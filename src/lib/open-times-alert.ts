import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { loadNormalRules } from "@/lib/alert-rules";

/* 📅 A live booking studio with NO open booking time in the next 4 days
   (owner yes 12/15/2026, Task 72, via Max). Gina's study (107 studios,
   13,137 picks since 09/15): a lead who can come within 0–4 days pays 5.3%
   of the time, 14+ days away 2.5% — about twice as often when it is soon.

   Once a day (the 7 AM ET sweep). Read only: GHL's free times for the
   booking page's own calendar (the same source the page shows), plus the
   appointments already on that calendar. Nothing is changed in GHL, and
   nothing is sent to anyone: a dashboard box only.

   Each box says which kind it is:
   - FULL   = 2+ real appointments already on the calendar in those 4 days:
              the artist is booked up (good news). No call needed; maybe ask
              for extra spots.
   - CLOSED = fewer than 2: no hours set / calendar closed / days off. This
              is the one that needs a call to the artist.
   The box also says when the next open time is (looked up 21 days ahead).

   What makes this normal (lib/alert-rules):
   - Paused / not-Live studios (Clients Master) → skipped
   - V1 studios (no booking step on the page) → skipped
   - form-only page (Alluring) → skipped; the AI books in chat
   - B2B page, Demo / test pages → skipped
   - Yeni (protected): checked, but the box says "protected — no changes"
   - a read that fails → that studio's box is left as it is
   It closes by itself the next morning once an open time exists. */

const TYPE = "low_open_times";
export const OPEN_DAYS = 4;
const LOOKAHEAD_DAYS = 21;
export const FULL_MIN_BOOKED = 2;
const GHL = "https://services.leadconnectorhq.com";
/* Appointments that don't hold a time. */
const NOT_REAL = new Set(["cancelled", "invalid", "noshow"]);
const PROTECTED = /\byeni\b/i;

export type StudioRead = { slug: string; name: string; open4: number; nextOpen: string | null; booked4: number; protectedStudio: boolean };
export type Verdict = { kind: "full" | "closed" } | null;

/** Pure rule. */
export function verdict(s: Pick<StudioRead, "open4" | "booked4">): Verdict {
  if (s.open4 > 0) return null;
  return { kind: s.booked4 >= FULL_MIN_BOOKED ? "full" : "closed" };
}

const dayName = (iso: string) => {
  /* free-slots times carry the studio's own offset ("2026-12-19T10:00:00-05:00"): read the wall clock. */
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso);
  if (!m) return iso;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const h = +m[4], ap = h >= 12 ? "PM" : "AM", h12 = h % 12 || 12;
  return `${d.toLocaleDateString("en-US", { weekday: "short", timeZone: "UTC" })} ${m[2]}/${m[3]} ${h12}:${m[5]} ${ap}`;
};

export function boxText(s: StudioRead, v: NonNullable<Verdict>): { title: string; detail: string } {
  const next = s.nextOpen ? `next open time: ${dayName(s.nextOpen)}` : `no open time at all in the next ${LOOKAHEAD_DAYS} days`;
  const prot = s.protectedStudio ? " Protected studio: no changes to her account — tell Netzah only." : "";
  if (v.kind === "full") {
    return {
      title: `${s.name}: FULL — no open time in the next ${OPEN_DAYS} days`,
      detail: `Booked up: ${s.booked4} appointments in the next ${OPEN_DAYS} days and no free time left; ${next}. Good news, no call needed. New leads can't come soon (soon = they pay about twice as often), so maybe ask her for a few extra spots.${prot} Closes by itself once an open time exists.`,
    };
  }
  return {
    title: `${s.name}: CLOSED — no open time in the next ${OPEN_DAYS} days`,
    detail: `No hours open on her booking calendar in the next ${OPEN_DAYS} days (${s.booked4 ? `only ${s.booked4} appointment` : "no appointments"} either), ${next}. Leads who can come within 4 days pay about twice as often. Call the artist: days off, or does she need hours added?${prot} Closes by itself once an open time exists.`,
  };
}

type Svc = SupabaseClient;
type Studio = { slug: string; name: string; loc: string; cal: string };

export async function listStudios(svc: Svc): Promise<{ studios: Studio[]; skipped: Record<string, number> }> {
  const { data, error } = await svc.from("onebox_clients").select("slug, client_name, location_id, config, extras").eq("status", "live");
  if (error) throw new Error(error.message);
  const rules = await loadNormalRules(svc);
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  const studios: Studio[] = [];
  const seen = new Set<string>();
  for (const r of (data ?? []) as Array<{ slug: string; client_name: string | null; location_id: string | null; config: Record<string, unknown> | null; extras: Record<string, unknown> | null }>) {
    const name = r.client_name || r.slug;
    const cal = String(r.config?.calendarId ?? "");
    if (r.extras?.b2b || r.extras?.template === "b2b") { skip("b2b"); continue; }
    if (/\b(demo|test)\b/i.test(`${name} ${r.slug}`)) { skip("demo/test"); continue; }
    if (r.extras?.formOnly === true || r.extras?.formOnly === "true") { skip("form-only"); continue; }
    if (!r.location_id || !cal) { skip("no calendar"); continue; }
    if (rules.isV1(name)) { skip("V1"); continue; }
    if (rules.isLive(name) !== true) { skip("not Live / not found"); continue; }
    if (seen.has(cal)) { skip("same calendar"); continue; }
    seen.add(cal);
    studios.push({ slug: r.slug, name, loc: r.location_id, cal });
  }
  return { studios, skipped };
}

export async function readStudio(s: Studio, now: number): Promise<StudioRead> {
  const tok = await getAppLocationToken(s.loc);
  if (!tok.token) throw new Error("no token");
  const h = (v: string) => ({ Authorization: `Bearer ${tok.token}`, Version: v, Accept: "application/json" });
  const fs = await fetch(`${GHL}/calendars/${encodeURIComponent(s.cal)}/free-slots?startDate=${now}&endDate=${now + LOOKAHEAD_DAYS * 86400_000}`, { headers: h("2021-04-15"), cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!fs.ok) throw new Error(`free-slots ${fs.status}`);
  const j = (await fs.json()) as Record<string, { slots?: string[] }>;
  const slots = Object.entries(j).filter(([k, v]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && Array.isArray(v?.slots)).flatMap(([, v]) => v.slots!).sort((a, b) => Date.parse(a) - Date.parse(b));
  const end4 = now + OPEN_DAYS * 86400_000;
  const open4 = slots.filter((t) => Date.parse(t) < end4).length;
  const ev = await fetch(`${GHL}/calendars/events?locationId=${s.loc}&calendarId=${encodeURIComponent(s.cal)}&startTime=${now}&endTime=${end4}`, { headers: h("2021-04-15"), cache: "no-store", signal: AbortSignal.timeout(20000) });
  if (!ev.ok) throw new Error(`events ${ev.status}`);
  const events = (((await ev.json()) as { events?: Array<{ appointmentStatus?: string; deleted?: boolean }> }).events ?? []);
  const booked4 = events.filter((e) => !e.deleted && !NOT_REAL.has(String(e.appointmentStatus ?? "").toLowerCase())).length;
  return { slug: s.slug, name: s.name, open4, nextOpen: slots[0] ?? null, booked4, protectedStudio: PROTECTED.test(s.name) };
}

const DAILY_UTC_HOUR = 12; // 7 AM ET (8 AM in summer time)

export async function scanLowOpenTimes(svc: Svc, opts: { dry?: boolean; force?: boolean; now?: number } = {}): Promise<Record<string, unknown>> {
  const now = opts.now ?? Date.now();
  const d = new Date(now);
  if (!opts.force && (d.getUTCHours() !== DAILY_UTC_HOUR || d.getUTCMinutes() >= 30)) return { skipped: "once a day at 7 AM ET" };

  const { studios, skipped } = await listStudios(svc);
  const reads: StudioRead[] = [];
  const failed: string[] = [];
  for (let i = 0; i < studios.length; i += 6) {
    await Promise.all(studios.slice(i, i + 6).map(async (s) => {
      try { reads.push(await readStudio(s, now)); } catch (e) { failed.push(`${s.slug} (${e instanceof Error ? e.message : "?"})`); }
    }));
  }
  const hits = reads.map((r) => ({ r, v: verdict(r) })).filter((x): x is { r: StudioRead; v: NonNullable<Verdict> } => !!x.v);
  const res = { checked: reads.length, skipped, failed, firing: hits.map((h) => `${h.r.name}: ${h.v.kind} (booked ${h.r.booked4}, next ${h.r.nextOpen ?? "none in 21 d"})`), filed: 0, updated: 0, resolved: 0 };
  if (opts.dry) return res;

  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string }>).map((o) => [o.source_key, o.id]));
  const flagged = new Set<string>();
  for (const { r, v } of hits) {
    const key = `open-times:${r.slug}`;
    flagged.add(key);
    const { title, detail } = boxText(r, v);
    const meta = { slug: r.slug, kind: v.kind, open4: r.open4, booked4: r.booked4, nextOpen: r.nextOpen, protected: r.protectedStudio };
    const severity = v.kind === "closed" ? "high" : "medium";
    const id = openByKey.get(key);
    if (id) { await svc.from("alerts").update({ title: title.slice(0, 300), detail, severity, meta }).eq("id", id); res.updated++; continue; }
    const { data: twin } = await svc.from("alerts").select("muted").eq("type", TYPE).eq("source_key", key).order("created_at", { ascending: false }).limit(1).maybeSingle();
    if ((twin as { muted?: boolean } | null)?.muted) continue;
    const { error } = await svc.from("alerts").insert({ type: TYPE, severity, title: title.slice(0, 300), detail, source_key: key, meta });
    if (!error) res.filed++;
  }
  const failedSlugs = new Set(failed.map((f) => f.split(" ")[0]));
  const checkedSlugs = new Set(reads.map((r) => r.slug));
  for (const [key, id] of openByKey) {
    if (flagged.has(key)) continue;
    const slug = key.replace(/^open-times:/, "");
    if (failedSlugs.has(slug)) continue; // read failed: can't tell
    const why = checkedSlugs.has(slug) ? "an open time exists now" : "studio no longer checked (paused, not Live, V1 or page off)";
    const { error } = await svc.from("alerts").update({ status: "resolved", resolved_by: `system (${why})`, resolved_at: new Date().toISOString() }).eq("id", id);
    if (!error) res.resolved++;
  }
  return res;
}

/* The Funnels list's "Calendar availability" check (owner yes 12/21/2026,
   via Max: "only a few open days" = a red dot there, now that the 📅 box
   left the Alerts tab). Red when EITHER
   (a) no open time in the next OPEN_DAYS days (the old alert rule), OR
   (b) fewer than FEW_DAYS_MIN days with open times in the next 21 days.
   Pure: `dates` is the booking page's own free-times answer (day → times
   with the studio's offset), the same one the page shows. */
export const FEW_DAYS_MIN = 5;
export function calendarCheck(dates: Record<string, string[]>, now: number): { ok: boolean; note: string } {
  const all = Object.values(dates).flat().filter((t) => !Number.isNaN(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b));
  const days = Object.keys(dates).filter((k) => (dates[k] ?? []).length > 0).length;
  if (!days || !all.length) return { ok: false, note: `no open time at all in the next ${LOOKAHEAD_DAYS} days — ask her to open more days` };
  const soon = all.filter((t) => Date.parse(t) < now + OPEN_DAYS * 86400000).length;
  const next = dayName(all[0]);
  const daysTxt = `${days} day${days === 1 ? "" : "s"} with open times in the next 3 weeks`;
  if (!soon) return { ok: false, note: `no open time in the next ${OPEN_DAYS} days (next open time ${next}); ${daysTxt} — ask her to open more days` };
  if (days < FEW_DAYS_MIN) return { ok: false, note: `only ${daysTxt} (fewer than ${FEW_DAYS_MIN}) — ask her to open more days` };
  return { ok: true, note: `${daysTxt}` };
}

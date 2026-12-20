import { budgetWords } from "@/lib/funnel-timeline-view";
import { createHash } from "crypto";

/* Task 133 (owner 12/18/2026) — the pure rules of the studio timeline: what a
   daily snapshot of her AI / calendars / automations looks like, what changed
   between two snapshots, and how recorded changes become marks on her chart.
   No guessed marks: only rows we really recorded. */

export type Item = { label: string; from?: string; to?: string; img?: string };
export const hashOf = (state: unknown) => createHash("sha256").update(JSON.stringify(state)).digest("hex").slice(0, 20);
const str = (v: unknown) => (v == null ? "" : typeof v === "string" ? v : JSON.stringify(v));
const short = (s: string, n = 90) => { const c = Array.from(s); return c.length > n ? `${c.slice(0, n - 1).join("")}…` : s; };

/* ── AI (from the daily CloseBot check) ────────────────────────────────────── */
export type AiState = { s: string; a: string[] };
const AI_WORD: Record<string, string> = { on: "AI on", off: "AI off", no_flow: "no AI flow", disconnected: "CloseBot disconnected", no_source: "not in CloseBot", no_account: "no CloseBot account" };
export function diffAi(prev: AiState, next: AiState): Item[] {
  const out: Item[] = [];
  if (prev.s !== next.s) out.push({ label: "AI", from: AI_WORD[prev.s] ?? prev.s, to: AI_WORD[next.s] ?? next.s });
  const pa = [...prev.a].sort().join(", "), na = [...next.a].sort().join(", ");
  if (pa !== na) out.push({ label: "Which AI", from: pa || "none", to: na || "none" });
  return out;
}

/* ── Calendars ─────────────────────────────────────────────────────────────── */
export type CalState = Record<string, Record<string, string>>; // calendar id → field → value
const CAL_FIELDS: Record<string, string> = {
  name: "Name", isActive: "Active", slotDuration: "Visit length", slotInterval: "Start every", slotBuffer: "Gap after",
  preBuffer: "Gap before", appoinmentPerSlot: "Bookings per time", allowBookingAfter: "Earliest booking", allowBookingFor: "Book how far ahead",
  openHours: "Open hours", availabilities: "Special hours", teamMembers: "Who takes bookings", autoConfirm: "Auto confirm",
};
type RawCal = Record<string, unknown> & { id?: string; name?: string };
export function calState(cals: RawCal[]): CalState {
  const out: CalState = {};
  for (const c of cals) {
    if (!c.id) continue;
    const f: Record<string, string> = {};
    for (const k of Object.keys(CAL_FIELDS)) {
      let v: unknown = c[k];
      if (k === "teamMembers" && Array.isArray(v)) v = (v as Array<{ userId?: string }>).map((m) => m.userId ?? "").sort();
      if (v !== undefined) f[k] = str(v);
    }
    out[c.id] = f;
  }
  return out;
}
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/* openHours → "Mon 9:00–17:00; Tue …" so a change reads in plain words. */
export function hoursText(raw: string): string {
  try {
    const list = JSON.parse(raw) as Array<{ daysOfTheWeek?: number[]; hours?: Array<{ openHour: number; openMinute: number; closeHour: number; closeMinute: number }> }>;
    const t = (h: number, m: number) => `${h}:${String(m).padStart(2, "0")}`;
    return list.map((d) => `${(d.daysOfTheWeek ?? []).map((x) => DAYS[x] ?? x).join("/")} ${(d.hours ?? []).map((h) => `${t(h.openHour, h.openMinute)}–${t(h.closeHour, h.closeMinute)}`).join(", ")}`).join("; ") || "closed";
  } catch { return short(raw); }
}
const calValue = (k: string, v: string | undefined) => (v === undefined ? "" : k === "openHours" ? hoursText(v) : k === "teamMembers" ? `${(JSON.parse(v || "[]") as string[]).length} people` : short(v, 60));
export function diffCalendars(prev: CalState, next: CalState): Item[] {
  const out: Item[] = [];
  for (const id of Object.keys(next)) {
    const n = next[id], p = prev[id];
    const name = n.name || "calendar";
    if (!p) { out.push({ label: `Calendar added`, to: name }); continue; }
    for (const k of Object.keys(CAL_FIELDS)) {
      if (k === "name" ? p.name === n.name : (p[k] ?? "") === (n[k] ?? "")) continue;
      out.push({ label: k === "name" ? "Calendar renamed" : `${name}: ${CAL_FIELDS[k]}`, from: calValue(k, p[k]) || "—", to: calValue(k, n[k]) || "—" });
    }
  }
  for (const id of Object.keys(prev)) if (!next[id]) out.push({ label: "Calendar removed", from: prev[id].name || "calendar" });
  return out;
}

/* ── Automations (GHL workflows) ───────────────────────────────────────────── */
export type FlowState = Record<string, { n: string; s: string; v: string; u: string }>;
type RawFlow = { id?: string; name?: string; status?: string; version?: number | string; updatedAt?: string };
export function flowState(list: RawFlow[]): FlowState {
  const out: FlowState = {};
  for (const w of list) if (w.id) out[w.id] = { n: String(w.name ?? ""), s: String(w.status ?? ""), v: String(w.version ?? ""), u: String(w.updatedAt ?? "") };
  return out;
}
/** Changes + the latest edit time GHL reports for them (exact time when known). */
export function diffFlows(prev: FlowState, next: FlowState): { items: Item[]; latest: string | null } {
  const items: Item[] = []; let latest: string | null = null;
  const seen = (u: string) => { if (u && (!latest || u > latest)) latest = u; };
  for (const [id, n] of Object.entries(next)) {
    const p = prev[id];
    if (!p) { items.push({ label: "Automation added", to: `${n.n} (${n.s})` }); seen(n.u); continue; }
    if (p.s !== n.s) { items.push({ label: `Automation ${n.n}`, from: p.s, to: n.s }); seen(n.u); }
    else if (p.n !== n.n) { items.push({ label: "Automation renamed", from: p.n, to: n.n }); seen(n.u); }
    else if (p.v !== n.v) { items.push({ label: `Automation ${n.n}`, to: "edited" }); seen(n.u); }
  }
  for (const [id, p] of Object.entries(prev)) if (!next[id]) items.push({ label: "Automation deleted", from: p.n });
  return { items, latest };
}

/* ── Marks on the chart ────────────────────────────────────────────────────── */
export type MarkKind = "page" | "ads" | "pause" | "ai" | "calendar" | "automation" | "note" | "site";
export type Mark = {
  id: string; kind: MarkKind; at: string; from: string | null; // from = window start (null = exact time)
  title: string; items: Item[]; who: string | null; hidden: boolean;
};
export type PageChange = { key: string; label: string; restorable?: boolean; from?: string; to?: string };
const AUTO_KEYS = new Set(["instagram", "reviews"]);
const PRICE = /price/i;

/** A saved booking-page version → one mark. The first save of a page is
 *  where recording starts, not a change; a field seen for the first time
 *  (no "from" at all) is not a change either. Our own site updates and the
 *  automatic Instagram / Google reviews refresh are hidden by default. */
export function pageMark(v: { id: number; saved_at: string; changes: PageChange[] }, prevAt: string | null): Mark | null {
  if (!prevAt) return null;
  const real = (v.changes ?? []).filter((c) => c.key === "engine" || AUTO_KEYS.has(c.key) || c.from !== undefined && c.from !== null);
  if (!real.length) return null;
  const ours = real.filter((c) => c.key !== "engine" && !AUTO_KEYS.has(c.key));
  const hidden = ours.length === 0;
  const shown = hidden ? real : ours;
  return {
    id: `p${v.id}`, kind: hidden ? "site" : "page", at: v.saved_at, from: prevAt,
    title: hidden ? (real.some((c) => c.key === "engine") ? "Site update (all pages)" : "Automatic refresh") : pageTitle(ours),
    items: shown.map((c) => c.key === "budget" ? { label: "Ads", to: budgetWords(c.from, c.to) } : ({ label: c.key === "engine" ? "Booking page code" : c.label, from: c.from ?? undefined, to: c.to ?? undefined })),
    who: null, hidden,
  };
}
export function pageTitle(cs: PageChange[]): string {
  const names: string[] = [];
  const add = (s: string) => { if (!names.includes(s)) names.push(s); };
  for (const c of cs) {
    if (PRICE.test(c.key) || c.key === "touchupPrice") add("prices");
    else if (/Photos$/.test(c.key)) add("photos");
    else if (c.key === "label") add(`program ${c.from || "?"} → ${c.to || "?"}`);
    else if (c.key === "budget") add(budgetWords(c.from, c.to).replace(/^Ads/, "ads"));
    else if (c.key === "offer") add("offer");
    else if (c.key === "logo") add("logo");
    else if (c.key === "status") add(`page ${c.to || "?"}`);
    else add(c.label.toLowerCase());
  }
  const t = names.slice(0, 3).join(", ") + (names.length > 3 ? ` +${names.length - 3} more` : "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

/** A dashboard save (exact time, who) that falls inside a page version's
 *  window gives that mark its "who" and exact time. */
export function attachWho(marks: Mark[], edits: Array<{ at: string; who: string | null }>): void {
  for (const m of marks) {
    if (m.kind !== "page" || !m.from) continue;
    const hits = edits.filter((e) => e.at > m.from! && e.at <= m.at).sort((a, b) => b.at.localeCompare(a.at));
    if (!hits.length) continue;
    // Saved from the dashboard in this window: who (everyone who saved), and the time of the last save.
    m.who = [...new Set(hits.map((h) => h.who ?? "team"))].join(", ") + " (dashboard)";
    if (hits.length === 1) { m.at = hits[0].at; m.from = null; }
  }
}

/* ── Weekly deposit rate (Pacific weeks, Monday start) ─────────────────────── */
export type DayCount = { l: number; d: number };
export const mondayOf = (day: string) => {
  const t = Date.parse(`${day}T12:00:00Z`); const wd = new Date(t).getUTCDay();
  return new Date(t - ((wd + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
};
export function weekly(days: Record<string, DayCount>, from: string, to: string): Array<{ week: string; l: number; d: number; rate: number | null }> {
  const out = new Map<string, { l: number; d: number }>();
  for (let w = mondayOf(from); w <= to; w = new Date(Date.parse(`${w}T12:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10)) out.set(w, { l: 0, d: 0 });
  for (const [day, c] of Object.entries(days)) {
    if (day < from || day > to) continue;
    const w = out.get(mondayOf(day)); if (!w) continue;
    w.l += c.l; w.d += c.d;
  }
  return [...out.entries()].map(([week, c]) => ({ week, ...c, rate: c.l ? Math.round((1000 * c.d) / c.l) / 10 : null }));
}
export const norm = (s: string | null | undefined) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

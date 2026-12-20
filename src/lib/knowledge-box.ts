import { randomUUID } from "crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { fileAlert } from "@/lib/alerts";
import { SNAPSHOT_KEY, type CbSnapshot } from "@/lib/closebot-coverage";
import {
  KB_KEY, KB_NAME, TEMPLATE_LINES, cvKeyOf, lineDiff, renderKnowledgeBox, valuesByKey,
  type BotKind, type KbOverride,
} from "@/lib/knowledge-box-render";

/* ── The AI answer box, kept current every hour (owner, 11/30/2026) ─────────

   Every studio on the slay / picute / NSP CloseBot agents answers from its
   own "CC - PMU Knowledge (AI)" custom value (key cc__pmu_knowledge_ai; the
   shared Global Prompt only adds the chip). Offers, prices, hours and the
   touch-up change often, and a chip inside a custom value does not resolve,
   so the box is RENDERED from the studio's own values
   (src/lib/knowledge-box-render.ts) and rewritten whenever that render
   changes. Nobody edits a box by hand — fix the studio's values (or the
   template / an override here) and the next run writes it. The cron runs
   every hour at :19 (vercel.json), so a price or offer edit reaches the AI
   within about an hour; an unchanged box is never rewritten (only a GET).

   WHO (the scope): every studio whose CloseBot source is connected with a job
   flow switched on for slay, picute or NSP in the daily CloseBot check
   (app_settings closebot_sources) — whatever its version or status, because
   the shared prompt reads the box wherever the agent answers.
     - Never: Demo (V3) — its box is the template's home, kept by hand for
       tests; Yeni — her own bot, kept out (owner); the agency account.
     - The keep-out list (app_settings address_check_skip) is respected,
       EXCEPT Alluring: owner 11/30/2026 "let's keep alluring the same as
       everyone" → explicit include.
     - app_settings knowledge_box_sync.skip: [locationId] for a studio the
       owner wants out without a deploy.

   A RUN, per studio: read its location + custom values (live GHL), render,
   then: no box → create it; box with a different text → update it; same
   text → nothing. Every write is read back and must match exactly. Never
   written: a text the renderer marks unsafe (placeholder, {{...}}, no
   studio name…), a studio whose values look unreadable (fewer than 10
   custom values), two boxes, or a box under a different key — each of those
   files an alert (Alerts tab, "AI answer box") and leaves the box as it was.
   A price value the renderer can't read safely ("$1,200 / $1,500", "4OO",
   "$150 per brow"…) never prints a number: that line uses the approved
   fallback wording and the studio's result lists a `warnings` line (also in
   knowledge_box_sync_last) so the team fixes the value.

   Ships OFF: app_settings knowledge_box_sync {enabled:false}
   (supabase/knowledge-box-sync.sql). ?dry=1 on the cron lists what WOULD
   change and writes nothing. The new-studio setup writes the first box
   (setup-run.ts step ai_knowledge, same renderer). */

type Svc = SupabaseClient;
const GHL = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";

export const KB_SYNC_KEY = "knowledge_box_sync";
export const KB_SYNC_LAST_KEY = "knowledge_box_sync_last";
const LOCK_KEY = "knowledge_box_sync_lock";
const KEEP_OUT_KEY = "address_check_skip";

export const DEMO_LOCATION = "asaIf2fxizaCNJ71iywk";
export const YENI_LOCATION = "bfrgIDvy4mFHwaQ2TOOq";
export const ALLURING_LOCATION = "dYwyxDQHMeVYzdEkste0";
const AGENCY_LOCATION = "SfpNMJ5YU9lBkxss47lK";
export const THE_LOOK_SPA_LOCATION = "Rx26LwRjDt4zNzFueibS";

/** Never written by this job, whatever any list says. */
export const KB_NEVER: Record<string, string> = {
  [DEMO_LOCATION]: "Demo (V3): its box is the template's home, kept by hand for tests",
  [YENI_LOCATION]: "Yeni: her own bot, kept out (owner)",
  [AGENCY_LOCATION]: "the agency account",
};
/** In scope even though the keep-out list has them. */
export const KB_INCLUDE_DESPITE_KEEP_OUT: Record<string, string> = {
  [ALLURING_LOCATION]: "Alluring: owner 11/30/2026 \"let's keep alluring the same as everyone\"",
};
/* Studio-specific lines (owner decisions). The Look Spa's brows price says
   "$399 includes 2 visits" while the owner's rule is "touch-up not
   included" — until the owner decides, both touch-up lines stay neutral. */
export const KB_OVERRIDES: Record<string, KbOverride> = {
  [THE_LOOK_SPA_LOCATION]: {
    why: "The Look Spa: its price says the touch-up is included (\"$399 includes 2 visits\"), the owner's rule says it is not — held neutral until the owner decides (11/30/2026)",
    lines: [
      { startsWith: "- Touch-up, only if asked:", line: "- Touch-up, only if asked: \"Your artist will share your touch-up details at your first visit.\" Never say whether the touch-up is in the price, and never give its price." },
      { startsWith: "- Touch-up: a separate quick visit", line: "- Touch-up: \"Your artist will share your touch-up details at your first visit.\" Never say whether it is in the price, and never give its price." },
    ],
  },
};

export type KbSyncSettings = { enabled: boolean; skip: string[]; updatedBy?: string | null };
/** Strict: only a real `true` turns it on; a skip that isn't a list of ids is ignored. */
export async function getKbSyncSettings(svc: Svc): Promise<KbSyncSettings> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", KB_SYNC_KEY).maybeSingle();
  if (error) throw new Error(`settings: ${error.message}`);
  const v = (data?.value ?? {}) as Record<string, unknown>;
  return { enabled: v.enabled === true, skip: Array.isArray(v.skip) ? v.skip.map(String) : [], updatedBy: (v.updatedBy as string | undefined) ?? null };
}

/** Which of our agents a CloseBot job flow is. The main agent ("slay",
    bot_OMQ35MOH48F6T4Z1) was "1️⃣ PMU Flow - \"Can't wait to slay 😍\"" and is
    renamed "1️⃣ PMU Flow - Main AI" (owner, 12/04/2026: its old compliment line is
    gone); both names count, so the daily CloseBot check reads right before and
    after the rename. NSP keeps "Can't wait to slay" in its name, so it is matched first. */
export function botKindOf(flowName: string): BotKind | null {
  const n = String(flowName ?? "").toLowerCase();
  if (/not share price/.test(n)) return "nsp";
  if (/picute/.test(n)) return "picute";
  if (/can.?t wait to slay|\bmain ai\b/.test(n)) return "slay";
  return null;
}

/** Accounts that are not a client's any more: in the clean pool and not
 *  handed out, wiped by the cleanup, or whose owner is Offboarded on the
 *  client list (every row). Paused clients stay in. Map: account → why. */
export async function notClientAccounts(svc: Svc, locs: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!locs.length) return out;
  const [pool, clean, sync] = await Promise.all([
    svc.from("pool_accounts").select("location_id, pool_name, status, used_as").in("location_id", locs),
    svc.from("cleanup_log").select("location_id, pool_name, cleaned_at").in("location_id", locs),
    svc.from("ghl_sync_status").select("location_id, owner_key").in("location_id", locs),
  ]);
  const used = new Set<string>();
  for (const p of (pool.data ?? []) as Array<{ location_id: string; pool_name: string | null; status: string | null; used_as: string | null }>) {
    if (p.used_as || p.status === "used") { used.add(p.location_id); continue; }
    out.set(p.location_id, `in the clean pool (${p.pool_name ?? "pool"})`);
  }
  for (const c of (clean.data ?? []) as Array<{ location_id: string; pool_name: string | null; cleaned_at: string | null }>) {
    if (!out.has(c.location_id) && !used.has(c.location_id)) out.set(c.location_id, `account cleaned${c.cleaned_at ? ` ${c.cleaned_at.slice(0, 10)}` : ""}`);
  }
  const owners = new Map<string, string[]>();
  for (const r of (sync.data ?? []) as Array<{ location_id: string; owner_key: string | null }>) if (r.owner_key) owners.set(r.location_id, [...(owners.get(r.location_id) ?? []), r.owner_key]);
  const keys = [...new Set([...owners.values()].flat())];
  if (keys.length) {
    const { data: cm } = await svc.from("clients_master").select("owner:data->>\"Owner Full Name\", status:data->>col_1");
    const st = new Map<string, string[]>();
    for (const r of (cm ?? []) as Array<{ owner: string | null; status: string | null }>) {
      const k = String(r.owner ?? "").trim().toLowerCase();
      if (k) st.set(k, [...(st.get(k) ?? []), String(r.status ?? "").trim().toLowerCase()]);
    }
    for (const [loc, ks] of owners) {
      if (out.has(loc) || used.has(loc)) continue;
      const all = ks.flatMap((k) => st.get(k) ?? []);
      if (!all.length || all.some((x) => x === "live" || x === "onboarding")) continue;
      // Paused stays IN: her AI is still on and still gets leads, so her box must stay current.
      if (all.every((x) => x === "offboarded")) out.set(loc, "client is Offboarded on the client list");
    }
  }
  return out;
}

export type KbScopeStudio = { locationId: string; name: string; bot: BotKind; flows: string[] };
export type KbLeftOut = { locationId: string; name: string; why: string };

/* Studios on our agents in the CloseBot list → in scope / left out (and why). */
export function kbScope(snap: Pick<CbSnapshot, "sources">, keepOut: Set<string>, extraSkip: Set<string> = new Set()): { studios: KbScopeStudio[]; leftOut: KbLeftOut[] } {
  const byLoc = new Map<string, { name: string; kinds: Set<BotKind>; flows: Set<string>; connected: boolean }>();
  for (const s of snap.sources ?? []) {
    if (!s?.k) continue;
    for (const f of s.f ?? []) {
      const kind = f.on ? botKindOf(f.a) : null;
      if (!kind) continue;
      const e = byLoc.get(s.k) ?? { name: String(s.n ?? "").trim(), kinds: new Set<BotKind>(), flows: new Set<string>(), connected: false };
      if (s.c) { e.kinds.add(kind); e.flows.add(f.a); e.connected = true; }
      byLoc.set(s.k, e);
    }
  }
  const studios: KbScopeStudio[] = [], leftOut: KbLeftOut[] = [];
  for (const [loc, e] of byLoc) {
    const why = KB_NEVER[loc]
      ?? (extraSkip.has(loc) ? "on the box job's own skip list (app_settings knowledge_box_sync.skip)" : null)
      ?? (keepOut.has(loc) && !KB_INCLUDE_DESPITE_KEEP_OUT[loc] ? "on the keep-out list (app_settings address_check_skip)" : null)
      ?? (!e.connected ? "its CloseBot source is disconnected" : null);
    if (why) { leftOut.push({ locationId: loc, name: e.name, why }); continue; }
    // On two of our agents at once: NSP wins (it never shares prices).
    const bot: BotKind = e.kinds.has("nsp") ? "nsp" : e.kinds.has("slay") ? "slay" : "picute";
    studios.push({ locationId: loc, name: e.name, bot, flows: [...e.flows] });
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return { studios: studios.sort(byName), leftOut: leftOut.sort(byName) };
}

// ── GHL ─────────────────────────────────────────────────────────────────────
export type TokenFor = (locationId: string) => Promise<{ token?: string; error?: string }>;
type GhlResp = { ok: boolean; status: number; json: Record<string, unknown> | null; text: string };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* Reads retry on 429 / 5xx / network; writes are sent once (a write that may
   have gone through is checked by reading, never sent twice). */
async function ghl(tok: string, method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<GhlResp> {
  const tries = method === "GET" ? 3 : 1;
  let last: GhlResp = { ok: false, status: 0, json: null, text: "network error" };
  for (let i = 0; i < tries; i++) {
    let r: Response | null = null;
    try {
      r = await fetch(`${GHL}${path}`, {
        method,
        headers: { Authorization: `Bearer ${tok}`, Version: VERSION, Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        cache: "no-store",
      });
    } catch { r = null; }
    if (r) {
      const text = await r.text().catch(() => "");
      let json: Record<string, unknown> | null = null;
      try { json = text ? (JSON.parse(text) as Record<string, unknown>) : null; } catch { json = null; }
      last = { ok: r.ok, status: r.status, json, text };
      if (r.ok || (r.status !== 429 && r.status < 500)) return last;
    }
    if (i < tries - 1) await sleep(800 * (i + 1));
  }
  return last;
}

type Cv = { id: string; name: string; fieldKey?: string; value?: string | null };
const why = (r: GhlResp) => `HTTP ${r.status}${r.text ? `: ${r.text.slice(0, 160)}` : ""}`;

export type KbAction = "create" | "update" | "same" | "blocked" | "error";
export type KbStudioResult = {
  locationId: string;
  studio: string;                     // the studio name the box uses (GHL), else the given name
  source?: string;                    // the name the caller gave — in the hourly run the CloseBot source's name, which can be an old label (The Look Spa's source is still "Black Point SMP & Permanent Makeup", 11/30)
  bot: BotKind;
  action: KbAction;
  wrote: boolean;                     // a create / update was sent
  readBack?: "exact" | "mismatch" | "not read";
  chars?: number;
  artist?: string;
  coreGaps?: string[];
  softGaps?: string[];
  warnings?: string[];                // price values not used (unclear) — the fallback wording was used
  override?: string;
  replacedTemplateCopy?: boolean;     // the box held Demo's unrendered template (the setup snapshot's copy)
  diff?: { added: number; removed: number; lines: string[] };
  error?: string;
  text?: string;
};

/* One studio: read → render → create / update / nothing → read back. */
export async function syncKnowledgeBox(locationId: string, opts: { bot: BotKind; dryRun: boolean; tokenFor?: TokenFor; withText?: boolean; name?: string }): Promise<KbStudioResult> {
  const res: KbStudioResult = { locationId, studio: opts.name ?? "", ...(opts.name ? { source: opts.name } : {}), bot: opts.bot, action: "error", wrote: false };
  if (KB_NEVER[locationId]) return { ...res, action: "blocked", error: `never written: ${KB_NEVER[locationId]}` };
  const tokenFor: TokenFor = opts.tokenFor ?? ((loc) => getAppLocationToken(loc));
  let tk = await tokenFor(locationId);
  if (!tk.token) return { ...res, error: `no GHL token: ${tk.error ?? "unknown"}` };
  let tok = tk.token;

  let locR = await ghl(tok, "GET", `/locations/${locationId}`);
  if (locR.status === 401 && !opts.tokenFor) {
    // A stored token GHL no longer accepts → mint a fresh one from the agency once.
    tk = await getAppLocationToken(locationId, true);
    if (!tk.token) return { ...res, error: `no GHL token: ${tk.error ?? "unknown"}` };
    tok = tk.token;
    locR = await ghl(tok, "GET", `/locations/${locationId}`);
  }
  if (!locR.ok) return { ...res, error: `location read ${why(locR)}` };
  const location = ((locR.json?.location ?? locR.json) ?? {}) as Record<string, string | null>;
  if (!res.studio) res.studio = String(location.name ?? "").trim();

  const listR = await ghl(tok, "GET", `/locations/${locationId}/customValues`);
  if (!listR.ok) return { ...res, error: `custom values read ${why(listR)}` };
  const list = ((listR.json?.customValues as Cv[] | undefined) ?? []);
  // A studio's template has ~50 values; a near-empty list is a bad read, not a studio with no data.
  if (list.length < 10) return { ...res, error: `only ${list.length} custom values came back — looks like a bad read (or the template is not loaded); nothing written` };

  const isBox = (v: Cv) => cvKeyOf(v.fieldKey) === KB_KEY || String(v.name ?? "").trim().toLowerCase() === KB_NAME.toLowerCase();
  const boxes = list.filter(isBox);
  const others = list.filter((v) => !isBox(v));
  const override = KB_OVERRIDES[locationId] ?? null;
  const r = renderKnowledgeBox({ values: valuesByKey(others), location, bot: opts.bot, override });
  Object.assign(res, { chars: r.text.length, artist: r.artist || "your artist", coreGaps: r.coreGaps, softGaps: r.softGaps, ...(r.warnings.length ? { warnings: r.warnings } : {}), ...(override ? { override: override.why } : {}) });
  if (r.studio) res.studio = r.studio;
  if (opts.withText) res.text = r.text;
  if (r.unsafe) return { ...res, action: "blocked", error: `not written: ${r.unsafe}` };

  if (boxes.length > 1) {
    return { ...res, error: `${boxes.length} boxes named "${KB_NAME}" (keys ${boxes.map((b) => cvKeyOf(b.fieldKey)).join(", ")}) — keep the one with key ${KB_KEY}, delete the others in GHL by hand` };
  }
  const box = boxes[0] ?? null;
  if (box && cvKeyOf(box.fieldKey) !== KB_KEY) {
    return { ...res, error: `the box has the key ${cvKeyOf(box.fieldKey)}, but the AI reads ${KB_KEY} — fix it in GHL by hand` };
  }
  const before = box ? String(box.value ?? "") : null;
  if (before !== null && before.includes(TEMPLATE_LINES.names)) res.replacedTemplateCopy = true;
  if (before === r.text) return { ...res, action: "same" };

  res.action = box ? "update" : "create";
  if (before !== null) res.diff = lineDiff(before, r.text);
  if (opts.dryRun) return res;

  res.wrote = true;
  let id = box?.id ?? "";
  if (box) {
    const w = await ghl(tok, "PUT", `/locations/${locationId}/customValues/${box.id}`, { name: box.name, value: r.text });
    if (!w.ok) return { ...res, action: "error", error: `update ${why(w)}`, readBack: "not read" };
  } else {
    const w = await ghl(tok, "POST", `/locations/${locationId}/customValues`, { name: KB_NAME, value: r.text });
    const made = ((w.json?.customValue ?? w.json) ?? {}) as Cv;
    if (!w.ok || !made.id) return { ...res, action: "error", error: `create ${why(w)} — check GHL for a half-made box before the next run`, readBack: "not read" };
    id = made.id;
    if (made.fieldKey && cvKeyOf(made.fieldKey) !== KB_KEY) {
      return { ...res, action: "error", error: `created, but GHL gave it the key ${cvKeyOf(made.fieldKey)} (the AI reads ${KB_KEY}) — fix it in GHL by hand`, readBack: "not read" };
    }
  }
  await sleep(1_000);
  const rb = await ghl(tok, "GET", `/locations/${locationId}/customValues/${id}`);
  const got = ((rb.json?.customValue ?? rb.json) ?? {}) as Cv;
  if (!rb.ok) return { ...res, action: "error", readBack: "not read", error: `written, but the read-back failed: ${why(rb)}` };
  if (String(got.value ?? "") !== r.text || cvKeyOf(got.fieldKey) !== KB_KEY) {
    return { ...res, action: "error", readBack: "mismatch", error: `written, but the read-back differs (${String(got.value ?? "").length} vs ${r.text.length} characters, key ${cvKeyOf(got.fieldKey)})` };
  }
  return { ...res, readBack: "exact" };
}

/* The new-studio setup step (setup-run.ts ai_knowledge): red when the box
   was not written (CloseBot waits for it), amber when it was written with
   fallback wording for empty values, green otherwise. */
export function setupStepOutcome(r: KbStudioResult): { status: "done" | "warn" | "failed"; note: string } {
  if (r.action === "error" || r.action === "blocked" || (r.wrote && r.readBack !== "exact")) {
    return { status: "failed", note: `✗ AI answer box not written — ${r.error ?? "the read-back did not match"}. Fix it, then Retry (CloseBot is connected only after this step)` };
  }
  const how = r.action === "create" ? "created" : r.action === "update" ? `updated${r.replacedTemplateCopy ? " (replaced the Demo copy the snapshot brought)" : ""}` : "already up to date";
  const line = `✓ "${KB_NAME}" ${how} from this studio's own values — ${r.chars} characters${r.readBack === "exact" ? ", read back exact" : ""}, artist "${r.artist}"`;
  const gaps = r.coreGaps ?? [];
  const warns = r.warnings ?? [];
  const notes = [
    ...(gaps.length ? [`⚠ empty or unclear in GHL, so the box uses the approved fallback wording: ${gaps.join(", ")}. Fill them in the custom values — the hourly box job updates the box by itself.`] : []),
    ...warns.map((w) => `⚠ ${w}. Fix the value in GHL — the hourly box job updates the box by itself.`),
  ];
  return notes.length ? { status: "warn", note: [line, ...notes].join("\n") } : { status: "done", note: line };
}

// ── The hourly run ──────────────────────────────────────────────────────────
export type KbRun = {
  enabled: boolean;
  dryRun: boolean;
  skipped?: "off" | "locked";
  snapshotAt: string | null;
  warnings: string[];
  inScope: number;
  leftOut: KbLeftOut[];
  counts: Record<KbAction, number>;
  wrote: number;
  studios: KbStudioResult[];
  unchecked: string[];
  partial: boolean;
  alerts: { filed: number; resolved: number };
};

async function takeLock(svc: Svc, ms: number): Promise<string | null> {
  const nowIso = new Date().toISOString();
  await svc.from("app_settings").upsert({ key: LOCK_KEY, value: { until: "1970-01-01T00:00:00.000Z", run: null }, updated_at: nowIso }, { onConflict: "key", ignoreDuplicates: true });
  const run = randomUUID();
  const { data, error } = await svc.from("app_settings")
    .update({ value: { until: new Date(Date.now() + ms).toISOString(), run }, updated_at: nowIso })
    .eq("key", LOCK_KEY).lt("value->>until", nowIso).select("key");
  return !error && data?.length ? run : null;
}
async function dropLock(svc: Svc, run: string) {
  await svc.from("app_settings").update({ value: { until: new Date().toISOString(), run: null }, updated_at: new Date().toISOString() })
    .eq("key", LOCK_KEY).eq("value->>run", run);
}

export async function runKnowledgeBoxSync(svc: Svc, opts: {
  dryRun: boolean; only?: string[]; withText?: boolean; tokenFor?: TokenFor; budgetMs?: number; concurrency?: number;
}): Promise<KbRun> {
  const started = Date.now();
  const settings = await getKbSyncSettings(svc);
  const res: KbRun = {
    enabled: settings.enabled, dryRun: opts.dryRun, snapshotAt: null, warnings: [], inScope: 0, leftOut: [],
    counts: { create: 0, update: 0, same: 0, blocked: 0, error: 0 }, wrote: 0, studios: [], unchecked: [], partial: false, alerts: { filed: 0, resolved: 0 },
  };
  if (!opts.dryRun && !settings.enabled) return { ...res, skipped: "off" };

  const { data: rows, error } = await svc.from("app_settings").select("key, value").in("key", [SNAPSHOT_KEY, KEEP_OUT_KEY]);
  if (error) throw new Error(`app_settings: ${error.message}`);
  const snap = rows?.find((r) => r.key === SNAPSHOT_KEY)?.value as CbSnapshot | undefined;
  if (!snap || !Array.isArray(snap.sources)) throw new Error("no CloseBot list yet (app_settings closebot_sources) — nothing done");
  const keepOut = rows?.find((r) => r.key === KEEP_OUT_KEY)?.value;
  // Fails closed: without the keep-out list nobody is touched.
  if (!Array.isArray(keepOut)) throw new Error("the keep-out list (app_settings address_check_skip) can't be read — nothing done");
  res.snapshotAt = snap.at ?? null;
  const ageH = snap.at ? (Date.now() - Date.parse(snap.at)) / 3_600_000 : Infinity;
  if (ageH > 72) res.warnings.push(`the CloseBot list is ${Number.isFinite(ageH) ? Math.round(ageH / 24) + " days" : "of unknown age"} old — a studio connected since then is not in it yet`);

  const scope = kbScope(snap, new Set(keepOut.map(String)), new Set(settings.skip));
  /* Not a client any more (owner 12/20/2026: 6 false "box not written" alerts
     on accounts wiped into the clean pool the hour before). The CloseBot list
     still names them until its next daily check, so they are taken out here. */
  const notClient = await notClientAccounts(svc, scope.studios.map((s) => s.locationId));
  let studios = scope.studios.filter((s) => !notClient.has(s.locationId));
  res.leftOut = [...scope.leftOut, ...scope.studios.filter((s) => notClient.has(s.locationId)).map((s) => ({ locationId: s.locationId, name: s.name, why: notClient.get(s.locationId)! }))];
  if (!opts.dryRun && notClient.size) {
    // Their old "box not written" alerts are not true any more: close them.
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (account cleaned / in pool / not a client)", resolved_at: new Date().toISOString() })
      .eq("type", "knowledge_box").eq("status", "open").in("source_key", [...notClient.keys()].map((l) => `knowledge_box:${l}`));
  }
  if (opts.only?.length) {
    const want = new Set(opts.only);
    studios = studios.filter((s) => want.has(s.locationId));
    res.leftOut = res.leftOut.filter((l) => want.has(l.locationId));
    for (const id of want) if (!studios.some((s) => s.locationId === id) && !res.leftOut.some((l) => l.locationId === id)) {
      res.leftOut.push({ locationId: id, name: "", why: "not on slay / picute / NSP in the last CloseBot check" });
    }
  }
  res.inScope = studios.length;

  let lock: string | null = null;
  if (!opts.dryRun) {
    lock = await takeLock(svc, (opts.budgetMs ?? 240_000) + 60_000);
    if (!lock) return { ...res, skipped: "locked" };
  }
  try {
    const budget = opts.budgetMs ?? 240_000;
    const queue = [...studios];
    const worker = async () => {
      for (;;) {
        const s = queue.shift();
        if (!s) return;
        if (Date.now() - started > budget) { res.partial = true; res.unchecked.push(s.locationId); continue; }
        let out: KbStudioResult;
        try {
          out = await syncKnowledgeBox(s.locationId, { bot: s.bot, dryRun: opts.dryRun, tokenFor: opts.tokenFor, withText: opts.withText, name: s.name });
        } catch (e) {
          out = { locationId: s.locationId, studio: s.name, bot: s.bot, action: "error", wrote: false, error: e instanceof Error ? e.message : String(e) };
        }
        res.studios.push(out);
        res.counts[out.action]++;
        if (out.wrote) res.wrote++;
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, opts.concurrency ?? 4) }, worker));
    res.studios.sort((a, b) => a.studio.localeCompare(b.studio));
    // Price values not used (their lines got the fallback wording): listed so the team fixes them.
    for (const s of res.studios) for (const w of s.warnings ?? []) res.warnings.push(`${s.studio || s.locationId}: ${w}`);

    if (!opts.dryRun) {
      // Alerts: one per studio whose box could not be written; closed once it is.
      for (const s of res.studios.filter((x) => x.action === "error" || x.action === "blocked")) {
        const filed = await fileAlert(svc, {
          type: "knowledge_box", severity: "medium",
          title: `${s.studio || s.locationId}: the AI answer box was not written`,
          detail: `${s.error ?? "unknown"}. The AI there keeps answering from the box it has now (or none). Fix it, then the next hourly run writes it.`,
          source_key: `knowledge_box:${s.locationId}`,
          meta: { location_id: s.locationId, link: `https://app.gohighlevel.com/v2/location/${s.locationId}/settings/custom_values`, action: s.action },
          resurfaceAfterDays: 3,
        }).catch(() => false);
        if (filed) res.alerts.filed++;
      }
      const okKeys = res.studios.filter((x) => x.action === "same" || x.readBack === "exact").map((x) => `knowledge_box:${x.locationId}`);
      if (okKeys.length) {
        const { data: closed } = await svc.from("alerts")
          .update({ status: "resolved", resolved_by: "system (AI answer box written and read back)", resolved_at: new Date().toISOString() })
          .eq("type", "knowledge_box").eq("status", "open").in("source_key", okKeys).select("id");
        res.alerts.resolved = closed?.length ?? 0;
      }
      await svc.from("app_settings").upsert({
        key: KB_SYNC_LAST_KEY,
        value: {
          at: new Date().toISOString(), inScope: res.inScope, counts: res.counts, wrote: res.wrote, partial: res.partial,
          problems: res.studios.filter((x) => x.error).map((x) => ({ loc: x.locationId, studio: x.studio, error: x.error })),
          priceWarnings: res.studios.filter((x) => x.warnings?.length).map((x) => ({ loc: x.locationId, studio: x.studio, warnings: x.warnings })),
        },
        updated_at: new Date().toISOString(),
      });
    }
  } finally {
    if (lock) await dropLock(svc, lock);
  }
  return res;
}

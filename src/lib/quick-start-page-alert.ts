import type { SupabaseClient } from "@supabase/supabase-js";
import { agencyHeaders, MAIN_LOC } from "@/lib/first-cycle";
import { fileAlert, ghlContactUrl, isTestContact } from "@/lib/alerts";
import { DISCOVERY_CALENDARS } from "@/lib/discovery-reminder-alert";

/* ⚡ The new first page + Quick Start path on the real artist link (owner
   01/01/2027, #343). Two things must never go wrong quietly:

   1. An artist sent to the Quick Start page gets a Discovery text. The GHL
      automation "1.1 New Hot Leads [DAY 1]" lets her out early by the contact
      field "Sent To Call"; if that check or the field stops working, she gets
      the Discovery texts again. One box per artist.
   2. The page breaks: it does not open, its script, its video or the Quick
      Start call times are missing. One box, closes when the page is fine.

   Every alerts run, read only towards GHL. Nothing is sent to anyone. When the
   switch on the page is turned off on purpose there is no page box. */

type Svc = SupabaseClient;
const TYPE = "quick_start_page" as const;
/* /ppa (owner 01/02/2027, INBOX 503): the new page with the call booked inside
   the form. Same checks, no video. Looked at only while its page is live. */
const PAGES = [{ slug: "pmu-bookings", key: "qs-page:broken", video: true }, { slug: "ppa", key: "qs-page:broken-ppa", video: false }];
const BASE = "https://book.pmu-care.com";
const GHL = "https://services.leadconnectorhq.com";
const DAY = 86400_000;
export const LOOK_MS = 7 * DAY;

export type Msg = { direction?: string; body?: string; at: number };

/** The words of the automation's Discovery texts and emails (read live 01/01/2027). */
export const isDiscoveryText = (body: string | undefined) =>
  /book your free discovery call|see if what we do is a fit|capacity to see more PMU clients|able to book a quick call already|your discovery call/i.test(
    String(body ?? "").replace(/&nbsp;/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " "));

/** Did she get a Discovery text after she was sent to the Quick Start page? */
export function gotDiscoveryText(leadAt: number, msgs: Msg[]): boolean {
  return msgs.some((m) => m.direction === "outbound" && m.at >= leadAt && isDiscoveryText(m.body));
}

export type PageRead = { page: boolean; script: boolean; video: boolean; times: boolean };
export const pageProblems = (r: PageRead): string[] => [
  ...(r.page ? [] : ["the page does not open, or the Quick Start part is missing on it"]),
  ...(r.script ? [] : ["the page's script does not load"]),
  ...(r.video ? [] : ["the video does not load"]),
  ...(r.times ? [] : ["there are no open Quick Start Call times"]),
];

/* Twice before "broken": one slow answer is not a broken page. */
async function twice(check: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 2; i++) {
    try { if (await check()) return true; } catch { /* try again */ }
    if (!i) await new Promise((ok) => setTimeout(ok, 4000));
  }
  return false;
}

export async function readPage(slug = "pmu-bookings", needVideo = true): Promise<PageRead> {
  // ?preview= keeps this check out of the visitor numbers and any split test.
  const get = (path: string, method = "GET") => fetch(BASE + path, { method, cache: "no-store", signal: AbortSignal.timeout(15000) });
  let scriptSrc = "/onebox-b2b.js", video = "";
  const page = await twice(async () => {
    const r = await get(`/${slug}?preview=1`);
    const html = r.ok ? await r.text() : "";
    scriptSrc = html.match(/src="(\/onebox-b2b\.js[^"]*)"/)?.[1] ?? scriptSrc;
    return html.includes('"quickStart":"1"') && html.includes('"quickStartCalendarId"');
  });
  const script = await twice(async () => {
    const r = await get(scriptSrc);
    const js = r.ok ? await r.text() : "";
    video = js.match(/quick-start-v\d+\.mp4/)?.[0] ?? "";
    return needVideo ? !!video : js.includes("bk-times");
  });
  const [videoOk, times] = await Promise.all([
    !needVideo ? Promise.resolve(true) : video ? twice(async () => (await get(`/deck/quick-start-video/${video}`, "HEAD")).ok) : Promise.resolve(!script),
    twice(async () => {
      const r = await get(`/api/onebox/slots?slug=${slug}&call=quick&start=${Date.now()}&end=${Date.now() + 14 * DAY}`);
      const j = (await r.json()) as { ok?: boolean; dates?: Record<string, string[]> };
      return !!j.ok && Object.values(j.dates ?? {}).some((d) => d.length > 0);
    }),
  ]);
  return { page, script, video: videoOk, times };
}

export async function scanQuickStartPage(svc: Svc, opts: { dry?: boolean; now?: number } = {}): Promise<Record<string, unknown>> {
  const now = opts.now ?? Date.now();
  const { data: rows, error: rowErr } = await svc.from("onebox_clients").select("slug, status, extras").in("slug", PAGES.map((p) => p.slug));
  if (rowErr) throw new Error(rowErr.message);
  const isOn = (slug: string) => (rows ?? []).some((r) => r.slug === slug && r.status === "live" && (r.extras as { b2b?: { quickStart?: string } } | null)?.b2b?.quickStart === "1");

  // 1. The pages themselves.
  const pages = await Promise.all(PAGES.filter((p) => isOn(p.slug)).map(async (p) => {
    const read = await readPage(p.slug, p.video);
    return { ...p, read, problems: pageProblems(read) };
  }));
  const broken = pages.filter((p) => p.problems.length);

  // 2. Artists sent to the Quick Start page in the last 7 days.
  const { data: leads, error } = await svc.from("onebox_leads")
    .select("id, full_name, ghl_contact_id, created_at")
    .in("slug", PAGES.map((p) => p.slug)).eq("answers->>path", "Quick Start Call")
    .gt("created_at", new Date(now - LOOK_MS).toISOString())
    .order("created_at", { ascending: false }).limit(200);
  if (error) throw new Error(error.message);
  const people = (leads ?? []).filter((l) => l.ghl_contact_id && !isTestContact(String(l.full_name ?? ""))) as
    Array<{ id: number; full_name: string; ghl_contact_id: string; created_at: string }>;

  const hit: typeof people = [];
  const failed = new Set<string>();
  let checked = 0;
  if (people.length) {
    const a = await agencyHeaders();
    if ("error" in a) return { error: a.error, broken: broken.map((p) => p.slug) };
    const get = async (path: string, version = "2021-04-15") => {
      for (let i = 0; ; i++) {
        const r = await fetch(GHL + path, { headers: { ...a.H, Version: version }, cache: "no-store", signal: AbortSignal.timeout(20000) });
        if (r.status === 429 && i < 4) { await new Promise((ok) => setTimeout(ok, 1500 * (i + 1))); continue; }
        if (!r.ok) throw new Error(`GHL ${r.status} on ${path.split("?")[0]}`);
        return r.json();
      }
    };
    const one = async (l: (typeof people)[number]) => {
      try {
        const at = Date.parse(l.created_at);
        const convs = ((await get(`/conversations/search?locationId=${MAIN_LOC}&contactId=${l.ghl_contact_id}`)) as { conversations?: Array<{ id: string }> }).conversations ?? [];
        const msgs: Msg[] = [];
        for (const cv of convs) {
          const m = ((await get(`/conversations/${cv.id}/messages?limit=100`)) as
            { messages?: { messages?: Array<{ direction?: string; body?: string; dateAdded?: string }> } }).messages;
          for (const x of m?.messages ?? []) msgs.push({ direction: x.direction, body: x.body, at: Date.parse(x.dateAdded ?? "") || 0 });
        }
        checked++;
        if (!gotDiscoveryText(at, msgs)) return;
        // She booked a Discovery call herself: its texts are right.
        const ap = (await get(`/contacts/${l.ghl_contact_id}/appointments`, "2021-07-28")) as { events?: Array<{ calendarId?: string }> };
        if (!(ap.events ?? []).some((e) => DISCOVERY_CALENDARS.includes(String(e.calendarId)))) hit.push(l);
      } catch { failed.add(l.ghl_contact_id); }
    };
    for (let i = 0; i < people.length; i += 4) await Promise.all(people.slice(i, i + 4).map(one));
  }

  const res = { on: pages.map((p) => p.slug), problems: broken.map((p) => `${p.slug}: ${p.problems.join("; ")}`), leads: people.length, checked, failed: failed.size, discoveryTexts: hit.map((h) => h.full_name), filed: 0, resolved: 0 };
  if (opts.dry) return res;

  for (const p of broken) if (await fileAlert(svc, {
    type: TYPE, severity: "high", source_key: p.key, resurfaceAfterDays: 0.01,
    title: "The artist booking page has a problem",
    detail: `book.pmu-care.com/${p.slug}: ${p.problems.join("; ")}. Checked twice. Artists from the ads can be lost while this is open. This box closes by itself when the page is fine again.`,
    meta: { ...p.read, url: `${BASE}/${p.slug}?preview=1` },
  })) res.filed++;
  for (const l of hit) {
    if (await fileAlert(svc, {
      type: TYPE, severity: "high", source_key: `qs-page:${l.ghl_contact_id}`,
      title: `${l.full_name}: sent to the Quick Start Call, but got a Discovery text`,
      detail: `This artist charges under $500 and was sent to the Quick Start page, so there should be no Discovery texts. Check the step "Quick Start lead?" in the GHL automation "1.1 New Hot Leads [DAY 1]" and the contact field "Sent To Call". Closes by itself 7 days after the artist filled the page.`,
      meta: { contact_id: l.ghl_contact_id, lead_id: l.id, url: ghlContactUrl(MAIN_LOC, l.ghl_contact_id) },
    })) res.filed++;
  }

  const keep = new Set([...broken.map((p) => p.key), ...hit.map((h) => `qs-page:${h.ghl_contact_id}`), ...[...failed].map((c) => `qs-page:${c}`)]);
  const { data: open } = await svc.from("alerts").select("id, source_key").eq("type", TYPE).eq("status", "open");
  for (const o of (open ?? []) as Array<{ id: string; source_key: string }>) {
    if (keep.has(o.source_key)) continue;
    const { error: e } = await svc.from("alerts").update({ status: "resolved", resolved_by: "system (page fine again, or 7 days passed)", resolved_at: new Date(now).toISOString() }).eq("id", o.id);
    if (!e) res.resolved++;
  }
  return res;
}

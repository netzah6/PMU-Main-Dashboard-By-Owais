import type { SupabaseClient } from "@supabase/supabase-js";
import { listStudios, readStudio, verdict, type StudioRead } from "@/lib/open-times-alert";
import { PAY_LINK_STATUS_KEY } from "@/lib/pay-link-alert";
import { TEXTING_STATUS_KEY } from "@/lib/texting-check";
import { lowDepositPageChecks } from "@/lib/low-deposit-page-checks";

/* 📉 Low deposits → "why is she low?" checks (owner yes 12/15/2026, task
   #87). Per studio on the list, the reasons the dashboard can already COUNT
   today, each red / orange / green — or grey when there is not enough data
   or the check could not run. Never green on a guess: a failed read, an old
   count, a run that errored, a studio the check skipped, a muted or waiting
   box — all grey (Max review 12/16/2026).

   Read only: it reads what the daily checks already saved, plus each
   studio's booking calendar live (free times, the same read as the
   📅 open-times box). Nothing is changed in any account, nothing is sent,
   no alert is filed.

   Left out on purpose: "artist calls leads" (Kill Call). On 12/15 it read
   too low — calls missing from the call sheet, and automatic texts after a
   call counted as the AI still talking (Annie: 11 vs about 23 by hand). It
   comes back once that count is fixed. */

export type CheckColor = "red" | "orange" | "green" | "grey";
/* group: "lead" = how her leads are handled (#87), "page" = her booking page (#91). */
export type Check = { key: string; label: string; color: CheckColor; value: string; how: string; group?: "lead" | "page" };
export type StudioChecks = { slug: string; checks: Check[] };

const FRESH_MS = 36 * 3600_000; // a daily check older than this counts as "not run"
const SWEEP_FRESH_MS = 2 * 3600_000; // the "lead got no text" sweep runs every 30 min
const KILL_MIN_QUALIFIED = 10;
/* Kill Text finds her hand texts only among leads our copy of GHL marks
   "ai off". If our copy is missing many of her leads (BLM 12/15: 13 of 44),
   the count reads low — show grey instead of a green guess. */
const KILL_MIN_COVERAGE = 0.8;
export const acctNorm = (t: unknown) => String(t ?? "").toLowerCase().replace(/\s*-\s*ad\s*account.*$/i, "")
  .replace(/\b(llc|pllc|inc|co|corp|ltd|the)\b/g, " ").replace(/[^a-z0-9]/g, "");
const usDay = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${m}/${d}/${y}`; };

type Named = { name?: string; slug?: string; why?: string };
/* What a daily check saved. A run that failed saves { at, error } only. */
export type StatusDoc = { at?: string; error?: string; bad?: Array<{ slug?: string; name?: string; problem?: string; sent?: number; refused?: number }>; not_checked?: Array<Named | string>; empty_no_ai?: string[]; quiet?: Named[] };
export type AlertRow = { type: string; status: string; muted: boolean | null; source_key: string; title: string; created_at: string; resolved_at: string | null };
/* loc = her GHL account. Two booking pages can share one account (twin
   pages); the daily checks save ONE slug/name per account, so a studio is
   matched by account too (Max review 12/16). locOf turns a saved slug or
   name into its account. */
type Who = { slug: string; name: string; loc?: string; locOf?: (n: Named | string) => string | null };

const grey = (key: string, label: string, how: string, value = "Not checked"): Check => ({ key, label, color: "grey", value, how });
const isMe = (who: Who, n: Named | string) => {
  const same = typeof n === "string"
    ? n === who.slug || acctNorm(n) === acctNorm(who.name)
    : n.slug === who.slug || (!!n.name && acctNorm(n.name) === acctNorm(who.name));
  if (same) return true;
  const l = who.loc && who.locOf ? who.locOf(n) : null;
  return !!l && l === who.loc;
};
/* A saved daily run is usable only when it ran recently AND finished. */
export function runProblem(doc: StatusDoc | undefined | null, now: number): string | null {
  if (!doc?.at) return "The daily check has not saved a run.";
  if (now - Date.parse(doc.at) > FRESH_MS) return "The daily check did not run in the last 36 hours.";
  if (doc.error) return `The last daily check failed (${doc.error.slice(0, 80)}).`;
  if (!Array.isArray(doc.bad)) return "The last daily check saved no result.";
  return null;
}

/* ---------- pure checks (exported for tests) ---------- */

export function killTextCheck(k: { qualified: number; texted: number; dead: number; computed_at: string } | null, cover: { n: number; known: number } | null, readOk: boolean, now: number): Check {
  const L = "Artist texts by hand";
  if (!readOk) return grey("killtext", L, "The count could not be read just now.");
  if (k && now - Date.parse(k.computed_at) > FRESH_MS) return grey("killtext", L, `The count is old (last counted ${usDay(k.computed_at)}).`, "Not enough data");
  if (cover && cover.n >= KILL_MIN_QUALIFIED && cover.known / cover.n < KILL_MIN_COVERAGE)
    return grey("killtext", L, `Our copy of her account knows only ${cover.known} of her ${cover.n} new leads (14 days), so this count would read too low.${k ? ` It shows ${k.dead} of ${k.qualified}.` : ""}`, "Not enough data");
  if (!cover) return grey("killtext", L, "Her new leads could not be matched with our copy of her account.", "Not enough data");
  if (!k || k.qualified < KILL_MIN_QUALIFIED) return grey("killtext", L, k ? `Only ${k.qualified} good leads in 14 days (needs ${KILL_MIN_QUALIFIED}).` : "No count for this studio yet.", "Not enough data");
  const pct = Math.round((k.dead / k.qualified) * 100);
  return { key: "killtext", label: L, color: pct >= 15 ? "red" : pct >= 7 ? "orange" : "green", value: `${pct}%`,
    how: `She texted ${k.texted} leads herself; ${k.dead} of ${k.qualified} good leads lost the AI after that (14 days, counted ${usDay(k.computed_at)}).` };
}

export function openTimesCheck(o: Pick<StudioRead, "open4" | "booked4" | "nextOpen"> | "failed" | null | undefined): Check {
  const L = "Open times in calendar";
  if (!o || o === "failed") return grey("open", L, o === "failed" ? "Her calendar could not be read just now." : "No booking calendar found for this studio.");
  const v = verdict(o);
  const next = o.nextOpen ? `next open time ${usDay(o.nextOpen)}` : "no open time in the next 21 days";
  if (v?.kind === "closed") return { key: "open", label: L, color: "red", value: "Closed", how: `No open time in the next 4 days and only ${o.booked4} appointment(s); ${next}.` };
  if (v?.kind === "full") return { key: "open", label: L, color: "orange", value: "Full", how: `Booked up: ${o.booked4} appointments, no free time in the next 4 days; ${next}.` };
  return { key: "open", label: L, color: "green", value: `${o.open4} open`, how: `${o.open4} open times in the next 4 days (read just now).` };
}

export function payLinkCheck(who: Who, doc: StatusDoc | null | undefined, openBox: AlertRow | undefined, readOk: boolean, now: number): Check {
  const L = "Pay link works";
  if (!readOk) return grey("paylink", L, "The daily check's result could not be read just now.");
  const bad = doc?.bad?.find((b) => isMe(who, b));
  if (openBox) return { key: "paylink", label: L, color: "red", value: "Broken", how: openBox.title };
  const prob = runProblem(doc, now);
  if (prob) return grey("paylink", L, prob);
  if (bad) return { key: "paylink", label: L, color: "red", value: "Broken", how: `Daily check: ${bad.problem ?? "link does not open"}.` };
  if ((doc!.empty_no_ai ?? []).some((n) => isMe(who, n))) return grey("paylink", L, "AI is off for her, so the check skips her link.");
  const nc = (doc!.not_checked ?? []).find((n) => isMe(who, n));
  if (nc) return grey("paylink", L, `The daily check could not read her account${typeof nc !== "string" && nc.why ? ` (${nc.why})` : ""}.`);
  return { key: "paylink", label: L, color: "green", value: "Works", how: `Opened by the daily check ${usDay(doc!.at!)}.` };
}

/* The 📵 sweep (every 30 min) saves, per lead it could NOT read, an entry
   with her slug; its row's updated_at says when it last ran. */
export function silentLeadsCheck(who: Who, sweepAt: string | null, uncheckedHere: number, boxes: AlertRow[], readOk: boolean, now: number): Check {
  const L = "New leads get a text";
  if (!readOk) return grey("silent", L, "The check's result could not be read just now.");
  const mine = boxes.filter((a) => a.type === "silent_leads" && (a.source_key === `silent-leads:${who.slug}` || a.source_key === `silent-leads-unchecked:${who.slug}`))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = mine.find((a) => a.status === "open" && a.source_key === `silent-leads:${who.slug}` && !a.muted);
  if (open) return { key: "silent", label: L, color: "red", value: "Some got none", how: open.title };
  const muted = mine.find((a) => a.muted && a.status !== "resolved");
  if (muted) return grey("silent", L, `A "lead got no text" box for her is muted, so this is not known: ${muted.title}`);
  const waiting = mine.find((a) => a.status === "waiting");
  if (waiting) return grey("silent", L, `A "lead got no text" box for her is waiting for a later check: ${waiting.title}`);
  const cant = mine.find((a) => a.status === "open" && a.source_key === `silent-leads-unchecked:${who.slug}`);
  if (cant) return grey("silent", L, cant.title);
  if (uncheckedHere > 0) return grey("silent", L, `The last check could not read ${uncheckedHere} of her new lead(s).`);
  if (!sweepAt || now - Date.parse(sweepAt) > SWEEP_FRESH_MS) return grey("silent", L, sweepAt ? `The check last ran ${usDay(sweepAt)}; it should run every 30 minutes.` : "The check has not saved a run.");
  const last = mine.find((a) => a.source_key === `silent-leads:${who.slug}`);
  return { key: "silent", label: L, color: "green", value: "OK", how: last ? `Last problem ${usDay(last.created_at)} (${last.title.replace(/^[^:]*:\s*/, "")}), fixed since.` : "No \"lead got no text\" box in 30 days." };
}

export function textingCheck(who: Who, loc: string, doc: StatusDoc | null | undefined, openBox: AlertRow | undefined, readOk: boolean, now: number): Check {
  const L = "Texts not refused";
  if (!readOk) return grey("texting", L, "The daily check's result could not be read just now.");
  if (openBox) return { key: "texting", label: L, color: "red", value: "Refused", how: openBox.title };
  const prob = runProblem(doc, now);
  if (prob) return grey("texting", L, prob);
  const bad = doc!.bad!.find((b) => isMe(who, b));
  if (bad) return { key: "texting", label: L, color: "red", value: "Refused", how: `${bad.refused} of ${bad.sent} texts refused in 2 days.` };
  const nc = (doc!.not_checked ?? []).find((n) => isMe(who, n));
  if (nc) return grey("texting", L, `The daily check could not read her account${typeof nc !== "string" && nc.why ? ` (${nc.why})` : ""}.`);
  /* Older runs did not save which studios sent nothing: unknown, not clean. */
  if (!Array.isArray(doc!.quiet)) return grey("texting", L, "The daily check did not save how many texts she sent; shows from its next run.");
  if (doc!.quiet.some((n) => isMe(who, n))) return grey("texting", L, "She sent no texts in the last 2 days, so there is nothing to judge.", "No texts");
  void loc;
  return { key: "texting", label: L, color: "green", value: "OK", how: `Daily check ${usDay(doc!.at!)}: texts went out, none refused.` };
}

/* Our own saved ad data for her account(s) (never Ads Manager): money spent in the
   last 3 days, and money the ads Facebook flags spent in the last 30 days. */
export type AdSpend = { acctSpent3: number; flaggedSpent30: number; flagged: string[] };

export function adsCheck(mine: Array<{ account_id: string | number; checked_at: string | null }>, boxes: AlertRow[], readOk: boolean, now: number, spend?: AdSpend | null): Check {
  const L = "Ads running right";
  if (!readOk) return grey("ads", L, "Her ad data could not be read just now.");
  const hers = boxes.filter((a) => a.type === "ad_problem" && mine.some((m) => a.source_key === `adprob:${m.account_id}`)).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const open = hers.find((a) => a.status === "open" && !a.muted);
  /* Owner 12/20/2026 (Luscious Mane): a flag on an ad that spent nothing, while her other
     ads keep spending, is not why leads stop, so don't send the team to fix the ads. */
  if (open && spend && spend.flagged.length && spend.flaggedSpent30 === 0 && spend.acctSpent3 > 0)
    return { key: "ads", label: L, color: "green", value: "OK", how: `Facebook flags an ad that spent $0 in 30 days (${spend.flagged.slice(0, 2).join("; ")}). Her running ads spent $${Math.round(spend.acctSpent3)} in the last 3 days.` };
  if (open) return { key: "ads", label: L, color: "red", value: "Problem", how: open.title };
  const muted = hers.find((a) => a.muted && a.status !== "resolved");
  if (muted) return grey("ads", L, `An ad problem box for her is muted, so this is not known: ${muted.title}`);
  const waiting = hers.find((a) => a.status === "waiting");
  if (waiting) return grey("ads", L, `An ad problem box for her is waiting for a later check: ${waiting.title}`);
  const read = mine.filter((m) => m.checked_at && now - Date.parse(m.checked_at) < FRESH_MS);
  if (!read.length) return grey("ads", L, mine.length ? "Her ad account was not read in the last 36 hours." : "No ad account found with her name.");
  const last = hers[0];
  return { key: "ads", label: L, color: "green", value: "OK", how: last ? `Facebook showed a problem ${usDay(last.created_at)}, fixed since.` : "Facebook shows no problem with her ads." };
}

/* ---------- reads ---------- */

type Res<T> = { data: T[]; ok: boolean };
/* Every read checks its error and pages past the 1,000-row cap; a failed
   read makes only ITS checks grey. */
async function readAll<T>(q: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<Res<T>> {
  const data: T[] = [];
  try {
    for (let from = 0; ; from += 1000) {
      const { data: d, error } = await q(from, from + 999);
      if (error) return { data, ok: false };
      data.push(...((d ?? []) as T[]));
      if (!d || d.length < 1000) return { data, ok: true };
    }
  } catch { return { data, ok: false }; }
}

export async function lowDepositChecks(
  svc: SupabaseClient,
  studios: Array<{ slug: string; name: string }>,
  now = Date.now(),
): Promise<StudioChecks[]> {
  if (!studios.length) return [];
  const slugs = studios.map((s) => s.slug);
  const since30 = new Date(now - 30 * 86400_000).toISOString();
  const since14 = new Date(now - 14 * 86400_000).toISOString();

  const [killR, statusR, alertsR, clientsR, cmR, acctR, openList, recentR, allR] = await Promise.all([
    readAll<{ slug: string; qualified: number; texted: number; dead: number; computed_at: string }>((a, b) => svc.from("text_kill_stats").select("slug, qualified, texted, dead, computed_at").in("slug", slugs).order("slug").range(a, b)),
    readAll<{ key: string; value: unknown; updated_at: string | null }>((a, b) => svc.from("app_settings").select("key, value, updated_at").in("key", [PAY_LINK_STATUS_KEY, TEXTING_STATUS_KEY, "silent_leads_unchecked"]).order("key").range(a, b)),
    readAll<AlertRow>((a, b) => svc.from("alerts").select("type, status, muted, source_key, title, created_at, resolved_at")
      .in("type", ["silent_leads", "ad_problem", "pay_link", "texting_blocked"])
      .or(`status.in.(open,waiting),muted.eq.true,created_at.gte.${since30}`).order("id").range(a, b)),
    readAll<{ slug: string; client_name: string | null; location_id: string | null; config: Record<string, unknown> | null }>((a, b) => svc.from("onebox_clients").select("slug, client_name, location_id, config").in("slug", slugs).order("slug").range(a, b)),
    readAll<{ data: Record<string, unknown> }>((a, b) => svc.from("clients_master").select("data").order("id").range(a, b)),
    readAll<{ account_id: string | number; name: string | null; checked_at: string | null }>((a, b) => svc.from("meta_ad_accounts").select("account_id, name, checked_at").order("account_id").range(a, b)),
    listStudios(svc).then((r) => r.studios).catch(() => null),
    readAll<{ slug: string; ghl_contact_id: string | null; answers: Record<string, unknown> | null; full_name: string | null }>((a, b) => svc.from("onebox_leads").select("slug, ghl_contact_id, answers, full_name").in("slug", slugs).gte("created_at", since14).order("id").range(a, b)),
    readAll<{ slug: string; client_name: string | null; location_id: string | null }>((a, b) => svc.from("onebox_clients").select("slug, client_name, location_id").order("slug").range(a, b)),
  ]);
  /* Her booking page row (#91) — read in the background while the calendars are read. */
  const pagePromise = lowDepositPageChecks(svc, slugs, now).catch(() => null);
  /* Saved slug / name → GHL account, for twin pages on one account. */
  const locBySlug = new Map(allR.data.map((c) => [c.slug, c.location_id ?? ""]));
  const locByName = new Map(allR.data.filter((c) => c.client_name).map((c) => [acctNorm(c.client_name), c.location_id ?? ""]));
  const locOf = (n: Named | string): string | null => {
    const slug = typeof n === "string" ? n : n.slug;
    const name = typeof n === "string" ? n : n.name;
    return (slug && locBySlug.get(slug)) || (name && locByName.get(acctNorm(name))) || null;
  };

  const kill = new Map(killR.data.map((k) => [k.slug, k]));
  const status = new Map(statusR.data.map((s) => [s.key, s]));
  const clients = new Map(clientsR.data.map((c) => [c.slug, c]));

  /* Ad account(s) per studio: same name match as the ads panel (ignores case,
     LLC/Inc, "- Ad Account" and the "." a replacement account gets). */
  const adNameByBiz = new Map<string, string>();
  for (const r of cmR.data) {
    const d = r.data ?? {};
    const biz = acctNorm(d["Business Name"]);
    const ad = String(d["Ad account Name"] ?? d["Ad Account Name"] ?? "").trim();
    if (biz && ad) adNameByBiz.set(biz, ad);
  }

  /* Open times: read each studio's booking calendar live (read only). */
  const openBySlug = new Map<string, StudioRead | "failed">();
  const toRead = (openList ?? []).filter((s) => slugs.includes(s.slug));
  for (let i = 0; i < toRead.length; i += 6) {
    await Promise.all(toRead.slice(i, i + 6).map(async (s) => {
      try { openBySlug.set(s.slug, await readStudio(s, now)); } catch { openBySlug.set(s.slug, "failed"); }
    }));
  }

  /* How many of each studio's last-14-day leads our GHL copy knows. */
  const recentRows = recentR.data.filter((l) => !(l.answers ?? {}).disqualified && !/test/i.test(l.full_name ?? "") && l.ghl_contact_id);
  const ids = [...new Set(recentRows.map((l) => l.ghl_contact_id as string))];
  const known = new Set<string>();
  let coverOk = recentR.ok;
  for (let i = 0; i < ids.length && coverOk; i += 300) {
    const { data, error } = await svc.from("ghl_lead_status").select("contact_id").in("contact_id", ids.slice(i, i + 300));
    if (error) { coverOk = false; break; }
    for (const r of data ?? []) known.add(String(r.contact_id));
  }
  const cover = new Map<string, { n: number; known: number }>();
  for (const l of recentRows) { const c = cover.get(l.slug) ?? { n: 0, known: 0 }; c.n++; if (known.has(l.ghl_contact_id as string)) c.known++; cover.set(l.slug, c); }

  const pay = status.get(PAY_LINK_STATUS_KEY)?.value as StatusDoc | undefined;
  const txt = status.get(TEXTING_STATUS_KEY)?.value as StatusDoc | undefined;
  const sweep = status.get("silent_leads_unchecked");
  const unchecked = Object.values((sweep?.value ?? {}) as Record<string, { slug?: string }>);
  const alerts = alertsR.data;
  const page = await pagePromise;

  /* Ad accounts per studio, then our saved ad rows for just those accounts. */
  const mineOf = (st: { slug: string; name: string }) => {
    const c = clients.get(st.slug);
    const wants = new Set([acctNorm(st.name), acctNorm(c?.client_name), acctNorm(c?.config?.biz), acctNorm(adNameByBiz.get(acctNorm(st.name)) ?? adNameByBiz.get(acctNorm(c?.config?.biz)))].filter(Boolean));
    return acctR.data.filter((a) => wants.has(acctNorm(a.name)));
  };
  const acctIds = [...new Set(studios.flatMap((st) => mineOf(st).map((a) => String(a.account_id))))];
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const [flagR, dailyR] = acctIds.length ? await Promise.all([
    readAll<{ ad_id: string; account_id: string; ad_name: string | null; issues: string | null }>((a, b) => svc.from("meta_ad_status").select("ad_id, account_id, ad_name, issues").in("account_id", acctIds).not("issues", "is", null).order("ad_id").range(a, b)),
    readAll<{ ad_id: string; account_id: string; day: string; spend: number | string | null }>((a, b) => svc.from("meta_ad_daily").select("ad_id, account_id, day, spend").in("account_id", acctIds).gte("day", day(now - 30 * 86400_000)).order("ad_id").order("day").range(a, b)),
  ]) : [null, null];
  const spendOf = (ids: string[]): AdSpend | null => {
    if (!flagR?.ok || !dailyR?.ok || !ids.length) return null;
    const flags = flagR.data.filter((f) => ids.includes(String(f.account_id)));
    const flagIds = new Set(flags.map((f) => f.ad_id));
    const rows = dailyR.data.filter((d) => ids.includes(String(d.account_id)));
    const from3 = day(now - 3 * 86400_000);
    return {
      acctSpent3: rows.filter((d) => d.day >= from3).reduce((t, d) => t + Number(d.spend ?? 0), 0),
      flaggedSpent30: rows.filter((d) => flagIds.has(d.ad_id)).reduce((t, d) => t + Number(d.spend ?? 0), 0),
      flagged: flags.map((f) => `${f.ad_name ?? "ad"}: ${f.issues}`),
    };
  };

  return studios.map((st) => {
    const c = clients.get(st.slug);
    const loc = c?.location_id ?? "";
    const who: Who = { slug: st.slug, name: st.name, loc: loc || undefined, locOf };
    const wants = new Set([acctNorm(st.name), acctNorm(c?.client_name), acctNorm(c?.config?.biz), acctNorm(adNameByBiz.get(acctNorm(st.name)) ?? adNameByBiz.get(acctNorm(c?.config?.biz)))].filter(Boolean));
    const mine = acctR.data.filter((a) => wants.has(acctNorm(a.name)));
    const checks: Check[] = [
      killTextCheck(kill.get(st.slug) ?? null, coverOk ? cover.get(st.slug) ?? { n: 0, known: 0 } : null, killR.ok, now),
      openTimesCheck(openList === null ? "failed" : openBySlug.get(st.slug)),
      payLinkCheck(who, pay, alerts.find((a) => a.type === "pay_link" && a.status === "open" && !a.muted && a.source_key === `paylink:${loc}`), statusR.ok && alertsR.ok && allR.ok, now),
      silentLeadsCheck(who, sweep?.updated_at ?? null, unchecked.filter((u) => u.slug === st.slug).length, alerts, statusR.ok && alertsR.ok, now),
      textingCheck(who, loc, txt, alerts.find((a) => a.type === "texting_blocked" && a.status === "open" && !a.muted && a.source_key === `texting:${loc}`), statusR.ok && alertsR.ok && allR.ok, now),
      adsCheck(mine, alerts, acctR.ok && alertsR.ok && cmR.ok && clientsR.ok, now, spendOf(mine.map((a) => String(a.account_id)))),
    ];
    for (const ch of checks) ch.group = "lead";
    /* Page checks: if they could not be read, one grey line says so (never a guess). */
    checks.push(...(page?.get(st.slug) ?? [{ key: "page", label: "Booking page", color: "grey" as const, value: "Not checked", how: "The booking page numbers could not be read just now.", group: "page" as const }]));
    return { slug: st.slug, checks };
  });
}

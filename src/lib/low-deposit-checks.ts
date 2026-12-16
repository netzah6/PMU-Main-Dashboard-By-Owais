import type { SupabaseClient } from "@supabase/supabase-js";
import { listStudios, readStudio, verdict } from "@/lib/open-times-alert";
import { PAY_LINK_STATUS_KEY } from "@/lib/pay-link-alert";
import { TEXTING_STATUS_KEY } from "@/lib/texting-check";

/* 📉 Low deposits → "why is she low?" checks (owner yes 12/15/2026, task
   #87). Per studio on the list, the reasons the dashboard can already COUNT
   today, each red / orange / green — or grey when there is not enough data
   or the check could not run. Never green on a guess.

   Read only: it reads what the daily checks already saved, plus each
   studio's booking calendar live (free times, the same read as the
   📅 open-times box). Nothing is changed in any account, nothing is sent,
   no alert is filed.

   Left out on purpose: "artist calls leads" (Kill Call). On 12/15 it read
   too low — calls missing from the call sheet, and automatic texts after a
   call counted as the AI still talking (Annie: 11 vs about 23 by hand). It
   comes back once that count is fixed. */

export type CheckColor = "red" | "orange" | "green" | "grey";
export type Check = { key: string; label: string; color: CheckColor; value: string; how: string };
export type StudioChecks = { slug: string; checks: Check[] };

const FRESH_MS = 36 * 3600_000; // a daily check older than this counts as "not run"
const KILL_MIN_QUALIFIED = 10;
/* Kill Text finds her hand texts only among leads our copy of GHL marks
   "ai off". If our copy is missing many of her leads (BLM 12/15: 13 of 44),
   the count reads low — show grey instead of a green guess. */
const KILL_MIN_COVERAGE = 0.8;
const acctNorm = (t: unknown) => String(t ?? "").toLowerCase().replace(/\s*-\s*ad\s*account.*$/i, "")
  .replace(/\b(llc|pllc|inc|co|corp|ltd|the)\b/g, " ").replace(/[^a-z0-9]/g, "");
const usDay = (iso: string) => { const [y, m, d] = iso.slice(0, 10).split("-"); return `${m}/${d}/${y}`; };

type StatusDoc = { at?: string; bad?: Array<{ slug?: string; name?: string; problem?: string; sent?: number; refused?: number }>; not_checked?: string[]; empty_no_ai?: string[] };
type AlertRow = { type: string; status: string; source_key: string; title: string; created_at: string; resolved_at: string | null; meta: Record<string, unknown> | null };

export async function lowDepositChecks(
  svc: SupabaseClient,
  studios: Array<{ slug: string; name: string }>,
  now = Date.now(),
): Promise<StudioChecks[]> {
  if (!studios.length) return [];
  const slugs = studios.map((s) => s.slug);
  const since30 = new Date(now - 30 * 86400_000).toISOString();

  const [killRes, statusRes, alertsRes, clientsRes, cmRes, acctRes, openList] = await Promise.all([
    svc.from("text_kill_stats").select("slug, qualified, texted, dead, computed_at").in("slug", slugs),
    svc.from("app_settings").select("key, value").in("key", [PAY_LINK_STATUS_KEY, TEXTING_STATUS_KEY]),
    svc.from("alerts").select("type, status, source_key, title, created_at, resolved_at, meta")
      .in("type", ["silent_leads", "ad_problem", "pay_link", "texting_blocked"])
      .or(`status.eq.open,created_at.gte.${since30}`),
    svc.from("onebox_clients").select("slug, client_name, location_id, config").in("slug", slugs),
    svc.from("clients_master").select("data"),
    svc.from("meta_ad_accounts").select("account_id, name, checked_at"),
    listStudios(svc).then((r) => r.studios).catch(() => null),
  ]);

  const kill = new Map(((killRes.data ?? []) as Array<{ slug: string; qualified: number; texted: number; dead: number; computed_at: string }>).map((k) => [k.slug, k]));
  const status = new Map(((statusRes.data ?? []) as Array<{ key: string; value: StatusDoc }>).map((s) => [s.key, s.value]));
  const alerts = (alertsRes.data ?? []) as AlertRow[];
  const clients = new Map(((clientsRes.data ?? []) as Array<{ slug: string; client_name: string | null; location_id: string | null; config: Record<string, unknown> | null }>).map((c) => [c.slug, c]));

  /* Ad account(s) per studio: same name match as the ads panel (ignores case,
     LLC/Inc, "- Ad Account" and the "." a replacement account gets). */
  const adNameByBiz = new Map<string, string>();
  for (const r of (cmRes.data ?? []) as Array<{ data: Record<string, unknown> }>) {
    const d = r.data ?? {};
    const biz = acctNorm(d["Business Name"]);
    const ad = String(d["Ad account Name"] ?? d["Ad Account Name"] ?? "").trim();
    if (biz && ad) adNameByBiz.set(biz, ad);
  }
  const accts = (acctRes.data ?? []) as Array<{ account_id: string | number; name: string | null; checked_at: string | null }>;

  /* Open times: read each studio's booking calendar live (read only). */
  const openBySlug = new Map<string, { open4: number; booked4: number; nextOpen: string | null } | "failed">();
  const toRead = (openList ?? []).filter((s) => slugs.includes(s.slug));
  for (let i = 0; i < toRead.length; i += 6) {
    await Promise.all(toRead.slice(i, i + 6).map(async (s) => {
      try { openBySlug.set(s.slug, await readStudio(s, now)); } catch { openBySlug.set(s.slug, "failed"); }
    }));
  }

  /* How many of each studio's last-14-day leads our GHL copy knows. */
  const since14 = new Date(now - 14 * 86400_000).toISOString();
  const { data: recent } = await svc.from("onebox_leads").select("slug, ghl_contact_id, answers, full_name").in("slug", slugs).gte("created_at", since14);
  const recentRows = ((recent ?? []) as Array<{ slug: string; ghl_contact_id: string | null; answers: Record<string, unknown> | null; full_name: string | null }>)
    .filter((l) => !(l.answers ?? {}).disqualified && !/test/i.test(l.full_name ?? "") && l.ghl_contact_id);
  const known = new Set<string>();
  const ids = [...new Set(recentRows.map((l) => l.ghl_contact_id as string))];
  for (let i = 0; i < ids.length; i += 300) {
    const { data } = await svc.from("ghl_lead_status").select("contact_id").in("contact_id", ids.slice(i, i + 300));
    for (const r of data ?? []) known.add(String(r.contact_id));
  }
  const cover = new Map<string, { n: number; known: number }>();
  for (const l of recentRows) { const c = cover.get(l.slug) ?? { n: 0, known: 0 }; c.n++; if (known.has(l.ghl_contact_id as string)) c.known++; cover.set(l.slug, c); }

  const fresh = (doc: StatusDoc | undefined) => !!doc?.at && now - Date.parse(doc.at) < FRESH_MS;
  const pay = status.get(PAY_LINK_STATUS_KEY);
  const txt = status.get(TEXTING_STATUS_KEY);

  return studios.map((st) => {
    const c = clients.get(st.slug);
    const loc = c?.location_id ?? "";
    const checks: Check[] = [];

    /* 1. Artist texts leads by hand (Kill Text, 14 days) — same colors as Performance. */
    const k = kill.get(st.slug);
    const cv = cover.get(st.slug);
    if (cv && cv.n >= KILL_MIN_QUALIFIED && cv.known / cv.n < KILL_MIN_COVERAGE) {
      checks.push({ key: "killtext", label: "Artist texts by hand", color: "grey", value: "Not enough data", how: `Our copy of her account knows only ${cv.known} of her ${cv.n} new leads (14 days), so this count would read too low.${k ? ` It shows ${k.dead} of ${k.qualified}.` : ""}` });
    } else if (!k || k.qualified < KILL_MIN_QUALIFIED) {
      checks.push({ key: "killtext", label: "Artist texts by hand", color: "grey", value: "Not enough data", how: k ? `Only ${k.qualified} good leads in 14 days (needs ${KILL_MIN_QUALIFIED}).` : "No count for this studio yet." });
    } else {
      const pct = Math.round((k.dead / k.qualified) * 100);
      checks.push({ key: "killtext", label: "Artist texts by hand", color: pct >= 15 ? "red" : pct >= 7 ? "orange" : "green", value: `${pct}%`,
        how: `She texted ${k.texted} leads herself; ${k.dead} of ${k.qualified} good leads lost the AI after that (14 days, counted ${usDay(k.computed_at)}).` });
    }

    /* 2. Open times in the next 4 days — live from her booking calendar. */
    const o = openBySlug.get(st.slug);
    if (!o || o === "failed") {
      checks.push({ key: "open", label: "Open times in calendar", color: "grey", value: "Not checked", how: o === "failed" ? "Her calendar could not be read just now." : "No booking calendar found for this studio." });
    } else {
      const v = verdict(o);
      const next = o.nextOpen ? `next open time ${usDay(o.nextOpen)}` : "no open time in the next 21 days";
      checks.push(v?.kind === "closed"
        ? { key: "open", label: "Open times in calendar", color: "red", value: "Closed", how: `No open time in the next 4 days and only ${o.booked4} appointment(s); ${next}.` }
        : v?.kind === "full"
          ? { key: "open", label: "Open times in calendar", color: "orange", value: "Full", how: `Booked up: ${o.booked4} appointments, no free time in the next 4 days; ${next}.` }
          : { key: "open", label: "Open times in calendar", color: "green", value: `${o.open4} open`, how: `${o.open4} open times in the next 4 days (read just now).` });
    }

    /* 3. Pay link works — the daily pay-link check (opens her link). */
    const payBad = pay?.bad?.find((b) => b.slug === st.slug);
    const payOpen = alerts.find((a) => a.type === "pay_link" && a.status === "open" && a.source_key === `paylink:${loc}`);
    const aiOff = (pay?.empty_no_ai ?? []).some((n) => acctNorm(n) === acctNorm(st.name));
    if (payBad || payOpen) checks.push({ key: "paylink", label: "Pay link works", color: "red", value: "Broken", how: payBad ? `Daily check: ${payBad.problem ?? "link does not open"}.` : payOpen!.title });
    else if (!fresh(pay) || aiOff || (pay?.not_checked ?? []).some((n) => n === st.slug || acctNorm(n) === acctNorm(st.name)))
      checks.push({ key: "paylink", label: "Pay link works", color: "grey", value: "Not checked", how: aiOff ? "AI is off for her, so the check skips her link." : "The daily check did not run in the last 36 hours." });
    else checks.push({ key: "paylink", label: "Pay link works", color: "green", value: "Works", how: `Opened by the daily check ${usDay(pay!.at!)}.` });

    /* 4. New leads get a text — the 📵 "lead got no text" box. */
    const sl = alerts.filter((a) => a.type === "silent_leads" && a.source_key === `silent-leads:${st.slug}`).sort((a, b) => b.created_at.localeCompare(a.created_at));
    const slOpen = sl.find((a) => a.status === "open");
    checks.push(slOpen
      ? { key: "silent", label: "New leads get a text", color: "red", value: "Some got none", how: slOpen.title }
      : { key: "silent", label: "New leads get a text", color: "green", value: "OK", how: sl[0] ? `Last problem ${usDay(sl[0].created_at)} (${sl[0].title.replace(/^[^:]*:\s*/, "")}), fixed since.` : "No \"lead got no text\" box in 30 days." });

    /* 5. Texts not refused by the phone companies — the daily texting check. */
    const tBad = txt?.bad?.find((b) => b.slug === st.slug);
    const tOpen = alerts.find((a) => a.type === "texting_blocked" && a.status === "open" && a.source_key === `texting:${loc}`);
    if (tBad || tOpen) checks.push({ key: "texting", label: "Texts not refused", color: "red", value: "Refused", how: tBad ? `${tBad.refused} of ${tBad.sent} texts refused in 2 days.` : tOpen!.title });
    else if (!fresh(txt)) checks.push({ key: "texting", label: "Texts not refused", color: "grey", value: "Not checked", how: "The daily check did not run in the last 36 hours." });
    else checks.push({ key: "texting", label: "Texts not refused", color: "green", value: "OK", how: `Daily check ${usDay(txt!.at!)}: no refused texts.` });

    /* 6. Ad problem — the nightly Facebook read of her ad account. */
    const wants = new Set([acctNorm(st.name), acctNorm(c?.client_name), acctNorm(c?.config?.biz), acctNorm(adNameByBiz.get(acctNorm(st.name)) ?? adNameByBiz.get(acctNorm(c?.config?.biz)))].filter(Boolean));
    const mine = accts.filter((a) => wants.has(acctNorm(a.name)));
    const adOpen = alerts.find((a) => a.type === "ad_problem" && a.status === "open" && mine.some((m) => a.source_key === `adprob:${m.account_id}`));
    const read = mine.filter((m) => m.checked_at && now - Date.parse(m.checked_at) < FRESH_MS);
    if (adOpen) checks.push({ key: "ads", label: "Ads running right", color: "red", value: "Problem", how: adOpen.title });
    else if (!read.length) checks.push({ key: "ads", label: "Ads running right", color: "grey", value: "Not checked", how: mine.length ? "Her ad account was not read in the last 36 hours." : "No ad account found with her name." });
    else {
      const last = alerts.filter((a) => a.type === "ad_problem" && mine.some((m) => a.source_key === `adprob:${m.account_id}`)).sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
      checks.push({ key: "ads", label: "Ads running right", color: "green", value: "OK", how: last ? `Facebook showed a problem ${usDay(last.created_at)}, fixed since.` : "Facebook shows no problem with her ads." });
    }

    return { slug: st.slug, checks };
  });
}

import { NextRequest, NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { getAppLocationToken } from "@/lib/ghl-app";
import { PERSON_DEDUPE_MS, personKeys } from "@/lib/onebox";
import { listCheckoutTransactions } from "@/lib/fanbasis";
import { fetchProgramRows, findClientProgram } from "@/lib/client-program";
import { FROZEN_NO_TEST, isFrozen } from "@/lib/funnel-freeze";

export const fetchCache = "force-no-store";
export const maxDuration = 120;

// Split tests for a one-box funnel (admin only).
//   GET  ?slug=…                          → the test + per-variant results
//   GET  ?slug=…&list=1                   → the tests worth reading (B2B tests box)
//   GET  ?slug=…&exp=<id>                 → one test (an ended one: inside its own dates)
//   POST {action:"create", slug, name, variants:[…]}
//   POST {action:"status", id, status}    (running | paused)
//   POST {action:"weights", id, weights:{a:50,b:50}}

type VariantIn = { vkey: string; label: string; kind: string; target?: string; weight?: number; config_override?: Record<string, string> };

export async function GET(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const slug = req.nextUrl.searchParams.get("slug") ?? "";
  if (!slug) return NextResponse.json({ error: "slug required" }, { status: 400 });

  const svc = createServiceClient();
  type Exp = { id: number; name: string; status: string; created_at: string };
  /* When did a stopped test end? Its updated_at is NOT reliable — older
     tests were stopped straight in the database without stamping it (#56
     reads 10/18/2026 but took visitors until 11/09/2026). The direct proof
     is the splitter itself: it only puts visitors into a RUNNING test, so a
     stopped test ended at its last visitor. Read from the visitor rows. */
  const lastVisit = async (e: Exp): Promise<string | null> => {
    if (e.status === "running") return null;
    const { data } = await svc.from("onebox_assignments").select("created_at").eq("experiment_id", e.id)
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    return (data?.created_at as string | undefined) ?? null;
  };

  /* ?list=1 → the tests on this slug worth reading, newest first, for the
     Funnels tab's B2B tests box (owner, 12/01/2026: "a box like the B2C
     one, so I can track the numbers from there"). Database only, no GHL
     calls. Left out: a test prepared ahead but never started (no
     visitors) and early tries too small to read (under 50 visitors). */
  if (req.nextUrl.searchParams.get("list")) {
    const { data: rows } = await svc.from("onebox_experiments").select("id, name, status, created_at").eq("slug", slug).order("created_at", { ascending: false });
    const out = await Promise.all(((rows ?? []) as Exp[]).map(async (e) => {
      const [{ count }, endedAt] = await Promise.all([
        svc.from("onebox_assignments").select("vkey", { count: "exact", head: true }).eq("experiment_id", e.id).gte("created_at", e.created_at),
        lastVisit(e),
      ]);
      return { id: e.id, name: e.name, status: e.status, startedAt: e.created_at, endedAt, visitors: count ?? 0 };
    }));
    return NextResponse.json({ experiments: out.filter((e) => e.status === "running" || (e.endedAt && e.visitors >= 50)) });
  }

  /* ?exp=<id> → that test (an ended one, from the list above). Otherwise
     the RUNNING test first; only when none runs, the newest one. A test
     prepared ahead (paused, created while another test still runs — the
     B2B call-times test, 12/01/2026) must not hide the live test's numbers
     or offer a one-click Resume next to them. */
  const expParam = req.nextUrl.searchParams.get("exp");
  const newestExp = (running: boolean) => {
    let q = svc.from("onebox_experiments").select("id, name, status, created_at").eq("slug", slug);
    if (running) q = q.eq("status", "running");
    return q.order("created_at", { ascending: false }).limit(1).maybeSingle();
  };
  const exp = (expParam
    ? (await svc.from("onebox_experiments").select("id, name, status, created_at").eq("slug", slug).eq("id", Number(expParam)).maybeSingle()).data
    : ((await newestExp(true)).data ?? (await newestExp(false)).data)) as Exp | null;
  if (!exp) return NextResponse.json({ experiment: null });
  /* Visitors and leads after a stopped test's last visitor belong to
     whatever ran next, so an ended test is read inside its own window
     only. Outcomes of its leads (calls, demos, closes) still count when
     they come later — that is the lead's result, not a new lead. Only
     applied with ?exp, so every existing card reads exactly as before. */
  const until = expParam ? await lastVisit(exp) : null;
  const untilMs = until ? new Date(until).getTime() : Infinity;

  /* PostgREST returns at most 1,000 rows per call. A running test soon has
     more visitors than that (the B2B test had 2,160 on 11/08/2026 and the
     card read "1000" for one side and "0" for the other), so assignments
     and leads are read in pages until a short page comes back. */
  async function allRows<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null }>): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await build(from, from + 999);
      out.push(...(data ?? []));
      if (!data || data.length < 1000) break;
    }
    return out;
  }
  const [{ data: variants }, assigns, slugLeads, { data: client }] = await Promise.all([
    svc.from("onebox_variants").select("vkey, label, kind, target, weight, config_override").eq("experiment_id", exp.id).order("vkey"),
    allRows<{ vkey: string }>((from, to) => {
      let q = svc.from("onebox_assignments").select("vkey").eq("experiment_id", exp.id).gte("created_at", exp.created_at);
      if (until) q = q.lte("created_at", until);
      return q.order("created_at").range(from, to);
    }),
    allRows<{ experiment_id: number | null; variant_key: string | null; ghl_status: string | null; ghl_appointment_id: string | null; ghl_contact_id: string | null; picked_time_at: string | null; answers: unknown; created_at: string; phone: string | null; full_name: string | null }>(
      (from, to) => {
        let q = svc.from("onebox_leads").select("experiment_id, variant_key, ghl_status, ghl_appointment_id, ghl_contact_id, picked_time_at, answers, created_at, phone, full_name").eq("slug", slug).gte("created_at", exp.created_at);
        if (until) q = q.lte("created_at", until);
        return q.order("created_at").range(from, to);
      }),
    svc.from("onebox_clients").select("location_id, config, client_name, extras").eq("slug", slug).single(),
  ]);
  /* When BOTH sides are one-box pages, a lead belongs to this test only if
     it carries this test's number. Side letters repeat across tests (every
     test has an "a" and a "b"), so a lead from an older test's link — e.g.
     a saved ?ob_e=57&ob_v=b — would otherwise be counted on this test's
     "b" side. Tests against the original funnel keep the old rule (slug +
     start date), so their numbers don't move. */
  const allOnebox = (variants ?? []).length > 0 && (variants ?? []).every((v) => v.kind === "onebox");
  const leads = allOnebox ? slugLeads.filter((l) => String(l.experiment_id ?? "") === String(exp.id)) : slugLeads;

  const visitors: Record<string, number> = {};
  for (const a of assigns ?? []) visitors[a.vkey] = (visitors[a.vkey] ?? 0) + 1;

  /* Netzah's funnel stages, per variant: leads → picked a date & time →
     paid the deposit. "picked" is cumulative (a paid lead also picked),
     which matches how the original funnel's calendar counts it. */
  const ours: Record<string, { leads: number; picked: number; paid: number; aiPaid: number }> = {};
  const ourApptIds = new Set<string>();
  /* Unique clients: repeat submissions/payments by the same person within
     21 days merge into one counted journey (Gina paid twice, 7 min apart,
     under two emails — one deposit). After 3+ weeks they count anew. */
  type Journey = { ms: number; vkey: string; picked: boolean; paid: boolean; aiPaid: boolean };
  const journeys = new Map<string, Journey>();
  const sorted = [...(leads ?? [])].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  for (const l of sorted) {
    if (l.ghl_appointment_id) ourApptIds.add(l.ghl_appointment_id);
    if (/\btest\b/i.test(String(l.full_name ?? ""))) continue; // team test submissions never count
    const ms = new Date(l.created_at as string).getTime();
    const keys = personKeys(l.full_name as string, ((l.answers ?? {}) as { email?: string }).email, l.phone as string);
    let j: Journey | undefined;
    for (const key of keys) {
      const hit = journeys.get(key);
      if (hit && ms - hit.ms < PERSON_DEDUPE_MS) { j = hit; break; }
    }
    const depositPaid = l.ghl_status === "booked" || l.ghl_status === "paid" || l.ghl_status === "paid-not-booked";
    const aiPaid = l.ghl_status === "paid-followup";
    const picked = depositPaid || aiPaid || !!l.picked_time_at;
    if (!j) {
      j = { ms, vkey: (l.variant_key as string) ?? "?", picked: false, paid: false, aiPaid: false };
      (ours[j.vkey] ??= { leads: 0, picked: 0, paid: 0, aiPaid: 0 }).leads++;
    }
    const c = (ours[j.vkey] ??= { leads: 0, picked: 0, paid: 0, aiPaid: 0 });
    if (picked && !j.picked) { c.picked++; j.picked = true; }
    if (depositPaid && !j.paid) { c.paid++; j.paid = true; }
    if (aiPaid && !j.aiPaid) { c.aiPaid++; j.aiPaid = true; }
    for (const key of keys) journeys.set(key, j);
  }

  // An "external" variant books straight into GHL, so its bookings are the
  // calendar's appointments since the test began minus the ones we made.
  let externalBooked: number | null = null;
  const externalAppts: { email: string; addedMs: number }[] = [];
  const externalVariant = (variants ?? []).find((v) => v.kind === "external");
  const calendarId = (client?.config as Record<string, string>)?.calendarId;
  if (externalVariant && calendarId && client?.location_id) {
    try {
      const tok = await getAppLocationToken(client.location_id as string);
      if (tok.token) {
        const startMs = new Date(exp.created_at as string).getTime();
        const endMs = Date.now() + 120 * 86400000;
        const r = await fetch(
          `https://services.leadconnectorhq.com/calendars/events?locationId=${encodeURIComponent(client.location_id as string)}` +
            `&calendarId=${encodeURIComponent(calendarId)}&startTime=${startMs}&endTime=${endMs}`,
          { headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", Accept: "application/json" }, signal: AbortSignal.timeout(20000) }
        );
        if (r.ok) {
          const j = (await r.json()) as { events?: { id?: string; contactId?: string; dateAdded?: string; appointmentStatus?: string }[] };
          const all = (j.events ?? []).filter((e) => {
            if (e.appointmentStatus === "cancelled") return false;
            const added = e.dateAdded ? new Date(e.dateAdded).getTime() : startMs;
            return added >= startMs && added <= untilMs;
          });
          const ext = all.filter((e) => !e.id || !ourApptIds.has(e.id));
          /* Only appointments whose CONTACT came through the original
             funnel's survey count as its bookings. The calendar also
             collects manual entries, AI text-thread bookings (for either
             side's leads) and reschedules — which made "picked" exceed
             "leads" on busy calendars and flattered the original side.
             The source check mirrors the external-leads filter below;
             an unfetchable contact stays uncounted (undercounting beats
             crediting the funnel with someone else's booking). The same
             filtered list drives the deposit-window check, so off-funnel
             payers no longer count for either side there. */
          let verifiedBooked = 0;
          await Promise.all(ext.slice(0, 60).map(async (e) => {
            if (!e.contactId) return;
            try {
              const cr = await fetch(`https://services.leadconnectorhq.com/contacts/${e.contactId}`, {
                headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" },
                signal: AbortSignal.timeout(10000),
              });
              if (!cr.ok) return;
              const cj = (await cr.json()) as { contact?: { email?: string; source?: string } };
              if (!String(cj.contact?.source ?? "").toLowerCase().includes("pmu survey")) return;
              verifiedBooked++;
              const em = String(cj.contact?.email ?? "").trim().toLowerCase();
              if (em) externalAppts.push({ email: em, addedMs: e.dateAdded ? new Date(e.dateAdded).getTime() : startMs });
            } catch { /* skip this appointment */ }
          }));
          externalBooked = verifiedBooked;
        }
      }
    } catch {
      /* leave null — the UI shows it as unavailable rather than wrong */
    }
  }

  /* Deposits = FUNNEL-NATIVE auto-bookings only, both sides. The AI's
     SMS follow-up collects deposits too, but that is a different channel
     and must not appear in this comparison.
     One-box side: statuses set by our on-page checkout callback (an
     AI-link payment becomes "paid-followup" and is excluded).
     Original side: their funnel holds the chosen slot for 10 minutes on
     the deposit page — so a native payment can only land while that hold
     is alive. A Fanbasis transaction from an externally-booked contact
     within 15 minutes of the appointment's creation (hold + checkout
     grace) is the funnel; anything later is the AI's SMS recovery. */
  let externalDeposits: number | null = null;
  let externalAiDeposits: number | null = null;
  const fanProductId = ((client?.config as Record<string, string>)?.fanbasisProductId ?? "").trim();
  if (fanProductId && externalVariant) {
    try {
      const txns = await listCheckoutTransactions(fanProductId);
      const startMs = new Date(exp.created_at as string).getTime();
      const oneboxEmails = new Set(
        (leads ?? [])
          .map((l) => String(((l.answers ?? {}) as { email?: string }).email ?? "").trim().toLowerCase())
          .filter(Boolean)
      );
      const NATIVE_WINDOW_MS = 15 * 60 * 1000;
      let ext = 0;
      let extAi = 0;
      /* Unique clients here too: an accidental double-charge (same person
         minutes apart, possibly under different emails) counts once; the
         same client counts again only after 21 days. Oldest-first so the
         FIRST payment decides native-vs-AI. */
      const parsed = txns
        .map((t) => {
          const raw = (t.raw ?? {}) as Record<string, unknown>;
          const created = String(raw.transaction_date ?? raw.created_at ?? raw.createdAt ?? raw.date ?? "");
          const ms = created ? Date.parse(created) : NaN;
          const fanName = String(((raw.fan ?? {}) as { name?: string }).name ?? "");
          return { email: t.email, ms, fanName };
        })
        .filter((t) => Number.isFinite(t.ms) && t.ms >= startMs - PERSON_DEDUPE_MS)
        .sort((a, b) => a.ms - b.ms);
      const paidSeen = new Map<string, number>();
      for (const t of parsed) {
        if (/test/i.test(t.fanName)) continue;
        if (!t.email || oneboxEmails.has(t.email)) continue; // one-box journeys count via their own statuses
        const keys = personKeys(t.fanName, t.email);
        const dup = keys.some((k) => {
          const prev = paidSeen.get(k);
          return prev !== undefined && t.ms - prev < PERSON_DEDUPE_MS;
        });
        for (const k of keys) paidSeen.set(k, t.ms);
        if (dup || t.ms < startMs) continue;
        const nativePay = externalAppts.some((a) => a.email === t.email && t.ms - a.addedMs >= -10 * 60 * 1000 && t.ms - a.addedMs <= NATIVE_WINDOW_MS);
        if (nativePay) ext++;
        /* Outside the hold window = the AI's text-link recovery. */
        else if (externalAppts.some((a) => a.email === t.email)) extAi++;
      }
      externalDeposits = ext;
      externalAiDeposits = extAi;
    } catch {
      /* Fanbasis unreachable -> external deposits unavailable */
    }
  }

  /* External LEADS = contacts the ORIGINAL funnel's survey created since
     the test began — counted straight from GHL by creation date + source
     ("CC - PMU Survey ..."). One-box contacts carry source "One-Box
     Funnel" and are excluded by the filter; a null (API hiccup) renders
     as the old "in GHL" note rather than a wrong number. */
  let externalLeads: number | null = null;
  if (externalVariant && client?.location_id) {
    try {
      const tok = await getAppLocationToken(client.location_id as string);
      if (tok.token) {
        const r = await fetch("https://services.leadconnectorhq.com/contacts/search", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${tok.token}`,
            Version: "2021-07-28",
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            locationId: client.location_id,
            page: 1,
            pageLimit: 1,
            filters: [
              { field: "dateAdded", operator: "range", value: { gte: new Date(exp.created_at as string).toISOString(), ...(until ? { lte: new Date(until).toISOString() } : {}) } },
              { field: "source", operator: "contains", value: "PMU Survey" },
            ],
          }),
          signal: AbortSignal.timeout(15000),
        });
        if (r.ok) {
          const j = (await r.json()) as { total?: number };
          if (typeof j.total === "number") externalLeads = j.total;
        }
      }
    } catch { /* leave null — shown as unavailable, never wrong */ }
  }

  /* ── B2B (agency) experiments: the full funnel ──────────────────────────
     Owner's five steps per side (10/18/2026): lead → scheduled a discovery
     call → showed to the discovery call → had the demo → closed, read from
     the 💸 SALES PIPELINE stage each lead reached (furthest stage wins;
     a 🎉 Client Journey opportunity = closed).
       One-box side: our own leads (onebox_leads) since the test start.
       Original side: GHL contacts with source "Facebook Ads" since the test
       start — and ONLY those people's calls count, so a step can never
       exceed the one before it (the old view counted every calendar
       booking since the start and showed 35 leads from 25 visitors).
     Test submissions (a name containing "test") never count. The generic
     external block above can't run for B2B (calendarId lives in
     extras.b2b, not config), so this branch also fills externalBooked. */
  type B2BPerson = { n: string; d?: string; old?: boolean };
  type B2BOutcome = {
    calls: number; showed: number; demo: number; closed: number; closedNames: string[];
    /** one-box leads that arrived without the test link — on neither side */
    direct?: number;
    people: { leads: B2BPerson[]; calls: B2BPerson[]; showed: B2BPerson[]; demo: B2BPerson[]; closed: B2BPerson[] };
  };
  /** onebox: one outcome per one-box side (by side letter) — a test of two
      one-box pages (12/01/2026) needs each side's own calls and closes. */
  let b2bOutcomes: { external: B2BOutcome; onebox: Record<string, B2BOutcome> } | null = null;
  const isTestName = (n: unknown) => /\btest\b/i.test(String(n ?? ""));
  const ONEBOX_TAGS = new Set(["b2b-onebox-survey", "b2b-pps-survey"]);
  const extrasAll = (client?.extras ?? {}) as { template?: string; b2b?: { calendarId?: string } };
  if (extrasAll.template === "b2b" && client?.location_id) {
    try {
      const tok = await getAppLocationToken(client.location_id as string);
      const calId = (extrasAll.b2b?.calendarId ?? "").trim();
      if (tok.token && calId) {
        const H = { Authorization: `Bearer ${tok.token}`, Accept: "application/json" };
        const loc = encodeURIComponent(client.location_id as string);
        const startMs = new Date(exp.created_at as string).getTime();
        /* GHL allows ~100 calls per 10 s per account. This panel makes one
           call per lead, so a refresh soon after another got "too many
           requests" for some people — they then counted as "no call / no
           demo" and the steps read too LOW (checked 12/01/2026: one-box
           "showed" 13 instead of 17 on a second run). Wait and try again. */
        const ghl = async (url: string, init: RequestInit, ms: number): Promise<Response> => {
          for (let attempt = 0; ; attempt++) {
            const r = await fetch(url, { ...init, signal: AbortSignal.timeout(ms) });
            if (r.status !== 429 || attempt >= 4) return r;
            const wait = Number(r.headers.get("retry-after")) * 1000 || 1500 * (attempt + 1);
            await new Promise((res) => setTimeout(res, Math.min(wait, 8000)));
          }
        };

        // Original-side leads: the B2B survey's contacts arrive with source
        // "Facebook Ads"; one-box contacts carry "One-Box Funnel". The GHL
        // "1.1 New Hot Leads" follow-up also stamps "Facebook Ads" on the
        // one-box leads it picks up (non-bookers, 11/02/2026), so anyone
        // carrying a one-box survey tag is left out here — they're counted
        // on the one-box side already.
        const extLeads: { id: string; n: string; d?: string }[] = [];
        // No original-funnel side → nothing to look up.
        for (let page = 1; externalVariant && page <= 5; page++) {
          const lr = await ghl("https://services.leadconnectorhq.com/contacts/search", {
            method: "POST",
            headers: { ...H, Version: "2021-07-28", "Content-Type": "application/json" },
            body: JSON.stringify({
              locationId: client.location_id, page, pageLimit: 100,
              filters: [
                { field: "dateAdded", operator: "range", value: { gte: new Date(startMs).toISOString(), ...(until ? { lte: new Date(until).toISOString() } : {}) } },
                { field: "source", operator: "eq", value: "Facebook Ads" },
              ],
            }),
          }, 15000);
          if (!lr.ok) break;
          const lj = (await lr.json()) as { contacts?: { id?: string; contactName?: string; firstNameLowerCase?: string; lastNameLowerCase?: string; dateAdded?: string; tags?: string[] }[] };
          for (const c of lj.contacts ?? []) {
            const n = String(c.contactName || `${c.firstNameLowerCase ?? ""} ${c.lastNameLowerCase ?? ""}`).trim();
            if ((c.tags ?? []).some((t) => ONEBOX_TAGS.has(String(t).toLowerCase()))) continue;
            if (c.id && !isTestName(n)) extLeads.push({ id: c.id, n, d: c.dateAdded ? String(c.dateAdded).slice(0, 10) : undefined });
          }
          if ((lj.contacts ?? []).length < 100) break;
        }
        if (externalVariant) externalLeads = extLeads.length;

        /* Only leads the splitter attributed to each one-box side — the
           same set the Leads column counts — so no step can exceed the one
           before it. Each one-box side gets its OWN people (before
           12/01/2026 only the first one-box side was read and its result
           was shown on every one-box row). Leads that reached the one-box
           without the test link (plain URL) are reported separately, on
           neither side. */
        const oneboxVkeys = (variants ?? []).filter((v) => v.kind === "onebox").map((v) => String(v.vkey));
        /* With two one-box sides the same person can land on both (phone
           first, laptop later = new coin flip, same GHL contact). Count her
           ONCE, on the side of her first lead — the Leads column does the
           same — so her call/demo/close isn't credited to both sides. */
        const firstSide = new Map<string, string>();
        const bookedContacts = new Set<string>();
        for (const l of sorted) {
          const cid = String(l.ghl_contact_id ?? "");
          if (!cid || isTestName(l.full_name)) continue;
          if (l.ghl_appointment_id) bookedContacts.add(cid);
          if (l.variant_key && !firstSide.has(cid)) firstSide.set(cid, String(l.variant_key));
        }
        const sideLeads = (vkey: string) => (leads ?? []).filter((l) => !isTestName(l.full_name) && String(l.variant_key ?? "") === vkey
          && (!l.ghl_contact_id || firstSide.get(String(l.ghl_contact_id)) === vkey));
        const directLeads = (leads ?? []).filter((l) => !isTestName(l.full_name) && !l.variant_key).length;
        // Booked = any of her leads in this test picked a call time.
        const callIdsOf = (ls: typeof leads) => new Set(ls
          .map((l) => String(l.ghl_contact_id ?? ""))
          .filter((cid) => cid && bookedContacts.has(cid)));
        const peopleOf = (ls: typeof leads) => [...new Map(ls
          .filter((l) => l.ghl_contact_id)
          .map((l) => [String(l.ghl_contact_id), { id: String(l.ghl_contact_id), n: String(l.full_name ?? ""), d: String(l.created_at ?? "").slice(0, 10) }] as const)).values()];

        // Discovery-calendar bookings since the start, kept only for the
        // original side's own leads.
        const evR = await ghl(
          `https://services.leadconnectorhq.com/calendars/events?locationId=${loc}&calendarId=${encodeURIComponent(calId)}&startTime=${startMs}&endTime=${Date.now() + 120 * 86400000}`,
          { headers: { ...H, Version: "2021-04-15" } }, 20000
        );
        const evJ = (await evR.json()) as { events?: { id?: string; contactId?: string; dateAdded?: string; appointmentStatus?: string }[] };
        const callDate = new Map<string, string>();
        for (const e of evJ.events ?? []) {
          if (!e.contactId || !e.dateAdded) continue;
          const cur = callDate.get(e.contactId);
          if (!cur || e.dateAdded < cur) callDate.set(e.contactId, e.dateAdded);
        }

        // Stage + pipeline names, classified by the team's own stages.
        const pipeR = await ghl(`https://services.leadconnectorhq.com/opportunities/pipelines?locationId=${loc}`,
          { headers: { ...H, Version: "2021-07-28" } }, 15000);
        // Without stage names every person would read "no call" — show
        // dashes instead of wrong numbers.
        if (!pipeR.ok) throw new Error(`pipelines ${pipeR.status}`);
        const pipeJ = (await pipeR.json()) as { pipelines?: { id?: string; name?: string; stages?: { id?: string; name?: string }[] }[] };
        const stageName = new Map<string, { stage: string; pipeline: string }>();
        for (const p of pipeJ.pipelines ?? [])
          for (const s of p.stages ?? [])
            if (s.id) stageName.set(s.id, { stage: String(s.name ?? ""), pipeline: String(p.name ?? "") });
        /* Furthest step reached: 2 scheduled · 3 showed discovery · 4 demo · 5 closed. */
        const level = (stage: string, pipeline: string): number => {
          if (/client journey/i.test(pipeline) || /closed paying|pay per appointment/i.test(stage)) return 5;
          if (/showed - didn|didn'?t close|strategy booked|don'?t have money|paid deposit/i.test(stage)) return 4;
          if (/demo - booked|demo - cancelled|demo - no show|didn'?t convert/i.test(stage)) return 3;
          if (/discovery|quick start booked/i.test(stage)) return 2;
          return 1;
        };
        const classify = async (contactId: string): Promise<{ lvl: number; name: string }> => {
          try {
            const r = await ghl(`https://services.leadconnectorhq.com/opportunities/search?location_id=${loc}&contact_id=${encodeURIComponent(contactId)}`,
              { headers: { ...H, Version: "2021-07-28" } }, 10000);
            if (!r.ok) return { lvl: 1, name: "" };
            const j = (await r.json()) as { opportunities?: { pipelineStageId?: string; name?: string }[] };
            let lvl = 1, name = "";
            for (const o of j.opportunities ?? []) {
              const s = stageName.get(String(o.pipelineStageId ?? ""));
              if (!s || !/sales pipeline|client journey/i.test(s.pipeline)) continue;
              const v = level(s.stage, s.pipeline);
              if (v > lvl) lvl = v;
              if (!name) name = String(o.name ?? "");
            }
            return { lvl, name };
          } catch { return { lvl: 1, name: "" }; }
        };
        const run = async (people: { id: string; n: string; d?: string }[], booked: Set<string>): Promise<B2BOutcome> => {
          const out: B2BOutcome = { calls: 0, showed: 0, demo: 0, closed: 0, closedNames: [],
            people: { leads: people.map((p) => ({ n: p.n, d: p.d })), calls: [], showed: [], demo: [], closed: [] } };
          const capped = people.slice(0, 150);
          for (let i = 0; i < capped.length; i += 8) {
            const batch = capped.slice(i, i + 8);
            const res = await Promise.all(batch.map((p) => classify(p.id)));
            res.forEach((x, k) => {
              const p = batch[k];
              const n = p.n || x.name || "(unknown)";
              const lvl = booked.has(p.id) ? Math.max(x.lvl, 2) : x.lvl;
              if (lvl >= 2) { out.calls++; out.people.calls.push({ n, d: (callDate.get(p.id) ?? "").slice(0, 10) || undefined }); }
              if (lvl >= 3) { out.showed++; out.people.showed.push({ n }); }
              if (lvl >= 4) { out.demo++; out.people.demo.push({ n }); }
              if (lvl >= 5) { out.closed++; out.closedNames.push(n); out.people.closed.push({ n }); }
            });
          }
          return out;
        };
        const extBooked = new Set(extLeads.filter((c) => callDate.has(c.id)).map((c) => c.id));
        const [extOut, ...obOuts] = await Promise.all([
          run(extLeads, extBooked),
          ...oneboxVkeys.map((vk) => { const ls = sideLeads(vk); return run(peopleOf(ls), callIdsOf(ls)); }),
        ]);
        if (externalVariant) externalBooked = extOut.calls;
        const byVkey: Record<string, B2BOutcome> = {};
        oneboxVkeys.forEach((vk, i) => { byVkey[vk] = obOuts[i]; });
        // Shown once (first one-box row), not repeated on every side.
        if (oneboxVkeys.length) byVkey[oneboxVkeys[0]].direct = directLeads;
        b2bOutcomes = { external: extOut, onebox: byVkey };
      }
    } catch { /* outcomes unavailable — panel shows dashes, never wrong numbers */ }
  }

  // Ad spend for this client, split across variants by their share of
  // visitors: the same ads feed both sides, so spend follows the traffic.
  // The funnel's client name rarely matches the ad account's owner name
  // ("PMU by Ivan" vs "Ivan Androsov"), so the team can pin it in Extras;
  // otherwise try the name, then its distinctive words.
  let spend7: number | null = null;
  let spendOwner: string | null = null;
  const pinned = ((client?.extras ?? {}) as { ownerName?: string }).ownerName?.trim();
  const candidates: string[] = [];
  if (pinned) candidates.push(pinned);
  else if (client?.client_name) {
    const name = String(client.client_name);
    candidates.push(name);
    for (const w of name.split(/\s+/)) {
      if (w.length > 3 && !/^(pmu|by|the|and|llc|inc|studio|beauty)$/i.test(w)) candidates.push(w);
    }
  }
  for (const c of candidates) {
    const { data: perf } = await svc
      .from("performance_overview")
      .select("owner_name, spent7")
      .ilike("owner_name", pinned && c === pinned ? c : `%${c}%`)
      .limit(1)
      .maybeSingle();
    if (perf?.spent7 != null) { spend7 = Number(perf.spent7); spendOwner = perf.owner_name as string; break; }
  }

  const totalVisitors = Object.values(visitors).reduce((a, b) => a + b, 0);
  const rows = (variants ?? []).map((v) => {
    /* Same funnel stage on both sides: "picked a date & time". For the
       original funnel that's its GHL calendar appointments (booking
       happens before the deposit there); for the one-box it's leads with
       a chosen slot. Cost/booking compares this stage apples-to-apples. */
    const vis = visitors[v.vkey] ?? 0;
    const picked = v.kind === "external" ? externalBooked : (ours[v.vkey]?.picked ?? 0);
    const leadsVal = v.kind === "external" ? externalLeads : (ours[v.vkey]?.leads ?? 0);
    const share = totalVisitors ? vis / totalVisitors : 0;
    const spend = spend7 != null ? spend7 * share : null;
    return {
      vkey: v.vkey,
      label: v.label,
      kind: v.kind,
      target: v.target,
      weight: v.weight,
      overrides: Object.keys((v as { config_override?: Record<string, string> }).config_override ?? {}),
      visitors: vis,
      leads: leadsVal,
      picked,
      deposits: v.kind === "external" ? externalDeposits : (ours[v.vkey]?.paid ?? 0),
      aiDeposits: v.kind === "external" ? externalAiDeposits : (ours[v.vkey]?.aiPaid ?? 0),
      leadRate: vis && leadsVal != null ? +((leadsVal / vis) * 100).toFixed(1) : null,
      pickRate: vis && picked != null ? +((picked / vis) * 100).toFixed(1) : null,
      spend: spend == null ? null : +spend.toFixed(2),
      costPerBooking: spend != null && picked ? +(spend / picked).toFixed(2) : null,
      // B2B profit view: calls → showed → closed from the sales pipeline.
      outcomes: b2bOutcomes ? (v.kind === "external" ? b2bOutcomes.external : (b2bOutcomes.onebox[String(v.vkey)] ?? null)) : null,
    };
  });

  return NextResponse.json({
    experiment: { id: exp.id, name: exp.name, status: exp.status, startedAt: exp.created_at, endedAt: until },
    spendWindow: spend7 == null ? null : "last 7 days",
    spendOwner,
    variants: rows,
  });
}

export async function POST(req: NextRequest) {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role !== "admin") return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "bad json" }, { status: 400 });
  }
  const svc = createServiceClient();
  const action = String(body.action ?? "");

  if (action === "create") {
    const slug = String(body.slug ?? "").trim();
    const name = String(body.name ?? "Split test").trim().slice(0, 120);
    const variants = (body.variants as VariantIn[] | undefined) ?? [];
    if (!slug || variants.length < 2) {
      return NextResponse.json({ error: "slug and at least two variants required" }, { status: 400 });
    }
    /* A comparison against the original funnel is worthless if that URL
       just redirects back to ours — which is exactly what happens after a
       cutover, since the old path now forwards to the one-box. Follow the
       URL and refuse the obvious mistake. */
    for (const v of variants) {
      if (v.kind !== "external" || !v.target) continue;
      try {
        const r = await fetch(v.target, { redirect: "follow", signal: AbortSignal.timeout(12000) });
        if (/book\.pmu-care\.com|\/f\/|\/s\//.test(r.url)) {
          return NextResponse.json(
            {
              error:
                `"${v.target}" redirects to the one-box funnel (${r.url}), so both sides would be identical. ` +
                `Use the original funnel's own URL — rename its page path with the "-ab-ghl" suffix first (the team convention: a path ending in -ab-ghl means a split test is running on that funnel).`,
            },
            { status: 400 }
          );
        }
      } catch {
        /* unreachable target: let it through rather than block on a blip */
      }
    }

    if (await isFrozen(svc, slug)) return NextResponse.json({ error: FROZEN_NO_TEST }, { status: 409 });
    // One live test per funnel keeps the maths (and the story) simple.
    await svc.from("onebox_experiments").update({ status: "paused" }).eq("slug", slug).eq("status", "running");
    const { data: exp, error } = await svc
      .from("onebox_experiments")
      .insert({ slug, name })
      .select("id")
      .single();
    if (error || !exp) return NextResponse.json({ error: error?.message ?? "insert failed" }, { status: 500 });
    const rows = variants.map((v) => {
      const override: Record<string, string> = {};
      for (const [k, val] of Object.entries(v.config_override ?? {})) {
        if (typeof val === "string" && val.trim() && /^[a-zA-Z][a-zA-Z0-9]{0,40}$/.test(k)) {
          override[k] = val.slice(0, 2000);
        }
      }
      return {
        experiment_id: exp.id,
        vkey: String(v.vkey).slice(0, 12),
        label: String(v.label).slice(0, 120),
        kind: v.kind === "external" ? "external" : "onebox",
        target: v.target ? String(v.target).slice(0, 500) : null,
        weight: Number.isFinite(Number(v.weight)) ? Number(v.weight) : 50,
        config_override: override,
      };
    });
    const { error: vErr } = await svc.from("onebox_variants").insert(rows);
    if (vErr) return NextResponse.json({ error: vErr.message }, { status: 500 });
    return NextResponse.json({ ok: true, id: exp.id });
  }

  /* Pre-flight for STARTING an original-vs-onebox test: live-checks the
     three SOP steps so a test can only start on a wiring that actually
     works. 1) the renamed original serves at its -ab-ghl address (and is
     not a redirect back to us), 2) the ad URL redirects to the splitter,
     3) the one-box side is live with calendar + checkout configured. */
  if (action === "verifyStart") {
    const slug = String(body.slug ?? "").trim();
    const target = String(body.target ?? "").trim();
    if (!slug || !target) return NextResponse.json({ error: "slug and target required" }, { status: 400 });
    if (await isFrozen(svc, slug)) return NextResponse.json({ error: FROZEN_NO_TEST }, { status: 409 });
    let tu: URL;
    try { tu = new URL(target); } catch { return NextResponse.json({ error: "the original-funnel URL is not a valid URL" }, { status: 400 }); }
    const namedRight = /-ab-ghl\/?$/.test(tu.pathname);

    let originalReady = false, originalNote = "";
    try {
      const r = await fetch(tu.toString(), { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(12000) });
      if (/book\.pmu-care\.com|\/s\/|\/f\//.test(r.url)) originalNote = "that URL redirects to the one-box — paste the renamed original page itself";
      else if (!r.ok) originalNote = `the page answered ${r.status} — check the renamed path`;
      else originalReady = true;
    } catch { originalNote = "could not reach it — try again"; }

    const au = new URL(tu.toString());
    au.pathname = au.pathname.replace(/(-ab-ghl|-old)\/?$/, "");
    au.search = "";
    const adUrl = au.toString();
    let redirectLive = false, redirectNote = "";
    try {
      const r = await fetch(adUrl, { redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(12000) });
      const loc = r.headers.get("location") ?? "";
      if (r.status >= 300 && r.status < 400 && loc.includes("/s/")) redirectLive = true;
      else if (r.status >= 300 && r.status < 400) redirectNote = `the ad URL redirects to ${loc.slice(0, 120)} — expected the splitter (…/s/${slug})`;
      else if (r.status === 404) redirectNote = "the ad URL is a dead 404 — ad clicks are being wasted; create the URL Redirect now";
      else redirectNote = "no redirect yet — the ad URL still serves a page directly";
    } catch { redirectNote = "could not reach the ad URL — try again"; }

    const { data: cRow } = await svc.from("onebox_clients").select("status, config, client_name").eq("slug", slug).maybeSingle();
    const cCfg = (cRow?.config ?? {}) as Record<string, string>;
    /* V1 clients take no deposit, so a Commas product is not part of their
       setup — the check must not demand one (user, 2026-09-15). */
    const program = cRow ? findClientProgram(await fetchProgramRows(svc), String(cRow.client_name ?? "")) : null;
    const isV1 = /v1/i.test(program?.version ?? "");
    const hasCheckout = !!(cCfg.fanbasisProductId || cCfg.fanbasisCode);
    const oneboxReady = !!cRow && cRow.status === "live" && !!cCfg.calendarId && (isV1 || hasCheckout);
    const oneboxNote = !cRow ? "unknown funnel"
      : cRow.status !== "live" ? "the one-box funnel is paused — set it live first"
      : !cCfg.calendarId ? "no calendar ID in Values"
      : !isV1 && !hasCheckout ? "no Commas product ID in Values" : "";

    return NextResponse.json({
      ok: originalReady && redirectLive && oneboxReady,
      adUrl, namedRight,
      checks: { originalReady, originalNote, redirectLive, redirectNote, oneboxReady, oneboxNote },
    });
  }

  const id = Number(String(body.id ?? "").replace(/\D/g, ""));
  if (!id) return NextResponse.json({ error: "id required" }, { status: 400 });

  if (action === "status") {
    const status = body.status === "running" ? "running" : "paused";
    /* Same trap as "create": an old test's original-funnel URL may have
       become a redirect back to us since it was paused, which would make
       both sides identical. Re-check before letting it carry traffic. */
    if (status === "running") {
      const { data: owner } = await svc.from("onebox_experiments").select("slug").eq("id", id).maybeSingle();
      if (owner?.slug && await isFrozen(svc, owner.slug as string)) return NextResponse.json({ error: FROZEN_NO_TEST }, { status: 409 });
      const { data: vars } = await svc.from("onebox_variants").select("kind, target, weight").eq("experiment_id", id);
      for (const v of vars ?? []) {
        if (v.kind !== "external" || !v.target || !((v.weight as number) > 0)) continue;
        try {
          const r = await fetch(String(v.target), { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(12000) });
          if (/book\.pmu-care\.com|\/f\/|\/s\//.test(r.url)) {
            return NextResponse.json(
              {
                error:
                  `The original-funnel URL "${v.target}" now redirects to the one-box (${r.url}), so both sides would be identical. ` +
                  `Restore the original page at its -ab-ghl address first, then resume.`,
              },
              { status: 400 }
            );
          }
        } catch {
          /* unreachable target: let it through rather than block on a blip */
        }
      }
    }
    await svc.from("onebox_experiments").update({ status, updated_at: new Date().toISOString() }).eq("id", id);
    return NextResponse.json({ ok: true, status });
  }

  if (action === "weights") {
    const weights = (body.weights ?? {}) as Record<string, number>;
    for (const [vkey, w] of Object.entries(weights)) {
      await svc
        .from("onebox_variants")
        .update({ weight: Math.max(0, Math.min(100, Number(w) || 0)) })
        .eq("experiment_id", id)
        .eq("vkey", vkey);
    }
    return NextResponse.json({ ok: true });
  }

  /* Live check of the two GHL revert steps before pausing a test whose
     traffic should go back to the original funnel. The ad URL is derived
     from the external variant's target by stripping the split-test suffix:
     still redirecting to us = redirect not deleted; a 404 = redirect gone
     but the page wasn't renamed back (ad clicks are dying). */
  if (action === "verifyRevert") {
    const { data: vars } = await svc.from("onebox_variants").select("kind, target").eq("experiment_id", id);
    const ext = (vars ?? []).find((v) => v.kind === "external" && v.target);
    if (!ext?.target) return NextResponse.json({ applicable: false });
    let adUrl: string;
    try {
      const u = new URL(String(ext.target));
      u.pathname = u.pathname.replace(/(-ab-ghl|-old)\/?$/, "");
      u.search = "";
      adUrl = u.toString();
    } catch {
      return NextResponse.json({ error: "external variant URL is invalid" }, { status: 500 });
    }
    try {
      const r = await fetch(adUrl, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(12000) });
      const toUs = /book\.pmu-care\.com|\/s\/|\/f\//.test(r.url);
      const redirectGone = !toUs;
      const pageBack = redirectGone && r.ok;
      return NextResponse.json({ applicable: true, adUrl, finalUrl: r.url, httpStatus: r.status, redirectGone, pageBack });
    } catch {
      return NextResponse.json({ error: "could not reach the ad URL — try again" }, { status: 502 });
    }
  }

  return NextResponse.json({ error: "unknown action" }, { status: 400 });
}

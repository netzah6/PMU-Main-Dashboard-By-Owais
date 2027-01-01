import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { getAuth } from "@/lib/ppa";
import { DEP_ASK_START, depAskEndedAt, depAskSlugs } from "@/lib/dep-ask";
import { COMP_AB_START, COMP_AB_ROUND1_START, compAbLocations, compAbFiftyFrom, compAbSeventyFrom, compAbFiftyAgainFrom, compAbEndAt, compExpected } from "@/lib/compliment-ab";
import { wordsAbSummary, type WordsSummary } from "@/lib/words-ab";
import { stillSmsSummary, type StillSide } from "@/lib/still-sms";
import { timeReplySummary, TIME_REPLY_END, type TimeReplySide } from "@/lib/time-reply";
import { pickSmsSummary } from "@/lib/pick-sms";
import { pickEmailSummary } from "@/lib/pick-email";
import { rebookSmsSummary } from "@/lib/rebook-sms";
import { getLfuSettings } from "@/lib/lfu-backfill";
import { SOON_TEST_ENDED } from "@/lib/onebox-engine";
import { priceHeadSummary, type PriceSummary } from "@/lib/price-head";
import { trustBoxSummary, type TrustSummary } from "@/lib/trust-box";
import { laterLeadsSummary, timesAbSummary, winbackPilotSummary, type LaterSummary, type TimesSummary, type WinbackSummary } from "@/lib/more-tests-summary";

export const fetchCache = "force-no-store";

/* Readout for A/B pair #2 (engine v93, coins start 2026-10-13T07:00Z):
     scar    — slot scarcity: a = up to 5 slots/day shown, b = up to 3.
     shortq2 — survey length: a = full survey, b = commutable + aftercare
               questions dropped (owner's cut, 2026-10-13; the first draft
               — tagged plain "shortq", dropped had_pmu/age instead — ran
               for a few hours on Oct 13 and is excluded by the new tag).
   Variants are recorded on every lead as answers.scar / answers.shortq2.
   Visitors aren't tagged (the coins flip client-side), but each flip is a
   fair 50/50, so half the funnel hits since a test's start is the right
   per-arm denominator — same approach as the phone-bar card. shortq2
   started at its own deploy, so its start = its first tagged lead. */
const TEST_START = "2026-10-13T07:00:00Z";
/* Scarcity locked to "b" on 10/26/2026 (owner): every lead after this moment
   carries scar:"b" by default, so the test's numbers stop here. */
const SCAR_END = "2026-10-26T02:40:09-07:00";
/* Instagram grid test (#4): side "b" became the in-house 3 × 2 feed on
   10/26/2026 (before that it was an Elfsight Grid copy on 11 funnels), so
   the test counts from this deploy, not from its first tagged lead. */
const IGW_START = "2026-10-26T13:30:00Z";
/* …and ended the same day (owner): our grid for everyone, Elfsight out. */
const IGW_END = "2026-10-27T06:30:00Z";
/* Shorter survey and calendar urgency both ended 11/02/2026 (owner): ties
   on deposits — the full survey (A) and the plain offer line (A) stay for
   everyone. Leads after the lock carry "a" by default, so both readouts
   stop at engine v127's deploy. */
const SHORTQ_END = "2026-11-02T12:00:00Z";
const REBOOK_END = "2026-12-19T15:53:00Z"; // re-book text switched off (app_settings rebook_sms, owner yes 12/19)
const OFFER_END = "2026-11-02T12:00:00Z";

const PAID = ["booked", "paid", "paid-not-booked", "paid-followup"];

export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const sb = createServiceClient();
  const count = async (tag: "scar" | "shortq2" | "offer3" | "igw" | "soon", v: "a" | "b" | "c", since: string, kind: "leads" | "picked" | "paid", until?: string) => {
    let q = sb
      .from("onebox_leads")
      .select("id", { count: "exact", head: true })
      .gte("created_at", since)
      .eq(`answers->>${tag}`, v);
    if (until) q = q.lt("created_at", until);
    if (kind === "picked") q = q.or(`picked_time_at.not.is.null,ghl_status.in.(${PAID.join(",")})`);
    if (kind === "paid") q = q.in("ghl_status", PAID);
    const { count: n, error } = await q;
    if (error) throw new Error(error.message);
    return n ?? 0;
  };
  const hitsSince = async (since: string, slugs?: string[], until?: string) => {
    let q = sb.from("onebox_hits").select("id", { count: "exact", head: true }).gte("created_at", since);
    if (until) q = q.lt("created_at", until);
    if (slugs) q = q.in("slug", slugs.length ? slugs : ["-"]);
    const { count: n } = await q;
    return Math.round((n ?? 0) / 2);
  };

  try {
    const started = Date.now() >= Date.parse(TEST_START);
    if (!started) return NextResponse.json({ since: TEST_START, started: false });
    const side = async (tag: "scar" | "shortq2" | "offer3" | "igw" | "soon", v: "a" | "b" | "c", since: string, until?: string) => ({
      leads: await count(tag, v, since, "leads", until),
      picked: await count(tag, v, since, "picked", until),
      paid: await count(tag, v, since, "paid", until),
    });
    const { data: firstShort } = await sb
      .from("onebox_leads")
      .select("created_at")
      .gte("created_at", TEST_START)
      .not("answers->>shortq2", "is", null)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const shortSince = (firstShort?.created_at as string | undefined) ?? new Date().toISOString();
    /* Calendar-urgency test (#3, engine v100): only funnels whose offer is
       a plain "$X OFF" (optionally "for new clients") and that have no
       custom booking headline flip the coin, so its visitors come from
       those funnels' hits alone, counted from its first tagged lead. */
    const { data: firstOffer } = await sb
      .from("onebox_leads")
      .select("created_at")
      .in("answers->>offer3", ["a", "c"])
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    const offerSince = (firstOffer?.created_at as string | undefined) ?? null;
    const { data: clients } = await sb.from("onebox_clients").select("slug, config, extras").eq("status", "live");
    const offerSlugs = (clients ?? [])
      .filter((c) => {
        const cfg = (c.config ?? {}) as Record<string, string>;
        return (c.extras as { template?: string } | null)?.template !== "b2b" && /^\$?\s*\d[\d,]*\s*OFF(\s+for\s+new\s+clients)?\s*!?$/i.test(String(cfg.offer ?? "").trim()) && !cfg.bookingHead;
      })
      .map((c) => c.slug as string);
    /* Instagram grid test (#4): funnels with an in-house feed (or a Grid
       copy) flip the coin; counted from IGW_START, once the deploy is live. */
    const igwSince = Date.now() >= Date.parse(IGW_START) ? IGW_START : null;
    const igwFunnels = (clients ?? []).filter((c) => {
      const ex = (c.extras as { igGridWidget?: string; igFeed?: { imgs?: string[] }; igFrozen?: boolean; igWidgetOff?: boolean } | null) ?? {};
      const cfg = (c.config ?? {}) as Record<string, string>;
      return !!cfg.igWidget && !ex.igFrozen && !ex.igWidgetOff && (!!ex.igGridWidget || !!ex.igFeed?.imgs?.length);
    }).length;
    const zero = { leads: 0, picked: 0, paid: 0 };
    const [scarA, scarB, shortA, shortB, scarVisitors, shortVisitors, offerA, offerB, offerC] = await Promise.all([
      side("scar", "a", TEST_START, SCAR_END), side("scar", "b", TEST_START, SCAR_END),
      side("shortq2", "a", shortSince, SHORTQ_END), side("shortq2", "b", shortSince, SHORTQ_END),
      hitsSince(TEST_START), hitsSince(shortSince, undefined, SHORTQ_END),
      offerSince ? side("offer3", "a", offerSince, OFFER_END) : zero, offerSince ? side("offer3", "b", offerSince, OFFER_END) : zero,
      offerSince ? side("offer3", "c", offerSince, OFFER_END) : zero,
    ]);
    /* "Next available times" (A/B #5, owner 12/06/2026): a = today's
       booking step, c = the next 3 open times first, full calendar behind
       one tap. Counted from its first tagged lead; judged on paid per 100
       leads. Hidden until the first lead carries the tag. Read on its own:
       a failed read shows "not available" on its card, never breaks the
       other tests. */
    type SoonSide = { leads: number; picked: number; paid: number };
    let soon: { a: SoonSide; b: SoonSide; since: string; endedAt: string } | { error: string } | undefined;
    try {
      const { data: firstSoon, error: soonErr } = await sb
        .from("onebox_leads")
        .select("created_at")
        .in("answers->>soon", ["a", "c"])
        .order("created_at", { ascending: true })
        .limit(1)
        .maybeSingle();
      if (soonErr) throw new Error(soonErr.message);
      const soonSince = (firstSoon?.created_at as string | undefined) ?? null;
      if (soonSince) {
        /* Ended 12/07/2026 (the page went back to the calendar, PR #1561;
           the owner dropped the test 12/08): leads are counted up to the
           end only, so the two sides stop growing. */
        const [sa, sc] = await Promise.all([side("soon", "a", soonSince, SOON_TEST_ENDED), side("soon", "c", soonSince, SOON_TEST_ENDED)]);
        soon = { a: sa, b: sc, since: soonSince, endedAt: SOON_TEST_ENDED };
      }
    } catch (e) {
      soon = { error: String(e instanceof Error ? e.message : e).slice(0, 160) };
    }
    const [igwA, igwB] = await Promise.all([igwSince ? side("igw", "a", igwSince, IGW_END) : zero, igwSince ? side("igw", "b", igwSince, IGW_END) : zero]);
    /* Deposit-ask test (owner, 10/28/2026): only leads who texted the AI
       back before paying can show the difference (owner, 10/29: paying on
       the page isn't a conversion for either side) — one row per contact in
       dep_ask_results, filled hourly by /api/cron/dep-ask (src/lib/dep-ask.ts). */
    const depRows: { arm: string; reply_at: string | null; paid: boolean }[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("dep_ask_results").select("arm, reply_at, paid").range(from, from + 999);
      if (error) throw new Error(error.message);
      depRows.push(...((data ?? []) as typeof depRows));
      if (!data || data.length < 1000) break;
    }
    const depSide = (arm: "a" | "b") => {
      const r = depRows.filter((x) => x.arm === arm);
      return {
        picked: r.length,
        pagePaid: r.filter((x) => x.paid && !x.reply_at).length,
        reached: r.filter((x) => x.reply_at).length,
        paid: r.filter((x) => x.reply_at && x.paid).length,
      };
    };
    // No catch: a failed read would show the ended deposit ask as running again (the page then says "not available").
    const [depSlugs, depEnded] = await Promise.all([depAskSlugs(sb), depAskEndedAt(sb)]);
    /* Photo-compliment test (owner, 11/11/2026): one row per slay conversation
       in compliment_ab_results, filled hourly by /api/cron/compliment-ab. The
       side is the text the AI actually sent; "wrong" counts leads whose phone
       digit says the other side (the CloseBot split check). */
    type CompRow = { line: string; phone_last: string | null; expected: string | null; sent_at: string; reply_at: string | null; reply_kind: string | null; booked: boolean; paid: boolean };
    const allComp: CompRow[] = [];
    /* The expected side is worked out here from the phone digit and the send
       time (not read from the saved column), so the day the split moved to
       50/50 — phones ending 4 join the new line — needs no row fix. */
    const fiftyFrom = await compAbFiftyFrom(sb);
    const seventyFrom = await compAbSeventyFrom(sb); // 70/30 (11/18): phones ending 5 and 6 join the new line
    const fiftyAgainFrom = await compAbFiftyAgainFrom(sb); // 50/50 again (11/22): phones ending 5 and 6 back to the old line
    const endAt = await compAbEndAt(sb); // ended (12/03): every lead gets the new line
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("compliment_ab_results").select("line, phone_last, sent_at, reply_at, reply_kind, booked, paid").order("conv_id").range(from, from + 999);
      if (error) throw new Error(error.message);
      allComp.push(...((data ?? []) as Omit<CompRow, "expected">[]).map((x) => ({ ...x, expected: compExpected(x.phone_last, x.sent_at, fiftyFrom, seventyFrom, fiftyAgainFrom) })));
      if (!data || data.length < 1000) break;
    }
    /* Round 2 (11/13): B changed, so the card counts from COMP_AB_START only;
       round 1 (B = "Omg I love this!!…") stays as one history line. */
    const r2Ms = Date.parse(COMP_AB_START);
    /* Test ended (12/03): only compliments sent before the end count, so
       the numbers stay the final result and the split check never flags a
       lead the switch sent to the new line on purpose after the end. */
    const endMs = endAt ? Date.parse(endAt) : Infinity;
    const compRows = allComp.filter((x) => Date.parse(x.sent_at) >= r2Ms && Date.parse(x.sent_at) < endMs);
    const r1Rows = allComp.filter((x) => Date.parse(x.sent_at) >= Date.parse(COMP_AB_ROUND1_START) && Date.parse(x.sent_at) < r2Ms);
    /* Only leads with a phone digit count: a lead with no phone (some IG / FB
       threads) can only ever get the old line, so she'd tilt side A. */
    const compSide = (line: "old" | "new", rows: CompRow[] = compRows) => {
      const r = rows.filter((x) => x.line === line && x.expected);
      return {
        sent: r.length,
        replied: r.filter((x) => x.reply_at).length,
        happy: r.filter((x) => x.reply_kind === "happy").length,
        putdown: r.filter((x) => x.reply_kind === "putdown").length,
        booked: r.filter((x) => x.booked).length,
        paid: r.filter((x) => x.paid).length,
      };
    };
    const compChecked = compRows.filter((x) => x.expected);
    const compAccounts = (await compAbLocations(sb)).length;
    /* AI sales words test (owner, 12/03/2026): one row per tagged slay lead
       in words_ab_results, filled hourly by /api/cron/words-ab. Hidden until
       app_settings words_ab_start exists. Read on its own: a failed read
       shows on its card and never takes the other cards down with it. */
    let words: WordsSummary | { error: string } | undefined;
    try {
      words = (await wordsAbSummary(sb)) ?? undefined;
    } catch (e) {
      words = { error: String(e instanceof Error ? e.message : e).slice(0, 160) };
    }
    /* The two text tests of the pay-step study (owner, 12/07/2026: "I want
       to see all the A/B testing that we are running on the funnels tab").
       Each keeps its own table and summary; shown only while its switch is
       on. Read on their own so a failed read stays on its own card. */
    let still: { since: string | null; sms: StillSide; hold: StillSide; ready: boolean } | { error: string } | undefined;
    try {
      const s = await stillSmsSummary(sb);
      if (s.settings.enabled && !s.tableMissing) still = { since: s.settings.startAt, sms: s.sides.sms, hold: s.sides.hold, ready: s.gate.ready };
    } catch (e) {
      still = { error: String(e instanceof Error ? e.message : e).slice(0, 160) };
    }
    let reply: { since: string | null; studios: number; new: TimeReplySide; same: TimeReplySide; endedAt?: string } | { error: string } | undefined;
    try {
      const s = await timeReplySummary(sb);
      if (s.settings.enabled && s.settings.studios.length && !s.tableMissing) reply = { since: s.settings.startAt, studios: s.settings.studios.length, new: s.sides.new, same: s.sides.same };
      // Ended by the owner 01/01/2027: final numbers go to the Ended box.
      else if (!s.settings.enabled && s.settings.startAt && s.settings.studios.length && !s.tableMissing) reply = { since: s.settings.startAt, studios: s.settings.studios.length, new: s.sides.new, same: s.sides.same, endedAt: TIME_REPLY_END };
    } catch (e) {
      reply = { error: String(e instanceof Error ? e.message : e).slice(0, 160) };
    }
    /* Every other 50/50 that runs (owner, 12/09/2026: "every A/B test that we
       are running right now, I want to see it on the funnels tab"): the three
       older text / email tests had no card on this tab, and the longer
       follow-up runs as a pilot in a few studios. Shown only while the
       switch is on; each read stands alone like the ones above. */
    type TwoSide = { people: number; paid: number; opened: number | null };
    type Split = { since: string | null; a: TwoSide; b: TwoSide; sent: number; needPerSide: number | null; endedAt?: string; after?: { enrolled: number; sent: number } };
    const errText = (e: unknown) => ({ error: String(e instanceof Error ? e.message : e).slice(0, 160) });
    let pick: Split | { error: string } | undefined;
    try {
      const s = await pickSmsSummary(sb);
      if (s.settings.enabled && !s.tableMissing) pick = {
        since: s.settings.startAt, sent: s.sides.sms.sent, needPerSide: s.gate.minPerSide,
        a: { people: s.sides.sms.open, paid: s.sides.sms.paid, opened: s.sides.sms.clicked },
        b: { people: s.sides.hold.open, paid: s.sides.hold.paid, opened: null },
        // Ended 12/11/2026, text won → every new picker gets it (allAt). The numbers above stop at allAt.
        ...(s.sinceAll ? { endedAt: s.sinceAll.at, after: { enrolled: s.sinceAll.enrolled, sent: s.sinceAll.sent } } : {}),
      };
    } catch (e) { pick = errText(e); }
    let email: Split | { error: string } | undefined;
    try {
      const s = await pickEmailSummary(sb);
      if (s.settings.enabled) email = {
        since: s.settings.startAt, sent: s.sent.first + s.sent.second, needPerSide: null,
        a: { people: s.sides.email.open, paid: s.sides.email.paid, opened: s.sides.email.clicked },
        b: { people: s.sides.hold.open, paid: s.sides.hold.paid, opened: null },
      };
    } catch (e) { email = errText(e); }
    let rebook: Split | { error: string } | undefined;
    try {
      const s = await rebookSmsSummary(sb);
      if (s.settings.startAt && !s.tableMissing) rebook = {
        since: s.settings.startAt, sent: s.sides.sms.sent, needPerSide: s.gate.minPerSide,
        a: { people: s.sides.sms.decided, paid: s.sides.sms.paid, opened: s.sides.sms.clicked },
        b: { people: s.sides.hold.decided, paid: s.sides.hold.paid, opened: null },
        /* Switched off 12/19/2026 (owner yes via Max: stop the re-book text) → Ended box (Task 272). */
        ...(s.settings.enabled ? {} : { endedAt: REBOOK_END }),
      };
    } catch (e) { rebook = errText(e); }
    let lfu: { since: string | null; studios: number; texted: number; answered: number; waiting: number } | { error: string } | undefined;
    try {
      const s = await getLfuSettings(sb);
      if (s.enabled && s.studios.length) {
        const lfuRows = () => sb.from("lfu_backfill_rows").select("id", { count: "exact", head: true }).in("loc", s.studios);
        const n = async (f: (q: ReturnType<typeof lfuRows>) => ReturnType<typeof lfuRows>) => {
          const { count: c, error } = await f(lfuRows());
          if (error) throw new Error(error.message);
          return c ?? 0;
        };
        const [texted, answered, waiting, first] = await Promise.all([
          n((q) => q.not("tagged_at", "is", null)),
          n((q) => q.not("replied_at", "is", null)),
          n((q) => q.eq("status", "planned").in("track", s.groups)),
          sb.from("lfu_backfill_rows").select("tagged_at").not("tagged_at", "is", null).order("tagged_at", { ascending: true }).limit(1).maybeSingle(),
        ]);
        if (first.error) throw new Error(first.error.message);
        lfu = { since: (first.data?.tagged_at as string | undefined) ?? null, studios: s.studios.length, texted, answered, waiting };
      }
    } catch (e) { lfu = errText(e); }
    /* "Price on the booking page" (lib/price-head): shown while switched
       off too, so the owner sees it is ready and waiting for his yes. */
    let price: PriceSummary | { error: string };
    try { price = await priceHeadSummary(sb); } catch (e) { price = errText(e); }
    /* "Trust box on the pay page" (lib/trust-box, owner 12/19/2026; card added 12/27, Task 271). */
    /* The running tests that still had no card (owner 12/27/2026, INBOX #272). Each read stands alone. */
    let later: LaterSummary | { error: string };
    try { later = await laterLeadsSummary(sb); } catch (e) { later = errText(e); }
    let winback: WinbackSummary | { error: string };
    try { winback = await winbackPilotSummary(sb); } catch (e) { winback = errText(e); }
    let times: TimesSummary | { error: string };
    try { times = await timesAbSummary(sb); } catch (e) { times = errText(e); }
    let trust: TrustSummary | { error: string };
    try { trust = await trustBoxSummary(sb); } catch (e) { trust = errText(e); }
    return NextResponse.json({
      since: TEST_START,
      started: true,
      visitorsPerArm: scarVisitors,
      scar: { a: scarA, b: scarB },
      shortq: { a: shortA, b: shortB, since: shortSince, until: SHORTQ_END, visitorsPerArm: shortVisitors },
      offer: { a: offerA, b: offerB, c: offerC, since: offerSince ?? undefined, until: OFFER_END, funnels: offerSlugs.length },
      igw: { a: igwA, b: igwB, since: igwSince ?? undefined, until: IGW_END, funnels: igwFunnels },
      dep: { a: depSide("a"), b: depSide("b"), since: DEP_ASK_START, funnels: depSlugs?.length, endedAt: depEnded },
      comp: { a: compSide("old"), b: compSide("new"), since: COMP_AB_START, fifty: fiftyFrom ?? undefined, seventy: seventyFrom ?? undefined, fiftyAgain: fiftyAgainFrom ?? undefined, ended: endAt ?? undefined, accounts: compAccounts, checked: compChecked.length, wrong: compChecked.filter((x) => x.expected !== x.line).length,
        round1: { a: compSide("old", r1Rows), b: compSide("new", r1Rows), since: COMP_AB_ROUND1_START, until: COMP_AB_START } },
      words,
      soon,
      still,
      reply,
      pick,
      email,
      rebook,
      lfu,
      price,
      trust,
      later,
      winback,
      times,
    });
  } catch (e) {
    return NextResponse.json({ error: String(e).slice(0, 200) }, { status: 500 });
  }
}

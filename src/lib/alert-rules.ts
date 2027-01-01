import type { SupabaseClient } from "@supabase/supabase-js";
import { findClientProgram, type ProgramRow } from "@/lib/client-program";
import type { NewAlert } from "@/lib/alerts";

/* ── "What makes this normal?" — one list per alert type ─────────────────────
   Owner, 12/11/2026 (task 46): "Please don't give me false alerts in my main
   menu tab … I want to see only accurate data." Two HIGH "No booking texts"
   alerts (Maoli, Daisi) were false: both are V1 studios whose page has no
   booking step, so there was nothing to notify about.

   RULE FOR EVERY ALERT TYPE (old and new):
   Before an alert type goes live, write down here the INTENTIONAL business
   rules that produce the same pattern without anything being wrong, and say
   how the scan handles each one (skipped, checked live, or why it can't
   apply). Typical ones:
     - V1 studio: no booking step, no deposit step, no AI booking
     - Paused client (the board already holds these off — coach-alerts)
     - Onboarding / not Live yet: ads not running, setup still in progress
     - Grace status, Offboarded / churned
     - disqualified leads carry no tags on purpose
     - test / Demo accounts
     - protected studios (Alluring, Yeni): we never change them
     - recycled pool account just handed to a new client (pool table lags)
     - our synced copies lag the real system (GHL / CloseBot / Facebook)
   Then confirm the problem LIVE in the source system before a HIGH alert
   is shown where that is possible (GHL, CloseBot, Facebook's own answer).

   src/lib/alert-rules.test.ts fails when a type in NewAlert["type"] (or an
   alert type written to the table anywhere in src/) has no entry here, or an
   entry with an empty list. The `satisfies` below makes TypeScript fail too. */

export type NormalCheck = {
  /** Intentional rules that would make this alert normal, and how each is handled. */
  normal: string[];
  /** What is read live in the source system before the alert shows. */
  live: string;
};

export const ALERT_NORMAL_CHECKS = {
  discovery_no_reminder: {
    normal: [
      "call cancelled → skipped, an open box closes",
      "booked less than 9 hours before the call → skipped (too late for the 2-hour reminder)",
      "Test Ignore / test contacts → skipped",
      "call more than 90 minutes away → not due yet",
      "a read that fails → no new box, and an open box is left as it is",
    ],
    live: "GHL discovery calendars + the artist's full text and email history",
  },
  low_open_times: {
    normal: [
      "Paused / not-Live studio (Clients Master) → skipped",
      "V1 studio (no booking step) → skipped",
      "form-only page (Alluring) → skipped; the AI books in chat",
      "B2B page, Demo / test pages → skipped",
      "booked up (2+ real appointments in the 4 days) → labeled FULL, amber, no call needed",
      "artist's own days off / holidays → can't be told apart from closed; the box asks the coach to check before calling",
      "Yeni (protected) → box says no changes, tell Netzah only",
      "a read that fails → that studio's box is left as it is",
    ],
    live: "GHL free times for the page's own calendar (same source the booking page shows) + the appointments on it",
  },
  campaign_pause: {
    normal: [
      "owner cancelled the pause → open boxes close, no new box",
      "someone turned the campaign back on during the pause → pause ends, no box (text only)",
      "client no longer Live on the back-on day → left off on purpose, text only, no box",
      "a box he closed by hand → never re-made for the same pause step",
      "Facebook busy for a moment → box only after a real refusal; retried every 30 min",
    ],
    live: "Facebook's own answer to the on/off change (read back after every change)",
  },
  ab_zero: {
    normal: [
      "test switched off / ended → not checked; open box closes",
      "started under 6 hours ago → too early",
      "per-funnel split with no visitors at all (Demo page) → not really running, skipped",
      "outside-page side (external variant) → its leads are not in our table, not counted",
      "one-sided pilot (longer follow-up) → needs texts sent, not two sides",
      "a read that fails → that test's box is left as it is",
    ],
    live: "the same lead counts the Funnels tab A/B cards show",
  },
  onebox_notify: {
    normal: [
      "V1 studio: page has no booking step → skipped (12/11, Maoli + Daisi were false)",
      "B2B funnel lives on the agency account → skipped",
      "not live one-box page → not checked; open alert closes",
      "form-only page (Alluring) still books by AI pay link → still checked",
    ],
    live: "GHL workflow list of the account, read every 3 hours",
  },
  funnel_pixel: {
    normal: [
      "client still Onboarding / not Live on Clients Master: ads not running, pixel is a later setup step → skipped (12/11, Julia Aesthetics + Forever Beautiful)",
      "paused client → board holds it off",
      "page did not load → can't tell, nothing filed",
    ],
    live: "the live booking page is loaded and read",
  },
  night_text: {
    normal: [
      "a reply: any text within 20 min after the lead wrote → not counted (replies stay as they are, owner rule)",
      "the first texts right after sign-up (within 20 min of the thread start, or the \"Hi, this is…\" / \"I just received a request\" texts of a repeat sign-up) → not counted",
      "texts typed by a person (phone app, web app) → not counted; only automatic senders (automation, CloseBot, our own sends)",
      "booking confirmations and appointment reminders (appointment, confirm, reminder, booked…) → not counted",
      "alerts to the artist herself (\"New Opportunity! Contact ASAP\") → not counted: not a text to a lead",
      "test leads (Test, Ignore) → skipped",
      "V1 studios, Alluring, Yeni, Demo, not Live → not watched",
      "studio time zone = her GHL account time zone (missing → Eastern, so a 9 PM text is never hidden)",
      "texts sent before the daytime step went live (12/30/2026) → not counted",
      "studio not read this sweep → its box stays as it is (unknown is not clean)",
    ],
    live: "her real GHL conversations, read live every hour (sender, time, direction of each text)",
  },
  passed_date: {
    normal: [
      "a day that is today in the studio's time zone → not counted",
      "a day with no year that is more than 60 days back → read as next year, not counted",
      "the text itself says the day has passed → not counted: that is the right thing to say",
      "texts typed by a person or sent by our automations → not counted; only texts the AI (CloseBot) sent",
      "test leads (Test, Ignore) → skipped",
      "V1 studios, Alluring, Yeni, Demo, not Live → not watched",
      "studio not read this sweep → its box stays as it is (unknown is not clean)",
    ],
    live: "her real GHL messages of the last 26 hours, read live every 30 minutes",
  },
  pick_not_v3: {
    normal: [
      "a woman who is really not on V3 (an older-setup lead, picked in the day) → skipped, but rare (~2% of pickers) → no box below 10% and 8 women in 24 hours",
      "a night picker without \"(v3)\" yet → not a skip: she is looked at again from her 9 AM, every 30 minutes, for 3 hours",
      "no-AI studios, paused funnels, Demo and test funnels → not counted",
      "the next day back under 10% → the box closes by itself",
    ],
    live: "the pick-text job's own decisions of the last 24 hours, counted after every run",
  },
  open_times_write: {
    normal: [
      "one or two lost saves in a run → no box (each is listed in the run's status and tried again on the next pass)",
      "a field made a moment ago → the job waits 3 s before the first save, so a new studio is not a false box",
      "a save that lands on the second try → counted as saved, no box",
      "dry runs and Demo test runs → never file a box",
      "next run that saves every contact → the box closes by itself",
    ],
    live: "each save is read back from her GHL contact right after it is made",
  },
  price_kept: {
    normal: [
      "a woman whose area has no price set (for example tattoo removal) sees today's title → marked 'no price known', no box",
      "studios at $400+ or with no discounted rate, (V1), form-only, free booking and Alluring were never in the price test → not watched",
      "leads in the first 10 minutes after the switch (pages cache for about a minute) → not counted",
      "test leads (Test, Ignore) → not counted",
      "the test switched back on by a person on purpose → no box",
    ],
    live: "the mark each lead's booking page saves (price shown / no price known), for studios that were in the test",
  },
  quick_start_page: {
    normal: [
      "the page's Quick Start switch turned off on purpose → no page box",
      "one slow answer from the page → checked twice before a box",
      "the artist booked a Discovery call too → its texts are right, no box",
      "a Discovery text from before the artist filled the page → no box",
      "test contacts → no box",
    ],
    live: "the real page, its script, video and open Quick Start times; and the artist's own GHL thread and appointments",
  },
  time_reply_end: {
    normal: [
      "the test switch turned back on by a person on purpose → no box",
      "leads picked in the last hour before the end keep their test side until their 60-minute window closes (about 21:12 UTC 01/01/2027) → no box",
      "a window closed up to 20 minutes late (the closing job runs every 2 minutes, GHL can be slow) → no box",
      "a box closed by hand with 'don't show again' → not re-made",
    ],
    live: "the time reply table: test sides given after the end, windows left open, and the new text read in her GHL thread",
  },
  fb_no_ad_name: {
    normal: [
      "a few women without the ad name every day is normal (4–14% across all studios, 11/16–12/31) → box only when HALF or more of a studio's Facebook leads in 3 days have no ad name",
      "fewer than 6 Facebook leads in 3 days → too few to judge, no box",
      "not live / B2B funnels → not watched",
      "test leads (Test, Ignore) → not counted",
      "a box closed by hand with 'don't show again' → not re-made",
    ],
    live: "the page address each woman arrived on (saved with her lead): Facebook's click id + the ad name, same as the Performance tab reads",
  },
  ig_link: {
    normal: [
      "grid switched off by a person on purpose (off-topic feed, too few PMU pictures) → no box; switched off because the account was gone → box",
      "frozen page (A/B test) shows its saved pictures whatever Instagram does → skipped",
      "B2B and agency demo funnels (demo-v3, pmu-bookings) → skipped",
      "client not live → box closes",
      "old pictures still showing while the name is gone → still a box (they never update)",
      "protected studios (Alluring, Yeni): box only, the auto-fix never changes them",
      "our mark is from the hourly picture job (refresh every 13 days), so a rename shows up within ~2 weeks; checked live on Instagram on day one (12/22)",
    ],
    live: "our Instagram reader's own answer for her saved name + the pictures her page really serves",
  },
  fb_no_access: {
    normal: [
      "no send to her dataset in 21 days = no answer from Facebook → open box closes (12/11, Revive MED INK)",
      "dataset in the client's own Facebook business (Task 19 closed by owner 12/18: 32 numbers in lib/fb-client-own-datasets) → no box; a later OK or a new number counts again",
      "refusal logged while fewer tokens existed → ignored",
      "client not live → box closes",
      "paused client → board holds it off",
    ],
    live: "Facebook's own answer to our real sends (newest answer wins)",
  },
  closebot_not_v3: {
    normal: [
      "pool account just handed to a new client: pool table still says 'available' → live GHL name read first; renamed = in use, nothing filed, no CloseBot-off task (12/11, Julia Aesthetics on Clean New Account 161)",
      "V3 on a box handed out for setup (sheet may still say Offboarded) → skipped",
      "Demo account → skipped",
    ],
    live: "CloseBot sources list (whole list only) + GHL account name for pool accounts",
  },
  closebot_missing: {
    normal: ["client not V3 / not Live / paused → not expected to have the AI", "Demo account → skipped", "CloseBot list not complete → nothing filed"],
    live: "CloseBot sources list (whole list only)",
  },
  closebot_ai_name: {
    normal: ["owner-chosen AI names (AI_NAME_OK) → allowed", "not Live → skipped", "Demo account → skipped"],
    live: "CloseBot sources list (whole list only)",
  },
  closebot_check: {
    normal: ["Mac Mini busy / signed out → the check card says so; no client alert"],
    live: "CloseBot page read by the Mac Mini",
  },
  missed_booking: {
    normal: [
      "a newer call is booked on any sales / launch calendar → no alert; an open alert closes when one appears (12/11, Lesley M Stokes: demo was booked)",
      "lead is already a client (Client Journey) → coaches' job, skipped",
      "lead never answered → follow-up texts handle it",
      "they agreed a later date → waits until that date",
    ],
    live: "agency calendars + the lead's calls and texts in GHL",
  },
  silent_leads: {
    normal: [
      "disqualified lead (no tags on purpose) → skipped",
      "opted out (STOP) → not silent",
      "contact deleted / merged in GHL → not silent",
      "artist deleted the chat, our copy saw texts → texted",
      "outside daytime hours / under 2 daytime hours old → too early to judge",
    ],
    live: "GHL chat + contact for every lead before it is called silent",
  },
  sms_limit: {
    normal: ["limit ends by itself at the reset time → box closes", "paused client → board holds it off"],
    live: "GHL's own 'daily limit' failure on a real text",
  },
  upset_client: {
    normal: ["normal questions / one-off complaint that was answered → AI judge says not upset"],
    live: "the client's real texts in the agency account",
  },
  texting_blocked: {
    normal: [
      "one bad lead number (landline / wrong number) → other carrier codes, not counted",
      "GHL's own \"Unable to send\" hiccups → other words, not counted",
      "paused or quiet studio sends no texts → nothing to judge, no box",
      "one or two refused texts → needs 3+, and the newest text still refused",
      "number fixed today → newest text goes out → box closes itself",
    ],
    live: "the account's own outgoing texts in GHL (carrier answer on each text)",
  },
  login_back_on: {
    normal: [
      "team pressed \"Turn login back on\" → last task is On → skipped",
      "old switches GHL returns but no longer shows (Events, Restaurants, Attribution) → not counted",
      "protected / Demo accounts → skipped",
      "GHL gives no answer → nothing said, nothing closed",
    ],
    live: "the client's own login in GHL (role, permissions, scopes), read live every day",
  },
  pay_link: {
    normal: ["paused client → board holds it off", "studio not on the one-box page → no pay link needed"],
    live: "the account's pay-link value in GHL",
  },
  onboarding: {
    normal: ["deal moved on / login filled → closes", "Grace / paused clients → not counted"],
    live: "agency pipeline in GHL",
  },
  agreement: {
    normal: ["client signed outside the dashboard (E-Sign) → counts as signed", "not Live yet → no alert"],
    live: "E-Sign records + Clients Master",
  },
  pay_date: {
    normal: ["no date needed for this program", "not Live → closes"],
    live: "Clients Master",
  },
  ltv_guard: {
    normal: ["paid upfront / Grace / paused / need more bookings / pay-per-visit → no monthly payment due, skipped", "test rows skipped", "paid by Zelle, PayPal or Fanbasis → not read live, said in the box", "Square payer under another name or email → listed as a payment on no client"],
    live: "live Square (LTV tab) + Clients Master + Financing sheet",
  },
  status: {
    normal: ["getting leads while PAUSED is the point of this alert; ads may still be finishing"],
    live: "lead counts + Clients Master status",
  },
  compliance_text: {
    normal: ["opt-out words written by a person on purpose", "carrier footer on the first text only when the toggle is on by design"],
    live: "the account's real outgoing texts in GHL",
  },
  make_scenario: {
    normal: ["scenario switched off on purpose (retired)"],
    live: "Make.com scenario list",
  },
  data_quality: {
    normal: ["synced table still catching up → wait for the next sync"],
    live: "compare with the source system",
  },
  coach_tracker: {
    normal: ["coach on leave / client paused"],
    live: "coach report sheet",
  },
  paid_not_synced: {
    normal: ["payment refunded / test payment", "tag added a few minutes later by the normal flow"],
    live: "payment record + GHL contact tags",
  },
  paid_not_booked: {
    normal: ["lead booked on the artist's own calendar", "payment refunded"],
    live: "GHL calendar + payment record",
  },
  double_booking: {
    normal: ["two services for the same lead on purpose", "older appointment already cancelled"],
    live: "GHL calendar",
  },
  ig_drop: {
    normal: ["not shown on the Alerts tab (Freeze screen only)"],
    live: "deposit rates",
  },
  high_declining: {
    normal: ["not shown on the Alerts tab (owner 12/04: Reports tab only)"],
    live: "Reports data",
  },
  discovery_no_call: {
    normal: ["not shown on the Alerts tab (owner: phone text only)", "lead cancelled / rebooked"],
    live: "agency calendar + call log",
  },
  ppa_facts_gap: {
    normal: [
      "today's newest deposits wait up to 3 hours for the next copy → only yesterday and the day before count",
      "deposit of a business not on the client list → not counted (it was never billable)",
      "one failed run followed by a good one → no box (only the LAST run counts)",
    ],
    live: "billing view vs paid deposit list (database) + the copy step's own result",
  },
  ppa_agreement: {
    normal: [
      "Paused, Onboarding (not started yet) and Offboarded clients are skipped",
      "signed on the ✍️ E-Sign page as Pay Per Appointment (matched by email, phone or name) → no box",
      "switched from the standard program (standard month on the money sheet, a $250+ payment before pay per appointment, or an older agreement) → no box (owner 12/21)",
    ],
    live: "billing tab client list + ✍️ E-Sign signed papers + money sheet months + cash list payments + Signed Agreements list",
  },
  pps_retry_missed: {
    normal: [
      "skipped on purpose (payment link just paid or processing, card already tried today by the Monday run, Square could not answer) → the run writes a line with the reason → no box",
      "retries paid, cancelled or used up → no longer in a retry loop → no box",
      "card tried by hand with the Charge button that day → counts as tried → no box",
      "second kind of box: her last try got an OLD answer back from Square (not a new try) → box until a real new try",
      "before 11 AM Pacific the box looks at yesterday's run, after 11 AM at today's",
    ],
    live: "card retry list + PPS Billing run log",
  },
  pps_billing_gap: {
    normal: [
      "Onboarding / Offboarded client: matched, hidden from the billing tab on purpose → no box",
      "name in brackets on the money sheet (\"Ah Ra Cho (Estee Cho)\") or a nickname on the client list counts as a match",
      "Live with no start date saved is normal (the tab bills from June) → not a box",
    ],
    live: "money sheet (synced every 15 min) + client list",
  },
  paused_spend: {
    normal: [
      "spend from the client's OWN campaigns (not named Ad Shark) is never counted (Snow Belles 12/19)",
      "Grace client (client list or month pay status) → skipped",
      "returning client with an old Paused row and a new Live row → skipped (any Live / Onboarding row wins)",
      "ads just turned off: Facebook's last day still shows spend → closes by itself the next day",
    ],
    live: "Facebook spend by campaign (nightly copy) + client list status",
  },
  ad_no_spend: {
    normal: [
      "only OUR campaign (Ad Shark) counts; the client's own old campaigns may have ended dates",
      "blocked / unpaid ad account → the 📣 ad-problem box instead",
      "Paused, Grace, Offboarded or V1 client → skipped",
      "ad account not read by the nightly copy in 36 hours → skipped (can't tell)",
      "not checked by us: ad set end date, spending limit, audience size — the media buyer checks in Facebook",
    ],
    live: "Facebook status + spend by campaign (nightly copy) + client list",
  },
  ad_problem: {
    normal: ["not shown on the owner's list (coaches' Performance tab)", "ad paused on purpose"],
    live: "Facebook ad account status",
  },
  agent_logins: {
    normal: ["login refreshed by the Mac Mini on the next run"],
    live: "GHL user login check",
  },
  funnel_widgets: {
    normal: ["page did not load → can't tell", "widget switched off on purpose for this studio"],
    live: "the live booking page",
  },
  funnel_words: {
    normal: ["page shows clean words already; saved text still read by the AI → still a real fix for the team"],
    live: "the saved page text",
  },
  ai_back_on: {
    normal: ["AI turned off on purpose by the artist (takeover)", "lead opted out"],
    live: "GHL contact tags + chat",
  },
  client_guard: {
    normal: [
      "former client with \"ppa ai on\" = the approved former-client offer → left on, not a box line",
      "\"ai off\" is not an AI label (it stops the AI) → ignored",
      "matched by name only → own short list for a person, nothing changed",
      "test contacts (name has test / ignore) → never on the name list",
      "clients list looks empty → run stops, nothing changed",
    ],
    live: "GHL agency contacts (labels, phone, email) + the clients list",
  },
  rebook_sms: {
    normal: ["lead replied / rebooked before the wait ended"],
    live: "GHL chat + calendar",
  },
  still_sms: {
    normal: ["lead replied / booked before the wait ended"],
    live: "GHL chat",
  },
  apify_limit: {
    normal: ["monthly limit resets by itself"],
    live: "Apify account usage",
  },
  service_down: {
    normal: ["one failed read (retry passes) → not filed"],
    live: "the outside service itself",
  },
  address_fix: {
    normal: ["address already in the clean form"],
    live: "GHL account address",
  },
  client_change: {
    normal: ["artist cancels appointments, never us (owner rule) → alert only, no action"],
    live: "the lead's text in GHL",
  },
  knowledge_box: {
    normal: ["studio not on the AI answer box yet → skipped"],
    live: "GHL custom value",
  },
  bad_number: {
    normal: ["one carrier hiccup → needs repeated failures"],
    live: "GHL message failures",
  },
  cleanup_leftovers: {
    normal: [
      "the AI Agent is still working on it (one Mac Mini try, one retry) → no box until it gives up",
      "Clients Master says Live / Grace / Onboarding → never touched on purpose, box says so",
      "Alluring, Yeni, the agency account and Demo → never touched (owner rule)",
    ],
    live: "GHL account read right after the AI Agent finished (pipelines, automations, funnels)",
  },
  cleanup_closebot: {
    normal: [
      "the AI Agent is still trying (up to 3 tries) → no box until it gives up",
      "an agent holds someone else's unpublished draft → stopped on purpose, box says so",
      "a new client already took the account → its CloseBot source is theirs now",
    ],
    live: "CloseBot agents and Sources list, read by the AI Agent (matched by location id)",
  },
  live_build_failed: {
    normal: [
      "a TEST build failing (branch / pull request) → never a box; only the live site's build counts",
      "the old second Vercel copy (pmu-main-dashboard-by-owais) failing → ignored; only the real site (owais1) counts",
      "a later live build passes → the box closes by itself",
    ],
    live: "GitHub's own record of the live Vercel build (deployment status), sent the moment it finishes",
  },
} satisfies Record<NewAlert["type"], NormalCheck>;

/* ── Helpers the scans share ──────────────────────────────────────────────── */

export type NormalRules = {
  /** Clients Master row for a business name (exact, else ONE prefix match). */
  program: (name: string | null | undefined) => { version: string; status: string } | null;
  /** V1 studio: survey → thank-you only, no booking step. */
  isV1: (name: string | null | undefined) => boolean;
  /** Clients Master says Live (or not found → null = unknown). */
  isLive: (name: string | null | undefined) => boolean | null;
};

export function normalRulesFrom(rows: ProgramRow[]): NormalRules {
  const program = (name: string | null | undefined) => {
    const hit = name ? findClientProgram(rows, name) : null;
    return hit ? { version: hit.version, status: hit.status ?? "" } : null;
  };
  return {
    program,
    isV1: (name) => /\bv1\b/i.test(program(name)?.version ?? ""),
    isLive: (name) => {
      const p = program(name);
      return p ? /^live$/i.test(p.status.trim()) : null;
    },
  };
}

export async function loadNormalRules(svc: SupabaseClient): Promise<NormalRules> {
  const { data, error } = await svc.from("client_program_rows").select("sheet_row, business_name, version, owner_name, client_status");
  if (error) throw new Error(`Clients Master copy not readable: ${error.message}`);
  return normalRulesFrom((data ?? []) as ProgramRow[]);
}

import { CLOSEBOT_SIGN_IN } from "@/lib/closebot-signin";

// Password convention: FirstnameLastname1212! (e.g. "IvanAndrosov1212!")
export function employeePassword(ownerName: string): string {
  const compact = ownerName.trim().split(/\s+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join("").replace(/[^a-zA-Z0-9]/g, "");
  return `${compact}1212!`;
}

// The New Client Setup runbook (owner-approved 10/15/2026): the team's
// 59-step Onboarding sheet merged with the dashboard's Claim and Start Setup
// steps, as 38 steps with WHO does each one.
//
//   api   — the dashboard runs it itself (GHL API, Commas, Sheets)
//   mini  — the Mac Mini browser worker does it on the GHL screens (screenshots)
//   ask   — a card the owner must Approve in the AI tab before the Mini does it
//   owner — the owner ticks it on the card (ads on) — no automation yet
//   team  — the team does it by hand (Facebook, until Launch Ads is approved)
//   client— the client does it (connect FB/IG)
//
// Shared by the server (run engine, plan text for the Mini) and the card
// (approval panel, progress). Nothing here talks to GHL.

export type Who = "api" | "mini" | "ask" | "owner" | "team" | "client";

/* Owner 10/21/2026: the funnel test's lead phone is our own demo number, so
   the AI Agent can prove the first text really arrived (and that the AI
   answers a reply). The number lives in this demo sub-account, which the
   agent must never change. */
export const TEST_LEAD_PHONE = "+1 (760) 733-3106";
export const TEST_LEAD_LOCATION = "asaIf2fxizaCNJ71iywk";

export type RunbookStep = {
  n: number;
  key: string;
  section: string;
  label: string;
  title?: string;            // short step name shown first (filled from STEP_TITLES)
  who: Who;
  badge?: Who;              // what the card shows when it differs from who runs it (First Cycle: the coach clicks, the dashboard moves the deal)
  how?: string;              // one line of context shown under the label
  checklist?: string[];      // onboarding checklist keys this step ticks
  afterRun?: boolean;        // runs by itself after the team's steps; the run is "done" without it
  later?: boolean;           // not part of the run (re-run from the AI tab later)
  hidden?: boolean;          // runs by itself, nobody acts on it — not listed on the card unless it fails (owner 11/03/2026)
  v3Only?: boolean;          // skipped and not listed unless the client is on V3
  cardLabel?: string;        // description on the setup card when the row covers more than this step; label stays what the AI Agent's card reads
  partOf?: string;           // shown inside another step's row: one row, one video, this step's status and buttons appear there while it is the open one (owner 11/04/2026: the one-box)
  choice?: boolean;          // the coach only decides yes/no, with a tickbox at Approve (owner 11/03/2026: the Instagram grid)
  optional?: boolean;        // not every client needs it — the card offers "Not needed"
  confirm?: boolean;         // the dashboard can do it, but only after a person clicks Approve on the card
  steps?: string[];          // by-hand breakdown for the team (Facebook), shown on the card
  links?: Array<{ label: string; url: string }>;
  batch?: string;            // AI Agent steps on the same screens go out as ONE card (owner 10/21/2026: faster)
  noSkip?: boolean;          // a person can Retry it but never approve it by hand (owner 12/14/2026: the texting check)
};

export const RUNBOOK: RunbookStep[] = [
  // A · Account
  { n: 0, key: "account_check", section: "A · 🏢 Account", who: "api", label: "Check the clean account and clean it if needed", how: "Live check before anything is renamed: no leftover contacts (any found are deleted), the template (snapshot) is loaded, A2P is approved, and the dashboard connector can reach the account (leads, chats and deposits sync — automatic, only shown if it fails). The run stops here if any of them is missing." },
  { n: 1, key: "account_take", section: "A · 🏢 Account", who: "api", label: "Take the clean account and rename it to the business name", how: "Only an account still named \"Clean New Account N\" can be taken.", checklist: ["ghl_snapshot"] },
  { n: 2, key: "account_info", section: "A · 🏢 Account", who: "api", label: "Sub-account info: name, email, phone, studio address and time zone", how: "From the client's record. The time zone follows the studio's state (else the phone's area code), so texts and booking times are local.", checklist: ["ghl_info"] },
  { n: 4, key: "master_row", hidden: true, section: "A · 🏢 Account", who: "api", label: "Clients Master row: status, version, assigned coach, media buyer" },
  // B · Deposit product and payment route
  { n: 6, key: "product", section: "B · 💳 Deposit product & payment route", who: "api", label: "Create the Commas deposit product \"FULL NAME - BUSINESS NAME\" and save the product ID", checklist: ["fanbasis_product"] },
  { n: 8, key: "route_test", hidden: true, section: "B · 💳 Deposit product & payment route", who: "api", label: "Send one test payment through the route", how: "Test contact and deposit row are deleted afterwards." },
  // C · Phone
  { n: 9, key: "phone_buy", batch: "phone", section: "C · 📞 Phone", who: "mini", label: "Pick a local number in the client's area code, check it in Robokiller, buy it, make it the default, delete the previous client's numbers, then forward its calls to the client's own phone (Caller ID only if the form says so)", checklist: ["phone_buy", "phone_forward", "phone_callerid"] },
  { n: 10, key: "phone_a2p", batch: "phone", section: "C · 📞 Phone", who: "mini", label: "Confirm A2P is approved (green)", checklist: ["phone_a2p"] },
  { n: 12, key: "phone_optout", batch: "phone", section: "C · 📞 Phone", who: "mini", label: "Phone System → Messaging → Messaging Compliance: opt-out footer, sender info and periodic opt-out all OFF (already off = done)", checklist: ["phone_optout", "phone_sms_adv"] },
  // Numbered 45 so the steps after it keep their numbers; it runs here, in the phone batch.
  { n: 45, key: "phone_limit", batch: "phone", section: "C · 📞 Phone", who: "mini", label: "Phone System → Messaging → Messaging limits: daily SMS limit 400 (already 400 or more = done)", how: "New accounts start at 250 a day; hitting it stops every text — AI, workflows, confirmations — until the next day (Janel Lord, 10/28/2026). Owner set every client to 400." },
  // Numbered 48 for the same reason; it runs here, in the phone batch.
  { n: 48, key: "phone_recordings", batch: "phone", section: "C · 📞 Phone", who: "mini", label: "Phone System → Voice → Call Recording: auto-delete recordings older than 60 days (already 60 = done)", how: "Stored recordings are billed every day, forever. Owner 11/11/2026: client accounts keep 60 days; all 329 existing client accounts were set that day. New accounts start with it off." },
  // D · GHL user
  // One step since 11/03/2026 (owner): the user is created WITH the team-rule password.
  { n: 14, key: "user_create", batch: "user", section: "D · 👤 GHL user for the client", who: "mini", label: "Create the employee user with the client's name and email, with the password by the team rule (NAME1212!) saved to the card", how: "GHL emails the client an invite. The password is never shown in chat or screenshots.", checklist: ["user_add", "user_password"] },
  { n: 16, key: "user_settings", batch: "user", section: "D · 👤 GHL user for the client", who: "mini", label: "Role \"User\" (not Admin) with only the owner's permission set; call and voicemail settings, \"Forward Calls To\" all options with the new number", checklist: ["user_permissions", "user_voicemail", "user_phone"] },
  { n: 17, key: "user_calendar", batch: "user", section: "D · 👤 GHL user for the client", who: "mini", label: "Calendar access: \"Physical Appointment\" only", checklist: ["user_calendar_physical"] },
  // E · Workflows (Notify Artist, call workflows and the 0-errors sweep removed 11/03/2026, owner)
  { n: 18, key: "wf_survey", batch: "workflows", section: "E · ⚙️ Workflows", who: "mini", label: "\"CC - Funnel Survey → (V1 / V2 / V3)\": assign the new user, confirm the trigger \"Contact tag added → onebox-survey\"", how: "The missing trigger is what silenced Most Wanted Beauty and Marie.", checklist: ["wf_assign", "wf_notify"] },
  // F · Calendar (Look Busy step removed 11/03/2026, owner: new accounts arrive with it off;
  // the calendar ID is saved by the one-box step in G)
  { n: 22, key: "cal_hours", section: "F · 📅 Calendar", who: "mini", label: "Team member = the client's login only; meeting location = \"Full address\" ({{location.full_address}}); hours and days from the form, on the per-staff schedule screen, in the studio's time zone", how: "The merge field follows the sub-account's address, so a later address change updates the calendar by itself. Hours are browser only. The API path mangles this screen (Mindy To). The schedule's time zone must match the sub-account's (set from the studio address in step 2); the dashboard sets it to the sub-account's zone as soon as this step finishes, and the last check (step 32) checks again.", checklist: ["cal_team", "cal_location", "cal_availability"] },
  { n: 24, key: "cal_active", section: "F · 📅 Calendar", who: "api", label: "Switch the calendar on and confirm open time slots load", how: "The snapshot ships the calendar switched off (Sudbury Med Spa, 10/21/2026: the funnel's time picker could not load). The dashboard turns it on via the API and asks GHL for the next 14 days of slots; stops red if none load." },
  // G · Funnel
  { n: 26, key: "funnel_create", section: "G · 🧲 Funnel", who: "api", label: "Set up the one-box funnel at book.pmu-care.com/<slug> and update its values: custom values, calendar ID, \"CC - Deposit Funnel URL (V3)\", payment webhook URL, Meta pixel, Instagram grid and Google reviews, the old funnel's redirect if there is one, then check nothing is empty and go live", how: "Same as filling the one-box in the Funnels tab and pressing Save: the client's details from the Clients tab go into the custom values (no form to fill again; a missing value is flagged red for the team), then the funnel is created from them.", checklist: ["funnel_onebox"] },
  { n: 7, key: "webhook_url", hidden: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "mini", label: "Copy the Inbound Webhook URL from the \"FanBasis to GHL workflow\" and paste it on the one-box funnel", how: "The AI Agent reads it in the GHL editor; the dashboard saves it on the one-box funnel (its \"FanBasis to GHL workflow URL\" field, payment routing on) and in \"CC - Fanbasis Webhook URL\"." },
  { n: 27, key: "funnel_pixel", hidden: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "api", label: "Pixel: take the Meta pixel ID from the form or the client's old pages and set it on the funnel" },
  { n: 28, key: "funnel_ig", hidden: true, choice: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "api", label: "Instagram grid: fetch the client's posts from her Instagram link, sort them (results first) and put them on the funnel — no Elfsight", how: "Needs the Instagram link on the form. A private or restricted account can't be fetched; the funnel then shows no Instagram section until it is fixed (Cost per Deposit → client → 📸 panel → Refresh).", checklist: ["funnel_ig_widget"] },
  { n: 44, key: "funnel_reviews", hidden: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "api", label: "Google reviews: find the business on Google (its review link, else name + address) and put its best reviews on the funnel — no Elfsight", how: "Needs a Google Business link on the form, or a correct address. Shows 4–5 star reviews with text; if Google has none yet the funnel just has no reviews section." },
  { n: 29, key: "funnel_redirect", hidden: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "mini", optional: true, label: "If the client had an old funnel: rename it \"-old\" and redirect the ad path to the new one-box, then verify the redirect", how: "Only for clients who already ran ads to an old funnel — otherwise mark it \"Not needed\"." },
  { n: 30, key: "funnel_live", hidden: true, partOf: "funnel_create", section: "G · 🧲 Funnel", who: "api", label: "Check no client value is empty, then go live", how: "Stops red with the list of empty values (deposit, address, product ID, webhook, calendar ID… prices for V3 only) instead of going live with holes." },
  // H · CloseBot — every V3 client needs it, and it was never part of the run
  // (owner 11/04/2026). Before the last check: the funnel test needs the AI to answer.
  /* Owner 11/30/2026: every studio answers from its OWN "CC - PMU Knowledge
     (AI)" box. The snapshot may carry Demo's box (Demo's hours and prices),
     so this step always writes the box from the values just filled and reads
     it back; CloseBot is only connected after it (setup-run.ts gates
     closebot_connect on it). Automatic — shown only if it fails or has gaps. */
  { n: 49, key: "ai_knowledge", hidden: true, v3Only: true, section: "H · 🤖 CloseBot", who: "api", label: "Write the AI answer box \"CC - PMU Knowledge (AI)\" from the studio's own values (names, fee, prices, hours, touch-up, results, areas, address) and read it back", how: "The AI answers client questions from this box. It is rendered from this account's custom values — never copied from the Demo account (a copy the snapshot brought is overwritten here). Amber = some values were empty, so the box uses the approved fallback wording; fill them in GHL and the hourly box job updates it by itself." },
  { n: 46, key: "closebot_connect", v3Only: true, section: "H · 🤖 CloseBot", who: "mini", label: "Connect the account to CloseBot on the slay agent, with the same settings as every V3 client", how: "Source with Bot Auto Shutoff on, follow-up hours, the artist's first name as Override Name, and the slay job flow on SMS for leads tagged (v3) and ai on. If the AI Agent can't do it, a person can do the same in CloseBot and approve the step manually." },
  // I · Last check — the funnel test is the AI Agent's LAST step (owner
  // 10/20/2026); once it passes the team sends the client the logins.
  { n: 31, key: "last_profile", section: "I · ✅ Last check", who: "mini", label: "Profile image, cover photo and description present; flags what's missing", cardLabel: "Profile image, cover photo and description present; the dashboard re-reads the live account and funnel and lists anything still off; then test the funnel yourself as a lead and mark it completed", checklist: ["last_profile"] },
  /* Owner 12/14/2026 ("Yes, add that"): Brow Boutique by Quynh went live with
     her approved number swapped by hand for one outside the texting
     campaign — every text to her leads was refused for 3 days. Right before
     First Cycle the AI Agent re-reads the Trust Center and the Phone Numbers
     list. It can be retried, never approved by hand. */
  { n: 50, key: "texting_check", noSkip: true, section: "I · ✅ Last check", who: "mini", label: "Texting works: the campaign is approved and the number that sends the texts is on it (\"A2P Verified\")", how: "Read-only, right before First Cycle. If it fails, fix the number in GHL (add the new number to the approved campaign — never remove the approved one first), then Retry. It can not be approved by hand: a client whose texts are refused gets no AI, no reminders." },
  { n: 32, key: "last_check", hidden: true, partOf: "last_profile", section: "I · ✅ Last check", who: "api", label: "Final check: the dashboard re-reads the live account and funnel (custom values, Commas product, calendar, sync) and lists anything still off", how: "The same report as the \"Verify setup\" button, run by itself at the end. Anything still off stops the run here (red) until it is fixed and retried — the funnel test only runs on a clean account." },
  // Owner 10/22/2026: the coach tests the funnel by hand (with our demo number) and marks it completed; First Cycle is the coach's click too.
  { n: 33, key: "funnel_test", hidden: true, partOf: "last_profile", section: "I · ✅ Last check", who: "team", label: "Test the funnel yourself as a lead, then mark it completed", how: "The last check before the client gets the logins.", checklist: ["fin_test"],
    steps: [`Open the funnel and fill the survey as a lead with our demo number ${TEST_LEAD_PHONE} — pick a time slot, reach the deposit page (do NOT pay)`, `In the client's GHL contacts find the test contact: tag "onebox-survey", first AI text sent within ~2 minutes`, `In the demo sub-account's conversations confirm the text arrived; reply "Yes" and check the client's AI answers`, `Delete the test contact in the client's account, then click "Mark completed"`] },
  // Owner 10/24/2026: CNAM approval takes the carrier days (or gets
  // rejected), so submitting it (step 11) is not "verified" — the team ticks it.
  { n: 34, key: "first_cycle", section: "I · ✅ Last check", who: "api", badge: "team", confirm: true, label: "Move the client's deal to \"First Cycle\" — the Went-live workflow then texts the client the logins and funnel (3 texts)", how: "Click Approve: the dashboard saves the login email, password and funnel URL on the client's agency contact, moves the deal, and the \"Started stage -> Went live Notification\" workflow sends the welcome texts a few minutes apart. Nobody sends the logins by hand anymore (owner 10/22/2026).", checklist: ["fin_master"] },
  { n: 35, key: "later_hours", section: "I · ✅ Last check", who: "mini", label: "Later, when the client sends new hours: re-run the calendar hours from the AI tab", later: true },
  // J · Facebook — by hand (owner 10/20/2026): the breakdown the team follows,
  // then marks each step completed on the card. Loom + docs from the sheet.
  { n: 36, key: "fb_bm", section: "J · 📣 Facebook", who: "team", label: "Business Manager and ad account ready", checklist: ["fb_bm_name", "fb_bm_adaccount", "fb_bm_payment", "fb_bm_partner", "fb_bm_adsreader", "fb_bm_invite"],
    steps: ["Business Manager name = the client's name in the Master Google Sheet", "Ad account name = the same name", "Payment method connected on the ad account", "Partner access granted to our 3 BMs (see the guide)", "PMU Bookings BM → System users → AdsReader → Assign assets → the client's ad account, View performance only (so the Performance tab shows her ads)", "Team invited to the BM (see the invite guide)"],
    links: [{ label: "Loom", url: "https://www.loom.com/share/672705f2837b4322826f320933ddd376" }, { label: "Partner access guide", url: "https://docs.google.com/document/d/1VpYxHBjgeWT6wmL2FRn1Lb8OHw1RjD6ksLVa7yO6sK0/edit?usp=sharing" }, { label: "Team invite guide", url: "https://docs.google.com/document/d/12Y7G5mlbNwc-XbN9ctgzSthU-hCpSBjWsU7OuwJLwNI/edit?usp=sharing" }] },
  { n: 37, key: "fb_campaign", section: "J · 📣 Facebook", who: "team", label: "Campaign built from the template (left paused)", checklist: ["fb_campaign", "fb_c_new", "fb_c_manual", "fb_c_name", "fb_c_budget"],
    steps: ["New \"Leads\" campaign → Manual Leads Campaign", "Name it like the sheet, e.g. \"Microshading 1 (FU V2)\"", "Daily budget per the client's plan"],
    links: [{ label: "Loom", url: "https://www.loom.com/share/3920ab07ad0f4a8f9e68ef1411e739e3" }] },
  { n: 38, key: "fb_adset", section: "J · 📣 Facebook", who: "team", label: "Ad set: website conversion, PMU For All dataset, Lead event, local audience", checklist: ["fb_as_conversion", "fb_as_dataset", "fb_as_event", "fb_as_audience", "fb_as_location", "fb_as_radius", "fb_as_age", "fb_as_gender", "fb_as_interests", "fb_as_languages"],
    steps: ["Conversion: Website · Dataset: PMU For All · Event: Lead", "Advantage+ audience → switch to original audience options", "Location = the studio address, adjust the radius", "Age 25–60 · Women · no interests · languages per the ad copy"],
    links: [{ label: "Loom", url: "https://www.loom.com/share/879bc4c7a1d541ec9baf8235f590fd5f" }] },
  { n: 39, key: "fb_ad", section: "J · 📣 Facebook", who: "team", label: "Ad: FB + IG account, video, copy, headline, funnel link", cardLabel: "Ad: FB + IG account, video, copy, headline, funnel link; then publish and turn the campaign on", checklist: ["fb_ad_name", "fb_ad_accounts", "fb_ad_format", "fb_ad_multi", "fb_ad_video", "fb_ad_copy", "fb_ad_headline", "fb_ad_link"],
    steps: ["Select the client's FB page and IG account", "Single image or video · uncheck Multi-advertiser ads", "Video from the folder (by service) · copy from the doc · headline per the offer", "Paste the one-box funnel link"],
    links: [{ label: "Loom", url: "https://www.loom.com/share/354328b7939a496ab06ff8b6eec22ecc" }, { label: "Videos folder", url: "https://drive.google.com/drive/folders/1SijOuN58F4upfSIGfVbYUXn6mOQ17wGB?usp=drive_link" }, { label: "Ad copy doc", url: "https://docs.google.com/document/d/11h3ob6JleKekycZuIDvkAyY--lz7F869V5Um6rlBsak/edit?usp=sharing" }, { label: "Headlines doc", url: "https://docs.google.com/document/d/154yZyumlQVKoHwwTk4XtZFzCn_JyUDa0pdycJRRerUo/edit?usp=sharing" }] },
  { n: 40, key: "fb_publish", hidden: true, partOf: "fb_ad", section: "J · 📣 Facebook", who: "owner", label: "Publish and turn the campaign on", checklist: ["fb_ad_publish", "last_publish"] },
  { n: 41, key: "client_connect", section: "J · 📣 Facebook", who: "client", label: "Help the client connect their Facebook page and Instagram to the sub-account", checklist: ["last_connect"] },
  // Owner 11/06/2026: the very last step, after the Facebook campaign — the
  // dashboard marks the client Live by itself; nobody types it in the sheet.
  { n: 47, key: "status_live", afterRun: true, section: "J · 📣 Facebook", who: "api", label: "Set the client's status to \"Live\" on the dashboard", how: "Runs by itself once the Facebook campaign is published (the Facebook steps above are marked completed) and the deal is in First Cycle. The Clients tab and every report then show the client as Live; the Google Sheet row gets the same status." },
];

/* Gates for the AI Agent's browser steps: a step's card is not queued before
   these steps are settled (done / amber / skipped). closebot_connect waits for
   ai_knowledge (owner 11/30/2026): the AI is never switched on for a studio
   whose answer box is missing or still the Demo copy the snapshot brought. */
export const MINI_STEP_NEEDS: Record<string, string[]> = {
  webhook_url: ["account_take"], phone_a2p: ["phone_buy"], phone_cnam: ["phone_buy"], phone_optout: ["phone_buy"], phone_limit: ["phone_buy"], phone_recordings: ["phone_buy"], phone_forward: ["phone_buy"],
  user_settings: ["user_create"], user_calendar: ["user_create"], wf_survey: ["user_create"], cal_hours: ["user_create"],
  funnel_ig: ["funnel_create"], funnel_reviews: ["funnel_create"], funnel_redirect: ["funnel_create"], closebot_connect: ["funnel_live", "ai_knowledge"], funnel_test: ["funnel_live", "last_check", "product"], last_profile: ["funnel_live"],
  // The texting check reads the account as the client will get it: after the phone and login steps and the last profile check.
  texting_check: ["phone_buy", "phone_a2p", "user_settings", "last_profile"],
};

/* Short names, shown bold on the setup card; the label stays as the
   description (owner, 10/17/2026: "include the name of every step"). */
const STEP_TITLES: Record<string, string> = {
  account_check: "Check & clean the account", account_take: "Take & rename the account", account_info: "Account info, address & time zone",
  master_row: "Assign team members",
  product: "Commas deposit product", webhook_url: "Payment webhook URL", route_test: "Test payment",
  phone_buy: "Buy the number & forward calls", phone_a2p: "A2P check", phone_cnam: "CNAM", phone_optout: "SMS opt-out off", phone_limit: "SMS daily limit 400", phone_recordings: "Call recordings: keep 60 days", phone_forward: "Call forwarding",
  user_create: "Create the client's login & password", user_settings: "Login permissions & calls", user_calendar: "User calendar access",
  wf_survey: "Funnel Survey workflow",
  cal_hours: "Calendar team, location & hours", cal_active: "Calendar on",
  funnel_create: "Set up the one-box funnel", funnel_pixel: "Meta pixel", funnel_ig: "Instagram grid", funnel_reviews: "Google reviews", funnel_redirect: "Old funnel redirect",
  ai_knowledge: "AI answer box", closebot_connect: "Connect to CloseBot", funnel_test: "Test the funnel", funnel_live: "Check values & go live",
  last_profile: "Final check, real test", texting_check: "Texting works (can't be skipped)", last_check: "Account & funnel re-check", first_cycle: "Move to First Cycle", status_live: "Status → Live", later_hours: "Update hours later",
  fb_bm: "Business Manager", cnam_check: "CNAM approved", fb_campaign: "Campaign", fb_adset: "Ad set", fb_ad: "Ad & publish", fb_publish: "Publish the campaign", client_connect: "Help our client to connect their FB & IG",
};
for (const s of RUNBOOK) s.title = STEP_TITLES[s.key];

/* Pre-flight (owner 10/20/2026): everything the run needs must be on the
   card BEFORE Approve, so no step stops for a missing value. What is
   required depends on the version. Shared by the Approve panel (inline
   fill-in) and approveSetup (hard stop). */
export type RequiredField = { key: string; label: string };
const REQUIRED_ALL: RequiredField[] = [
  { key: "business_name", label: "Business name" }, { key: "owner_name", label: "Owner full name" }, { key: "version", label: "Version" },
  { key: "email", label: "Email (the client's login)" }, { key: "phone", label: "Phone" }, { key: "address", label: "Studio address" },
  { key: "deposit_amount", label: "Deposit amount" }, { key: "offer", label: "Offer" },
  { key: "services", label: "PMU services" }, { key: "assigned", label: "Assigned coach" }, { key: "media_buyer", label: "Media buyer" },
  // Owner 10/21/2026: asked up front (Sudbury Med Spa's run stopped at the
  // pixel step). "none" is an answer — the media buyer adds it later.
  { key: "meta_pixel_id", label: "Meta pixel ID (15–16 digits from Events Manager, or type none)" },
];
export const NO_PIXEL_RE = /^(none|no|n\/a|skip|later|not yet|no pixel)/i;
// V3 only (owner 10/20/2026): the prices are the one-box's V3 fields.
// Business hours too (owner 10/28/2026: V1 has no one-box calendar to fill).
const REQUIRED_V3: RequiredField[] = [
  { key: "business_hours", label: "Business hours (calendar)" },
  { key: "original_price", label: "Original price" }, { key: "discounted_price", label: "Discounted price" },
  { key: "years_in_business", label: "Years in business" }, { key: "first_touchup", label: "First touch-up timing" },
];
export function requiredFields(version: string | undefined): RequiredField[] {
  return /v3/i.test(String(version ?? "")) ? [...REQUIRED_ALL, ...REQUIRED_V3] : REQUIRED_ALL;
}
/* The Clients tab's Version column → the card's version label. Blank stays
   blank (the card asks) instead of guessing V3 (owner 10/28/2026: Maika was
   V1 on the Clients tab but the card said V3). */
export function normVersion(raw: unknown): string {
  const v = String(raw ?? "").toLowerCase().replace(/[()\s]/g, "");
  return v.startsWith("v3") ? "(V3)" : v.startsWith("v2") ? "(V2.3)" : v.startsWith("v1") ? "(V1)" : "";
}
export function missingFields(form: Record<string, unknown>): RequiredField[] {
  return requiredFields(String(form.version ?? "")).filter((f) => !String(form[f.key] ?? "").trim());
}
// Worth having, never blocking: shown as a hint on the Approve panel.
export const OPTIONAL_FIELDS: RequiredField[] = [
  { key: "ig_link", label: "Instagram page (for the widget)" }, { key: "fb_link", label: "Facebook page" }, { key: "gmb_link", label: "Google My Business" },
  { key: "old_funnel_url", label: "Old funnel URL (pixel + redirect)" }, { key: "logo_url", label: "Logo" },
  { key: "connect_caller_id", label: "Connect the client's Caller ID? (yes / no)" },
];

/* "Asks you" steps are decided up front at Approve time (owner 10/21/2026:
   "no stops during the onboarding"): ticked → the AI Agent does it like any
   other step; unticked → the step is skipped. Nothing waits in the AI tab. */
export const PREAPPROVABLE = RUNBOOK.filter((s) => s.who === "ask" || s.choice).map((s) => ({ key: s.key, title: s.title ?? s.label, label: s.label }));

export const RUNBOOK_SECTIONS = Array.from(new Set(RUNBOOK.map((s) => s.section)));

/* A row on the setup card = the step plus the steps shown inside it. */
export const rowMembers = (s: RunbookStep): RunbookStep[] => [s, ...RUNBOOK.filter((c) => c.partOf === s.key)];
export const stepByKey = (key: string): RunbookStep | undefined => RUNBOOK.find((s) => s.key === key);

export const WHO_LABEL: Record<Who, string> = {
  // Owner 2026-10-20: a coach only needs to know "done for you" vs "by hand".
  api: "🤖 AI Agent", mini: "🤖 AI Agent", ask: "🤖 AI Agent · asks you first", owner: "👤 You (owner)", team: "👤 Coach", client: "👤 Client",
};

// ── Run state, stored in onboardings.setup ─────────────────────────────────
export type StepStatus =
  | "todo"           // not started
  | "running"        // the dashboard is on it right now / the AI Agent claimed it
  | "queued"         // waiting for the AI Agent to pick it up
  | "waiting_owner"  // an "Asks you" card is pending in the AI tab
  | "done"
  | "warn"           // done, but something to look at (missing custom values, …)
  | "failed"
  | "skipped"        // a person marked it skipped / done by hand
  | "manual";        // team / client / owner step — ticked on the checklist, not run

export type StepState = {
  status: StepStatus;
  who?: string;              // "Dashboard", "AI Agent", an email
  at?: string;               // ISO
  note?: string;             // one-liner result; several lines allowed
  proposal_id?: string;      // the agent_proposals card (mini / ask steps)
  confirmed_by?: string;     // confirm steps: who clicked Approve on the card
  screenshots?: Array<{ name: string; url: string }>;
  error?: string;
};

export type SetupState = {
  v: 1;
  approved_by: string;
  approved_at: string;
  location_id: string;       // the clean account the run took
  pool_name: string;         // its name before the rename
  ig_grid?: "no";           // the coach unticked "Show the Instagram grid" at Approve
  status: "running" | "waiting" | "done" | "failed";
  steps: Record<string, StepState>;
  preapproved?: string[];    // "ask" steps approved up front — they run like AI Agent steps
  busy_at?: string | null;   // the dashboard is running API steps (lock)
  busy_token?: string | null;
  cb_check_at?: string;      // CloseBot check queued after "Connect to CloseBot" (owner 12/11/2026)
  cb_check_task?: string;
  // Facts the later steps need, gathered as the run goes.
  slug?: string;
  funnel_url?: string;
  product_id?: string;
  checkout_url?: string;
  hook_url?: string;
  user_id?: string;
  password?: string;         // the employee password — only ever shown on the card
  final_text?: string;
  finished_at?: string;
  log: Array<{ at: string; key: string; msg: string }>;
};

// Steps the run itself must finish for the run to count as done. Team,
// client and owner-ticked steps (Facebook) are shown but don't gate it.
export const RUN_WHO = new Set<Who>(["api", "mini", "ask"]);
export const runSteps = () => RUNBOOK.filter((s) => RUN_WHO.has(s.who) && !s.later);

export function stepState(setup: SetupState | null | undefined, key: string): StepState {
  return setup?.steps?.[key] ?? { status: "todo" };
}
export const isSettled = (st: StepState) => st.status === "done" || st.status === "warn" || st.status === "skipped";

// ── Plan text for the Mac Mini ──────────────────────────────────────────────
// What the browser worker is told for each step: exact GHL screens and what
// "done" looks like. The worker runs free-text steps (worker/agent-worker.mjs)
// and always takes before/after screenshots. The form is the New Client form.
export type SetupFacts = {
  locationId: string;
  form: Record<string, string>;
  slug?: string;
  funnelUrl?: string;
  userEmail?: string;
};

const ghl = (loc: string, path: string) => `https://app.gohighlevel.com/v2/location/${loc}/${path}`;

/* Pure: the texting check's answer. OK only when the LAST "TEXTING:" line says OK. */
export function textingGateVerdict(text: string): { ok: boolean; detail: string } {
  const all = [...String(text ?? "").matchAll(/TEXTING:\s*(NOT OK|OK)\b\s*[—\-–:]?\s*([^\n]*)/gi)];
  const last = all[all.length - 1];
  if (!last) return { ok: false, detail: "the AI Agent's report has no TEXTING line — Retry" };
  return { ok: last[1].toUpperCase() === "OK", detail: last[2].trim() };
}

export function miniPlan(step: RunbookStep, f: SetupFacts): string[] {
  const L = f.locationId;
  const biz = f.form.business_name?.trim() || "the client";
  const owner = f.form.owner_name?.trim() || "the client";
  const clientPhone = f.form.phone?.trim() || "(not on the form — ask the team)";
  const address = f.form.address?.trim() || "(not on the form)";
  const hours = f.form.business_hours?.trim() || "(not on the form — leave the schedule as is and report that)";
  const email = f.userEmail || f.form.email?.trim() || "(no email on the form)";
  const funnel = f.funnelUrl || (f.slug ? `https://book.pmu-care.com/${f.slug}` : "(funnel not created yet)");
  const oldFunnel = f.form.old_funnel_url?.trim() || "";
  const callerId = /yes|true|1/i.test(f.form.connect_caller_id ?? "");
  switch (step.key) {
    case "webhook_url": return [
      `Open the workflows list: ${ghl(L, "automation/workflows")} and open the workflow named "FanBasis to GHL workflow" (it comes from the snapshot).`,
      `Click its trigger "Inbound Webhook" and copy the full Webhook URL shown there (it starts with https://services.leadconnectorhq.com/hooks/${L}/webhook-trigger/).`,
      `Do not change anything in the workflow. Make sure the workflow is Published (toggle top right); if it is in Draft, publish it.`,
      `Report the exact URL in your summary — the dashboard saves it to "CC - Fanbasis Webhook URL" and to the funnel's payment route. Screenshot the trigger panel with the URL visible.`,
    ];
    case "phone_buy": return [
      `Open ${ghl(L, "settings/phone_number")} → "Add Number". Search for a LOCAL number in the client's area code (client phone: ${clientPhone}; studio address: ${address}). If none, the nearest area code in the same state.`,
      `Before buying, open https://lookup.robokiller.com/ in a new tab and look the candidate number up. It must show as clean / not reported. If it is flagged, pick another number and check again.`,
      `Buy the clean number. Screenshot the Robokiller result and the Phone Numbers page showing the new number.`,
      // Owner 12/14/2026: never remove the approved number before the new one is on the campaign (Quynh lost all texting that way).
      `BEFORE removing anything: open Trust Center → the APPROVED A2P campaign and add the new number to it (Add / Manage numbers). Reload the Phone Numbers list: the new number must show the "A2P Verified" tag. If you can not add it, or it does not show "A2P Verified", STOP: keep the old approved number as the default, delete nothing, and report status "needs_teammate" with what the screen shows.`,
      `Only when the new number shows "A2P Verified": set it as the DEFAULT (⋮ → Set as default). Then DELETE every other number on this sub-account — they belong to the previous client (the owner's rule: one user, one number). Reload: only the new number is listed, marked Default, still "A2P Verified", and the campaign is still Approved. Screenshot.`,
      // Call forwarding is part of this step (owner 11/03/2026 — one step, one video).
      `Open the new number → Edit configuration. Set "Forward calls to" = the client's own phone ${clientPhone}. Save, reload and confirm it stuck. Screenshot.`,
      callerId ? `The form says to connect the client's Caller ID: use "Add Number" → "Add Caller ID / Verified number" with ${clientPhone} — GHL calls or texts a code to the client; if the code is needed, stop with "needs_teammate" and say so.` : `Do NOT connect a Caller ID (the form does not ask for it).`,
      `Report the number you bought in your summary (digits only is fine), every number you deleted, and that calls forward to ${clientPhone}.`,
    ];
    case "phone_a2p": return [
      `Open ${ghl(L, "settings/phone_number")} → Trust Center (A2P / 10DLC). Confirm the brand and campaign are APPROVED (green), and that the default number is on the campaign (the Phone Numbers list tags it "A2P Verified").`,
      `If anything is pending or rejected, change nothing — status "needs_teammate" and say what it shows. Screenshot the Trust Center status.`,
    ];
    case "texting_check": return [
      `READ-ONLY — change nothing. Open ${ghl(L, "settings/phone_number")} for the sub-account "${biz}".`,
      `Trust Center (A2P / 10DLC): read the Brand status and the Campaign status. Screenshot.`,
      `Phone Numbers list: write down every number, which one is the Default, and whether each shows the "A2P Verified" tag. Screenshot.`,
      `The LAST line of your report must be exactly one of: "TEXTING: OK <the default number>" (brand AND campaign Approved, and the DEFAULT number shows "A2P Verified") or "TEXTING: NOT OK — <what is wrong, e.g. no campaign / campaign pending / default number +1… not A2P Verified / no numbers>". Report status "done" either way; the dashboard reads that line.`,
    ];
    case "phone_cnam": return [
      `Open ${ghl(L, "settings/phone_number")} → Trust Center → CNAM (Caller Name) registration. Register the caller name "PermanentMakeup" for the account's new number.`,
      `If the carrier form asks for anything you don't have, stop with status "needs_teammate" and say exactly what it asks. Screenshot the submitted CNAM request.`,
      `RECYCLED ACCOUNT (owner 10/21/2026): if "Start Registration" is disabled because the business profile already has approved CNAMs under other names, open "View Details" and screenshot the names. First look for an Edit / Update / Delete / Assign-to-number option on those entries; if one lets you set "PermanentMakeup" for the new number, do it and screenshot. If not: open the GoHighLevel support chat (the "?" / Help icon → "Contact Support" / "Chat with us"; use the agency view if the sub-account view has none), start a new conversation and send exactly: "Hi! Sub-account ${biz} (location ID ${L}) has CNAM (caller name) registrations approved under names that belong to previous businesses: <the names>. Please remove / deregister those CNAM registrations from this sub-account's business profile so we can register the caller name 'PermanentMakeup' for its number. Start Registration is currently disabled because of them. Thank you!" You MAY send this one message to GoHighLevel support; it is the task. Screenshot the sent message, then report status "done" with the summary "SUPPORT TICKET: asked GoHighLevel support (chat) to remove the CNAMs <names>; register PermanentMakeup once they confirm". This does not stop the setup.`,
    ];
    case "phone_optout": return [
      `Open ${ghl(L, "settings/phone_number")} → the "Messaging" tab → "Messaging Compliance" (the switches moved here in 2026; there is NO per-number switch and nothing under Additional Settings). Screenshot ("before-1.png").`,
      `Make sure these three are UNCHECKED: "Make SMS compliant by adding an opt out message" (Reply STOP to Unsubscribe), "Make SMS compliant by adding a sender information", and "Enable Periodic Opt-Out". If any is checked, uncheck it and Save; reload and confirm. Screenshot ("after-1.png").`,
      `If all three are ALREADY unchecked (Save stays disabled), that IS the wanted state: change nothing and report status "done" with the summary "opt-out footer already off" — do not stop or ask.`,
    ];
    case "phone_limit": return [
      `Open ${ghl(L, "settings/phone_system?tab=messaging&childtab=messaging-limits")} (Phone System → "Messaging" tab → "Messaging limits"). Read "Current Limit". Screenshot ("before-1.png").`,
      `If the Current Limit is 400 or MORE: change nothing (never lower it) and report status "done" with the summary "SMS limit already <number>".`,
      `Otherwise click "Update Limit", type 400 in "New Messaging Limit" (keep "Messages" per "Day"), tick "I acknowledge this is a valid account…", click "Update Limit". Reload and confirm Current Limit shows 400. Screenshot ("after-1.png").`,
    ];
    case "phone_recordings": return [
      `Open ${ghl(L, "settings/phone_system?tab=voice&childtab=call-recording-transcriptions&grandchildtab=call-recording")} (Phone System → "Voice" tab → "Call Recording & Transcription" → "Call Recording"). Screenshot ("before-1.png").`,
      `SAFETY: this is for CLIENT accounts only. If the account name contains "PMU Bookings On Demand" (the agency's own accounts keep recordings forever), change nothing and report status "needs_teammate".`,
      `If the switch "Automatically Delete Older Recordings?" is already ON and the line under it reads "Delete Call recordings older than 60 days": change nothing and report status "done" with the summary "recordings already auto-delete at 60 days".`,
      `If the switch is OFF: click it. A box "Automatically Delete Older Recordings?" opens with a "Days" field (it shows 90). Clear the field, type 60, then click the red "Enable Auto-Delete" button.`,
      `If the switch is ON with a different number of days: click the pencil icon next to the number, type 60 in the "Days" field of "Update Auto-Delete Timing", then click "Update Time Period".`,
      `Reload and confirm the line reads "Delete Call recordings older than 60 days". Screenshot ("after-1.png").`,
    ];
    case "phone_forward": return [
      `Open ${ghl(L, "settings/phone_number")}, open the account's new number → Edit configuration. Set "Forward calls to" = the client's own phone ${clientPhone}. Save.`,
      callerId ? `The form says to connect the client's Caller ID: use "Add Number" → "Add Caller ID / Verified number" with ${clientPhone} — GHL calls or texts a code to the client; if the code is needed, stop with "needs_teammate" and say so.` : `Do NOT connect a Caller ID (the form does not ask for it).`,
      `Reload and confirm the forwarding number stuck. Screenshot.`,
    ];
    case "user_create": return [
      `Open ${ghl(L, "settings/staff")} (Settings → My Staff) → "+ Add Employee".`,
      `First name / last name: "${owner}". Email: ${email}. Password: exactly ${employeePassword(owner)}  (type it in both fields if there is a confirm box). Role: User. Type: Account. Make sure the user is added to THIS sub-account only.`,
      `Save. GHL emails the client an invite — that is expected. If the user ALREADY exists, edit it instead and set the same password (often under "Advanced settings" → Password / Change password).`,
      `NEVER take a screenshot while the password is visible or typed in a field. Reload and screenshot only the staff list showing ${email}.`,
      `Report the exact email you used in your summary. Do not write the password — just say it was set.`,
    ];
    case "user_settings": return [
      `Open ${ghl(L, "settings/staff")} and edit the user ${email}. Role / user type: "User" (NOT Admin).`,
      `Permissions — turn EVERY module and checkbox OFF except exactly these (owner's list):`,
      `• Contacts: "View & manage contacts" ON (bulk action OFF). • Opportunities: "View & manage opportunities" + "View opportunities lead value" ON (bulk actions, create pipeline OFF). • Conversations: "View & manage conversation" ON. • Calendars: "View Calendars" + "Manage appointments" ON (setup, groups, resources, preferences OFF). • Dashboard: "View dashboard" ON only. • Reputations: "View & manage review" + "View & manage Listings" ON (Reviews AI Agents, GBP OFF). • Marketing: "View & manage marketing" + "View & manage social planner" ON (affiliate, payout, ad manager, prospecting OFF). • Medias: "View & manage media storage" ON. • Integrations: its one checkbox ("View & manage integrations") ON — the client connects her own Facebook/Instagram and Google with it (owner, 10/27/2026).`,
      `Every other module (Settings, Automation/Workflows, Funnels/Websites, Payments, Blogs, Reporting, AI, Forms, Surveys, Communities, Courses, etc.) fully OFF. Integrations is the one exception above — ON.`,
      `Call & Voicemail settings: "Inbound Number" — pick the account's new GHL number (the only one in the list, often shown as "AI's number"); never leave it on "Select Phone Number" (owner, 10/27/2026). "Forward Calls To" — tick EVERY option (web app, mobile app, my phone number, deskphone) with that number; leave voicemail as the default.`,
      `Save, reload, confirm the permissions stuck. Screenshot the permission modules and the call settings.`,
    ];
    case "user_calendar": return [
      `Open ${ghl(L, "settings/staff")} → edit ${email} → User Availability / Calendar access. The user should be able to see the "Physical Appointment" (Permanent Makeup Transformation) calendar only. Save and screenshot.`,
    ];
    case "wf_survey": return [
      `The template keeps its workflows INSIDE FOLDERS (e.g. "CC - Funnel Setup - Take Action Here", "Account Automations - Don't Touch"). Open each folder, or type the name in the workflows search box, before deciding a workflow is missing. Only report it missing after checking every folder.`,
      `Open ${ghl(L, "automation/workflows")} and open the workflow whose name starts "CC - Funnel Survey" (V1 / V2 / V3 variants — the one that is Published).`,
      `Find the "Assign to user" action and set it to ${owner} (${email}). Save and publish.`,
      `Check the triggers: there must be a "Contact Tag" trigger with tag "onebox-survey" (tag added). If it is missing, ADD it (Contact tag added → onebox-survey) and publish. Screenshot the trigger list and the assign step.`,
      // Brows by Susan, 10/25/2026: the tag trigger was there, but its leads fell into "None" and got nothing.
      `Open the If/Else step "(V1 / V2 / V2)" right after "Assign to user" and the branch "Survey (V3)". Its conditions must be: "Workflow trigger is Survey Submitted - (V3)" OR "Tags includes onebox-survey". If the Tags condition is missing, set the AND/OR switch to OR, add the condition Tags → Includes → onebox-survey, Save action, then rename the branch "Survey (V3) / Onebox-Survey". Without it every one-box lead goes to "None" and gets no text at all. Screenshot the branch conditions.`,
      // Owner, 10/24 (Brows by Susan): the Agent saw 2 opportunity errors,
      // called them out of scope and left the workflow in Draft — leads got nothing.
      `The workflow MUST end Published with NO errors — fixing any error GHL shows (the red "Resolve errors" panel / orange dots) is part of this step. The usual one is "Create Or Update Opportunity: Opportunity pipeline not found / Stage not found" (the snapshot kept an old pipeline id): open each such step, choose the pipeline "Booking opportunities" and the stage the Demo (V3) template uses in the same step — open Demo (V3)'s copy of this workflow READ-ONLY to see it, never save anything in Demo; if you cannot see it, use "Very Hot-Lead (Filled Survey)🔥". Save each step, then publish.`,
      // Owner 11/22/2026: old accounts switched to the one-box don't get it from the snapshot (8 found: Define Brow, Faye, BLM…).
      `Also check that a workflow named "CC - One-Box Booking -> Notify Artist" exists (search every folder) and is Published. If it is MISSING, build it from scratch: name "CC - One-Box Booking -> Notify Artist"; trigger Contact Tag → filter "Tag added" → onebox-booked (create the tag if it doesn't exist); action Send internal notification named "Internal Notification - New AREA appointment secured! 🎉", type SMS, To user type "Assigned owners" → "Contact owner", message: "New {{contact.which_areas_would_you_like_treated}} appointment secured! 🎉" blank line "{{contact.name}} at {{contact.cc__reserved_appointment_time_v3}}." blank line "Please call to confirm!"; then action Remove contact tag → onebox-booked; Save, then Publish. Screenshot it. If it exists but is Draft, publish it.`,
      `Before you finish, re-open the workflow list and confirm this workflow shows Published and the builder shows 0 errors. If it is still Draft or still has errors, the status is "failed" (never "done") and the summary says which error is left.`,
    ];
    // Team & location are part of this step (owner 11/03/2026 — one step).
    case "cal_hours": return [
      `Open ${ghl(L, "settings/calendars")} → the "Permanent Makeup Transformation" (Physical Appointment) calendar → edit.`,
      `Staff & location: ${owner} (${email}) must be the ONLY staff member (remove anyone else). Her meeting location: choose "Full address" so the field shows {{location.full_address}} — do NOT type the address itself. Save changes and screenshot.`,
      `Open ${ghl(L, "settings/staff")} → edit ${email} → "User Availability" (the per-staff weekly schedule) — NOT the calendar's own availability.`,
      `Set the schedule's Timezone to the SAME zone as Settings → Business Profile → Time Zone (the studio's local time) — never your own or Israel time. Do this even when the form has no hours.`,
      `Set the weekly hours and days from the form: ${hours}. Days not listed are closed. Save.`,
      `Reload the page and confirm the exact values are still there (GHL sometimes drops them). Screenshot before and after.`,
    ];
    case "funnel_redirect": return [
      oldFunnel ? `The client's old GHL funnel is ${oldFunnel}. Open ${ghl(L, "funnels-websites/funnels")}, find that funnel's survey page and rename its path by adding "-old" (so the old address stops serving the page).` : `No old funnel is on the form — status "done", summary "skipped: no old funnel", no changes.`,
      oldFunnel ? `Then add a URL Redirect (Sites → URL Redirects) from the OLD path to ${funnel} (301, path only). Save.` : ``,
      oldFunnel ? `Open the old URL in a new tab and confirm it lands on ${funnel}. Screenshot the redirect list and the landing.` : ``,
    ].filter(Boolean);
    case "funnel_test": return [
      `Open ${funnel} in a new tab. Fill the survey as a test lead: name "Setup Test ${new Date().toLocaleDateString("en-US")}", email setup.test.${Date.now()}@pmu-bookings.com, phone ${TEST_LEAD_PHONE} (our own demo number — a real phone, so delivery can be proven). Pick any answers and a time slot; stop at the deposit page (do NOT pay).`,
      `If the time picker says "Couldn't load available times": open ${ghl(L, "calendars")}, find the "Permanent Makeup Transformation" calendar and switch its Active toggle ON (the snapshot ships it inactive), then reload the funnel and pick a slot.`,
      `Confirm the deposit page loads with the Commas checkout box. Screenshot it.`,
      `In GHL open ${ghl(L, "contacts")} and find the test contact. Confirm it has the tag "onebox-survey" and that the "CC - Funnel Survey" workflow fired: Conversations shows the first AI text within ~2 minutes with status sent/delivered (not failed). Screenshot the contact.`,
      `PROVE DELIVERY: open our demo sub-account's conversations ${ghl(TEST_LEAD_LOCATION, "conversations")} (${TEST_LEAD_PHONE} lives there). Find the new incoming text from the client's number and confirm its wording is the funnel's first AI message. Reply there with one word "Yes", wait up to 3 minutes and confirm the client's AI answers back in the client's conversation. Screenshot both sides. ⚠ Change NOTHING in that demo sub-account — no settings, no deletions, no tags; it is only used to receive and reply to the text.`,
      `Back in the client's account, DELETE that test contact (and only it). If a contact "Router Test" (router.test.pmu@example.com) exists from the payment-route test, delete that one too. Report what worked and what did not; status "failed" if the text never reached ${TEST_LEAD_PHONE}.`,
    ];
    case "last_profile": return [
      `Open ${ghl(L, "settings/business_info")} (Business Profile). Check: logo/profile image uploaded, business name "${biz}", address "${address}", phone, website/Instagram filled.`,
      `Then open ${funnel} and check the page shows the client's logo and real studio / before-after photos (not the template's stock images).`,
      `Change nothing. Report exactly what is missing (status "done" with the list, or "done" with "all present"). Screenshot both.`,
    ];
    case "later_hours": return [
      `Open ${ghl(L, "settings/staff")} → edit ${email} → User Availability and set the new hours the client sent: ${hours}. Save, reload, confirm, screenshot before and after.`,
    ];
    case "closebot_connect": {
      const biz = f.form.business_name?.trim() || owner;
      const first = owner.split(/\s+/)[0];
      return [
        `This step works in CloseBot (https://app.closebot.com), for this one client only: ${biz}, GoHighLevel location ${L}. Never change another client's source. ${CLOSEBOT_SIGN_IN}`,
        `Open https://app.closebot.com/settings/sources and look for ${biz}'s source. If it is there and the main AI agent ("1️⃣ PMU Flow - Main AI", formerly "Can't wait to slay") is already on it with SMS, change nothing below that is already right.`,
        `No source yet: Add New Source → HighLevel Sub-Account → "Connect HighLevel Sub-Account Now". On the GoHighLevel page click Login, then Next, search "${biz}" and click it. The source is created even if the dialog's "Add Source" is not pressed. If this account is not in the list, or GoHighLevel asks for a sign-in you can't finish, status "needs_teammate" and say so.`,
        `Open the source → Settings: Bot Auto Shutoff ON. Follow-Up Restrictions: Mon–Fri 08:00–20:00, Sat 09:00–20:00, Sun 10:00–20:00. Reply Restrictions: none. Press the bottom-right "Save changes" (a hidden "Save" does not persist).`,
        `Source → Variables: Override Name ON, enter "${first}", press "Save changes".`,
        `Open the main AI agent "1️⃣ PMU Flow - Main AI" (bot_OMQ35MOH48F6T4Z1; until 12/04/2026 named "Can't wait to slay 😍"; NOT the one marked "Not Share Price"). If its editor ALREADY shows "Publish" before you change anything, someone has unpublished edits: change nothing, status "needs_teammate", summary "slay has unpublished edits, the owner must publish first".`,
        `Right toolbar rocket icon = Sources panel → + New → ${biz}'s source. Channel: SMS. Filters: "tag is (v3)", then "Add filter" → "tag is ai on" (the grey "tag is not ai off" is built in). Then press Publish once. Do not change the agent's prompt or anything else.`,
        `Reload the Sources panel and confirm ${biz} is listed with SMS and both filters, then reload the source and confirm Bot Auto Shutoff and the Override Name stuck. Screenshot both. Do not send any message.`,
      ];
    }
    default: return [step.label];
  }
}

// What the AI tab card shows as the "request" for a setup step.
/* One plan for several steps on the same screens (owner 10/21/2026: one
   Chrome start and sign-in instead of five). The report must carry one
   "STEP n: done|failed — …" line per step so the card ticks each one. */
export function batchPlan(group: RunbookStep[], f: SetupFacts): string[] {
  const out: string[] = [
    `This card covers ${group.length} steps of the same setup, in order. Do them all in this one session; if one step cannot be done, say so in its STEP line and still do the remaining steps.`,
  ];
  for (const g of group) {
    out.push(`═══ STEP ${g.n} · ${g.title ?? g.label} ═══`);
    for (const line of miniPlan(g, f)) out.push(`[step ${g.n}] ${line}`);
  }
  out.push(`REPORT (required): the FIRST lines of your "steps" array must be one per step, exactly "STEP ${group[0].n}: done — <what you did>" or "STEP ${group[0].n}: failed — <why>" (one line for each of ${group.map((g) => g.n).join(", ")}). Status "done" only if every step is done; otherwise "needs_teammate". Screenshots: at least one per step, named "step${group[0].n}-after.png" etc.`);
  return out;
}

export function miniContext(step: RunbookStep, f: SetupFacts, group: RunbookStep[] = [step]): string {
  const form = f.form;
  const lines = [
    group.length > 1
      ? `New client setup for ${form.business_name ?? ""} — steps ${group[0].n}–${group[group.length - 1].n} of 38 in one go: ${group.map((g) => g.title ?? g.label).join(" · ")}`
      : `New client setup for ${form.business_name ?? ""} — step ${step.n} of 38: ${step.label}`,
    `Owner: ${form.owner_name ?? ""} · email ${form.email ?? "—"} · phone ${form.phone ?? "—"}`,
    `Studio: ${form.address ?? "—"} · hours: ${form.business_hours ?? "—"}`,
    `Services: ${form.services ?? "—"} · version ${form.version ?? "—"}`,
    f.funnelUrl ? `One-box funnel: ${f.funnelUrl}` : "",
    form.ig_link ? `Instagram: ${form.ig_link}` : "",
    "Approved by the owner on the Onboarding card. The dashboard ticks the checklist when this card finishes.",
  ].filter(Boolean);
  return lines.join("\n");
}

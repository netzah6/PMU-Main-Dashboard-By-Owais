import { createServiceClient } from "@/lib/supabase/server";
import { getAppLocationToken, getAppAgencyToken } from "@/lib/ghl-app";
import { listCheckoutTransactions, getProductCheckoutUrl } from "@/lib/fanbasis";
import { ONBOARDING_STEPS } from "@/lib/onboarding-steps";
import { areasFromServiceList } from "@/lib/treated-area";

// Auto-verify an onboarding's technical setup. For each checklist step we CAN
// inspect programmatically (funnel pages, Fanbasis product, GHL custom values,
// the sheets), we return pass/fail with a reason. Steps that live in external
// tools we can't reach (Facebook, Make.com, CloseBot, physical phone/A2P) are
// returned as "manual" so the UI shows them as still-your-job rather than
// pretending they passed.

export type CheckStatus = "pass" | "fail" | "manual" | "skip";
// `copy` holds corrected values (e.g. a properly formatted address) that the
// panel renders as click-to-copy chips next to the failure.
export type Check = { key: string; status: CheckStatus; detail: string; copy?: string[] };

const BASE = "https://services.leadconnectorhq.com";
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

async function ghlGet(url: string, token: string, version = "2021-07-28") {
  try {
    const r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Version: version, Accept: "application/json" } });
    return { ok: r.ok, status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
  } catch { return { ok: false, status: 0, json: {} as Record<string, unknown> }; }
}

// Resolve a business name to its GHL location id — BY BUSINESS NAME FIRST:
// the sub-account whose GHL name matches the business exactly is the source
// of truth. The owner→location mapping (ghl_sync_status, fed by the keys
// sheet) is only a fallback for name variants, and even then the mapped
// location's real name is verified so a wrong pasted id (the "PMU by Ivan" →
// Snow Belles incident) can never surface another client's account.
export async function resolveLocationId(business: string): Promise<string | null> {
  const bn = norm(business);
  const agency = await getAppAgencyToken();

  // 1) Exact name match against the live GHL locations list.
  if (agency) {
    const r = await ghlGet(`${BASE}/locations/search?limit=500`, agency.token);
    for (const loc of (r.json.locations as Array<Record<string, unknown>> | undefined) ?? []) {
      if (norm(String(loc.name ?? "")) === bn) return String(loc.id ?? loc._id ?? "") || null;
    }
  }

  // 2) Fallback: owner mapping — verified against the location's real name.
  const svc = createServiceClient();
  const { data: cm } = await svc.from("clients_master").select("data");
  let owner: string | null = null;
  for (const r of (cm ?? []) as Array<{ data: Record<string, unknown> }>) {
    if (norm(String(r.data?.["Business Name"] ?? "")) === bn) { owner = String(r.data?.["Owner Full Name"] ?? "").trim().toLowerCase(); break; }
  }
  if (owner) {
    const { data: ss } = await svc.from("ghl_sync_status").select("location_id").eq("owner_key", owner).maybeSingle();
    const mapped = (ss?.location_id as string | undefined) ?? "";
    if (mapped) {
      if (!agency) return mapped; // can't verify — trust the mapping
      const det = await ghlGet(`${BASE}/locations/${mapped}`, agency.token);
      const realName = String(((det.json.location as Record<string, unknown> | undefined) ?? det.json)?.name ?? "");
      const realNorm = norm(realName);
      // Accept only when the mapped location's name plausibly IS this business
      // (exact or containment either way) — never another client's account.
      if (!det.ok || !realName || realNorm === bn || realNorm.includes(bn) || bn.includes(realNorm)) return mapped;
    }
  }
  return null;
}

export type FunnelUrls = { survey: string; booking: string; lastStep: string; thankYou: string };
export type UserInfo = { name: string; role: string; permissions: string[] };

// US area code → state, for the purchased-phone "local number" check. Grouped
// by state so it stays readable; expanded into a lookup map below.
const STATE_CODES: Record<string, number[]> = {
  AL: [205, 251, 256, 334, 659, 938], AK: [907], AZ: [480, 520, 602, 623, 928],
  AR: [479, 501, 870],
  CA: [209, 213, 279, 310, 323, 341, 350, 408, 415, 424, 442, 510, 530, 559, 562, 619, 626, 628, 650, 657, 661, 669, 707, 714, 747, 760, 805, 818, 820, 831, 840, 858, 909, 916, 925, 949, 951],
  CO: [303, 719, 720, 970, 983], CT: [203, 475, 860, 959], DE: [302], DC: [202, 771],
  FL: [239, 305, 321, 352, 386, 407, 448, 561, 656, 689, 727, 754, 772, 786, 813, 850, 863, 904, 941, 954],
  GA: [229, 404, 470, 478, 678, 706, 762, 770, 912, 943], HI: [808], ID: [208, 986],
  IL: [217, 224, 309, 312, 331, 447, 464, 618, 630, 708, 730, 773, 779, 815, 847, 872],
  IN: [219, 260, 317, 463, 574, 765, 812, 930], IA: [319, 515, 563, 641, 712],
  KS: [316, 620, 785, 913], KY: [270, 364, 502, 606, 859], LA: [225, 318, 337, 504, 985],
  ME: [207], MD: [227, 240, 301, 410, 443, 667], MA: [339, 351, 413, 508, 617, 774, 781, 857, 978],
  MI: [231, 248, 269, 313, 517, 586, 616, 679, 734, 810, 906, 947, 989],
  MN: [218, 320, 507, 612, 651, 763, 952], MS: [228, 601, 662, 769],
  MO: [235, 314, 417, 557, 573, 636, 660, 816, 975], MT: [406], NE: [308, 402, 531],
  NV: [702, 725, 775], NH: [603], NJ: [201, 551, 609, 640, 732, 848, 856, 862, 908, 973],
  NM: [505, 575], NY: [212, 315, 329, 332, 347, 363, 516, 518, 585, 607, 624, 631, 646, 680, 716, 718, 838, 845, 914, 917, 929, 934],
  NC: [252, 336, 472, 704, 743, 828, 910, 919, 980, 984], ND: [701],
  OH: [216, 220, 234, 326, 330, 380, 419, 440, 513, 567, 614, 740, 937],
  OK: [405, 539, 572, 580, 918], OR: [458, 503, 541, 971],
  PA: [215, 223, 267, 272, 412, 445, 484, 570, 582, 610, 717, 724, 814, 835, 878],
  RI: [401], SC: [803, 821, 839, 843, 854, 864], SD: [605],
  TN: [423, 615, 629, 731, 865, 901, 931],
  TX: [210, 214, 254, 281, 325, 346, 361, 409, 430, 432, 469, 512, 682, 713, 726, 737, 806, 817, 830, 903, 915, 936, 940, 945, 956, 972, 979],
  UT: [385, 435, 801], VT: [802], VA: [276, 434, 540, 571, 686, 703, 757, 804, 826, 948],
  WA: [206, 253, 360, 425, 509, 564], WV: [304, 681], WI: [262, 274, 414, 534, 608, 715, 920],
  WY: [307], PR: [787, 939],
};
export const AREA_STATE: Record<string, string> = {};
for (const [st, codes] of Object.entries(STATE_CODES)) for (const c of codes) AREA_STATE[String(c)] = st;

// US state → acceptable IANA timezones for the sub-account's Business Profile.
// Split states list every zone that crosses them, so a correct setting on
// either side of the line passes.
const ET = "America/New_York", CT_ = "America/Chicago", MT = "America/Denver", PT = "America/Los_Angeles";
export const STATE_TZ: Record<string, string[]> = {
  CT: [ET], ME: [ET], MA: [ET], NH: [ET], NJ: [ET], NY: [ET], RI: [ET], VT: [ET], DE: [ET], MD: [ET], DC: [ET],
  VA: [ET], WV: [ET], NC: [ET], SC: [ET], GA: [ET], OH: [ET], PA: [ET],
  MI: [ET, "America/Detroit", CT_, "America/Menominee"],
  IN: [ET, "America/Indiana/Indianapolis", CT_],
  KY: [ET, "America/Kentucky/Louisville", CT_],
  FL: [ET, CT_], TN: [CT_, ET],
  AL: [CT_], AR: [CT_], IL: [CT_], IA: [CT_], LA: [CT_], MN: [CT_], MS: [CT_], MO: [CT_], OK: [CT_], WI: [CT_],
  KS: [CT_, MT], NE: [CT_, MT], ND: [CT_, MT], SD: [CT_, MT], TX: [CT_, MT],
  AZ: ["America/Phoenix", MT], CO: [MT], MT: [MT], NM: [MT], UT: [MT], WY: [MT],
  ID: [MT, "America/Boise", PT], OR: [PT, "America/Boise", MT], NV: [PT, MT],
  CA: [PT], WA: [PT],
  AK: ["America/Anchorage", "America/Nome", "America/Juneau", "America/Sitka", "America/Yakutat", "America/Adak", "America/Metlakatla"],
  HI: ["Pacific/Honolulu"],
};

// Year-round UTC offset signature of a timezone ("GMT-5/GMT-4" for winter/
// summer). Aliases like US/Eastern share America/New_York's signature in BOTH
// seasons — same GMT year-round means the setting is fine. Checking a single
// date isn't enough: America/Caracas is GMT-4 all year and would wrongly pass
// against Eastern every summer.
const offsetOf = (tz: string): { sig: string; now: string } | null => {
  try {
    const at = (d: Date) => new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "shortOffset" })
      .formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? "?";
    const y = new Date().getUTCFullYear();
    return { sig: `${at(new Date(Date.UTC(y, 0, 15)))}/${at(new Date(Date.UTC(y, 6, 15)))}`, now: at(new Date()) };
  } catch { return null; }
};

// Sub-account user permission template (from the team's screenshots): ONLY
// these may be ON — everything else must be OFF. Keys are GHL's classic
// permission booleans; labels are the plain-English names shown in reports.
export const PERM_LABELS: Record<string, string> = {
  appointmentsEnabled: "Calendars & appointments", contactsEnabled: "Contacts",
  conversationsEnabled: "Conversations", dashboardStatsEnabled: "Dashboard (view)",
  mediaStorageEnabled: "Medias", onlineListingsEnabled: "Listings",
  opportunitiesEnabled: "Opportunities", reviewsEnabled: "Reviews",
  leadValueEnabled: "Opportunities lead value", phoneCallEnabled: "Phone call stats",
  reportingEnabled: "Reporting", adwordsReportingEnabled: "Adwords reporting",
  facebookAdsReportingEnabled: "Facebook Ads reporting", attributionsReportingEnabled: "Attribution reporting",
  agentReportingEnabled: "Agent reporting", bulkRequestsEnabled: "Bulk actions (contacts)",
  opportunitiesBulkActionsEnabled: "Bulk actions (opportunities)", campaignsEnabled: "Campaigns",
  campaignsReadOnly: "Campaigns (read)", workflowsEnabled: "Workflows", workflowsReadOnly: "Workflows (read)",
  triggersEnabled: "Triggers", funnelsEnabled: "Funnels", websitesEnabled: "Websites",
  membershipEnabled: "Memberships", communitiesEnabled: "Communities", certificatesEnabled: "Certificates",
  paymentsEnabled: "Payments", invoiceEnabled: "Invoices", refundsEnabled: "Refunds",
  recordPaymentEnabled: "Record payments", cancelSubscriptionEnabled: "Cancel subscriptions",
  exportPaymentsEnabled: "Export payments", marketingEnabled: "Marketing", socialPlanner: "Social planner",
  bloggingEnabled: "Blogging", contentAiEnabled: "Content AI", botService: "Bot / Ask AI",
  adPublishingEnabled: "Ad publishing", adPublishingReadOnly: "Ad publishing (read)",
  affiliateManagerEnabled: "Affiliate manager", gokollabEnabled: "Gokollab", wordpressEnabled: "WordPress",
  assignedDataOnly: "Assigned data only", settingsEnabled: "Settings", tagsEnabled: "Tags",
};
const permLabel = (k: string) => PERM_LABELS[k] ?? k;
// Owner 10/20/2026: this is the SAME list the AI Agent is told to set
// (lib/setup-runbook, step "user_settings") — Marketing + Social planner are
// ON by the owner's rule, so the check must not call them extras.
const EXPECTED_PERMS_ON = new Set([
  "appointmentsEnabled", "contactsEnabled", "conversationsEnabled", "dashboardStatsEnabled",
  "mediaStorageEnabled", "onlineListingsEnabled", "opportunitiesEnabled", "reviewsEnabled",
  "marketingEnabled", "socialPlanner",
]);
// Optional — fine ON or OFF, never graded: custom-menu-link keys aren't
// visible in the permissions UI, and "View opportunities lead value" is
// allowed either way per the team.
// …plus four legacy flags the GHL permissions UI no longer even shows (the API
// still returns them true on some users, but the team can't see or toggle them).
const PERM_IGNORE = new Set([
  "customMenuLinkReadOnly", "customMenuLinkWrite", "leadValueEnabled",
  "attributionsReportingEnabled", // GHL flips it with Marketing; not in the owner's list either way
  "adPublishingReadOnly", "affiliateManagerEnabled", "phoneCallEnabled", "reportingEnabled",
]);

// Build the professionally-formatted version of a client's own address:
// "street, City, ST zip". The city/state come from the ZIP (zippopotam.us —
// free, keyless) so the street/city split is accurate, then the city text is
// located inside the client's own wording to keep their street exactly as
// written. Returns null when it can't be done confidently.
// Every word starts with a capital ("21073 Powerline Rd Suite 61"); words
// starting with a digit ("21073", "10089b") are left alone.
const titleCase = (s: string) => s.split(" ").map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(" ");
// ALL-CAPS words (3+ letters) get proper casing: "WASHINGTON" → "Washington".
// 1–2 letter tokens stay (state codes, "S", "NW"), as do digit-led words.
const fixCaps = (s: string) => s.split(" ").map((w) => (/^[A-Z]{3,}$/.test(w) ? w[0] + w.slice(1).toLowerCase() : w)).join(" ");
// OSM returns expanded road names — abbreviate to the team's style.
const ROAD_ABBREV: Record<string, string> = {
  South: "S", North: "N", East: "E", West: "W",
  Northeast: "NE", Northwest: "NW", Southeast: "SE", Southwest: "SW",
  Street: "St", Avenue: "Ave", Boulevard: "Blvd", Drive: "Dr", Road: "Rd",
  Lane: "Ln", Court: "Ct", Place: "Pl", Terrace: "Ter", Highway: "Hwy",
  Parkway: "Pkwy", Circle: "Cir", Trail: "Trl", Suite: "Ste",
};

async function fixAddress(raw: string): Promise<string | null> {
  let s = raw.replace(/[.,]/g, " ").replace(/\s+/g, " ").trim();
  s = s.replace(/\b(united states( of america)?|usa|u\.?s\.?)\s*$/i, "").trim();
  // The ZIP can sit anywhere in sloppy values ("6305 orange cove drive 32819
  // Orlando FL"), so find it wherever it is and rebuild the address around it:
  // the ZIP names the city/state, and stripping zip + city + state out of the
  // client's own wording leaves their street exactly as written. A 5-digit
  // STREET number ("21073 Powerline Rd…") looks just like a ZIP, so try the
  // candidates back-to-front — the real ZIP sits late in the string — and let
  // zippopotam reject the impostors.
  const zipCands: Array<{ index: number; text: string; zip: string }> = [];
  for (const mm of s.matchAll(/\b(\d{5})(?:-\d{4})?\b/g))
    if (mm.index !== undefined) zipCands.push({ index: mm.index, text: mm[0], zip: mm[1] });
  try {
    let zm: { index: number; text: string; zip: string } | null = null;
    let place: Record<string, string> | undefined;
    for (const cand of zipCands.reverse().slice(0, 3)) {
      const r = await fetch(`https://api.zippopotam.us/us/${cand.zip}`);
      if (!r.ok) continue;
      const j = (await r.json()) as { places?: Array<Record<string, string>> };
      if (j.places?.[0]) { zm = cand; place = j.places[0]; break; }
    }
    if (!zm) return null;
    const zip = zm.zip;
    const city = place?.["place name"] ?? "";
    const st = (place?.["state abbreviation"] ?? "").toUpperCase();
    if (!city || !st) return null;
    let body = (s.slice(0, zm.index) + " " + s.slice(zm.index + zm.text.length)).replace(/\s+/g, " ").trim();
    const stRe = new RegExp(`(?:^|\\s)${st}(?=\\s|$)`, "ig");
    let cityName = city;
    const ci = body.toLowerCase().lastIndexOf(city.toLowerCase());
    if (ci !== -1) {
      body = (body.slice(0, ci) + " " + body.slice(ci + city.length)).replace(/\s+/g, " ").trim();
    } else {
      // A ZIP often spans several towns and zippopotam names just one of them
      // (19067 → "Morrisville" while the client is in Yardley). The client's
      // own city sits right before the state token — validate it against the
      // ZIP via OSM/Nominatim (same geocoder as the client map), and if
      // nothing validates, offer NO suggestion rather than a wrong address.
      let stLast: RegExpExecArray | null = null;
      for (let mm = stRe.exec(body); mm; mm = stRe.exec(body)) stLast = mm;
      if (!stLast) return null;
      const before = body.slice(0, stLast.index).trim().split(/\s+/);
      let found: { phrase: string; n: number } | null = null;
      for (let n = Math.min(3, before.length - 1); n >= 1 && !found; n--) {
        const phrase = before.slice(-n).join(" ");
        try {
          const cr = await fetch(
            `https://nominatim.openstreetmap.org/search?format=json&limit=1&country=us&state=${st.toLowerCase()}&city=${encodeURIComponent(phrase.toLowerCase())}&postalcode=${zip}`,
            { headers: { "User-Agent": "PMU-Dashboard-AddressCheck/1.0" } });
          if (!cr.ok) continue;
          const cj = (await cr.json()) as Array<unknown>;
          if (Array.isArray(cj) && cj.length > 0) found = { phrase, n };
        } catch { /* try a shorter phrase */ }
      }
      if (!found) return null;
      cityName = titleCase(found.phrase);
      body = (before.slice(0, before.length - found.n).join(" ") + " " + body.slice(stLast.index + stLast[0].length)).replace(/\s+/g, " ").trim();
    }
    // Drop the LAST standalone state token only ("NY-112" in a street stays).
    stRe.lastIndex = 0;
    let last: RegExpExecArray | null = null;
    for (let mm = stRe.exec(body); mm; mm = stRe.exec(body)) last = mm;
    if (last) body = (body.slice(0, last.index) + " " + body.slice(last.index + last[0].length)).replace(/\s+/g, " ").trim();
    if (!body) return null;
    body = fixCaps(body);

    // Street-level canonical lookup (OSM): proper street suffix and the TRUE
    // ZIP. A wrong-but-existing ZIP (46385 stored for a 46383 street) passes
    // the ZIP→city check, but the street lookup returns the real postcode.
    const unitM = body.match(/\b(?:suite|ste|apt|unit|#)\s*[\w-]+\s*$/i);
    const unit = unitM ? unitM[0].trim() : "";
    const qStreet = unit ? body.slice(0, body.length - unitM![0].length).trim() : body;
    const num = (qStreet.match(/^\d+[a-z]?/i) ?? [])[0] ?? "";
    try {
      const nr = await fetch(
        `https://nominatim.openstreetmap.org/search?format=json&limit=1&addressdetails=1&country=us&state=${st.toLowerCase()}&city=${encodeURIComponent(cityName.toLowerCase())}&street=${encodeURIComponent(qStreet.toLowerCase())}`,
        { headers: { "User-Agent": "PMU-Dashboard-AddressCheck/1.0" } });
      if (nr.ok) {
        const nj = (await nr.json()) as Array<{ address?: Record<string, string> }>;
        const a = nj?.[0]?.address;
        // Only trust it when the house number matches exactly.
        if (a?.road && a.postcode && /^\d{5}/.test(a.postcode) && num && a.house_number === num) {
          const road = a.road.split(" ").map((w) => ROAD_ABBREV[w] ?? w).join(" ");
          return `${num} ${road}${unit ? " " + titleCase(fixCaps(unit)) : ""}, ${cityName}, ${st} ${a.postcode.slice(0, 5)}`;
        }
      }
    } catch { /* fall back to the reconstructed address */ }
    return `${titleCase(body)}, ${cityName}, ${st} ${zip}`;
  } catch { return null; }
}

const areaCode = (phone: string) => phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "").slice(0, 3);
const fmtPhone = (p: string) => { const d = p.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : p; };

/* One pending card per sub-account: "set the address to <fixed>". Reused
   while it is still pending, so a second Verify never doubles it. */
async function addressFixCard(locationId: string, business: string, current: string, fixed: string): Promise<string | null> {
  const svc = createServiceClient();
  const conversationId = `verify:${locationId}:address`;
  const { data: open } = await svc.from("agent_proposals").select("id").eq("conversation_id", conversationId).eq("status", "pending").limit(1).maybeSingle();
  if (open) return (open as { id: string }).id;
  const m = fixed.match(/^(.+?),\s*(.+?),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  const plan = [
    { type: "custom_value_set", name: "CC - Full Business Address", value: fixed },
    ...(m ? [{ type: "location_address_set", address1: m[1], city: m[2], state: m[3], postalCode: m[4] }] : []),
  ];
  const { data: ins } = await svc.from("agent_proposals").insert({
    conversation_id: conversationId, message_id: `address#${Date.now()}`, contact_id: null, contact_name: business, channel: null,
    client_message: `Verify setup found the studio address "${current}" not in the clean "street, city, ST zip" form. Suggested: "${fixed}".`,
    summary: `Fix the studio address of ${business}: "${fixed}"`.slice(0, 500),
    action_type: "account_change", proposed_reply: null,
    action_detail: `Set "CC - Full Business Address" and the sub-account's business address to "${fixed}" (was "${current}"). The funnel and the texts read this value.`.slice(0, 1500),
    action_plan: plan, location_id: locationId, status: "pending",
  }).select("id").maybeSingle();
  return (ins as { id: string } | null)?.id ?? null;
}

export async function verifyOnboarding(form: Record<string, unknown>, opts: { locationId?: string | null; purchasedPhone?: string | null } = {}): Promise<{ checks: Check[]; locationId: string | null; depositUrl: string | null; funnelUrls: FunnelUrls | null; productId: string | null; checkoutUrl: string | null; usersInfo: UserInfo[]; version: string }> {
  const business = String(form.business_name ?? "").trim();
  const productId = String(form.product_id ?? "").trim();
  const address = String(form.address ?? "").trim();
  const checks: Check[] = [];
  const push = (key: string, status: CheckStatus, detail: string) => checks.push({ key, status, detail });

  // Sheet-side checks (fast, no external calls).
  const svc = createServiceClient();
  const bn = norm(business);
  const { data: cm } = await svc.from("clients_master").select("data");
  const inMaster = ((cm ?? []) as Array<{ data: Record<string, unknown> }>).some((r) => norm(String(r.data?.["Business Name"] ?? "")) === bn);

  const locationId = (opts.locationId && String(opts.locationId).trim()) || (await resolveLocationId(business));

  // Client version (V1 / V2.3 / V3): prefer the onboarding form, else the
  // Master sheet's "Version". Drives which checks apply — Make.com and the
  // CloseBot section are V3-only. Unknown version → treat as V3 (show all)
  // rather than silently hiding checks.
  let masterVersion = "";
  let masterServices = "";
  for (const r of ((cm ?? []) as Array<{ data: Record<string, unknown> }>))
    if (norm(String(r.data?.["Business Name"] ?? "")) === bn) {
      masterVersion = String(r.data?.["Version"] ?? "").trim();
      masterServices = String(r.data?.["PMU Services"] ?? "").trim();
      break;
    }
  const versionRaw = String(form.version ?? "").trim() || masterVersion;
  const isV3 = norm(versionRaw).startsWith("v3");
  const knownNotV3 = !!versionRaw && !isV3;

  // "Update the V status" — the client's status on OUR dashboard (the Master
  // data's Version column) must be set to a V value (V1 / V2.3 / V3).
  if (!inMaster) push("fin_master", "fail", "Not found in the Master sheet — add the client and set their V status");
  else if (/v\s*\d/i.test(masterVersion)) push("fin_master", "pass", `V status: ${masterVersion}`);
  else push("fin_master", "fail", masterVersion ? `Status is "${masterVersion}" — should be V1 / V2.3 / V3` : "Version is EMPTY in the Master sheet — set the V status");

  // Pull the sub-account's custom values once: the live funnel URL AND the
  // fill-state of the fields the "Funnel + Reactivation Form" populates.
  // Reuse the same location token for the calendar checks below.
  let depositUrl: string | null = null;
  let cvBookingUrl: string | null = null;
  let cvThankUrl: string | null = null;
  let cvSurveyUrl: string | null = null;
  const customValues: Array<{ name: string; value: string }> = [];
  let locTok: string | undefined;
  if (locationId) {
    locTok = (await getAppLocationToken(locationId)).token;
    if (locTok) {
      const cv = await ghlGet(`${BASE}/locations/${locationId}/customValues`, locTok);
      for (const v of (cv.json.customValues as Array<Record<string, unknown>> | undefined) ?? []) {
        const nm = String(v.name ?? "");
        const val = String(v.value ?? "").trim();
        customValues.push({ name: nm, value: val });
        // Prefer the V3 deposit funnel url; any "deposit funnel url" works.
        if (nm.toLowerCase().includes("deposit funnel url") && val.startsWith("http") && (!depositUrl || nm.toLowerCase().includes("v3"))) depositUrl = val;
        // New-style funnels ("CC - PMU Survey + Auto Booking") use random page
        // slugs (schedule-5670, last-step-5631), so sibling pages CANNOT be
        // derived from the deposit URL — take them from their own custom values.
        if (/booking funnel url/i.test(nm) && val.startsWith("http")) cvBookingUrl = val;
        if (/thank ?(you )?page funnel url/i.test(nm) && val.startsWith("http")) cvThankUrl = val;
        if (/survey funnel url/i.test(nm) && val.startsWith("http")) cvSurveyUrl = val;
      }
    }
  }

  // Sub-account timezone must match where the client actually is (V3 only) —
  // GHL defaults some accounts to odd zones (e.g. America/Caracas) and every
  // SMS/booking time renders in it. Expected state comes from the business
  // address, falling back to the business phone's area code.
  if (!knownNotV3 && locationId && locTok) {
    const lr = await ghlGet(`${BASE}/locations/${locationId}`, locTok);
    const tz = String((lr.json.location as Record<string, unknown> | undefined)?.timezone ?? lr.json.timezone ?? "").trim();
    const tzAddr = address || (customValues.find((v) => /full business address/i.test(v.name))?.value ?? "");
    const tzPhone = customValues.find((v) => /business phone number/i.test(v.name))?.value ?? "";
    const tzState = ((tzAddr.match(/\b([A-Z]{2})\b[ ,]*\d{5}/) ?? [])[1] ?? "") || (AREA_STATE[areaCode(tzPhone)] ?? "");
    const allowed = STATE_TZ[tzState] ?? [];
    // Zone NAMES don't have to match — US/Eastern is America/New_York by
    // another name. Same current GMT offset as any zone of the state = fine.
    const tzOff = offsetOf(tz);
    const offMatch = !!tzOff && allowed.some((z) => offsetOf(z)?.sig === tzOff.sig);
    if (!tz) push("ghl_timezone", "fail", "No timezone set on the sub-account — set it in Settings → Business Profile");
    else if (!tzState) push("ghl_timezone", "manual", `Sub-account timezone: ${tz} — couldn't determine the client's state to compare`);
    else if (allowed.includes(tz) || offMatch) push("ghl_timezone", "pass", `Timezone: ${tz}${tzOff ? ` (${tzOff.now})` : ""} — matches ${tzState}`);
    else checks.push({ key: "ghl_timezone", status: "fail", detail: `Sub-account timezone is ${tz}${tzOff ? ` (${tzOff.now})` : ""} but the client is in ${tzState} — set it to ${allowed[0]} (Settings → Business Profile)`, copy: [allowed[0]] });
  }

  // Custom-values-filled check — the exact fields the "Funnel + Reactivation
  // Form" populates. 🔵 fields are required only for V3 clients; the rest are
  // required for every version (V1 / V2.3 / V3). norm() strips spaces, punctuation
  // and the 🔵/🟢 emoji so the substrings match the live custom-value names.
  if (customValues.length) {
    // Owner 10/21/2026: the reactivation form is no longer used — only the
    // values the setup run fills and the funnel renders are required.
    const ALWAYS = [ // non-🔵 — required for all versions
      "business phone number", "full business address", "ig business page", "offer",
    ];
    const V3_ONLY = [ // 🔵 — required additionally for V3
      "owners name", "business hours", "deposit amount", "deposit funnel url v3",
      // Brows only: a bare "original price" also matches the Had-PMU / Lips /
      // Eyeliner values added 2026-10-08 (Had-PMU is seeded with the brows
      // price, so a cleared brows price would still pass).
      "discounted price new brows", "original price new brows", "permanent makeup services",
      "permanent makeup transformation calendar", "when is the first touch", "years in business",
    ];
    // Version: prefer the onboarding form; else the Master sheet's "Version"
    // ("(V3)", "(V2.3)", "(V1)"…) — resolved once above.
    const needed = isV3 ? [...ALWAYS, ...V3_ONLY] : ALWAYS;
    const missing: string[] = [];
    for (const need of needed) {
      const key = norm(need);
      const matches = customValues.filter((v) => norm(v.name).includes(key));
      if (!matches.length || !matches.some((v) => v.value)) missing.push(need);
    }
    const vLabel = versionRaw || "version unknown";
    if (missing.length) push("form_reactivation", "fail", `${vLabel}: ${needed.length - missing.length}/${needed.length} required custom values filled — missing: ${missing.join(", ")}`);
    else push("form_reactivation", "pass", `All ${needed.length} ${vLabel} custom values filled`);

    // Professional formatting of the contact custom values (these render on
    // the funnel, so sloppy formatting is client-facing):
    //   phone   → exactly "(317) 268-5519"
    //   address → "street, city, ST zip" — no periods ("Rd" not "Rd."),
    //             clean comma/space usage.
    const phoneV = customValues.find((v) => /business phone number/i.test(v.name))?.value ?? "";
    const addrV = customValues.find((v) => /full business address/i.test(v.name))?.value ?? "";
    const fmtIssues: string[] = [];
    const fmtCopies: string[] = []; // corrected values → click-to-copy chips
    if (!phoneV) fmtIssues.push("phone is empty");
    else if (!/^\(\d{3}\) \d{3}-\d{4}$/.test(phoneV)) {
      const digits = phoneV.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
      if (digits.length === 10) { fmtIssues.push(`phone "${phoneV}" should be:`); fmtCopies.push(fmtPhone(phoneV)); }
      else fmtIssues.push(`phone "${phoneV}" → should be "(xxx) xxx-xxxx"`);
    }
    if (!addrV) fmtIssues.push("address is empty");
    else {
      const fixed = await fixAddress(addrV);
      const addrOk = !/[.]/.test(addrV) && !/\s{2,}/.test(addrV) && !/\s,|,(?!\s)/.test(addrV)
        && /^[^,]+, [^,]+, [A-Z]{2} \d{5}(-\d{4})?$/.test(addrV) && !/united states|usa/i.test(addrV)
        && !/(^|\s)[a-z]/.test(addrV) // every word capitalized ("Powerline Rd", not "powerline rd")
        && !/\b[A-Z]{3,}\b/.test(addrV) // no SHOUTING ("WASHINGTON" is not valid)
        && (!fixed || norm(fixed) === norm(addrV)); // canonical match (catches wrong ZIP / missing "St")
      if (!addrOk) {
        if (fixed && fixed !== addrV) {
          // Owner 10/20/2026: not a red line — a card in the AI tab that
          // writes the clean address on Approve (custom value + profile).
          const card = locationId ? await addressFixCard(locationId, business, addrV, fixed).catch(() => null) : null;
          fmtIssues.push(`address "${addrV}" → suggested "${fixed}"${card ? " — Approve the card in the AI tab to apply it" : ""}`);
          fmtCopies.push(fixed);
        }
        else if (!fixed) fmtIssues.push(`address "${addrV}" → use "street, city, ST zip", no periods, single spaces`);
      }
    }
    if (!fmtIssues.length) push("form_contact_format", "pass", `${phoneV} · ${addrV}`);
    else checks.push({ key: "form_contact_format", status: fmtIssues.some((i) => i.includes("suggested")) && fmtIssues.length === 1 ? "manual" : "fail", detail: fmtIssues.join(" | "), copy: fmtCopies });

    // Charm pricing: the funnel prices must NOT be round numbers. Anything not
    // ending in 0 is fine ($397, $375, $389…) — only $400 / $500 / $450-style
    // prices fail (user rule 2026-08-27; the old check demanded a 7/9 ending
    // and red-flagged perfectly acceptable prices like $375).
    //
    // Gate on the VALUES, not on the plan. The custom values are named
    // "(V3)" but V2 sub-accounts carry and use them too, and gating on isV3
    // meant a V2 client with $550/$750 pricing silently reported "check
    // manually" instead of failing (The Healing Design, Aug 2026).
    const priceOf = (re: RegExp) => customValues.find((v) => re.test(v.name))?.value ?? "";
    // "… New Brows …" since the 2026-10-08 fleet rename; "… for Brows …" before.
    const origV = priceOf(/original price (new|for) brows/i);
    const discV = priceOf(/discounted price (new|for) brows/i);
    if (isV3 || origV.trim() || discV.trim()) {
      const priceIssue = (label: string, raw: string): string | null => {
        if (!raw.trim()) return `${label} is empty`;
        const m = raw.replace(/,/g, "").match(/(\d+)(?:\.\d+)?/);
        if (!m) return `${label} "${raw}" has no number in it`;
        const num = parseInt(m[1], 10);
        if (num % 10 !== 0) return null; // not round — acceptable
        // Suggest dropping just below the round number ($400 → $397 / $399).
        return `${label} "${raw}" is a round number — use something like $${num - 3} or $${num - 1}`;
      };
      const pIssues = [priceIssue("Original price", origV), priceIssue("Discounted price", discV)].filter(Boolean) as string[];
      // The discount has to actually be a discount. Swapped values still look
      // fine to the charm-pricing rule, so check the relationship separately.
      const numOf = (raw: string) => {
        const m = raw.replace(/,/g, "").match(/(\d+)(?:\.\d+)?/);
        return m ? parseInt(m[1], 10) : null;
      };
      const oN = numOf(origV), dN = numOf(discV);
      if (oN != null && dN != null && dN >= oN) {
        pIssues.push(dN === oN
          ? `Original and discounted are both "${origV}" — the discounted price should be lower`
          : `Discounted "${discV}" is higher than original "${origV}" — the two look swapped`);
      }
      if (!pIssues.length) push("funnel_pricing", "pass", `Original ${origV} · Discounted ${discV}`);
      else push("funnel_pricing", "fail", pIssues.join(" | "));
    }
  } else if (locationId) {
    push("form_reactivation", "manual", "Couldn't read the sub-account's custom values");
  }

  // Users are needed by both the user checks AND the calendar-availability
  // check, so fetch them once up front. The location listing doesn't include
  // the permission map, so each user's detail is fetched with the agency
  // token; usersInfo carries the plain-English names of the ON permissions.
  let users: Array<Record<string, unknown>> = [];
  let usersOk = false;
  const usersInfo: UserInfo[] = [];
  const userPerms = new Map<string, Record<string, boolean>>(); // name → permission map
  if (locationId && locTok) {
    const ur = await ghlGet(`${BASE}/users/?locationId=${locationId}`, locTok);
    usersOk = ur.status === 200;
    users = (ur.json.users as Array<Record<string, unknown>> | undefined) ?? [];
    const agency = users.length ? await getAppAgencyToken() : null;
    for (const u of users) {
      const roles = (u.roles ?? {}) as Record<string, unknown>;
      const name = String(u.name ?? u.email ?? "?");
      let perms: Record<string, boolean> = {};
      if (agency) {
        const det = await ghlGet(`${BASE}/users/${String(u.id ?? "")}`, agency.token);
        if (det.ok) perms = (det.json.permissions as Record<string, boolean> | undefined) ?? {};
      }
      if (Object.keys(perms).length) userPerms.set(name, perms);
      usersInfo.push({
        name,
        role: String(roles.role ?? "?"),
        permissions: Object.keys(perms).filter((k) => perms[k] && !PERM_IGNORE.has(k)).map(permLabel).sort(),
      });
    }
  }

  // Calendar checks (we have the calendars scope). Grade the calendar's team
  // members, meeting location, Look-Busy, and that the assigned team member
  // is a real sub-account user (My Staff → User Availability → calendar).
  let activeCalId = "";
  if (locationId && locTok) {
    const cal = await ghlGet(`${BASE}/calendars/?locationId=${locationId}`, locTok);
    const cals = (cal.json.calendars as Array<Record<string, unknown>> | undefined) ?? [];
    if (!cals.length) {
      for (const k of ["cal_team", "cal_location", "cal_availability"]) push(k, "fail", "No calendar found on the sub-account");
    } else {
      // Prefer the active calendar; else the first.
      const c = cals.find((x) => x.isActive) ?? cals[0];
      activeCalId = String(c.id ?? "");
      const team = (c.teamMembers as Array<Record<string, unknown>> | undefined) ?? [];
      const selected = team.filter((t) => t.selected);
      push("cal_team", selected.length ? "pass" : "fail", selected.length ? `${selected.length} team member(s) selected` : "No team members selected on the calendar");

      // The meeting location lives in the legacy meetingLocation field OR (new
      // calendar UI) in locationConfigurations[].location — on the member or
      // the calendar itself. {{location.full_address}} merge tags are valid:
      // GHL resolves them to the Business Profile address.
      const locStrings = (t: Record<string, unknown> | undefined): string[] => !t ? [] : [
        String(t.meetingLocation ?? ""),
        ...(((t.locationConfigurations as Array<Record<string, unknown>> | undefined) ?? []).map((l) => String(l.location ?? ""))),
      ];
      const allLocs = [
        ...selected.flatMap((t) => locStrings(t)),
        ...locStrings(team[0]),
        ...(((c.locationConfigurations as Array<Record<string, unknown>> | undefined) ?? []).map((l) => String(l.location ?? ""))),
      ].map((s) => s.trim()).filter(Boolean);
      const isAddr = (v: string) => /full_address|address/i.test(v) || (!!address && v.includes(address.split(",")[0]));
      const loc = allLocs.find(isAddr) ?? allLocs[0] ?? "";
      const hasAddr = !!loc && isAddr(loc);
      push("cal_location", hasAddr ? "pass" : "fail", hasAddr ? `Meeting location set (${loc})` : loc ? `Meeting location = ${loc} — not the full address` : "No meeting location set");

      // The "…Calendar ID🔵" custom value must hold the PMU Transformation
      // calendar's actual ID — a pasted booking LINK or an empty value breaks
      // every workflow that reads it. (Live sweep Jul 2026: 21 accounts had a
      // link/empty/wrong-calendar value; all fixed, this check keeps it fixed.)
      const calIdCv = customValues.find((v) => /calendar\s*id/i.test(v.name));
      if (calIdCv) {
        const cvVal = String(calIdCv.value ?? "").trim();
        const cvMatch = cals.find((x) => String(x.id) === cvVal);
        const pmuCals = cals.filter((x) => /permanent\s*makeup\s*transformation|pmu\s*transformation/i.test(String(x.name ?? "")));
        const cvExpected = pmuCals.length === 1 ? String(pmuCals[0].id) : "";
        if (cvMatch) push("cal_id_cv", "pass", `Calendar ID ${cvVal} → "${String(cvMatch.name ?? "calendar")}"`);
        else if (!cvVal) push("cal_id_cv", "fail", `The custom value is EMPTY${cvExpected ? ` — paste the calendar ID: ${cvExpected}` : ""}`);
        else if (/^https?:/i.test(cvVal)) push("cal_id_cv", "fail", `The custom value contains a LINK, not a calendar ID${cvExpected ? ` — replace it with: ${cvExpected}` : ""}`);
        else push("cal_id_cv", "fail", `Value "${cvVal.slice(0, 40)}" doesn't match any calendar on this sub-account${cvExpected ? ` — should be: ${cvExpected}` : ""}`);
      }

      // Calendar ↔ user connection: every selected team member must be a real
      // sub-account user (proves the user is wired into the calendar settings).
      if (usersOk) {
        const userIds = new Set(users.map((u) => String(u.id ?? "")));
        const connected = selected.filter((t) => userIds.has(String(t.userId ?? "")));
        const orphans = selected.filter((t) => !userIds.has(String(t.userId ?? "")));
        const names = connected.map((t) => String(users.find((u) => String(u.id) === String(t.userId))?.name ?? "?"));
        if (!selected.length) push("cal_availability", "fail", "No team member on the calendar to connect");
        else if (orphans.length) push("cal_availability", "fail", `${orphans.length} calendar team member(s) are not sub-account users — reconnect them in My Staff`);
        else push("cal_availability", "pass", `Calendar connected to user${names.length > 1 ? "s" : ""}: ${names.join(", ")}`);
      }
    }
  }

  // Sub-account user, Workflow assign-user, and the AREA custom field —
  // unlocked by the app's v2.0.0 scopes (users/workflows/customFields.readonly).
  if (locationId && locTok) {
    if (usersOk) {
      // User exists?
      push("user_add", users.length ? "pass" : "fail",
        users.length ? `${users.length} user(s): ${users.map((u) => String(u.name ?? u.email ?? "?")).join(", ")}` : "No user on the sub-account");

      // Permissions: every sub-account user must match the SOP template —
      // ONLY the EXPECTED_PERMS_ON set on, everything else off. Reported in
      // plain English (extra ON / missing) instead of raw keys.
      if (users.length) {
        const verdicts: string[] = [];
        let anyBad = false;
        let anyUnknown = false;
        for (const u of usersInfo) {
          const perms = userPerms.get(u.name);
          if (!perms) { anyUnknown = true; verdicts.push(`${u.name}: couldn't read permissions`); continue; }
          const extras = Object.keys(perms).filter((k) => perms[k] && !EXPECTED_PERMS_ON.has(k) && !PERM_IGNORE.has(k)).map(permLabel).sort();
          const missing = [...EXPECTED_PERMS_ON].filter((k) => !perms[k]).map(permLabel).sort();
          if (!extras.length && !missing.length) verdicts.push(`${u.name}: matches the template ✓`);
          else {
            anyBad = true;
            verdicts.push(`${u.name}: ${extras.length ? `should be OFF → ${extras.join(", ")}` : ""}${extras.length && missing.length ? " · " : ""}${missing.length ? `should be ON → ${missing.join(", ")}` : ""}`);
          }
        }
        push("user_permissions", anyBad ? "fail" : anyUnknown ? "manual" : "pass", verdicts.join(" | "));
      }

      // Purchased (LeadConnector) phone number must be local to the business:
      // its area code should match the business address state (or the business
      // phone's area code). lcPhone on the user maps locationId → number.
      const purchased = users
        .map((u) => String(((u.lcPhone ?? {}) as Record<string, unknown>)[locationId] ?? ""))
        .find((v) => v.trim()) ?? (opts.purchasedPhone ?? "");
      const bizPhone = customValues.find((v) => /business phone number/i.test(v.name))?.value ?? "";
      const fullAddr = address || (customValues.find((v) => /full business address/i.test(v.name))?.value ?? "");
      if (!purchased) push("user_phone", "fail", `No purchased (LeadConnector) number on the sub-account users${fullAddr ? ` · Address: ${fullAddr}` : ""}`);
      else {
        const pac = areaCode(purchased);
        const bac = areaCode(bizPhone);
        const pState = AREA_STATE[pac];
        const addrState = (fullAddr.match(/\b([A-Z]{2})\b[ ,]*\d{5}/) ?? [])[1] ?? "";
        const line = `Purchased: ${fmtPhone(purchased)}${pState ? ` (${pState})` : ""} · Business: ${bizPhone ? fmtPhone(bizPhone) : "—"} · ${fullAddr || "no address on file"}`;
        const localMatch = (!!bac && pac === bac) || (!!pState && !!addrState && pState === addrState) || (!!pState && !!bac && AREA_STATE[bac] === pState);
        if (localMatch) push("user_phone", "pass", line);
        else if (!pState && !addrState && !bac) push("user_phone", "manual", `${line} — couldn't determine the local area code`);
        else push("user_phone", "fail", `${line} — area code ${pac} doesn't look local to the business`);
      }
    }

    // Workflow "CC- Funnel Survey" published + assign-user evidence. The API
    // doesn't expose a workflow's internal steps, so we look at recent
    // contacts: the workflow's first action assigns every lead to a user —
    // assigned contacts prove the step is configured and firing.
    const wr = await ghlGet(`${BASE}/workflows/?locationId=${locationId}`, locTok);
    if (wr.status === 200) {
      const wfs = (wr.json.workflows as Array<Record<string, unknown>> | undefined) ?? [];
      const surveyWf = wfs.find((w) => /funnel\s*survey/i.test(String(w.name ?? "")));
      // Owner 11/22/2026: accounts switched to the one-box on an existing sub-account
      // never got this workflow from the snapshot, so artists got no booking texts.
      const notifyWfs = wfs.filter((w) => /one-box booking/i.test(String(w.name ?? "")));
      if (notifyWfs.some((w) => String(w.status) === "published")) push("wf_notify", "pass", `"${notifyWfs.find((w) => String(w.status) === "published")!.name}" is published`);
      else push("wf_notify", "fail", notifyWfs.length ? `"${notifyWfs[0].name}" exists but is ${notifyWfs[0].status} — publish it` : `No "CC - One-Box Booking -> Notify Artist" workflow — the artist gets NO text for funnel bookings. Build it (Contact Tag added "onebox-booked" → Internal Notification SMS to Contact owner → Remove tag onebox-booked → Publish).`);
      if (!surveyWf) push("wf_assign", "fail", `"CC- Funnel Survey" workflow not found (${wfs.length} workflows on the account)`);
      else if (String(surveyWf.status) !== "published") push("wf_assign", "fail", `Workflow "${surveyWf.name}" is ${surveyWf.status} — publish it`);
      else {
        const cr = await ghlGet(`${BASE}/contacts/?locationId=${locationId}&limit=20`, locTok);
        const cts = (cr.json.contacts as Array<Record<string, unknown>> | undefined) ?? [];
        const assignedIds = cts.map((c) => String(c.assignedTo ?? "")).filter(Boolean);
        const uname = users.find((u) => assignedIds.includes(String(u.id ?? "")))?.name;
        if (assignedIds.length) push("wf_assign", "pass", `Workflow published · ${assignedIds.length}/${cts.length} recent contacts assigned${uname ? ` to ${uname}` : ""}`);
        else push("wf_assign", "manual", cts.length ? "Workflow is published but no recent contacts are assigned — check its Assign User step" : "Workflow is published; no contacts yet to confirm the assign step");
      }
    }

    // AREA custom field: its options must cover the areas for the services
    // this client offers (services → treated-area mapping below).
    const fr = await ghlGet(`${BASE}/locations/${locationId}/customFields?model=contact`, locTok);
    if (fr.status === 200) {
      const fields = (fr.json.customFields as Array<Record<string, unknown>> | undefined) ?? [];
      const areaField = fields.find((f) => /which\s*area/i.test(String(f.name ?? "")));
      if (!areaField) push("wf_area", "fail", `"CC - Which Area(s) Would You Like Treated?" field not found`);
      else {
        const options = ((areaField.picklistOptions ?? areaField.options ?? []) as unknown[]).map(String).filter(Boolean);
        const AREA_OF: Record<string, string> = {
          "powder brows": "Eyebrows", "microblading": "Eyebrows", "microshading": "Eyebrows",
          "nano brows": "Eyebrows", "combo brows": "Eyebrows", "ombre brows": "Eyebrows",
          "lip blush": "Lips", "eyeliner": "Eyeliner",
          "scalp micropigmentation": "Scalp Micropigmentation",
          "areola micropigmentation": "Areola",
          "scar camouflage": "Scar Camouflage", "tattoo removal": "Tattoo Removal",
        };
        // Services to compare, in order of trust: onboarding form → the V3
        // custom value → the client's signup "PMU Services" on the dashboard
        // (clients_master) — so V2.3/V1 clients get compared too.
        let servicesRaw = String(form.services ?? "").trim();
        if (!servicesRaw) servicesRaw = customValues.find((v) => /permanent makeup services/i.test(v.name))?.value ?? "";
        if (!servicesRaw) servicesRaw = masterServices;
        const svcList = servicesRaw.split(",").map((s) => s.trim()).filter(Boolean);
        const expected = new Set<string>();
        const unmapped: string[] = [];
        for (const s of svcList) {
          // Any brow-style spelling ("Microshading Only", "Both", "Form - Both") maps too (lib/treated-area).
          const a = AREA_OF[s.toLowerCase()] ?? (() => { const m = areasFromServiceList(s); return m.length === 1 && m[0] !== s ? m[0] : undefined; })();
          if (a) expected.add(a);
          else unmapped.push(s);
        }
        const optNorm = options.map((o) => o.toLowerCase());
        const missing = [...expected].filter((a) => !optNorm.some((o) => o.includes(a.toLowerCase())));
        const breakdown = `Areas: ${options.join(", ") || "—"}${svcList.length ? ` · Services: ${svcList.join(", ")}` : ""}${unmapped.length ? ` · (no area mapping: ${unmapped.join(", ")})` : ""}`;
        if (!svcList.length) push("wf_area", "manual", `${breakdown} — no services on file to compare`);
        else if (missing.length) push("wf_area", "fail", `${breakdown} — MISSING area option(s): ${missing.join(", ")}`);
        else push("wf_area", "pass", breakdown);
      }
    }
  }

  // Make.com: the Fanbasis_Make.com_GHL scenario must have a ROUTE for this
  // business (each route = filter on name/business/product + an HTTP module
  // posting to that client's GHL webhook). Needs MAKE_API_TOKEN in the env
  // (+ optional MAKE_ZONE, MAKE_SCENARIO_ID); without it the steps stay manual.
  // 10/20/2026: payments route through the dashboard's payment router (the
  // one-box's webhook URL), not Make — the Make scenario is a catch-all only.
  // The route check stays in the code for the legacy funnels but is off.
  const MAKE_ROUTES_IN_USE = false;
  const makeToken = process.env.MAKE_API_TOKEN;
  if (MAKE_ROUTES_IN_USE && makeToken && locationId) {
    try {
      // The token's home zone is unknown, so try each until /organizations
      // answers 200 with data. Diagnostics are collected so a failure explains
      // itself in the panel instead of a generic "not found".
      const zones = process.env.MAKE_ZONE ? [process.env.MAKE_ZONE] : ["us1", "us2", "eu1", "eu2"];
      let zone = zones[0];
      const mk = async (path: string) => {
        const r = await fetch(`https://${zone}.make.com/api/v2${path}`, { headers: { Authorization: `Token ${makeToken}`, Accept: "application/json" } });
        return { ok: r.ok, status: r.status, json: (await r.json().catch(() => ({}))) as Record<string, unknown> };
      };
      // Route extraction from a scenario blueprint (router modules carry a
      // `routes` array; each route = filter + modules).
      const extractRoutes = (blueprint: unknown): string[] => {
        const routes: string[] = [];
        const walk = (node: unknown) => {
          if (Array.isArray(node)) { node.forEach(walk); return; }
          if (node && typeof node === "object") {
            const n = node as Record<string, unknown>;
            if (Array.isArray(n.routes)) for (const r of n.routes) routes.push(JSON.stringify(r));
            for (const v of Object.values(n)) walk(v);
          }
        };
        walk(blueprint);
        return routes;
      };
      const getRoutes = async (id: string): Promise<{ routes: string[]; status: number }> => {
        const bp = await mk(`/scenarios/${id}/blueprint`);
        const blueprint = ((bp.json.response as Record<string, unknown> | undefined)?.blueprint ?? bp.json) as unknown;
        return { routes: extractRoutes(blueprint), status: bp.status };
      };

      // Find the Fanbasis scenario(s) (zone → org → teams → scenarios) unless
      // pinned by env. Several scenarios can carry "fanbasis" in the name
      // (clones/backups) — use whichever actually has router routes.
      let routes: string[] = [];
      let usedName = "";
      let diag = "";
      const pinned = process.env.MAKE_SCENARIO_ID ?? "";
      if (pinned) {
        const g = await getRoutes(pinned);
        routes = g.routes;
        usedName = `scenario ${pinned}`;
        if (!routes.length) diag = `Pinned scenario ${pinned}: blueprint HTTP ${g.status}, 0 router routes`;
      } else {
        const zoneNotes: string[] = [];
        const seenNames: string[] = [];
        const candidates: Array<{ id: string; name: string }> = [];
        for (const z of zones) {
          zone = z;
          const orgs = await mk(`/organizations`);
          const orgList = (orgs.json.organizations as Array<Record<string, unknown>> | undefined) ?? [];
          zoneNotes.push(`${z}:${orgs.status}${orgs.ok ? `/${orgList.length} org` : ""}`);
          if (!orgs.ok || !orgList.length) continue;
          for (const o of orgList) {
            const teams = await mk(`/teams?organizationId=${o.id}`);
            for (const t of ((teams.json.teams as Array<Record<string, unknown>> | undefined) ?? [])) {
              const sc = await mk(`/scenarios?teamId=${t.id}`);
              for (const s of ((sc.json.scenarios as Array<Record<string, unknown>> | undefined) ?? [])) {
                const nm = String(s.name ?? "");
                seenNames.push(nm);
                if (/fanbasis/i.test(nm)) candidates.push({ id: String(s.id), name: nm });
              }
            }
          }
          break; // the token lives on exactly one zone — stop at the first that answered
        }
        if (!candidates.length) {
          const all401 = zoneNotes.every((n) => /:(401|403)/.test(n));
          diag = all401
            ? `Make token rejected on every zone (${zoneNotes.join(" · ")}) — the token value in Vercel is wrong or lacks organizations:read + teams:read`
            : seenNames.length
              ? `Connected (${zoneNotes.join(" · ")}) but no scenario named *fanbasis* among: ${seenNames.slice(0, 8).join(", ")}${seenNames.length > 8 ? "…" : ""}`
              : `Connected but found no scenarios (${zoneNotes.join(" · ")}) — token may lack teams/scenarios scopes`;
        } else {
          const notes: string[] = [];
          for (const c of candidates.slice(0, 5)) {
            const g = await getRoutes(c.id);
            notes.push(`"${c.name}": ${g.routes.length} routes${g.status !== 200 ? ` (blueprint HTTP ${g.status})` : ""}`);
            if (g.routes.length > routes.length) { routes = g.routes; usedName = c.name; }
          }
          if (!routes.length) diag = `Found ${candidates.length} Commas scenario(s) but none has router routes — ${notes.join(" · ")}`;
        }
      }

      if (!routes.length) {
        for (const k of ["make_http", "make_filter"]) push(k, "manual", diag || "Make scenario not found");
      } else {
        const own = norm(String(form.owner_name ?? ""));
        // Collect EVERY matching route, not just the first. A business must have
        // exactly one route: duplicates make the scenario fire twice per payment,
        // which writes the deposit to the sheet twice. `.find()` used to stop at
        // the first hit, so duplicates passed silently.
        const matches = routes.filter((r) => {
          const rn = norm(r);
          return (!!bn && rn.includes(bn)) || (!!productId && r.includes(productId)) || (!!own && rn.includes(own));
        });
        const route = matches[0];
        if (!route) {
          push("make_filter", "fail", `No route for "${business}" in "${usedName}" (${routes.length} routes checked)`);
          push("make_http", "fail", "No route → no GHL webhook for this business in Make");
        } else if (matches.length > 1) {
          push("make_filter", "fail", `${matches.length} DUPLICATE routes for "${business}" in "${usedName}" — there must be exactly 1. Duplicates fire the scenario ${matches.length}× per payment, so each deposit is written to the sheet ${matches.length} times. Delete the extras.`);
          push("make_http", "fail", `Ambiguous — ${matches.length} routes match this business, so the GHL webhook target can't be confirmed. Fix the duplicates first.`);
        } else {
          push("make_filter", "pass", `Route found in "${usedName}" (${routes.length} routes total)`);
          if (route.includes(locationId)) push("make_http", "pass", "Route's HTTP module posts to THIS sub-account's GHL webhook");
          else if (/leadconnectorhq\.com\/hooks|gohighlevel/i.test(route)) push("make_http", "manual", "Route has a GHL webhook but couldn't confirm it targets this sub-account");
          else push("make_http", "fail", "Route found but no GHL webhook URL inside it");
        }
      }
    } catch {
      for (const k of ["make_http", "make_filter"]) push(k, "manual", "Make API error — check MAKE_API_TOKEN / MAKE_ZONE");
    }
  } else {
    for (const k of ["make_http", "make_filter"]) push(k, "skip", "Not used anymore — payments route through the one-box webhook, not Make");
  }

  let pagePid: string | null = null;
  let embedApiKey: string | null = null;
  let embedCreator: string | null = null;
  let funnelUrls: FunnelUrls | null = null;
  if (!depositUrl) {
    // No account / no funnel yet (the card was checked before Approve, or
    // the one-box isn't created). Owner 10/20/2026: domain, paths,
    // PRODUCT_ID, redirect, map and pixel are all built by the one-box run,
    // so there is nothing to flag red here — they are checked once it exists.
    for (const k of ["ghl_domain", "funnel_domain", "funnel_path", "funnel_product_id", "funnel_redirect", "funnel_map", "ghl_pixel"])
      push(k, "skip", locationId ? "Checked once the one-box funnel exists (no deposit funnel URL on the sub-account yet)" : "Checked once the account is set up (no sub-account yet)");
  } else {
    // The stored "Deposit Funnel URL" custom value sometimes points at the
    // WRONG page (Brows By Kler's pointed at her survey page). Try it plus
    // derived last-step candidates and grade whichever page is live AND
    // actually carries the checkout (PRODUCT_ID) — flagging the bad custom
    // value with the correct URL as a copyable fix.
    const storedDepositUrl = depositUrl;
    const slugRoot = depositUrl.replace(/\/+$/, "").replace(/-last-step.*$/, "").replace(/-(survey|booking|thank-you)$/, "");
    const depCands = [...new Set([depositUrl, slugRoot + "-last-step", slugRoot + "-survey-last-step"])];
    let html = "";
    let httpOk = false;
    for (const cand of depCands) {
      try {
        const r = await fetch(cand, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (!r.ok) continue;
        const t = await r.text();
        if (!httpOk) { httpOk = true; html = t; depositUrl = cand; } // first live = fallback
        if (/PRODUCT_ID\s*=/.test(t)) { httpOk = true; html = t; depositUrl = cand; break; }
      } catch { /* try next candidate */ }
    }
    const depositMismatch = httpOk && depositUrl !== storedDepositUrl;

    push("ghl_domain", httpOk ? "pass" : "fail", httpOk ? `Domain live: ${depositUrl}` : `Deposit page didn't load (${storedDepositUrl})`);
    push("funnel_domain", httpOk ? "pass" : "fail", httpOk ? "Funnel is on pmu-care.com" : "Funnel domain not resolving");

    // The 4 funnel paths share a base derived from the deposit URL — but some
    // funnels name the deposit page "<slug>-survey-last-step" while the other
    // pages live at "<slug>-survey" / "<slug>-booking" / "<slug>-thank-you"
    // (e.g. Ink Beauty FX). So probe BOTH base candidates (with and without a
    // trailing "-survey") and use whichever URL actually resolves per page.
    const base = depositUrl.replace(/-last-step.*$/, "");
    const bases = [base];
    if (base.endsWith("-survey")) bases.push(base.slice(0, -"-survey".length));
    const live = async (url: string): Promise<boolean> => {
      try { const r = await fetch(url, { method: "HEAD", headers: { "User-Agent": "Mozilla/5.0" } }); return r.ok; }
      catch { return false; }
    };
    const resolvePage = async (cvUrl: string | null, suffix: string): Promise<{ url: string; ok: boolean }> => {
      // A dedicated custom value beats suffix-derivation (new-style funnels
      // have underivable slugs) — but only if that URL is actually live.
      if (cvUrl && (await live(cvUrl))) return { url: cvUrl, ok: true };
      const cands = [...new Set(bases.map((b) => b + suffix))];
      for (const u of cands) if (await live(u)) return { url: u, ok: true };
      return { url: cvUrl ?? cands[0], ok: false };
    };
    const [surveyR, bookingR, tyR] = [
      await resolvePage(cvSurveyUrl, "-survey"),
      await resolvePage(cvBookingUrl, "-booking"),
      await resolvePage(cvThankUrl, "-thank-you"),
    ];
    funnelUrls = { survey: surveyR.url, booking: bookingR.url, lastStep: depositUrl, thankYou: tyR.url };
    // New-style funnels have no survey custom value and the slug can't be
    // derived — an unresolvable survey is "unknown", not a failure, as long
    // as the booking page (which the survey feeds into) is confirmed live.
    const surveyUnknown = !surveyR.ok && !cvSurveyUrl && bookingR.ok && !!cvBookingUrl;
    const pathResults = [
      `Last-Step ${httpOk ? "✓" : "✗"}`,
      `Survey ${surveyR.ok ? "✓" : surveyUnknown ? "— (no survey URL on file)" : "✗"}`,
      `Booking ${bookingR.ok ? "✓" : "✗"}`,
      `Thank ${tyR.ok ? "✓" : "✗"}`,
    ];
    const allPaths = !pathResults.some((p) => p.includes("✗"));
    if (depositMismatch) {
      checks.push({
        key: "funnel_path", status: "fail",
        detail: `${pathResults.join(" · ")} — the "CC - Deposit Funnel URL" custom value points at the wrong page (${storedDepositUrl}); set it to:`,
        copy: [depositUrl],
      });
    } else push("funnel_path", allPaths ? "pass" : "fail", pathResults.join(" · "));

    const pidMatch = html.match(/PRODUCT_ID\s*=\s*['"]([^'"]+)['"]/);
    if (pidMatch) pagePid = pidMatch[1];
    // Also grab the embed's public key + creator so we can mint a live
    // Fanbasis checkout link for this product (shown under the row).
    embedApiKey = html.match(/API_KEY\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? null;
    embedCreator = html.match(/CREATOR_ID\s*=\s*['"]([^'"]+)['"]/)?.[1] ?? null;
    if (!pidMatch) push("funnel_product_id", "fail", "No PRODUCT_ID found on the deposit page");
    else if (productId && pidMatch[1] !== productId) push("funnel_product_id", "fail", `Page PRODUCT_ID ${pidMatch[1]} ≠ onboarding product ${productId}`);
    else push("funnel_product_id", "pass", `PRODUCT_ID ${pidMatch[1]}${productId ? " matches Commas" : ""}`);

    // REDIRECT_URL must be THIS client's own thank-you page — e.g. deposit
    // "browology-plus-last-step" ⇒ redirect should be "browology-plus-thank-you",
    // not a generic "thank-you-873467". It must contain one of the client's
    // funnel slug variants (with or without the "-survey" part) AND "thank-you".
    const slugCands = bases.map((b) => b.split("/").pop() ?? "").filter(Boolean); // e.g. ["ink-beauty-fx-llc-survey", "ink-beauty-fx-llc"]
    const redir = html.match(/REDIRECT_URL\s*=\s*['"]([^'"]+)['"]/);
    const rv = redir ? redir[1] : "";
    const hasTY = /thank-?you/i.test(rv);
    const isClients = slugCands.some((s) => norm(rv).includes(norm(s)));
    if (!redir) push("funnel_redirect", "fail", "No REDIRECT_URL set on the deposit page");
    else if (!hasTY) push("funnel_redirect", "fail", `REDIRECT_URL = ${rv} — not a thank-you page`);
    else if (slugCands.length && !isClients) push("funnel_redirect", "fail", `REDIRECT_URL = ${rv} — points to a generic thank-you, not this client's (${slugCands[slugCands.length - 1]}-thank-you)`);
    else push("funnel_redirect", "pass", `REDIRECT_URL → ${rv}`);

    // Map address: the deposit page must show THIS client's address, not just
    // any map. Compare the street part of the sub-account's "Full Business
    // Address" custom value (fallback: the onboarding form) against the HTML.
    const mapAddr = (customValues.find((v) => /full business address/i.test(v.name))?.value ?? "") || address;
    const mapStreet = mapAddr.split(",")[0].trim();
    const hasMapEmbed = /google\.com\/maps|maps\.googleapis/i.test(html);
    const streetOnPage = !!mapStreet && norm(html).includes(norm(mapStreet));
    if (streetOnPage) push("funnel_map", "pass", `Address on the page matches: ${mapAddr}${hasMapEmbed ? " · map embedded" : ""}`);
    else if (!mapAddr) push("funnel_map", "manual", hasMapEmbed ? "Map embedded, but no address on file to compare against" : "No address on file to compare");
    else push("funnel_map", "fail", `The client's address ("${mapStreet}") is NOT on the deposit page${hasMapEmbed ? " — the map may show the wrong address" : " and no map embed found"}`);

    const hasPixel = /fbq\(|connect\.facebook\.net\/.*fbevents/i.test(html);
    push("ghl_pixel", hasPixel ? "pass" : "fail", hasPixel ? "Facebook pixel present" : "No Facebook pixel on the funnel");

    // Booking page: check the "Lead" conversion code AND the Instagram widget.
    if (funnelUrls) {
      try {
        const br = await fetch(funnelUrls.booking, { headers: { "User-Agent": "Mozilla/5.0" } });
        const bhtml = br.ok ? await br.text() : "";
        // The Lead conversion code must exist EXACTLY ONCE — a second copy
        // (e.g. a bare snippet in the funnel's tracking-code settings PLUS a
        // custom-code element) fires two Lead events per visitor and doubles
        // the ad reporting. GHL embeds the page config as escaped JSON, so the
        // same snippet appears twice in the raw HTML — unescape and dedupe by
        // the code around each call to count DISTINCT snippets, not copies.
        const unesc = bhtml.replace(/\\u003C/gi, "<").replace(/\\n/g, "\n").replace(/\\\//g, "/").replace(/\\'/g, "'").replace(/\\"/g, '"');
        const sigs = new Set<string>();
        for (const m of unesc.matchAll(/fbq\s*\(\s*['"]track['"]\s*,\s*['"]Lead['"]/gi)) {
          const at = m.index ?? 0;
          sigs.add(norm(unesc.slice(Math.max(0, at - 60), at + 30)));
        }
        // The hosted lead-pixel.js element (the new standard) fires Lead once
        // via an external script — the page has NO inline fbq('Lead') text.
        const hostedLead = /lead-pixel\.js/.test(unesc);
        const leadCount = sigs.size + (hostedLead ? 1 : 0);
        if (!br.ok) push("funnel_lead_pixel", "fail", "Booking page didn't load");
        else if (leadCount === 1) push("funnel_lead_pixel", "pass", hostedLead ? "Booking page fires Lead via the hosted lead-pixel.js element ✓ (instant-fire version)" : "Booking page fires fbq('track','Lead') once");
        else if (leadCount === 0) push("funnel_lead_pixel", "fail", "Booking page is missing the Lead conversion — add the lead-pixel.js element (or an fbq('track','Lead') snippet)");
        else push("funnel_lead_pixel", "fail", `${leadCount} different Lead conversion codes on the booking page${hostedLead ? " (hosted lead-pixel.js element PLUS inline code)" : ""} — should be ONE (each lead is being counted ${leadCount} times); remove the extra from the page's tracking-code/custom-code settings`);
        // IG widget is OPTIONAL ("only if IG looks good") — detected = pass, else neutral manual.
        const hasIg = /instagram\.com\/embed|instagram-media|lightwidget|snapwidget|elfsight|behold\.so|powr\.io/i.test(bhtml);
        push("funnel_ig_widget", hasIg ? "pass" : "manual",
          hasIg ? "Instagram widget detected on the booking page" : br.ok ? "No Instagram widget on the booking page (optional — add only if IG looks good)" : "Booking page didn't load");

        // Valid Offer: the booking headline must be EXACTLY
        // "Book Your Appointment NOW to Claim <OFFER>" with an approved offer —
        // variants like "$200 OFF for NEW clients!" fail.
        const VALID_OFFERS = [
          "$200 OFF!", "$150 OFF!",
          "Free Consultation - For a Limited Time Only!",
          "Free Consultation + Free Aftercare Kit!",
          "Just $149 for Models", "Just $197 for Models", "Just $249 for Models",
        ];
        const flat = unesc.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
        // "!" is optional in both directions ("$200 OFF" == "$200 OFF!"), so
        // strip it before comparing — but then require a BOUNDARY after the
        // matched offer (end or punctuation), so "$200 OFF for NEW clients"
        // still fails as off-script.
        const offNorm = (s: string) => s.toLowerCase().replace(/[–—]/g, "-").replace(/!/g, "").replace(/\s+/g, " ").trim();
        // The headline appears several times on a page (visible H1 + SEO/meta
        // copies where the offer can be BLANK) — scan ALL occurrences and pass
        // if ANY carries an approved offer. (Eve Beauty's meta title was
        // "…to Claim ." while her real H1 had a perfectly valid offer.)
        const oms = [...flat.matchAll(/book your appointment now to claim\s*(.{0,70})/gi)];
        const matchOffer = (segRaw: string): string | null =>
          [...VALID_OFFERS].sort((a, b) => b.length - a.length).find((o) => {
            const seg = offNorm(segRaw);
            const oN = offNorm(o);
            if (!seg.startsWith(oN)) return false;
            const rest = seg.slice(oN.length).trimStart();
            return rest === "" || !/^[a-z0-9$]/.test(rest); // next word continues the offer → off-script
          }) ?? null;
        const hit = oms.map((m) => matchOffer(m[1])).find(Boolean) ?? null;
        if (!br.ok) push("funnel_offer", "fail", "Booking page didn't load");
        else if (!oms.length) push("funnel_offer", "fail", `The booking headline "Book Your Appointment NOW to Claim …" wasn't found on the page`);
        else if (hit) push("funnel_offer", "pass", `Offer: ${hit}`);
        else {
          // Show the most human-readable segment (not a JSON/meta blob).
          const raw = oms.map((m) => m[1]).sort((a, b) => (b.match(/[a-zA-Z $!]/g)?.length ?? 0) - (a.match(/[a-zA-Z $!]/g)?.length ?? 0))[0];
          const bang = raw.indexOf("!");
          const dot = raw.indexOf(".");
          const cut = bang >= 0 && bang < 55 ? bang + 1 : dot >= 0 && dot < 45 ? dot : 45;
          const shown = raw.slice(0, cut).trim();
          push("funnel_offer", "fail", `Offer in the title is "${shown}" — not one of the 7 approved offers ($200 OFF! · $150 OFF! · Free Consultation - For a Limited Time Only! · Free Consultation + Free Aftercare Kit! · Just $149/$197/$249 for Models)`);
        }

        // Before & After pictures: the booking/deposit pages must carry the
        // CLIENT'S OWN pictures (≥3 besides the IG widget). Client uploads
        // live at assets.cdn.filesafe.space/{locationId}/media/… — the
        // location prefix separates their pictures from template assets.
        if (locationId) {
          const both = (unesc + " " + html).replace(/\\u002F/gi, "/").replace(/\\\//g, "/");
          // Client pictures come in TWO hosting flavors: their own media
          // library (filesafe/{locationId}/media) AND per-account document
          // uploads (documents/download — how the B&A form's pictures render
          // on some funnels, e.g. Tonni Petty). Count both, minus the funnel
          // logo (also a document).
          const picRe = new RegExp(`assets\\.cdn\\.filesafe\\.space/${locationId}/media/[A-Za-z0-9.]+`, "g");
          const docRe = /services\.leadconnectorhq\.com\/documents\/download\/[A-Za-z0-9]+/g;
          const logoId = (customValues.find((v) => /funnel logo/i.test(v.name))?.value.match(/documents\/download\/([A-Za-z0-9]+)/) ?? [])[1];
          const pics = new Set([
            ...(both.match(picRe) ?? []),
            ...(both.match(docRe) ?? []).filter((u) => !logoId || !u.includes(logoId)),
          ]);
          if (pics.size >= 3) push("form_pictures", "pass", `${pics.size} client pictures on the booking/deposit pages${hasIg ? " + Instagram widget" : ""}`);
          else push("form_pictures", "fail", `Only ${pics.size} client picture${pics.size === 1 ? "" : "s"} on the booking/deposit pages — need at least 3 (before/after & studio pictures)`);
        }
      } catch { push("funnel_lead_pixel", "fail", "Couldn't load the booking page to check the Lead code"); }
    }
  }

  // One-box funnel (book.pmu-care.com/<slug>, owner 10/20/2026): one page
  // built from the custom values — no survey/booking/thank-you paths, no
  // redirect, pictures and offer come from the account, the pixel sits in
  // the one-box config. The legacy page checks above don't apply to it.
  if (depositUrl && /^https?:\/\/book\.pmu-care\.com\//i.test(depositUrl)) {
    const set = (key: string, status: CheckStatus, detail: string) => {
      const i = checks.findIndex((c) => c.key === key);
      if (i >= 0) checks[i] = { key, status, detail }; else push(key, status, detail);
    };
    for (const k of ["funnel_path", "funnel_redirect", "funnel_map", "funnel_lead_pixel", "funnel_offer", "form_pictures", "funnel_ig_widget"])
      set(k, "skip", "One-box funnel — built from the account's custom values, nothing to check on the page");
    try {
      const slug = depositUrl.replace(/^https?:\/\/book\.pmu-care\.com\//i, "").replace(/[/?#].*$/, "");
      const { data: ob } = await createServiceClient().from("onebox_clients").select("extras").eq("slug", slug).maybeSingle();
      const pix = String(((ob?.extras ?? {}) as Record<string, unknown>).metaPixelId ?? "").replace(/\D/g, "");
      const later = /^(none|no|n\/a|skip|later|not yet|no pixel)/i.test(String(form.meta_pixel_id ?? "").trim());
      if (pix) set("ghl_pixel", "pass", `Meta pixel ${pix} on the one-box funnel`);
      else if (later) set("ghl_pixel", "manual", "Pixel marked \"add later\" at Approve — the media buyer adds it in the Funnels tab (Start Setup) before ads start");
      else set("ghl_pixel", "fail", "No Meta pixel on the one-box funnel — add it in Start Setup (Funnels tab) or re-run step 27");
    } catch { set("ghl_pixel", "manual", "Couldn't read the one-box config — check the pixel in the Funnels tab"); }
  }

  // Fanbasis product exists? Prefer the onboarding-form id; else the one the
  // live deposit page is actually using (so a name-only check still works).
  const checkPid = productId || pagePid;
  let checkoutUrl: string | null = null;
  if (!checkPid) push("fanbasis_product", "manual", "No Commas Product ID found (form or page)");
  else {
    try { await listCheckoutTransactions(checkPid); push("fanbasis_product", "pass", `Commas product ${checkPid} exists`); }
    catch (e) { push("fanbasis_product", "fail", `Commas product ${checkPid} not reachable: ${e instanceof Error ? e.message.slice(0, 80) : ""}`); }
    // A live, shareable Fanbasis checkout link for this product (built from the
    // deposit page's own embed config; falls back to null if the page had none).
    checkoutUrl = await getProductCheckoutUrl({ publicApiKey: embedApiKey, creatorId: embedCreator, productId: pagePid ?? checkPid }).catch(() => null);
  }

  // fin_test — automated end-to-end funnel test: every critical component must
  // pass, the live checkout must mint, AND the calendar must actually have
  // open booking slots (a lead could book right now).
  {
    const CRIT: Record<string, string> = {
      ghl_domain: "domain", funnel_path: "funnel paths", funnel_product_id: "PRODUCT_ID",
      funnel_redirect: "redirect", funnel_lead_pixel: "Lead code", ghl_pixel: "pixel",
      fanbasis_product: "Commas product",
    };
    const critFail = checks.filter((c) => c.key in CRIT && c.status === "fail").map((c) => CRIT[c.key]);
    let slots = -1; // -1 = couldn't check
    if (activeCalId && locTok) {
      const now = Date.now();
      const fs = await ghlGet(`${BASE}/calendars/${activeCalId}/free-slots?startDate=${now}&endDate=${now + 14 * 86400 * 1000}`, locTok, "2021-04-15");
      if (fs.ok) {
        slots = 0;
        for (const [k, v] of Object.entries(fs.json)) {
          if (k === "traceId") continue;
          const arr = Array.isArray(v) ? v : (v as Record<string, unknown> | null)?.slots;
          if (Array.isArray(arr)) slots += arr.length;
        }
      }
    }
    // The team's proof of a funnel test is a TEST LEAD — a contact whose full
    // name contains "test" (the messages don't have to deliver).
    let testContact = "";
    if (locTok) {
      const tr = await ghlGet(`${BASE}/contacts/?locationId=${locationId}&query=test&limit=20`, locTok);
      const tc = ((tr.json.contacts as Array<Record<string, unknown>> | undefined) ?? []).find((c) =>
        /test/i.test(String(c.contactName ?? `${c.firstName ?? ""} ${c.lastName ?? ""}`)));
      if (tc) testContact = String(tc.contactName ?? `${tc.firstName ?? ""} ${tc.lastName ?? ""}`).trim();
    }
    // Owner 10/20/2026: the funnel test is the team's job, not a red problem.
    if (!depositUrl) push("fin_test", "skip", "Run a test lead once the funnel is live");
    else if (testContact) push("fin_test", "pass", `Test lead "${testContact}" found in the contacts ✓${critFail.length ? ` · heads-up, still failing: ${critFail.join(", ")}` : ""}${slots > 0 ? ` · ${slots} open booking slots` : ""}`);
    else if (critFail.length) push("fin_test", "manual", `No "test" contact found and still failing: ${critFail.join(", ")}${slots === 0 ? " · no open booking slots" : ""}`);
    else if (slots === 0) push("fin_test", "manual", "No \"test\" contact found · components ✓ but the calendar has NO open booking slots in the next 14 days");
    else push("fin_test", "manual", `No contact with "test" in the name — run a test lead through the funnel${checkoutUrl && slots > 0 ? ` (components ✓ · checkout ✓ · ${slots} open slots)` : ""}`);
  }

  // Every remaining checklist step (external tools we can't reach) → manual, so
  // the report is the COMPLETE list from the sheet, not just the auto-checks.
  // V1 / V2.3 clients skip the V3-only section (CloseBot); Make.com applies to all.
  // GHL has NO API for the phone system (A2P, forwarding, SMS compliance), so
  // those rows say exactly where to look — and ask Claude to browser-verify a
  // client and the ✓ is stored here permanently (onboarding_check_overrides).
  const MANUAL_NOTES: Record<string, string> = {
    phone_a2p: "No GHL API for A2P — check Settings → Phone System for the green \"A2P 10DLC compliant\" banner, or ask Claude to browser-verify (the ✓ sticks)",
    phone_sms_adv: "No GHL API — Settings → Phone → Advanced/Messaging Compliance: both boxes UNCHECKED, or ask Claude to browser-verify (the ✓ sticks)",
    phone_forward: "No GHL API for call forwarding — open the purchased number's settings and confirm \"Forward Calls To\" is the client's number",
    phone_callerid: "Only if the client asked — no API to confirm",
  };
  for (const s of ONBOARDING_STEPS) {
    if (knownNotV3 && s.v3Only) continue;
    if (!checks.some((c) => c.key === s.key)) push(s.key, "manual", MANUAL_NOTES[s.key] ?? "Check manually — no automated verification");
  }

  // Manual steps verified BY HAND (browser-only things like A2P / SMS
  // compliance) — stored per sub-account in onboarding_check_overrides and
  // applied as ✓ with a "verified by hand" note. Only upgrades manual rows;
  // a real auto-fail is never masked.
  if (locationId) {
    const { data: ov } = await svc.from("onboarding_check_overrides").select("check_key,note,verified_by,verified_at").eq("location_id", locationId);
    for (const o of (ov ?? []) as Array<{ check_key: string; note: string | null; verified_by: string | null; verified_at: string }>) {
      const c = checks.find((x) => x.key === o.check_key);
      if (c && c.status === "manual") {
        c.status = "pass";
        c.detail = `Verified by hand${o.verified_by ? ` by ${o.verified_by.split("@")[0]}` : ""} (${new Date(o.verified_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })})${o.note ? ` — ${o.note}` : ""}`;
      }
    }
  }

  return { checks, locationId, depositUrl, funnelUrls, productId: checkPid ?? null, checkoutUrl, usersInfo, version: versionRaw };
}

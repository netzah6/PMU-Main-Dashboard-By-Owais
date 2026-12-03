import { areasFromServiceList } from "@/lib/treated-area";
import { offerOnly } from "@/lib/offer-text";
import { getAppLocationToken, getAppAgencyToken } from "@/lib/ghl-app";
import { AREA_STATE, STATE_TZ } from "@/lib/onboarding-verify";
import { checkAddress, clean, sameCity, splitTypedAddress } from "@/lib/address-format";

// Claim automation: turn a pre-provisioned "Clean New Account N" pool
// sub-account into a new client's account — rename it and fill its custom
// values from the onboarding form. The marketplace app is already installed
// on pool accounts, so data access continues automatically after the claim.

const GHL = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";

// ── Safety guards ───────────────────────────────────────────────────────────
// Writes are allowed ONLY on pool accounts. Two independent checks:
//  1. A hard blocklist — the main agency sub-account may NEVER be written to.
//  2. The target's CURRENT name must match the pool naming pattern (claiming)
//     or be the claim's own recorded location (un-claiming).
const PROTECTED_LOCATIONS = new Set([
  "SfpNMJ5YU9lBkxss47lK", // PMU Bookings On Demand — view-only, always
  "asaIf2fxizaCNJ71iywk", // Demo sub-account that owns the test number +1 (760) 733-3106 — never changed (owner 10/21/2026)
]);
export const POOL_NAME_RE = /^clean new account \d+$/i;

function assertNotProtected(locationId: string): void {
  if (PROTECTED_LOCATIONS.has(locationId)) {
    throw new Error(`Refusing to modify protected location ${locationId} (PMU Bookings On Demand)`);
  }
}

// ── Agency-token helpers ────────────────────────────────────────────────────
/* Agency-level auth: the GHL_AGENCY_TOKEN env when set, else the marketplace
   app's agency token (the env is missing on production — Retry of Sally's
   step 2 failed with "GHL_AGENCY_TOKEN not set", 10/16/2026). */
async function agencyHeaders(): Promise<Record<string, string>> {
  const token = process.env.GHL_AGENCY_TOKEN || (await getAppAgencyToken())?.token;
  if (!token) throw new Error("no agency token: GHL_AGENCY_TOKEN not set and the marketplace app is not connected");
  return { Authorization: `Bearer ${token}`, Version: VERSION, Accept: "application/json" };
}

export type PoolAccount = { id: string; name: string };

export async function discoverPool(): Promise<PoolAccount[]> {
  const r = await fetch(`${GHL}/locations/search?limit=500`, { headers: await agencyHeaders() });
  const text = await r.text();
  if (!r.ok) throw new Error(`locations/search HTTP ${r.status}: ${text.slice(0, 150)}`);
  const j = JSON.parse(text) as { locations?: Array<{ id?: string; _id?: string; name?: string }> };
  return (j.locations ?? [])
    .filter((l) => POOL_NAME_RE.test(String(l.name ?? "").trim()))
    .map((l) => ({ id: String(l.id ?? l._id ?? ""), name: String(l.name ?? "").trim() }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function getLocationName(locationId: string): Promise<string> {
  const r = await fetch(`${GHL}/locations/${locationId}`, { headers: await agencyHeaders() });
  const text = await r.text();
  if (!r.ok) throw new Error(`locations/${locationId} HTTP ${r.status}: ${text.slice(0, 150)}`);
  const j = JSON.parse(text) as { location?: { name?: string } };
  return String(j.location?.name ?? "").trim();
}

async function renameLocation(locationId: string, updates: Record<string, string>): Promise<void> {
  assertNotProtected(locationId);
  const r = await fetch(`${GHL}/locations/${locationId}`, {
    method: "PUT",
    headers: { ...(await agencyHeaders()), "Content-Type": "application/json" },
    body: JSON.stringify(updates),
  });
  if (!r.ok) throw new Error(`rename HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ── Custom values (via the marketplace-app location token) ─────────────────
type CustomValue = { id: string; name: string; value?: string };

async function listCustomValues(locationId: string, token: string): Promise<CustomValue[]> {
  const r = await fetch(`${GHL}/locations/${locationId}/customValues`, {
    headers: { Authorization: `Bearer ${token}`, Version: VERSION, Accept: "application/json" },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`customValues HTTP ${r.status}: ${text.slice(0, 150)}`);
  const j = JSON.parse(text) as { customValues?: CustomValue[] };
  return j.customValues ?? [];
}

// Set a custom value by exact name. NEVER creates custom values — the team
// manages them manually in GHL; a missing one is reported, not invented.
export async function setExistingCustomValue(locationId: string, name: string, value: string): Promise<void> {
  assertNotProtected(locationId);
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no app token: ${tok.error}`);
  const cvs = await listCustomValues(locationId, tok.token);
  const cv = cvs.find((c) => c.name === name);
  if (!cv) throw new Error(`custom value "${name}" is missing — create it manually in GHL`);
  await setCustomValue(locationId, tok.token, cv, value);
}

export const PAYMENT_PLANS_CV = "CC - Payment Plans (V3)🔵";
async function createCustomValue(locationId: string, token: string, name: string, value: string): Promise<CustomValue> {
  assertNotProtected(locationId);
  const r = await fetch(`${GHL}/locations/${locationId}/customValues`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Version: VERSION, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ name, value }),
  });
  if (!r.ok) throw new Error(`create customValue "${name}" HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
  return ((await r.json()) as { customValue: CustomValue }).customValue;
}

async function setCustomValue(locationId: string, token: string, cv: CustomValue, value: string): Promise<void> {
  assertNotProtected(locationId);
  const r = await fetch(`${GHL}/locations/${locationId}/customValues/${cv.id}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, Version: VERSION, "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ name: cv.name, value }),
  });
  if (!r.ok) throw new Error(`customValue "${cv.name}" HTTP ${r.status}: ${(await r.text()).slice(0, 150)}`);
}

// ── Funnel URL convention ───────────────────────────────────────────────────
// Shared root domain (Apple Pay verified) + per-client paths derived from the
// business name: {slug}-survey / -booking / -last-step / -thank-you.
export const FUNNEL_DOMAIN = "https://pmu-care.com";
export function slugify(s: string): string {
  return s.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}
export function funnelPaths(businessName: string): { survey: string; booking: string; deposit: string; thankyou: string } {
  const slug = slugify(businessName);
  return {
    survey: `${slug}-survey`,
    booking: `${slug}-booking`,
    deposit: `${slug}-last-step`,
    thankyou: `${slug}-thank-you`,
  };
}

// Map onboarding-form fields → custom-value name matchers (normalized:
// lowercase, alphanumeric only). First matching custom value wins.
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
// URLs/links are never a value target for form amounts — the first test wrote
// the deposit amount into "CC - Deposit Funnel URL" without this exclusion.
const isUrlCv = (n: string) => n.includes("url") || n.includes("link");
// Matchers verified against the live snapshot's custom-value names
// (e.g. "CC - Deposit Amount 🔵", "CC - Original Price for Brows - (V3)🔵",
//  "CC - Full Business Address", "CC - Owner's Name (V3)🔵", "Business Name").
const CV_MAP: Array<{ formKey: string; match: (n: string) => boolean; label: string }> = [
  { formKey: "business_name", match: (n) => n === "businessname", label: "Business name" },
  { formKey: "owner_name", match: (n) => n.includes("ownersname") || n.includes("ownername"), label: "Owner name" },
  { formKey: "phone", match: (n) => n.includes("businessphone"), label: "Business phone" },
  { formKey: "offer", match: (n) => !isUrlCv(n) && (n === "ccoffer" || n.endsWith("offer")), label: "Offer" },
  { formKey: "deposit_amount", match: (n) => !isUrlCv(n) && n.includes("depositamount"), label: "Deposit amount" },
  /* Brows only (2026-10-08): "originalprice" alone now also matches the
     Lips / Eyeliner / Had-PMU values, and the first match wins. The form's
     brows prices also seed the Had-PMU pair (same price until the client
     gives a separate one). */
  { formKey: "original_price", match: (n) => !isUrlCv(n) && n.includes("originalprice") && (n.includes("newbrows") || n.includes("forbrows")), label: "Original price (new brows)" },
  { formKey: "discounted_price", match: (n) => !isUrlCv(n) && n.includes("discountedprice") && (n.includes("newbrows") || n.includes("forbrows")), label: "Discounted price (new brows)" },
  { formKey: "original_price", match: (n) => n.includes("originalpricebrowshadpmu"), label: "Original price (brows, had PMU)" },
  { formKey: "discounted_price", match: (n) => n.includes("discountedpricebrowshadpmu"), label: "Discounted price (brows, had PMU)" },
  { formKey: "product_id", match: (n) => !isUrlCv(n) && n.includes("product") && n.includes("id"), label: "Commas product ID" },
  { formKey: "address", match: (n) => !isUrlCv(n) && n.includes("address"), label: "Business address" },
  { formKey: "services", match: (n) => n.includes("permanentmakeupservices") || n.includes("pmuservices"), label: "PMU services" },
  { formKey: "ig_link", match: (n) => n.includes("igbusinesspagelink") || n.includes("igpagelink"), label: "IG page link" },
  { formKey: "fb_link", match: (n) => n.includes("fbbusinesspagelink") || n.includes("fbpagelink"), label: "FB page link" },
  { formKey: "gmb_link", match: (n) => n.includes("googlemybusiness"), label: "Google My Business link" },
  { formKey: "years_in_business", match: (n) => n.includes("yearsinbusiness"), label: "Years in business" },
  { formKey: "business_hours", match: (n) => n.includes("businesshours"), label: "Business hours" },
  { formKey: "first_touchup", match: (n) => n.includes("firsttouchup"), label: "First touch-up timing" },
  { formKey: "other_locations", match: (n) => n.includes("otherlocations"), label: "Other locations" },
  /* Yes / No from the onboarding form (owner 12/02/2026) → "CC - Payment Plans (V3)🔵". The AI box reads it. */
  { formKey: "payment_plans", match: (n) => n.includes("paymentplans"), label: "Payment plans" },
  { formKey: "logo_url", match: (n) => n.includes("funnellogo"), label: "Funnel logo" },
  { formKey: "studio_pic_1", match: (n) => n.includes("pictureofstudio1"), label: "Studio picture 1" },
  { formKey: "studio_pic_2", match: (n) => n.includes("pictureofstudio2"), label: "Studio picture 2" },
  { formKey: "studio_pic_3", match: (n) => n.includes("pictureofstudio3"), label: "Studio picture 3" },
  { formKey: "eyebrows_ba_1", match: (n) => n.includes("eyebrowsbeforeafter1"), label: "Eyebrows B&A 1" },
  { formKey: "eyebrows_ba_2", match: (n) => n.includes("eyebrowsbeforeafter2"), label: "Eyebrows B&A 2" },
  { formKey: "eyebrows_ba_3", match: (n) => n.includes("eyebrowsbeforeafter3"), label: "Eyebrows B&A 3" },
  { formKey: "lipblush_ba_1", match: (n) => n.includes("lipblushbeforeafter1"), label: "Lip blush B&A 1" },
  { formKey: "lipblush_ba_2", match: (n) => n.includes("lipblushbeforeafter2"), label: "Lip blush B&A 2" },
  { formKey: "lipblush_ba_3", match: (n) => n.includes("lipblushbeforeafter3"), label: "Lip blush B&A 3" },
  { formKey: "eyeliner_ba_1", match: (n) => n.includes("eyelinerbeforeafter1"), label: "Eyeliner B&A 1" },
  { formKey: "eyeliner_ba_2", match: (n) => n.includes("eyelinerbeforeafter2"), label: "Eyeliner B&A 2" },
  { formKey: "eyeliner_ba_3", match: (n) => n.includes("eyelinerbeforeafter3"), label: "Eyeliner B&A 3" },
];

// Read-only listing for diagnostics / exact name mapping.
export async function listLocationCustomValues(locationId: string): Promise<Array<{ name: string; value?: string }>> {
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no app token: ${tok.error}`);
  const cvs = await listCustomValues(locationId, tok.token);
  return cvs.map((c) => ({ name: c.name, value: c.value }));
}

// Targeted repair: set one custom value by exact name on a claimed location.
export async function repairCustomValue(locationId: string, name: string, value: string): Promise<void> {
  assertNotProtected(locationId);
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no app token: ${tok.error}`);
  const cvs = await listCustomValues(locationId, tok.token);
  const cv = cvs.find((c) => c.name === name);
  if (!cv) throw new Error(`custom value "${name}" not found`);
  await setCustomValue(locationId, tok.token, cv, value);
}

// ── Employee user ───────────────────────────────────────────────────────────
// The client's own login for their sub-account. Permissions are copied live
// from the team's template user so GHL-side changes propagate automatically.
const TEMPLATE_USER_EMAIL = "mzrhynzh@gmail.com"; // "Demo Lastdemo"

// Password convention lives in setup-runbook (the Mac Mini's plan needs it).
import { employeePassword } from "@/lib/setup-runbook";
export { employeePassword };

export async function createEmployeeUser(locationId: string, ownerName: string, email: string): Promise<ClaimAction> {
  assertNotProtected(locationId);
  try {
    const agency = await getAppAgencyToken();
    if (!agency?.companyId) throw new Error("marketplace app not connected (no companyId)");

    // Template user → permissions to copy.
    const sr = await fetch(`${GHL}/users/search?companyId=${encodeURIComponent(agency.companyId)}&query=${encodeURIComponent(TEMPLATE_USER_EMAIL)}`, {
      headers: await agencyHeaders(),
    });
    const stext = await sr.text();
    if (!sr.ok) throw new Error(`users/search HTTP ${sr.status}: ${stext.slice(0, 150)}`);
    const sj = JSON.parse(stext) as { users?: Array<{ email?: string; permissions?: Record<string, boolean>; roles?: { role?: string } }> };
    const template = (sj.users ?? []).find((u) => (u.email ?? "").toLowerCase() === TEMPLATE_USER_EMAIL);
    if (!template?.permissions) throw new Error(`template user ${TEMPLATE_USER_EMAIL} not found (or has no permissions)`);

    const parts = ownerName.trim().split(/\s+/);
    const firstName = parts[0] ?? ownerName.trim();
    const lastName = parts.slice(1).join(" ") || "-";
    const password = employeePassword(ownerName);

    const r = await fetch(`${GHL}/users/`, {
      method: "POST",
      headers: { ...(await agencyHeaders()), "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId: agency.companyId,
        firstName,
        lastName,
        email: email.trim(),
        password,
        type: "account",
        role: template.roles?.role === "admin" ? "admin" : "user",
        locationIds: [locationId],
        permissions: template.permissions,
      }),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`users create HTTP ${r.status}: ${text.slice(0, 200)}`);
    const j = JSON.parse(text) as { id?: string; _id?: string };
    const userId = String(j.id ?? j._id ?? "");
    return {
      action: `Employee user ${email.trim()} · password ${password} (permissions copied from ${TEMPLATE_USER_EMAIL})`,
      ok: true,
      userId: userId || undefined,
    };
  } catch (e) {
    return { action: "Employee user", ok: false, detail: e instanceof Error ? e.message : "failed" };
  }
}

// ── Password by the team rule, on a user that already exists ───────────────
// The New Client Setup run has the Mac Mini create the user (the owner
// approves that step first), then sets the real password here by API. The
// password is stored on the Onboarding card only — never in a chat or a
// screenshot.
export async function findLocationUserByEmail(locationId: string, email: string): Promise<{ id: string; name: string } | null> {
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no app token: ${tok.error}`);
  const r = await fetch(`${GHL}/users/?locationId=${locationId}`, {
    headers: { Authorization: `Bearer ${tok.token}`, Version: VERSION, Accept: "application/json" },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`users HTTP ${r.status}: ${text.slice(0, 150)}`);
  const j = JSON.parse(text) as { users?: Array<{ id?: string; _id?: string; email?: string; name?: string; firstName?: string; lastName?: string }> };
  const want = email.trim().toLowerCase();
  const u = (j.users ?? []).find((x) => String(x.email ?? "").trim().toLowerCase() === want);
  if (!u) return null;
  return { id: String(u.id ?? u._id ?? ""), name: String(u.name ?? `${u.firstName ?? ""} ${u.lastName ?? ""}`).trim() };
}

export async function setUserPassword(userId: string, password: string): Promise<void> {
  const r = await fetch(`${GHL}/users/${userId}`, {
    method: "PUT",
    headers: { ...(await agencyHeaders()), "Content-Type": "application/json" },
    // GHL 422s "companyId can't be undefined" without it (Sally, 10/16/2026).
    body: JSON.stringify({ password, companyId: (await getAppAgencyToken())?.companyId }),
  });
  if (!r.ok) throw new Error(`users/${userId} HTTP ${r.status}: ${(await r.text()).slice(0, 200)}`);
}

// ── Treated-areas custom field ──────────────────────────────────────────────
// The funnel survey asks "Which Area(s) Would You Like Treated?" — its answer
// options are derived from the services chosen on the onboarding form:
// every brow style collapses to "Eyebrows" (lib/treated-area — any spelling:
// "Microshading Only", "Ombre Brows", "Nano"…), Lip Blush → "Lips",
// everything else keeps its own name. The old list knew four exact words, so
// "Microshading Only" (Beauty in the Brows, 11/16/2026) became her area.
export function areasFromServices(services: string): string[] {
  const out = areasFromServiceList(services);
  // Eyebrows first, Lips second, the rest in selection order.
  return out.sort((a, b) => (a === "Eyebrows" ? -1 : b === "Eyebrows" ? 1 : a === "Lips" ? -1 : b === "Lips" ? 1 : 0));
}

async function updateAreaFieldOptions(locationId: string, token: string, areas: string[]): Promise<ClaimAction> {
  try {
    const r = await fetch(`${GHL}/locations/${locationId}/customFields`, {
      headers: { Authorization: `Bearer ${token}`, Version: VERSION, Accept: "application/json" },
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`customFields HTTP ${r.status}: ${text.slice(0, 150)}`);
    const j = JSON.parse(text) as { customFields?: Array<Record<string, unknown>> };
    const field = (j.customFields ?? []).find((f) => /which\s*area/i.test(String(f.name ?? "")));
    if (!field) return { action: "Treated areas", ok: false, detail: `custom field "CC - Which Area(s) Would You Like Treated?" not found in the sub-account` };

    // GET returns the choices as `picklistOptions`, but the update only
    // accepts `options` (422 "property picklistOptions should not exist",
    // Sally Nails And Spa 10/16/2026). Object-shaped options keep their shape.
    const body: Record<string, unknown> = { name: field.name };
    const first = Array.isArray(field.options) ? (field.options as unknown[])[0] : undefined;
    body.options = typeof first === "object" && first !== null
      ? areas.map((a) => ({ ...(first as object), name: a, label: a, value: a }))
      : areas;

    const ur = await fetch(`${GHL}/locations/${locationId}/customFields/${field.id}`, {
      method: "PUT",
      headers: { Authorization: `Bearer ${token}`, Version: VERSION, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (!ur.ok) throw new Error(`update HTTP ${ur.status}: ${(await ur.text()).slice(0, 200)}`);
    // Read it back: a 200 that silently ignored the options is not a success.
    const vr = await fetch(`${GHL}/locations/${locationId}/customFields/${field.id}`, {
      headers: { Authorization: `Bearer ${token}`, Version: VERSION, Accept: "application/json" },
    });
    if (vr.ok) {
      const vj = (await vr.json()) as { customField?: Record<string, unknown> };
      const f = vj.customField ?? {};
      const got = ((f.picklistOptions ?? f.options ?? []) as unknown[])
        .map((o) => (typeof o === "object" && o !== null ? String((o as Record<string, unknown>).name ?? (o as Record<string, unknown>).label ?? "") : String(o)));
      const miss = areas.filter((a) => !got.includes(a));
      if (miss.length) return { action: "Treated areas", ok: false, detail: `GHL accepted the update but the field still shows: ${got.join(", ") || "(none)"}` };
    }
    return { action: `Treated areas → ${areas.join(", ")} (field "${field.name}")`, ok: true };
  } catch (e) {
    return { action: "Treated areas", ok: false, detail: e instanceof Error ? e.message : "failed" };
  }
}

// ── The claim ───────────────────────────────────────────────────────────────
export type ClaimAction = { action: string; ok: boolean; detail?: string; cvId?: string; cvName?: string; prevValue?: string; userId?: string };
export type ClaimResult = {
  location_id: string;
  original_name: string;
  business_name: string;
  actions: ClaimAction[];
};

export async function claimPoolAccount(
  poolLocationId: string,
  form: Record<string, string>,
  /* skipUser: the New Client Setup run creates the employee user later,
     only after the owner approves that step (GHL emails the client).
     skipValues: the setup run fills the values as its own step. */
  opts: { skipUser?: boolean; skipValues?: boolean } = {},
): Promise<ClaimResult> {
  assertNotProtected(poolLocationId);
  const businessName = String(form.business_name ?? "").trim();
  if (!businessName) throw new Error("business_name is required");

  // Guard 2: the target must CURRENTLY be an unclaimed pool account.
  const currentName = await getLocationName(poolLocationId);
  if (!POOL_NAME_RE.test(currentName)) {
    throw new Error(`Location ${poolLocationId} is "${currentName}" — not an unclaimed pool account, refusing to touch it`);
  }

  // Guard 3: the account must have its snapshot. The claim fills EXISTING
  // custom values and never creates them, so a wiped account with none
  // would be renamed and then fail every single value (Clean New Account
  // 78 → Sally Nails And Spa, 10/15/2026). Refuse BEFORE the rename, with
  // one clear message. A token failure is reported by the fill step below,
  // as before — this guard only speaks when it can actually see the values.
  {
    const probe = await getAppLocationToken(poolLocationId);
    if (probe.token) {
      const have = await listCustomValues(poolLocationId, probe.token);
      if (have.length === 0) {
        throw new Error(`${currentName} has no snapshot loaded (0 custom values) — load it first (Onboarding → clean-account pool → "Load snapshot"), then try again`);
      }
    }
  }

  const actions: ClaimAction[] = [];

  // 1. Rename the sub-account (+ contact details when provided).
  const updates: Record<string, string> = { name: businessName };
  if (String(form.email ?? "").trim()) updates.email = form.email.trim();
  if (String(form.phone ?? "").trim()) updates.phone = form.phone.trim();
  // Business Profile address + time zone from the studio address: a recycled
  // account keeps the OLD client's (Sally got Mesquite, TX), and every SMS and
  // booking time renders in that zone.
  const profile = await profileFromAddress(String(form.address ?? ""), String(form.phone ?? ""));
  Object.assign(updates, profile.fields);
  await renameLocation(poolLocationId, updates);
  actions.push({ action: `Renamed "${currentName}" → "${businessName}"`, ok: true });
  actions.push({ action: `Business profile → ${profile.summary}`, ok: profile.ok, detail: profile.ok ? undefined : profile.summary });

  // 2–4. Custom values, treated areas, calendar ID — unless the caller fills
  //      them later (the setup run does it inside its one-box funnel step).
  if (!opts.skipValues) {
    actions.push(...(await fillAccountValues(poolLocationId, form)));
    actions.push(...(await fillCalendarId(poolLocationId)));
  }

  // 5. Employee user (the client's login) when the form has an email.
  if (!opts.skipUser && String(form.email ?? "").trim() && String(form.owner_name ?? "").trim()) {
    actions.push(await createEmployeeUser(poolLocationId, form.owner_name, form.email));
  }

  return { location_id: poolLocationId, original_name: currentName, business_name: businessName, actions };
}

/* Fill the "CC -" custom values (existing ones only, never created) and the
   treated-areas options from the client's record: the Onboarding card's form,
   pre-filled from the Clients tab. Safe to run again. */
/* depositUrl: the setup run passes the one-box URL (or null to leave it to
   the funnel steps). Left undefined, the old 4-page "-last-step" path is
   used (Claim button). The run used to write that old path over Sally's
   one-box URL on a step-3 retry, 10/17/2026. */
export async function fillAccountValues(poolLocationId: string, form: Record<string, string>, opts: { depositUrl?: string | null } = {}): Promise<ClaimAction[]> {
  assertNotProtected(poolLocationId);
  const businessName = String(form.business_name ?? "").trim();
  const actions: ClaimAction[] = [];
  const tok = await getAppLocationToken(poolLocationId);
  if (!tok.token) {
    actions.push({ action: "Custom values", ok: false, detail: `no app token: ${tok.error}` });
  } else {
    let cvs: CustomValue[] = [];
    try {
      cvs = await listCustomValues(poolLocationId, tok.token);
    } catch (e) {
      actions.push({ action: "Custom values", ok: false, detail: e instanceof Error ? e.message : "list failed" });
    }
    // Computed values from the funnel URL convention (not on the form).
    const paths = funnelPaths(businessName);
    const computed: Record<string, string> = { deposit_funnel_url: opts.depositUrl === undefined ? `${FUNNEL_DOMAIN}/${paths.deposit}` : (opts.depositUrl ?? "") };
    // The offer only — no "(Best for services over $500)" sign-up note (lib/offer-text, owner 12/02/2026).
    if (String(form.offer ?? "").trim()) computed.offer = offerOnly(String(form.offer));
    const FULL_MAP = [
      ...CV_MAP,
      { formKey: "deposit_funnel_url", match: (n: string) => n.includes("depositfunnelurl"), label: "Deposit funnel URL" },
    ];
    for (const m of FULL_MAP) {
      const value = (computed[m.formKey] ?? String(form[m.formKey] ?? "")).trim();
      if (!value) continue;
      let cv = cvs.find((c) => m.match(norm(c.name)));
      /* The template has no payment-plans value yet → create it (owner 12/02/2026). */
      if (!cv && m.formKey === "payment_plans") {
        try { cv = await createCustomValue(poolLocationId, tok.token, PAYMENT_PLANS_CV, value); } catch { /* reported below */ }
      }
      if (!cv) {
        actions.push({ action: `${m.label}`, ok: false, detail: "custom value missing — create it manually in GHL, then re-run" });
        continue;
      }
      try {
        await setCustomValue(poolLocationId, tok.token, cv, value);
        actions.push({
          action: `${m.label} → "${value}" (custom value "${cv.name}")`, ok: true,
          cvId: cv.id, cvName: cv.name, prevValue: cv.value ?? "",
        });
      } catch (e) {
        actions.push({ action: m.label, ok: false, detail: e instanceof Error ? e.message : "failed" });
      }
    }
  }

  // Treated-areas survey options, derived from the chosen services.
  if (tok.token && String(form.services ?? "").trim()) {
    const areas = areasFromServices(form.services);
    if (areas.length) actions.push(await updateAreaFieldOptions(poolLocationId, tok.token, areas));
  }

  return actions;
}

/* The artist's schedule on the Transformation calendar carries its OWN time
   zone, separate from the sub-account's. When they differ, GHL shifts every
   slot (10/17/2026 sweep: 21 schedules set to Israel / wrong US zones →
   5 AM or overnight slots). Owner rule: the studio's address decides, and
   step 2 already sets the sub-account's zone from it — so the schedule
   follows the sub-account. Only the time zone changes; hours stay as typed.
   PUT /calendars/schedules/{id} {timezone} keeps rules and calendarIds
   (verified on 21 live accounts). The search needs calendarId AND userId,
   or it misses the calendar's "Custom schedule". */
export async function syncScheduleTimezones(locationId: string): Promise<ClaimAction[]> {
  assertNotProtected(locationId);
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) return [{ action: "Schedule time zone", ok: false, detail: `no app token: ${tok.error}` }];
  const H = { Authorization: `Bearer ${tok.token}`, Accept: "application/json", "Content-Type": "application/json" };
  const get = (p: string, v = "2021-04-15") => fetch(`${GHL}${p}`, { headers: { ...H, Version: v } }).then((r) => r.json()).catch(() => ({}));
  const locTz = String(((await get(`/locations/${locationId}`, VERSION)) as { location?: { timezone?: string } }).location?.timezone ?? "");
  if (!locTz) return [{ action: "Schedule time zone", ok: false, detail: "the sub-account has no time zone — set it in Business Profile first" }];
  const cj = (await get(`/calendars/?locationId=${locationId}`)) as { calendars?: Array<{ id?: string; name?: string; teamMembers?: Array<{ userId?: string }> }> };
  const cal = (cj.calendars ?? []).find((c) => /transformation/i.test(String(c.name ?? "")));
  if (!cal?.id) return [{ action: "Schedule time zone", ok: false, detail: "no Transformation calendar found" }];
  const offset = (tz: string, d: Date) => { try { return new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" }).format(d).split(" ").pop(); } catch { return `?${tz}`; } };
  const sameZone = (a: string, b: string) => [new Date("2026-01-15"), new Date("2026-07-15")].every((d) => offset(a, d) === offset(b, d));
  const actions: ClaimAction[] = [];
  for (const m of cal.teamMembers ?? []) {
    if (!m.userId) continue;
    const sj = (await get(`/calendars/schedules/search?locationId=${locationId}&calendarId=${cal.id}&userId=${m.userId}`)) as { schedules?: Array<{ id: string; name?: string; timezone?: string; calendarIds?: string[] }> };
    for (const s of sj.schedules ?? []) {
      if (!(s.calendarIds ?? []).includes(cal.id)) continue;
      const from = String(s.timezone ?? "");
      if (from && sameZone(from, locTz)) { actions.push({ action: `Schedule "${s.name ?? s.id}" already in ${from}`, ok: true }); continue; }
      const r = await fetch(`${GHL}/calendars/schedules/${s.id}`, { method: "PUT", headers: { ...H, Version: "2021-04-15" }, body: JSON.stringify({ timezone: locTz }) });
      const back = (await get(`/calendars/schedules/${s.id}`)) as { schedule?: { timezone?: string } };
      const ok = r.ok && back.schedule?.timezone === locTz;
      actions.push({ action: `Schedule "${s.name ?? s.id}" time zone ${from || "(none)"} → ${locTz}`, ok, detail: ok ? undefined : `HTTP ${r.status}` });
    }
  }
  if (!actions.length) actions.push({ action: "Schedule time zone", ok: false, detail: "no schedule is linked to the Transformation calendar — set the artist's hours (calendar step) first" });
  return actions;
}

/* Save the Transformation calendar's ID into its existing custom value. */
export async function fillCalendarId(poolLocationId: string): Promise<ClaimAction[]> {
  assertNotProtected(poolLocationId);
  const actions: ClaimAction[] = [];
  const tok = await getAppLocationToken(poolLocationId);
  if (!tok.token) return [{ action: "Calendar ID", ok: false, detail: `no app token: ${tok.error}` }];
  {
    try {
      const cr = await fetch(`${GHL}/calendars/?locationId=${poolLocationId}`, {
        headers: { Authorization: `Bearer ${tok.token}`, Version: VERSION, Accept: "application/json" },
      });
      if (cr.ok) {
        const cj = (await cr.json()) as { calendars?: Array<{ id?: string; name?: string }> };
        const cal = (cj.calendars ?? []).find((c) => /transformation/i.test(String(c.name ?? ""))) ?? (cj.calendars ?? [])[0];
        const cvs2 = await listCustomValues(poolLocationId, tok.token);
        const cv = cvs2.find((c) => norm(c.name).includes("transformationcalendarid"));
        if (cal?.id && cv) {
          await setCustomValue(poolLocationId, tok.token, cv, String(cal.id));
          actions.push({ action: `Calendar ID → "${cal.id}" (calendar "${cal.name}", custom value "${cv.name}")`, ok: true, cvId: cv.id, cvName: cv.name, prevValue: cv.value ?? "" });
        } else if (!cal?.id) {
          actions.push({ action: "Calendar ID", ok: false, detail: "no calendar found in the sub-account" });
        } else {
          actions.push({ action: "Calendar ID", ok: false, detail: "custom value missing — create it manually in GHL, then re-run" });
        }
      }
    } catch (e) {
      actions.push({ action: "Calendar ID", ok: false, detail: e instanceof Error ? e.message : "failed" });
    }
  }

  return actions;
}

/* Studio address → GHL Business Profile fields + IANA time zone. The US
   Census geocoder (free, no key) splits street / city / state / zip; if it
   finds nothing, the zip + 2-letter state at the end are parsed and the rest
   is kept as the street. The time zone comes from the state, else from the
   business phone's area code. */
export async function profileFromAddress(address: string, phone = ""): Promise<{ ok: boolean; fields: Record<string, string>; summary: string }> {
  const raw = address.replace(/\s+/g, " ").trim();
  const fields: Record<string, string> = {};
  const title = (t: string) => t.toLowerCase().replace(/\b([a-z])/g, (m) => m.toUpperCase());
  if (raw) {
    try {
      const u = `https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?benchmark=Public_AR_Current&format=json&address=${encodeURIComponent(raw)}`;
      const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
      const j = (await r.json()) as { result?: { addressMatches?: Array<{ addressComponents?: Record<string, string> }> } };
      const c = j.result?.addressMatches?.[0]?.addressComponents;
      if (c?.state && c.zip) {
        /* Keep the studio's OWN words only when they fully agree with the map
           (owner 11/28/2026: addresses change only with approval; the old map
           rebuild dropped suites — "100 N 3rd St, Suite 503" became
           "100 N 3rd St"). Trusted = the typed address splits cleanly into
           street / city / state / zip, the city and state are the map's, a
           word of the map's street name is in it, the zip is in the same area,
           and the address check finds nothing. Anything else: the map rebuild
           as before, plus the typed unit. The address check then looks at the
           new studio and suggests anything left on the Alerts tab. */
        const mapCity = title(c.city ?? "");
        const typedZip = (raw.match(/[\s,](\d{5}(?:-\d{4})?)\.?\s*(?:,?\s*(?:usa|us|united states))?\s*$/i) ?? [])[1] ?? "";
        // The studio's zip when it is in the same area as the map's (the map
        // also gets zips wrong: 77079 → 77077), else the map's.
        const zip = typedZip && typedZip.slice(0, 3) === c.zip.slice(0, 3) ? typedZip : c.zip;
        const split = splitTypedAddress(raw, c.city ?? "");
        const nameWords = clean(c.streetName ?? "").toLowerCase().split(" ").filter((w) => w.length >= 3);
        const viaComma = !!split && /,\s*$/.test(raw.slice(0, raw.toLowerCase().lastIndexOf(split.city.toLowerCase())));
        const trusted = !!split
          && sameCity(split.city, c.city ?? "")
          && split.state === c.state.toUpperCase()
          && split.postalCode.slice(0, 3) === c.zip.slice(0, 3)
          && (!nameWords.length || nameWords.some((w) => split.address.toLowerCase().includes(w)))
          && !/\b\d{5}\b/.test(split.address)
          && (() => { const v = checkAddress(split); return !v.suggested && v.needsPerson.every((x) => viaComma && /may end with the city/.test(x)); })();
        if (trusted && split) {
          // All-lower-case typing ("1100 congress ave") gets capital letters.
          const cap = (t: string) => (t === t.toLowerCase() ? t.replace(/\b([a-z])/g, (m) => m.toUpperCase()) : t);
          Object.assign(fields, { address: cap(split.address), city: cap(split.city), state: split.state, postalCode: split.postalCode, country: "US" });
        } else {
          const num = (raw.match(/^\s*(\d+[A-Za-z-]*)/) ?? [])[1] ?? "";
          const street = [num, c.preDirection, c.preType && title(c.preType), title(c.streetName ?? ""), c.suffixType && title(c.suffixType), c.suffixDirection].filter(Boolean).join(" ");
          // The typed suite / unit / floor (never a street word, never "FL 33701").
          const unit = (raw.match(/\b(?:ste|suite|unit|apt|bldg|building|room|rm)\b\.?\s*#?\s*(?:[A-Za-z]?\d[A-Za-z0-9-]*|[A-Za-z](?:-\d+)?)(?![A-Za-z0-9])|#\s*[A-Za-z0-9-]+|\b\d+(?:st|nd|rd|th)\s+(?:fl|floor)\b|\b(?:floor|fl\.)\s*\d{1,3}\b/i) ?? [])[0] ?? "";
          Object.assign(fields, { address: street ? [street, unit].filter(Boolean).join(" ") : raw, city: mapCity, state: c.state.toUpperCase(), postalCode: zip, country: "US" });
        }
      }
    } catch { /* fall back to parsing */ }
    if (!fields.state) {
      const m = raw.match(/^(.*?)[\s,]+([A-Za-z]{2})[\s,]+(\d{5})(?:-\d{4})?\s*(?:,?\s*(?:US|USA|United States))?$/i);
      if (m && STATE_TZ[m[2].toUpperCase()]) Object.assign(fields, { address: m[1].replace(/,\s*$/, ""), state: m[2].toUpperCase(), postalCode: m[3], country: "US" });
    }
  }
  const digits = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
  const state = fields.state || AREA_STATE[digits.slice(0, 3)] || "";
  const tz = STATE_TZ[state]?.[0];
  if (tz) fields.timezone = tz;
  if (!fields.address && !tz) return { ok: false, fields, summary: "could not read the studio address or area code — set address and time zone by hand (Settings → Business Profile)" };
  const where = [fields.address, fields.city, [fields.state, fields.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  return { ok: !!tz && !!fields.address, fields, summary: `${where || "(address not parsed)"} · time zone ${tz ?? "not set"}` };
}

/* Re-apply the Business Profile address + time zone on an account already
   taken (Retry of step 2, or an account claimed before this existed). */
export async function setLocationProfile(locationId: string, form: Record<string, string>): Promise<ClaimAction> {
  const profile = await profileFromAddress(String(form.address ?? ""), String(form.phone ?? ""));
  if (!Object.keys(profile.fields).length) return { action: "Business profile", ok: false, detail: profile.summary };
  try { await renameLocation(locationId, profile.fields); }
  catch (e) { return { action: "Business profile", ok: false, detail: `${e instanceof Error ? e.message : "update failed"} — set ${profile.summary} by hand (Settings → Business Profile)` }; }
  return { action: `Business profile → ${profile.summary}`, ok: profile.ok, detail: profile.ok ? undefined : profile.summary };
}

/* GHL derives a new custom value's key from its name: lower-case, spaces
   become "_", everything else that isn't a letter/digit is dropped
   ("CC - Owner's Name (V3)🔵" → "cc__owners_name_v3"). */
export function cvKeyFromName(name: string): string {
  return name.toLowerCase().replace(/ /g, "_").replace(/[^a-z0-9_]/g, "");
}

/* Duplicate "CC -" custom values (same name twice: the funnel step created
   values on an account whose template wasn't loaded yet, then the snapshot
   brought the originals — Sally, 10/17/2026). Keep the template's original
   (its key has no extra suffix = the one workflows and the AI reference),
   move a value into it if only the twin had one, delete the twin. A pair
   with two DIFFERENT values is left alone and reported. dryRun = plan only. */
export async function dedupeCustomValues(locationId: string, dryRun: boolean, only?: string): Promise<Array<{ name: string; keep: string; keepKey: string; keyAfter?: string; move?: string; remove: Array<{ id: string; key: string; value: string }>; skipped?: string; done?: boolean; error?: string }>> {
  assertNotProtected(locationId);
  const tok = await getAppLocationToken(locationId);
  if (!tok.token) throw new Error(`no app token: ${tok.error}`);
  const H = { Authorization: `Bearer ${tok.token}`, Version: VERSION, Accept: "application/json" };
  const r = await fetch(`${GHL}/locations/${locationId}/customValues`, { headers: H });
  if (!r.ok) throw new Error(`customValues HTTP ${r.status}`);
  const all = ((await r.json()) as { customValues?: Array<{ id: string; name: string; value?: string; fieldKey?: string }> }).customValues ?? [];
  const groups = new Map<string, typeof all>();
  for (const c of all) if (/^cc\s*-/i.test(c.name)) groups.set(c.name, [...(groups.get(c.name) ?? []), c]);
  const out: Awaited<ReturnType<typeof dedupeCustomValues>> = [];
  for (const [name, list] of groups) {
    if (list.length < 2 || (only && name !== only)) continue;
    const key = (c: (typeof all)[number]) => String(c.fieldKey ?? "").replace(/[{}\s]/g, "");
    /* The twin is the value created fresh from the CURRENT name, so its key
       is exactly that name's key; the template's original kept an older key
       (cc__owners_name vs cc__owners_name_v3). "Shortest key" got this wrong
       when the original's key is the longer one — Beauty By Size 10/30/2026:
       cc__services_that_the_pmu_artist_offer (original, read by the AI) vs
       cc__permanent_makeup_services_v3_only (twin). Shortest stays the
       fallback when neither or both match the name. */
    const fresh = `custom_values.${cvKeyFromName(name)}`;
    const originals = list.filter((c) => key(c) !== fresh);
    const pool = originals.length && originals.length < list.length ? originals : list;
    const keep = [...pool].sort((a, b) => key(a).length - key(b).length)[0];
    const others = list.filter((c) => c.id !== keep.id);
    const vals = [...new Set(list.map((c) => String(c.value ?? "").trim()).filter(Boolean))];
    const row: (typeof out)[number] = { name, keep: keep.id, keepKey: key(keep), remove: others.map((c) => ({ id: c.id, key: key(c), value: String(c.value ?? "") })) };
    if (vals.length > 1) { row.skipped = `different values: ${vals.join(" | ").slice(0, 200)}`; out.push(row); continue; }
    if (!String(keep.value ?? "").trim() && vals[0]) row.move = vals[0];
    if (!dryRun) {
      try {
        // Twin first: GHL refuses to save the original while a twin's key clashes.
        for (const o of others) {
          const d = await fetch(`${GHL}/locations/${locationId}/customValues/${o.id}`, { method: "DELETE", headers: H });
          if (!d.ok) throw new Error(`delete ${o.id} HTTP ${d.status}`);
        }
        if (row.move) await setCustomValue(locationId, tok.token, keep, row.move);
        // Report the kept value's key afterwards (must still be the template's).
        const a = await fetch(`${GHL}/locations/${locationId}/customValues/${keep.id}`, { headers: H });
        if (a.ok) row.keyAfter = String(((await a.json()) as { customValue?: { fieldKey?: string } }).customValue?.fieldKey ?? "").replace(/[{}\s]/g, "");
        row.done = true;
      } catch (e) { row.error = e instanceof Error ? e.message : "failed"; }
    }
    out.push(row);
  }
  return out;
}

// Un-claim (testing / mistakes): rename the account back to its recorded pool
// name and restore any custom values the claim overwrote (recorded prevValue).
// Only allowed when the claim's own record identifies the location.
export async function unclaimPoolAccount(claim: ClaimResult): Promise<ClaimAction[]> {
  assertNotProtected(claim.location_id);
  if (!POOL_NAME_RE.test(claim.original_name)) {
    throw new Error(`Recorded original name "${claim.original_name}" is not a pool name — refusing`);
  }
  const currentName = await getLocationName(claim.location_id);
  if (norm(currentName) !== norm(claim.business_name)) {
    throw new Error(`Location is now "${currentName}", not "${claim.business_name}" — refusing to rename`);
  }
  const restored: ClaimAction[] = [];
  // Remove the employee user the claim created (test resets).
  for (const a of (claim.actions ?? []).filter((x) => x.ok && x.userId)) {
    try {
      const r = await fetch(`${GHL}/users/${a.userId}`, { method: "DELETE", headers: await agencyHeaders() });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      restored.push({ action: "Removed employee user", ok: true });
    } catch (e) {
      restored.push({ action: "Remove employee user", ok: false, detail: e instanceof Error ? e.message : "failed" });
    }
  }
  const cvWrites = (claim.actions ?? []).filter((a) => a.ok && a.cvId);
  if (cvWrites.length) {
    const tok = await getAppLocationToken(claim.location_id);
    for (const a of cvWrites) {
      try {
        if (!tok.token) throw new Error(`no app token: ${tok.error}`);
        await setCustomValue(claim.location_id, tok.token, { id: a.cvId!, name: a.cvName! }, a.prevValue ?? "");
        restored.push({ action: `Restored "${a.cvName}"`, ok: true });
      } catch (e) {
        restored.push({ action: `Restore "${a.cvName}"`, ok: false, detail: e instanceof Error ? e.message : "failed" });
      }
    }
  }
  await renameLocation(claim.location_id, { name: claim.original_name });
  return restored;
}

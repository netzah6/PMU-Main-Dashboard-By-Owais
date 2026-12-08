import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { DEPOSIT_URL_CV_NAMES, setDepositFunnelUrl } from "@/lib/onebox";
import { FUNNEL_ORIGIN } from "@/lib/onebox-add";
import { INTERNAL_FUNNELS } from "@/lib/funnel-freeze-server";
import { skipList } from "@/lib/address-check";
import { fileAlert } from "@/lib/alerts";
import { CLIENTS_KEY, type CbClients } from "@/lib/closebot-coverage";

/* 💳 Broken pay link (owner, 12/08/2026: "I don't want to have any case that
   we will miss the pay links. I want to make sure everything works 100%").

   Each studio's sub-account holds the value "CC - Deposit Funnel URL (V3)🔵"
   (older accounts: "CC - Deposit Funnel URL"). The AI builds the lead's pay
   link from it: <value>/<contactId>/confirm. Go Live sets it once
   (api/onebox/admin, action "status") and nothing looked at it again, so a
   value that was changed or left over from the old GHL funnel sent leads to
   "404 Page Not Found" (Kim O'Kelly Brows; 6 more found on 12/08).

   Once a day, for every LIVE client one-box with a sub-account, read the value
   LIVE from GHL and open one "pay_link" alert per studio when:
     · it is empty or missing AND the studio's AI is on (the last daily
       CloseBot check, app_settings closebot_clients, says "on"). An empty
       value on a studio without the AI (V1 / V2.3) is no red box — nobody
       builds a pay link there; it is only listed in the run's status
       (empty_no_ai), because we can not tell from here whether one of her
       GHL texts uses the value;
     · it holds the word "undefined";
     · it is not https://book.pmu-care.com/<slug> of a live one-box of that
       SAME sub-account (two funnels can share one account — a second studio's
       page, extras.twinOf — and the value then points at the first: fine);
     · the page, or the pay link built from it, does not open.
   Read-only toward GHL. The box closes by itself when the value is right
   again or the studio is no longer live. The card's Fix button
   (api/alerts "apply") is the only thing here that writes. */

const TYPE = "pay_link" as const;
const GHL = "https://services.leadconnectorhq.com";
export const PAY_LINK_STATUS_KEY = "pay_link_check_status";
const keyFor = (loc: string) => `paylink:${loc}`;
export const payLinkFor = (slug: string) => `${FUNNEL_ORIGIN}/${slug}`;

export type PayLinkProblem = "empty" | "undefined" | "wrong" | "page";

/* The value itself, before any page is loaded. `values` = every copy the
   account holds under either name (an account can carry both, and twins of
   one name — the AI reads whichever GHL hands it, so every copy must be right). */
export function judgePayLinkValue(values: string[], liveSlugs: string[]): { problem: PayLinkProblem | null; value: string } {
  const ok = new Set(liveSlugs.map(payLinkFor));
  if (!values.length) return { problem: "empty", value: "" };
  let empty = false;
  for (const raw of values) {
    if (!raw.trim()) { empty = true; continue; }
    if (/undefined/i.test(raw)) return { problem: "undefined", value: raw };
    if (!ok.has(raw)) return { problem: "wrong", value: raw };
  }
  if (empty) return { problem: "empty", value: "" };
  return { problem: null, value: values[0] };
}

type Account = { loc: string; slug: string; name: string; slugs: string[]; twin: boolean };
export type PayLinkFinding = { loc: string; slug: string; name: string; problem: PayLinkProblem; value: string; right: string; note: string };

/* Live client one-boxes by sub-account. `slug` = the funnel the pay link
   belongs on (the first studio's, never a second studio's page). Left out:
   the agency's own funnels, Demo, and free-booking pages (no deposit, so the
   AI sends no pay link there). */
export async function payLinkAccounts(svc: SupabaseClient): Promise<Map<string, Account>> {
  const { data, error } = await svc.from("onebox_clients").select("slug, location_id, client_name, extras").eq("status", "live");
  if (error) throw new Error(error.message);
  const out = new Map<string, Account>();
  for (const r of (data ?? []) as Array<{ slug: string; location_id: string | null; client_name: string | null; extras: Record<string, unknown> | null }>) {
    const x = r.extras ?? {};
    if (!r.location_id || x.template === "b2b" || x.b2b || x.freeBooking || INTERNAL_FUNNELS.has(r.slug)) continue;
    const a = out.get(r.location_id);
    if (!a) { out.set(r.location_id, { loc: r.location_id, slug: r.slug, name: r.client_name || r.slug, slugs: [r.slug], twin: !!x.twinOf }); continue; }
    a.slugs.push(r.slug);
    if (!x.twinOf && a.twin) { a.slug = r.slug; a.name = r.client_name || r.slug; a.twin = false; }
  }
  return out;
}

async function opens(url: string): Promise<{ ok: boolean; status: number }> {
  let status = 0;
  for (let i = 0; i < 2; i++) {
    try {
      // "ob-warm" = the funnel route's own word for "not a visitor" (no test entry, nothing counted).
      const r = await fetch(url, { headers: { "User-Agent": "ob-warm/1 (pay-link check)" }, cache: "no-store", signal: AbortSignal.timeout(20_000) });
      status = r.status;
      if (r.status === 200) return { ok: true, status };
    } catch { status = 0; }
    if (i === 0) await new Promise((res) => setTimeout(res, 2000));
  }
  return { ok: false, status };
}

/* One studio, read live. `checked: false` = GHL gave no answer: say nothing
   and close nothing. */
export async function checkPayLink(svc: SupabaseClient, a: Account): Promise<{ checked: boolean; finding?: PayLinkFinding; why?: string }> {
  const tok = await getAppLocationToken(a.loc).catch(() => ({ token: undefined }));
  if (!tok.token) return { checked: false, why: "no token" };
  const r = await fetch(`${GHL}/locations/${a.loc}/customValues`, {
    headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-07-28", Accept: "application/json" },
    cache: "no-store", signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!r?.ok) return { checked: false, why: `GHL answered ${r?.status ?? "nothing"}` };
  const cvs = ((await r.json().catch(() => null)) as { customValues?: Array<{ name?: string; value?: string }> } | null)?.customValues;
  if (!Array.isArray(cvs)) return { checked: false };
  const values = cvs.filter((v) => DEPOSIT_URL_CV_NAMES.includes(String(v.name ?? ""))).map((v) => String(v.value ?? ""));
  const right = payLinkFor(a.slug);
  const base = { loc: a.loc, slug: a.slug, name: a.name, right };
  const j = judgePayLinkValue(values, a.slugs);
  if (j.problem === "empty") return { checked: true, finding: { ...base, problem: "empty", value: "", note: values.length ? "The pay link value is empty." : "The account has no pay link value at all." } };
  if (j.problem === "undefined") return { checked: true, finding: { ...base, problem: "undefined", value: j.value, note: "The pay link holds the word \"undefined\" where the studio's page name should be." } };
  if (j.problem === "wrong") return { checked: true, finding: { ...base, problem: "wrong", value: j.value, note: "The pay link does not point at this studio's own booking page." } };

  // The value is right on paper — does it open? The page, then a real lead's pay link.
  const page = await opens(j.value);
  if (!page.ok) return { checked: true, finding: { ...base, problem: "page", value: j.value, note: `The booking page did not open (answer ${page.status || "none"}).` } };
  const slug = j.value.slice(FUNNEL_ORIGIN.length + 1);
  const { data: lead } = await svc.from("onebox_leads").select("ghl_contact_id").eq("slug", slug).not("ghl_contact_id", "is", null)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  const contact = String((lead as { ghl_contact_id?: string } | null)?.ghl_contact_id ?? "");
  if (/^[A-Za-z0-9]{8,40}$/.test(contact)) {
    const pay = await opens(`${j.value}/${contact}/confirm`);
    if (!pay.ok) return { checked: true, finding: { ...base, problem: "page", value: j.value, note: `The page opens, but a lead's pay link built from it did not (answer ${pay.status || "none"}).` } };
  }
  return { checked: true };
}

const TITLE: Record<PayLinkProblem, string> = {
  empty: "the AI has no pay link to send",
  undefined: "the pay link is broken",
  wrong: "the pay link goes to the wrong page",
  page: "the pay link does not open",
};

function card(f: PayLinkFinding) {
  const fixable = f.problem !== "page";
  return {
    title: `${f.name}: ${TITLE[f.problem]}`,
    detail: `${f.note} Leads who get the deposit link from the AI can not pay.\n\nNow: ${f.value || "(empty)"}\nRight link: ${f.right}\n\n${fixable
      ? `Press Fix to save the right link, or set it by hand in GHL → Settings → Custom Values → "${DEPOSIT_URL_CV_NAMES[0]}".`
      : "The link itself is right, so check the studio's booking page in the Funnels tab."} This box closes by itself once the link works.`,
    meta: { location_id: f.loc, slug: f.slug, business: f.name, problem: f.problem, value: f.value, right_url: f.right, fixable, link: `https://app.gohighlevel.com/v2/location/${f.loc}/settings/custom_values` },
  };
}

/* Sub-accounts whose AI is on, from the last daily CloseBot check. */
async function aiOnAccounts(svc: SupabaseClient): Promise<Set<string>> {
  const { data } = await svc.from("app_settings").select("value").eq("key", CLIENTS_KEY).maybeSingle();
  const clients = ((data?.value ?? null) as CbClients | null)?.clients ?? [];
  return new Set(clients.filter((c) => c.s === "on" && c.loc).map((c) => String(c.loc)));
}

export async function scanPayLinks(svc: SupabaseClient, opts: { dryRun?: boolean } = {}): Promise<{ studios: number; checked: number; bad: PayLinkFinding[]; emptyNoAi: PayLinkFinding[]; notChecked: Array<{ name: string; why: string }>; filed: number; resolved: number }> {
  const [accounts, aiOn] = await Promise.all([payLinkAccounts(svc), aiOnAccounts(svc)]);
  const emptyNoAi: PayLinkFinding[] = [];
  const checked = new Set<string>();
  const bad: PayLinkFinding[] = [];
  const list = [...accounts.values()];
  const why = new Map<string, string>();
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const run = async (group: Account[], size: number, pause: number) => {
    for (let i = 0; i < group.length; i += size) {
      await Promise.all(group.slice(i, i + size).map(async (a) => {
        const r = await checkPayLink(svc, a).catch((e) => ({ checked: false as const, finding: undefined, why: String(e).slice(0, 80) }));
        if (!r.checked) { why.set(a.loc, r.why ?? "no answer"); return; }
        checked.add(a.loc);
        if (!r.finding) return;
        if (r.finding.problem === "empty" && !aiOn.has(a.loc)) emptyNoAi.push(r.finding); // no AI = nobody builds a pay link here
        else bad.push(r.finding);
      }));
      await sleep(pause);
    }
  };
  // 3 at a time with a breath: ~170 accounts stay under GHL's limits.
  await run(list, 3, 400);
  /* GHL sometimes gives no answer on the first try (first production run,
     12/08/2026: 33 of 157). A studio that was not read is a studio that is
     not watched, so ask again, slowly — up to two more rounds. */
  for (let round = 0; round < 2; round++) {
    const left = list.filter((a) => !checked.has(a.loc));
    if (!left.length) break;
    await sleep(8000);
    await run(left, 1, 600);
  }
  const notChecked = list.filter((a) => !checked.has(a.loc)).map((a) => ({ name: a.name, why: why.get(a.loc) ?? "no answer" }));
  if (opts.dryRun) return { studios: list.length, checked: checked.size, bad, emptyNoAi, notChecked, filed: 0, resolved: 0 };

  const { data: open } = await svc.from("alerts").select("id, source_key, detail").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string; detail: string | null }>).map((o) => [o.source_key, o]));
  let filed = 0;
  for (const f of bad) {
    const c = card(f);
    const twin = openByKey.get(keyFor(f.loc));
    if (twin) { // still wrong, maybe in a new way: keep the open box telling today's truth
      if (twin.detail !== c.detail) await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", twin.id);
      continue;
    }
    if (await fileAlert(svc, { type: TYPE, severity: "high", ...c, source_key: keyFor(f.loc), resurfaceAfterDays: 1 })) filed++;
  }
  const flagged = new Set(bad.map((f) => keyFor(f.loc)));
  const toClose = [...openByKey.values()].filter((o) => {
    const loc = o.source_key.replace(/^paylink:/, "");
    return !flagged.has(o.source_key) && (checked.has(loc) || !accounts.has(loc)); // right again, or no longer live
  }).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (pay link works again)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { studios: list.length, checked: checked.size, bad, emptyNoAi, notChecked, filed, resolved: toClose.length };
}

/* The card's Fix button: check the studio again, live; save the right link
   only if it is still wrong; then read it back. Never on the do-not-change list. */
export async function fixPayLink(svc: SupabaseClient, locationId: string): Promise<{ ok: true; note: string } | { ok: false; error: string; final?: boolean }> {
  if ((await skipList(svc)).has(locationId)) return { ok: false, final: true, error: "this studio is on the do-not-change list — nothing saved" };
  const a = (await payLinkAccounts(svc)).get(locationId);
  if (!a) return { ok: false, final: true, error: "this studio is no longer live — nothing saved" };
  const before = await checkPayLink(svc, a);
  if (!before.checked) return { ok: false, error: "GoHighLevel did not answer — try again in a minute" };
  if (!before.finding) return { ok: true, note: "already right" };
  if (before.finding.problem === "page") return { ok: false, error: "the link is right but the page does not open — nothing to save; check the booking page" };
  const w = await setDepositFunnelUrl(locationId, before.finding.right);
  if (!w.ok) return { ok: false, error: `GoHighLevel refused the save (${w.error ?? "unknown"})` };
  const after = await checkPayLink(svc, a);
  if (!after.checked) return { ok: false, error: "saved, but reading it back to check failed — press Fix again" };
  if (after.finding) return { ok: false, error: `saved, but the check still says: ${after.finding.note}` };
  return { ok: true, note: `saved ${before.finding.right}, checked` };
}

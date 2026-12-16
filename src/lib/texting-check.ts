import type { SupabaseClient } from "@supabase/supabase-js";
import { getAppLocationToken } from "@/lib/ghl-app";
import { INTERNAL_FUNNELS } from "@/lib/funnel-freeze-server";
import { fileAlert } from "@/lib/alerts";

/* 📵 Texts not going out (owner, 12/14/2026 — "Yes, add that").

   Brow Boutique by Quynh went live on 12/11 with an approved texting
   campaign and a 707 number. Later that evening a person added a Houston 832
   number by hand and the 707 number and the campaign were gone. From then on
   EVERY text to her leads (87 of 87, 12/12 → 12/14) was refused by the
   carriers: "Error 30034 - Number not A2P compliant". Nothing on the
   dashboard noticed for three days; the client did.

   GoHighLevel's API does not show the texting registration or the phone
   numbers (both answer 401 with our app's access), so the daily check reads
   the DIRECT proof instead: the account's own outgoing texts of the last 2
   days (one call per studio, conversations/messages/export). A studio whose
   texts are refused with the carrier's "not registered" error gets one red
   box on the Alerts tab. Read-only toward GHL. The box closes by itself once
   the newest text goes out again, or the studio is no longer live.

   What makes this normal (see alert-rules):
     · a single bad lead number (landline, wrong number) fails with other
       codes (30003/30005/30006/21211) — not counted here;
     · GHL's own "Unable to send" hiccups (~1.5% since 12/04) — other words,
       not counted;
     · a paused / quiet studio sends nothing → nothing to judge, no box;
     · one or two refused texts are not enough — 3 or more, and the newest
       text must still be refused (a number fixed this morning shows clean). */

export const TYPE = "texting_blocked" as const;
const GHL = "https://services.leadconnectorhq.com";
export const TEXTING_STATUS_KEY = "texting_check_status";
const keyFor = (loc: string) => `texting:${loc}`;
const WINDOW_H = 48;
const MIN_REFUSED = 3;

/* The carrier's "this number is not in an approved texting campaign" refusal.
   30034 = unregistered number (US A2P 10DLC); 30032 = toll-free not verified. */
export const NOT_REGISTERED_RE = /\b3003[24]\b|A2P|10DLC|not registered|unregistered/i;

export type SmsMsg = { direction?: string; messageType?: string; status?: string; error?: string | null; dateAdded?: string; from?: string | null };
export type TextingVerdict = { sent: number; refused: number; newestRefused: boolean; from: string; error: string; flagged: boolean };

const isRefused = (m: SmsMsg) => NOT_REGISTERED_RE.test(String(m.error ?? "")) && m.status !== "delivered" && m.status !== "sent";

/* Pure: the account's outgoing texts of the window → is texting blocked? */
export function judgeTexting(msgs: SmsMsg[], nowMs = Date.now(), windowH = WINDOW_H): TextingVerdict {
  const since = nowMs - windowH * 3_600_000;
  const out = msgs
    .filter((m) => m.direction === "outbound" && (m.messageType ?? "TYPE_SMS") === "TYPE_SMS" && Date.parse(String(m.dateAdded ?? "")) >= since)
    .sort((a, b) => Date.parse(String(b.dateAdded)) - Date.parse(String(a.dateAdded)));
  const refusedMsgs = out.filter(isRefused);
  const newestRefused = !!out[0] && isRefused(out[0]);
  return {
    sent: out.length,
    refused: refusedMsgs.length,
    newestRefused,
    from: String(refusedMsgs[0]?.from ?? out[0]?.from ?? ""),
    error: String(refusedMsgs[0]?.error ?? "").slice(0, 160),
    flagged: refusedMsgs.length >= MIN_REFUSED && newestRefused,
  };
}

type Account = { loc: string; slug: string; name: string };
export type TextingFinding = Account & TextingVerdict;

/* Live client one-boxes by sub-account (the agency's own funnels, Demo and
   B2B pages left out). A second studio's page on the same account = one row. */
export async function textingAccounts(svc: SupabaseClient): Promise<Map<string, Account>> {
  const { data, error } = await svc.from("onebox_clients").select("slug, location_id, client_name, extras").eq("status", "live");
  if (error) throw new Error(error.message);
  const out = new Map<string, Account>();
  for (const r of (data ?? []) as Array<{ slug: string; location_id: string | null; client_name: string | null; extras: Record<string, unknown> | null }>) {
    const x = r.extras ?? {};
    if (!r.location_id || x.template === "b2b" || x.b2b || INTERNAL_FUNNELS.has(r.slug)) continue;
    if (!out.has(r.location_id) || !x.twinOf) out.set(r.location_id, { loc: r.location_id, slug: r.slug, name: r.client_name || r.slug });
  }
  return out;
}

/* One studio, read live. `checked: false` = GHL gave no answer: say nothing, close nothing. */
export async function checkTexting(a: Account, nowMs = Date.now()): Promise<{ checked: boolean; verdict?: TextingVerdict; why?: string }> {
  const tok = await getAppLocationToken(a.loc).catch(() => ({ token: undefined }));
  if (!tok.token) return { checked: false, why: "no token" };
  const since = new Date(nowMs - WINDOW_H * 3_600_000).toISOString();
  const r = await fetch(`${GHL}/conversations/messages/export?locationId=${encodeURIComponent(a.loc)}&channel=SMS&limit=100&startDate=${encodeURIComponent(since)}`, {
    headers: { Authorization: `Bearer ${tok.token}`, Version: "2021-04-15", Accept: "application/json" },
    cache: "no-store", signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!r?.ok) return { checked: false, why: `GHL answered ${r?.status ?? "nothing"}` };
  const j = (await r.json().catch(() => null)) as { messages?: SmsMsg[] } | null;
  if (!Array.isArray(j?.messages)) return { checked: false, why: "no message list" };
  return { checked: true, verdict: judgeTexting(j!.messages, nowMs) };
}

export function textingCard(f: TextingFinding) {
  const num = f.from || "the account's number";
  return {
    title: `${f.name}: texts to leads are not going out`,
    detail: `${f.refused} of ${f.sent} texts in the last 2 days were refused by the phone carriers${f.error ? ` ("${f.error}")` : ""}. The number ${num} is not in an approved texting campaign, so leads get no texts at all — not from the AI, not reminders.\n\nFix in GHL → Settings → Phone System → Trust Center: the texting campaign must be approved and ${num} must be on it (the Phone Numbers list tags it "A2P Verified"). Never remove the approved number before the new one is on the campaign.\n\nThis box closes by itself once texts go out again.`,
    meta: { location_id: f.loc, slug: f.slug, business: f.name, from: f.from, refused: f.refused, sent: f.sent, error: f.error, link: `https://app.gohighlevel.com/v2/location/${f.loc}/settings/phone_system` },
  };
}

export async function scanTexting(svc: SupabaseClient, opts: { dryRun?: boolean; nowMs?: number } = {}): Promise<{ studios: number; checked: number; bad: TextingFinding[]; notChecked: Array<{ name: string; why: string }>; quiet: Array<{ name: string; slug: string }>; filed: number; resolved: number }> {
  const accounts = await textingAccounts(svc);
  const list = [...accounts.values()];
  const checked = new Set<string>();
  const bad: TextingFinding[] = [];
  /* Checked but sent no text in the window: "none refused" means nothing
     there (Low deposits shows grey, never green, for these). */
  const quiet: Array<{ name: string; slug: string }> = [];
  const why = new Map<string, string>();
  const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));
  const run = async (group: Account[], size: number, pause: number) => {
    for (let i = 0; i < group.length; i += size) {
      await Promise.all(group.slice(i, i + size).map(async (a) => {
        const r = await checkTexting(a, opts.nowMs).catch((e) => ({ checked: false as const, verdict: undefined, why: String(e).slice(0, 80) }));
        if (!r.checked || !r.verdict) { why.set(a.loc, r.why ?? "no answer"); return; }
        checked.add(a.loc);
        if (r.verdict.flagged) bad.push({ ...a, ...r.verdict });
        else if (r.verdict.sent === 0) quiet.push({ name: a.name, slug: a.slug });
      }));
      await sleep(pause);
    }
  };
  // 5 at a time with a breath: ~165 studios in about 2 minutes, under GHL's limits.
  await run(list, 5, 400);
  // GHL sometimes gives no answer on the first try — ask again, slowly.
  for (let round = 0; round < 2; round++) {
    const left = list.filter((a) => !checked.has(a.loc));
    if (!left.length) break;
    await sleep(8000);
    await run(left, 1, 600);
  }
  const notChecked = list.filter((a) => !checked.has(a.loc)).map((a) => ({ name: a.name, why: why.get(a.loc) ?? "no answer" }));
  if (opts.dryRun) return { studios: list.length, checked: checked.size, bad, notChecked, quiet, filed: 0, resolved: 0 };

  const { data: open } = await svc.from("alerts").select("id, source_key, detail").eq("type", TYPE).eq("status", "open");
  const openByKey = new Map(((open ?? []) as Array<{ id: string; source_key: string; detail: string | null }>).map((o) => [o.source_key, o]));
  let filed = 0;
  for (const f of bad) {
    const c = textingCard(f);
    const twin = openByKey.get(keyFor(f.loc));
    if (twin) {
      if (twin.detail !== c.detail) await svc.from("alerts").update({ title: c.title, detail: c.detail, meta: c.meta }).eq("id", twin.id);
      continue;
    }
    if (await fileAlert(svc, { type: TYPE, severity: "high", ...c, source_key: keyFor(f.loc), resurfaceAfterDays: 1 })) filed++;
  }
  const flagged = new Set(bad.map((f) => keyFor(f.loc)));
  const toClose = [...openByKey.values()].filter((o) => {
    const loc = o.source_key.replace(/^texting:/, "");
    return !flagged.has(o.source_key) && (checked.has(loc) || !accounts.has(loc));
  }).map((o) => o.id);
  if (toClose.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (texts go out again)", resolved_at: new Date().toISOString() }).in("id", toClose);
  }
  return { studios: list.length, checked: checked.size, bad, notChecked, quiet, filed, resolved: toClose.length };
}

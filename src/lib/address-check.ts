import { createHash } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/server";
import { fileAlert } from "@/lib/alerts";
import { checkAddress, clean, fieldsOf, memoryLine, printedLine, sameFields, type AddrFields } from "@/lib/address-format";

/* Studio address check (owner, 11/28/2026).

   The booking + reminder texts print the studio's address from its GHL
   Business Profile as "{address}, {city} {state} {postalCode}", and the
   /go directions page sends clients there. When a studio typed the city,
   state or zip into the street line, the text shows them twice; other common
   slips are extra commas, "United States", a spelled-out state, a 6-digit
   zip, a suite letter in the city field.

   Owner rules:
   - No standing scan of every studio. The check runs only when a studio is
     NEW (seen for the first time, e.g. a pool account just claimed) or its
     address CHANGED. Change detection reuses the sub-account list the
     3-hourly GHL sync already downloads (one call, no extra per-studio reads).
   - Nothing changes by itself. A problem becomes a card on the Alerts tab
     with "Now" and "Suggested"; a person approves it (then the 4 fields are
     saved and read back) or dismisses it. Problems that need a human answer
     (missing suite number, 6-digit zip) get a card without a suggestion.
   - The suggestion only removes what is repeated or broken; it never
     rewords the studio's street (no "Street" → "St", no new suite). */

const GHL = "https://services.leadconnectorhq.com";
const VERSION = "2021-07-28";
const SEEN_KEY = "studio_address_seen"; // app_settings: { [locationId]: "address|city|state|zip" }
const SKIP_KEY = "address_check_skip"; // app_settings: [locationId] — studios we never change
/* The agency account and the Demo account: never written (same list as the
   claim guard in ghl-claim.ts). */
const PROTECTED = new Set(["SfpNMJ5YU9lBkxss47lK", "asaIf2fxizaCNJ71iywk"]);
const POOL_RE = /^clean new account \d+$/i;


// ── Reading / saving the Business Profile ─────────────────────────────────

function agencyToken(): string {
  const t = process.env.GHL_AGENCY_TOKEN;
  if (!t) throw new Error("GHL_AGENCY_TOKEN not set");
  return t;
}

export async function readLocation(locationId: string): Promise<Record<string, unknown>> {
  const r = await fetch(`${GHL}/locations/${locationId}`, {
    headers: { Authorization: `Bearer ${agencyToken()}`, Version: VERSION, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`reading the studio failed (HTTP ${r.status})`);
  return ((JSON.parse(t) as { location?: Record<string, unknown> }).location ?? {}) as Record<string, unknown>;
}

export async function skipList(svc: Svc): Promise<Set<string>> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", SKIP_KEY).maybeSingle();
  // Fail closed: a failed read must never widen what may be changed.
  if (error) throw new Error(`could not read the do-not-change list: ${error.message}`);
  const v = (data?.value ?? []) as unknown;
  return new Set([...PROTECTED, ...(Array.isArray(v) ? v.map(String) : [])]);
}

/* Save ONLY the 4 address fields, after checking the live record still holds
   what the card showed, then read back and compare. Used by the Alerts tab
   Approve button. */
export async function applyAddressFix(svc: Svc, locationId: string, expected: AddrFields, next: AddrFields): Promise<{ ok: true; after: AddrFields } | { ok: false; error: string; final?: boolean }> {
  if ((await skipList(svc)).has(locationId)) return { ok: false, final: true, error: "this studio is on the do-not-change list — nothing saved" };
  const liveLoc = await readLocation(locationId);
  if (POOL_RE.test(clean(liveLoc.name))) return { ok: false, final: true, error: "this account went back to the pool — nothing saved" };
  const live = fieldsOf(liveLoc);
  if (!sameFields(live, expected)) return { ok: false, error: `the address changed since this card was made (now: ${printedLine(live)}) — check again` };
  const r = await fetch(`${GHL}/locations/${locationId}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${agencyToken()}`, Version: VERSION, Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ address: next.address, city: next.city, state: next.state, postalCode: next.postalCode }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!r.ok) return { ok: false, error: `GoHighLevel refused the save (HTTP ${r.status}): ${(await r.text()).slice(0, 160)}` };
  let after: AddrFields;
  try { after = fieldsOf(await readLocation(locationId)); }
  catch { return { ok: false, error: "saved in GoHighLevel, but reading it back to check failed — open the studio's settings to confirm" }; }
  if (!sameFields(after, next)) return { ok: false, error: `saved, but the read-back shows "${printedLine(after)}"` };
  return { ok: true, after };
}

// ── Cards ──────────────────────────────────────────────────────────────────

type Svc = ReturnType<typeof createServiceClient>;

const keyFor = (locationId: string, f: AddrFields) =>
  `address:${locationId}:${createHash("sha1").update(memoryLine(f)).digest("hex").slice(0, 10)}`;

/* Close open address cards of a studio whose address is fine now (or changed
   to something else — a newer card replaces it). */
async function closeOtherCards(svc: Svc, locationId: string, keepKey: string | null, why: string) {
  await svc.from("alerts")
    .update({ status: "resolved", resolved_by: `system (${why})`, resolved_at: new Date().toISOString() })
    .eq("type", "address_fix").eq("status", "open").like("source_key", `address:${locationId}:%`)
    .neq("source_key", keepKey ?? "-");
}

/** Check one studio's live address and file / close its card. */
export async function checkStudioNow(svc: Svc, locationId: string, why: "new studio" | "address changed", loc?: Record<string, unknown>): Promise<"clean" | "card" | "skipped"> {
  if ((await skipList(svc)).has(locationId)) {
    await closeOtherCards(svc, locationId, null, "studio is on the do-not-change list");
    return "skipped";
  }
  const l = loc ?? (await readLocation(locationId));
  const name = clean(l.name);
  if (!name || POOL_RE.test(name)) {
    await closeOtherCards(svc, locationId, null, "account went back to the pool");
    return "skipped";
  }
  const cur = fieldsOf(l);
  const v = checkAddress(cur);
  if (!v.suggested && !v.needsPerson.length) {
    await closeOtherCards(svc, locationId, null, "address is clean now");
    return "clean";
  }
  const key = keyFor(locationId, cur);
  await closeOtherCards(svc, locationId, key, "address changed again");
  const now = printedLine(cur);
  const sug = v.suggested ? printedLine(v.suggested) : "";
  const card = {
    type: "address_fix" as const,
    severity: "medium" as const,
    title: v.suggested ? `${name}: address prints wrong in client texts` : `${name}: address needs a person`,
    detail: [
      `Now: ${now}`,
      v.suggested ? `Suggested: ${sug}` : "",
      v.fixes.length ? `Fixes: ${v.fixes.join("; ")}.` : "",
      v.needsPerson.length ? `Needs a person: ${v.needsPerson.join("; ")}.` : "",
      `Why checked: ${why}.`,
    ].filter(Boolean).join("\n"),
    source_key: key,
    meta: {
      location_id: locationId,
      contact_name: name,
      current: cur,
      suggested: v.suggested,
      needs_person: v.needsPerson,
      link: `https://app.gohighlevel.com/v2/location/${locationId}/settings/company`,
    },
  };
  /* A real change was just seen, so an older card for this same address (a
     studio that went back to an earlier bad address, or re-typed it after an
     Approve) comes back — unless someone chose "Don't show again". */
  const { data: twin } = await svc.from("alerts").select("id, status, muted")
    .eq("type", "address_fix").eq("source_key", key)
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (twin?.status === "open") return "card";
  if (twin && !twin.muted) {
    const { error } = await svc.from("alerts").update({
      status: "open", resolved_by: null, resolved_at: null, created_at: new Date().toISOString(),
      title: card.title, detail: card.detail, meta: card.meta,
    }).eq("id", twin.id);
    return error ? "clean" : "card";
  }
  if (twin?.muted) return "skipped";
  return (await fileAlert(svc, card)) ? "card" : "skipped";
}

/* Notice NEW studios and CHANGED addresses, using the sub-account list the
   3-hourly GHL sync downloads anyway. The first run only remembers every
   address (no cards for old studios). */
export async function noticeAddressChanges(svc: Svc): Promise<{ seen: number; checked: number; cards: number; first?: boolean; error?: string }> {
  let locations: Array<Record<string, unknown>> = [];
  try {
    const r = await fetch(`${GHL}/locations/search?limit=500`, {
      headers: { Authorization: `Bearer ${agencyToken()}`, Version: VERSION, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    if (!r.ok) return { seen: 0, checked: 0, cards: 0, error: `HTTP ${r.status}` };
    locations = ((await r.json()) as { locations?: Array<Record<string, unknown>> }).locations ?? [];
  } catch (e) {
    return { seen: 0, checked: 0, cards: 0, error: e instanceof Error ? e.message : "list failed" };
  }
  if (!locations.length) return { seen: 0, checked: 0, cards: 0, error: "empty list" };

  const { data, error: memErr } = await svc.from("app_settings").select("value").eq("key", SEEN_KEY).maybeSingle();
  // A failed read is NOT a first run: stop, keep the memory, try next time.
  if (memErr) return { seen: locations.length, checked: 0, cards: 0, error: `memory read failed: ${memErr.message}` };
  const first = !data;
  // Studios on the do-not-change list never keep an open card.
  const skip = await skipList(svc);
  const skipIds = [...skip];
  if (skipIds.length) {
    await svc.from("alerts").update({ status: "resolved", resolved_by: "system (studio is on the do-not-change list)", resolved_at: new Date().toISOString() })
      .eq("type", "address_fix").eq("status", "open").in("meta->>location_id", skipIds);
  }
  const seen = ((data?.value ?? {}) as Record<string, string>) || {};
  const next: Record<string, string> = { ...seen };
  let checked = 0;
  let cards = 0;
  for (const l of locations) {
    const id = String(l.id ?? l._id ?? "");
    if (!id) continue;
    const name = clean(l.name);
    // Pool accounts hold a placeholder address: remember nothing, so the
    // claim (rename + real address) counts as a new studio.
    if (POOL_RE.test(name)) {
      if (seen[id] !== undefined) await closeOtherCards(svc, id, null, "account went back to the pool").catch(() => null);
      delete next[id];
      continue;
    }
    const line = memoryLine(fieldsOf(l));
    const before = seen[id];
    next[id] = line;
    if (first || before === line) continue;
    checked++;
    try {
      if ((await checkStudioNow(svc, id, before === undefined ? "new studio" : "address changed", l)) === "card") cards++;
    } catch { /* one studio failing never blocks the rest; it is retried on the next change */ delete next[id]; }
  }
  await svc.from("app_settings").upsert({ key: SEEN_KEY, value: next }, { onConflict: "key" });
  return { seen: locations.length, checked, cards, ...(first ? { first: true } : {}) };
}

/** Check a studio only when the address memory has never seen it (a new
 *  studio linked from the Funnels tab). Old studios stay quiet. */
export async function checkStudioIfNew(svc: Svc, locationId: string): Promise<"clean" | "card" | "skipped"> {
  const { data, error } = await svc.from("app_settings").select("value").eq("key", SEEN_KEY).maybeSingle();
  if (error || !data) return "skipped"; // no memory yet = first run not done; the cron handles it
  if ((data.value as Record<string, string>)[locationId] !== undefined) return "skipped";
  return checkStudioNow(svc, locationId, "new studio");
}

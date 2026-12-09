/* Card-on-file form → Square profile link (owner, 12/08/2026).
   When a client fills the agency form "Secure Payment Method On File for
   Clients", the owner adds her card in Square by hand. This finds her Square
   profile (or makes an empty one) and hands back a direct link, so he does
   not search Square himself.

   ⚠ CARD DATA NEVER COMES HERE. The caller sends only name, email, phone and
   business name; nothing else from the request is read, logged or stored.
   Nothing here charges, saves a card or messages a client.

   Ladder (same trust order as ppa-verify.ts):
     email exact → phone (last 10 digits) → found. Several profiles → list all
       (max 5), create nothing.
     name / business name only → NOT a match ("possible match by name"), list
       them, create nothing.
     nothing → create one empty profile (idempotency key = email + phone).
     no email AND no phone from the form → name check only, never create. */
import { createHash } from "node:crypto";
import type { SquareCard, SquareCustomer } from "@/lib/square";

export const SQUARE_PROFILE_URL = (id: string) => `https://app.squareup.com/dashboard/customers/directory/customer/${id}`;
const MAX_LISTED = 5;

export type CardFormInput = { name: string; email: string; phone: string; company: string };

export type ProfileOut = {
  id: string; name: string; email: string | null; phone: string | null; link: string;
  matchedBy: "email" | "phone" | "email+phone" | "name" | "business" | "new";
  cards: Array<{ brand: string; last4: string; exp: string; expired: boolean; disabled: boolean }> | null; // null = could not read
};

export type CardFormResult = {
  status: "found" | "several" | "possible_name" | "new" | "nothing_to_match" | "dry_would_create";
  created: boolean;
  profiles: ProfileOut[];
  moreNotListed: number;
  notes: string[];
};

export type CardFormDeps = {
  searchByEmail: (email: string) => Promise<SquareCustomer[]>;
  searchByPhone: (phone10: string) => Promise<SquareCustomer[]>;
  listAll: () => Promise<{ customers: SquareCustomer[]; truncated: boolean }>;
  listCards: (customerId: string) => Promise<SquareCard[]>;
  create: (args: { givenName?: string; familyName?: string; email?: string; phone?: string; company?: string; note?: string; idempotencyKey: string }) => Promise<SquareCustomer>;
  now?: () => Date;
};

const normEmail = (v: unknown) => String(v ?? "").trim().toLowerCase();
const phone10 = (v: unknown) => { const d = String(v ?? "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const nameKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/\([^)]*\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
const bizKey = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** Only these four keys are ever taken from the caller's body. */
export function pickInput(body: Record<string, unknown>): CardFormInput {
  const t = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 200) : "");
  return { name: t(body.name), email: t(body.email), phone: t(body.phone), company: t(body.company) };
}

export function idempotencyKey(email: string, phone: string): string {
  return "cardform-" + createHash("sha256").update(`${normEmail(email)}|${phone10(phone)}`).digest("hex").slice(0, 32);
}

function cardsOut(cards: SquareCard[], now: Date): NonNullable<ProfileOut["cards"]> {
  return cards.map((c) => {
    // A card works through the END of its expiry month.
    const expired = !!(c.expMonth && c.expYear) && Date.UTC(c.expYear, c.expMonth, 1) <= now.getTime();
    const exp = c.expMonth && c.expYear ? `${String(c.expMonth).padStart(2, "0")}/${c.expYear}` : "?";
    return { brand: c.brand, last4: c.last4, exp, expired, disabled: !c.enabled };
  });
}

export async function checkCardFormClient(raw: CardFormInput, deps: CardFormDeps, opts: { dryRun?: boolean } = {}): Promise<CardFormResult> {
  const now = (deps.now ?? (() => new Date()))();
  const email = normEmail(raw.email);
  const p10 = phone10(raw.phone);
  const notes: string[] = [];
  const base = { created: false, profiles: [] as ProfileOut[], moreNotListed: 0, notes };

  // The form today asks only for a full name (no email, no phone). Then there
  // is nothing safe to match or create on: only the name check below runs.
  const nameOnly = !email && !p10;

  const withCards = async (list: Array<{ c: SquareCustomer; by: ProfileOut["matchedBy"] }>): Promise<ProfileOut[]> =>
    Promise.all(list.slice(0, MAX_LISTED).map(async ({ c, by }) => {
      let cards: ProfileOut["cards"] = null;
      try { cards = cardsOut(await deps.listCards(c.id), now); } catch { /* shown as "could not read cards" */ }
      return { id: c.id, name: c.name, email: c.email, phone: c.phone ?? null, link: SQUARE_PROFILE_URL(c.id), matchedBy: by, cards };
    }));

  // 1 + 2: email exact, then phone. A search that FAILS stops everything:
  // creating a profile after a failed search is how duplicates are made.
  // One exception (Valeria Vidal, 12/09/2026: "…@gmail.clm"): Square refuses to
  // even search an email it calls invalid. That is a typo in the form, not a
  // failed search, so the phone and name checks still run. Nothing is ever
  // created from a refused email (step 4 below).
  let emailRefused = false;
  let byEmail: SquareCustomer[] = [];
  if (email) {
    try {
      byEmail = (await deps.searchByEmail(email)).filter((c) => normEmail(c.email) === email);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (!/INVALID_VALUE/i.test(msg) || !/email/i.test(msg)) throw e;
      emailRefused = true;
      notes.push(`Her email looks mistyped (${email}), so Square was searched by phone and name only.`);
    }
  }
  const byPhone = p10 ? (await deps.searchByPhone(p10)).filter((c) => phone10(c.phone) === p10) : [];
  const hits = new Map<string, { c: SquareCustomer; by: ProfileOut["matchedBy"] }>();
  for (const c of byEmail) hits.set(c.id, { c, by: "email" });
  for (const c of byPhone) hits.set(c.id, hits.has(c.id) ? { c, by: "email+phone" } : { c, by: "phone" });
  if (hits.size) {
    const list = [...hits.values()];
    return { ...base, status: list.length === 1 ? "found" : "several", profiles: await withCards(list), moreNotListed: Math.max(0, list.length - MAX_LISTED) };
  }

  // 3: name / business only. Never a match, but never create next to one either.
  const nk = nameKey(raw.name), bk = bizKey(raw.company);
  const all = await deps.listAll();
  const named: Array<{ c: SquareCustomer; by: ProfileOut["matchedBy"] }> = [];
  for (const c of all.customers) {
    if (nk && nk.includes(" ") && nameKey(c.name) === nk) named.push({ c, by: "name" });
    else if (bk.length >= 4 && (bizKey(c.company) === bk || bizKey(c.name) === bk)) named.push({ c, by: "business" });
  }
  if (named.length) {
    return { ...base, status: "possible_name", profiles: await withCards(named), moreNotListed: Math.max(0, named.length - MAX_LISTED) };
  }
  if (all.truncated) notes.push("Square has more profiles than the name check reads, so a same-name profile could exist.");
  if (nameOnly) {
    notes.push("The form gave no email and no phone, so no profile was created. Find her in Square by hand.");
    return { ...base, status: "nothing_to_match" };
  }

  if (emailRefused) {
    notes.push("No profile was created, because the email is not usable. Find her in Square by hand.");
    return { ...base, status: "nothing_to_match" };
  }

  // 4: nothing → one new empty profile.
  if (opts.dryRun) return { ...base, status: "dry_would_create" };
  const parts = raw.name.split(/\s+/).filter(Boolean);
  const args = {
    givenName: parts[0] || undefined,
    familyName: parts.slice(1).join(" ") || undefined,
    email: email || undefined,
    phone: p10 ? (String(raw.phone).trim().startsWith("+") ? String(raw.phone).replace(/[^\d+]/g, "") : `+1${p10}`) : undefined,
    company: raw.company || undefined,
    note: "Created by the dashboard from the card-on-file form.",
    idempotencyKey: idempotencyKey(email, p10),
  };
  let created: SquareCustomer;
  try {
    created = await deps.create(args);
  } catch (e) {
    // Square refuses a phone it calls invalid (seen live 12/08/2026 with a
    // 555-01xx number). With an email, make the profile without the phone.
    if (!email || !args.phone || !/phone/i.test(e instanceof Error ? e.message : "")) throw e;
    created = await deps.create({ ...args, phone: undefined, idempotencyKey: idempotencyKey(email, "") });
    notes.push("Square did not accept her phone number, so the profile has no phone.");
  }
  return {
    ...base, status: "new", created: true,
    profiles: [{ id: created.id, name: created.name, email: created.email, phone: created.phone ?? null, link: SQUARE_PROFILE_URL(created.id), matchedBy: "new", cards: [] }],
  };
}

/** The short Slack text (plain text, shown under the card message). */
export function slackText(input: CardFormInput, r: CardFormResult): string {
  const who = input.name || input.email || input.phone || "client";
  const cardLine = (p: ProfileOut) =>
    p.cards === null ? "Cards: could not read"
      : p.cards.length === 0 ? "Cards: none on file"
        : "Cards: " + p.cards.map((c) => `${c.brand} ••${c.last4} exp ${c.exp}${c.expired ? " (EXPIRED)" : ""}${c.disabled ? " (disabled)" : ""}`).join(" · ");
  const block = (p: ProfileOut) => `${p.name} (${p.matchedBy})\n${p.link}\n${cardLine(p)}`;
  const more = r.moreNotListed ? `\n+ ${r.moreNotListed} more not listed` : "";
  const notes = r.notes.length ? `\n${r.notes.join(" ")}` : "";
  switch (r.status) {
    case "found":
      return `🟩 Square: FOUND ${who} by ${r.profiles[0].matchedBy}\n${r.profiles[0].link}\n${cardLine(r.profiles[0])}${notes}`;
    case "several":
      return `🟨 Square: FOUND ${r.profiles.length + r.moreNotListed} profiles for ${who}. Nothing created. Pick one:\n${r.profiles.map(block).join("\n")}${more}${notes}`;
    case "possible_name":
      return `🟧 Square: possible match by name for ${who} (no match by email or phone). Nothing created. Check:\n${r.profiles.map(block).join("\n")}${more}${notes}`;
    case "new":
      return `🟦 Square: NEW profile created for ${who}\n${r.profiles[0].link}\nCards: none on file${notes}`;
    case "dry_would_create":
      return `Square: ${who} not found (test run, nothing created).${notes}`;
    default:
      return `⚠️ Square: ${who} not found by name.${notes}`;
  }
}

/** Route secret: derived from CRON_SECRET, so the value pasted into the GHL
 *  workflow opens only this route and never the cron routes. */
export function cardFormSecret(): string | null {
  const base = process.env.CRON_SECRET;
  if (!base) return null;
  return createHash("sha256").update(`card-form-square:${base}`).digest("hex").slice(0, 40);
}

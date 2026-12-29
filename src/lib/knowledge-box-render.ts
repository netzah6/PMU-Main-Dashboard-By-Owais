import { KNOWLEDGE_TEMPLATE } from "@/lib/knowledge-box-template";

/* One studio's "CC - PMU Knowledge (AI)" text (owner, approved 11/29–11/30/2026).

   The AI answer list lives in ONE custom value per studio. The shared CloseBot
   Global Prompt only adds the chip {{custom_values.cc__pmu_knowledge_ai}};
   chips INSIDE a custom value do not resolve, so each studio's box must carry
   its own names, fee, prices, hours, touch-up, results, areas and address
   written in. This file turns the studio's own GHL values into that text.

   It is a line-for-line port of the 11/30 rollout generator
   (_wbdata/kb/rollout_1130/build_values.py, the one that built the 86 texts
   the owner approved) — same fallbacks, same wording — so the hourly job and
   the new-studio step write exactly what the rollout prepared. Pure: no GHL,
   no database (tests: knowledge-box.test.ts).

   Never written: a text that still holds a {{...}}, an [artist name]-style
   marker, a snapshot placeholder (❓ 🫴 📍 🧳 👩, "V3 ONLY", "UNRESOLVED"), no
   studio name, or a size far from the template's — `unsafe` says why. */

export type BotKind = "slay" | "picute" | "nsp";
export type KbLocation = { name?: string | null; address?: string | null; city?: string | null; state?: string | null; postalCode?: string | null };
/** The studio's custom values by key ("cc__owners_name", "offer", …). */
export type KbValues = Record<string, string | null | undefined>;
export type KbField = { status: string; value: string; note: string };
/* A studio-specific change the owner asked for: each line of the rendered
   text that starts with `startsWith` becomes `line` (a prefix that matches no
   line blocks the write — the template moved under it). */
export type KbOverride = { why: string; lines: Array<{ startsWith: string; line: string }> };
export type KbRender = {
  text: string;
  artist: string;                 // first name used ("" = "your artist")
  studio: string;
  fields: Record<string, KbField>;
  coreGaps: string[];             // core fields not OK (text uses the approved fallback)
  softGaps: string[];
  /* A price value that could not be read safely (two prices, letters in the
     number, not a plausible price…): its line uses the fallback wording, no
     number, and the job result lists it here so the team fixes the value. */
  warnings: string[];
  unsafe: string | null;          // set → never write this text
};

export const KB_NAME = "CC - PMU Knowledge (AI)";
export const KB_KEY = "cc__pmu_knowledge_ai";
export const TEMPLATE = KNOWLEDGE_TEMPLATE;

// ── Python-compatible string helpers (the generator was Python) ─────────────
/* str.isspace() characters: Python's strip()/split()/\s use these. */
const PY_WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const S = `[${PY_WS}]`;
const WS_RUN = new RegExp(`${S}+`);
const WS_ALL = new RegExp(S, "g");
const escCls = (chars: string) => chars.replace(/[\]\\^-]/g, "\\$&");
const strip = (s: string, chars?: string) => {
  const c = chars === undefined ? PY_WS : escCls(chars);
  return s.replace(new RegExp(`^[${c}]+|[${c}]+$`, "g"), "");
};
const rstrip = (s: string, chars: string) => s.replace(new RegExp(`[${escCls(chars)}]+$`), "");
const pySplit = (s: string) => s.split(WS_RUN).filter(Boolean);
/* Python's str.replace: every occurrence, no "$&"-style patterns in the new text. */
const rep = (s: string, from: string, to: string) => s.split(from).join(to);

export const PH_RE = /❓|\u{1FAF4}|\u{1F4CD}|\u{1F9F3}|\u{1F469}|V3 ONLY|UNRESOLVED|\{\{/iu;
const EMPTY_WORDS = new Set(["", "n/a", "na", "none", "non", "nom", "null", "-", "tbd"]);

export function clean(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = rep(rep(rep(rep(rep(String(v), " ", " "), "‎", ""), "‏", ""), "\t", " "), "", " | ");
  return strip(s.replace(/[  ]+/g, " "));
}

function statusBasic(v: unknown, missingKey = false): [string, string] {
  if (missingKey) return ["empty", "custom value key missing"];
  const c = clean(v);
  if (EMPTY_WORDS.has(strip(c.toLowerCase(), "."))) return ["empty", ""];
  if (PH_RE.test(c)) return ["placeholder", "snapshot placeholder text"];
  return ["OK", ""];
}

/* ── Prices ──────────────────────────────────────────────────────────────────
   A price value becomes ONE dollar amount, or nothing. The first version took
   the first 2-5 digit run, so "$1,200" became "$200" with status OK (review,
   11/30/2026). Now:
     - thousands separators and cents are understood: "$1,200", "1,200.00",
       "$1200" → "$1,200"; "$297.00" → "$297"; "$297.50" → "$297.50";
     - words around ONE clear price stay allowed, as before ("$399 includes 2
       visits 5 weeks apart" → "$399"; small counts like 2 and 5 are not
       prices);
     - anything still unclear gives NO number, and a `problem` saying why:
       two different prices ("$297 / $447", "$297-$347", "$297 until 12/31"),
       letters touching the number ("4OO", "$1.2k", "300ish"), words that
       change what the number means ("per", "each", "from", "starting",
       "off", "$299+"...), a number written in an unclear way ("1.200",
       "12,00"), or a number that is not a plausible price (under $10 or over
       $9,999).
   The caller then uses the line's approved fallback wording (consultation /
   first visit / "the fee") and the render lists a warning. */
export type PriceParse = { price: string | null; problem: string | null };
const PRICE_MIN = 10, PRICE_MAX = 9_999;
const NUM_TOKEN = new RegExp(`(\\$${S}*)?(\\d(?:[\\d,.]*\\d)?)`, "g");
const QUALIFIER = /\b(per|each|every|from|starting|starts|up ?to|and up|or more|min|minimum|max|maximum|off|save|discount|discounted|was|reg|regular|normally|plus)\b|\d\s*\+/i;
const fmtMoney = (n: number) => {
  const whole = Math.floor(n), cents = Math.round((n - whole) * 100);
  const w = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `$${w}${cents ? `.${String(cents).padStart(2, "0")}` : ""}`;
};
export function parsePrice(raw: string): PriceParse {
  const v = raw || "";
  type Tok = { text: string; dollar: boolean; value: number | null; glued: boolean };
  const toks: Tok[] = [];
  for (const m of v.matchAll(NUM_TOKEN)) {
    const start = m.index ?? 0, end = start + m[0].length;
    const t = m[2];
    const value = /^\d{1,3}(,\d{3})+(\.\d\d)?$/.test(t) || /^\d+(\.\d\d)?$/.test(t) ? Number(t.replace(/,/g, "")) : null;
    const dollar = !!m[1] || v[end] === "$";
    const glued = /[a-z]/i.test(v[start - 1] ?? "") || /[a-z]/i.test(v[end] ?? "");
    toks.push({ text: m[0].trim(), dollar, value, glued });
  }
  if (!toks.length) return { price: null, problem: null };   // no number at all: the caller's "no dollar amount"
  const dollars = toks.filter((t) => t.dollar);
  const big = (t: Tok) => t.dollar || t.value === null || t.value >= PRICE_MIN;
  // Letters on a number that could be the price ("4OO", "$1.2k", "300ish"); a small count next to a $ price ("2nd") is fine.
  const glued = toks.find((t) => t.glued && (!dollars.length || big(t)));
  if (glued) return { price: null, problem: `letters touch the number '${glued.text}'` };
  const bad = toks.find((t) => t.value === null);
  if (bad) return { price: null, problem: `the number '${bad.text}' is written in an unclear way` };
  // With a $ amount, only $ amounts are prices; a second plausible bare number next to it is unclear.
  const cands = dollars.length ? dollars : toks.filter(big);
  const others = dollars.length ? toks.filter((t) => !t.dollar && big(t)) : [];
  if (!cands.length) return { price: null, problem: `'${v}' is not a plausible price (under $${PRICE_MIN})` };
  const distinct = [...new Set(cands.map((t) => t.value))];
  if (distinct.length > 1 || others.length) return { price: null, problem: "two different numbers in one value" };
  if (QUALIFIER.test(v)) return { price: null, problem: `a word changes what the number means ('${(QUALIFIER.exec(v)?.[0] ?? "").trim()}')` };
  const n = distinct[0] as number;
  if (n < PRICE_MIN || n > PRICE_MAX) return { price: null, problem: `${fmtMoney(n)} is not a plausible price` };
  return { price: fmtMoney(n), problem: null };
}
const num = (p: string) => parseInt(p.replace(/[$,]/g, ""), 10);
function zipOf(a: string): string | null {
  const m = [...(a || "").matchAll(/\b(\d{5})\b/g)];
  return m.length ? m[m.length - 1][1] : null;
}

/* The template lines the renderer replaces. Each must be in the template
   exactly once (checked on every render — a template edit that moves one
   blocks every write instead of leaving an unfilled line). */
export const TEMPLATE_LINES = {
  names: '- Put the real names in place of [artist name] and [studio name]. If the artist\'s name is empty or a placeholder, say "your artist".',
  fee: "- One reservation fee per visit (the fee amount in the prompt), even for 2 areas; each person books her own time; the time is hers once the fee is paid. Guests and kids are welcome.",
  deal: '- Any deal she asks about (Black Friday, holiday, new year, military, senior, Groupon, coupon, or keeping the discount for a later date): "Yes! The special is on right now: brows are [today\'s brows price] instead of [the normal brows price]. Booking now locks it in, even for a later date." Take both prices from the Pricing line in the prompt. If those prices are placeholders, say: "Great question! Your consultation is free, and you only need the fee today to hold your spot." Never invent a deal.',
  hours: "- Hours: Tuesday to Saturday, 10 AM to 6 PM. Give them, then offer times.",
  touch: '- Touch-up, only if asked: "The touch-up is a separate quick visit about 6-8 weeks after your first session. It isn\'t in the price, but it\'s a quick way to perfect your look!" Give its price only if the prompt has a real one.',
  price: "- Price: the brows price for both brows (normally the original price). Had PMU before: use a 'had PMU' price only if the prompt gives one.",
  payplan: "- Payment plans, Afterpay, Klarna, financing: never promise one. 'To book, you only need the fee today, and the rest is paid at your appointment, so you have time to plan for it.'",
  toomuch: "- Too much right now: 'I totally understand. You only need the fee now to hold your spot, and the rest is paid at your appointment.'",
  lips: "- Lips or eyeliner: the exact price is set at her free consultation, before anything starts, and the fee goes toward it.",
  cheaper: "- Found cheaper: 'I hear you. I guess we're chatting because you love my brow style, right? My brows last [how long results last] and I stand behind my results.'",
  adprice: "- Ad showed another price: give today's brows price (normally the original price).",
  late: "- Running late: 'Thanks for letting us know, drive safe!' Can't find us: give the full address.",
  rtouch: "- Touch-up: a separate quick visit once healed, not in the price; give its price only if the prompt has one, else she gets it at her first visit. Always add that it's a quick way to perfect her look.",
  lasts: "- Lasts: always the 'how long results last' value; a quick refresh when it fades. It doesn't wash off and fades slowly.",
  otherhdr: "OTHER SERVICES (only what the studio's services list shows; the list means areas only, and technique questions follow the technique rule)",
  notlisted: "- Not listed: 'Right now I can book you for permanent makeup here, and you can ask [artist name] about other services at your visit.'",
  removal: "- Removal listed: several sessions, weeks apart; plan and price at the free consultation. Not listed: full removal is hard, which is why looks are designed soft and natural.",
  special: "- Scalp (if listed): 2 to 3 sessions, a week or two apart. Scars or stretch marks (if listed): fully healed first, often a year or more. Areola (if listed): wait for the surgeon's OK; some insurance helps after a mastectomy.",
  classes: "- Classes: 'Right now I'm here to help with appointments, and you can ask [artist name] about classes at your visit.'",
  years: "- Pictures or website: the Instagram link. Years: the artist has done permanent makeup for the years in the prompt; licensed or insured: give the years and say she can ask about training at the visit.",
  areyou: "- 'Are you the artist?': 'I'm the booking assistant for [studio name], and [artist name] will take care of you.' Bot or scam: 'I'm the virtual booking assistant for [studio name]. It's a real studio, and you can see the work here:' plus the Instagram link. Never deny being AI.",
} as const;

/** Template lines that are not in the template exactly once ([] = template OK). */
export function templateProblems(tpl: string = TEMPLATE): string[] {
  return Object.entries(TEMPLATE_LINES).filter(([, l]) => tpl.split(l).length - 1 !== 1).map(([k]) => k);
}

const AREA_MAP: Array<[string, RegExp]> = [
  ["brows", /brow|microblad|microblaid|microshad|ombre|combo|nano/i],
  ["lips", /lip/i],
  ["eyeliner", /eyeliner|liner/i],
  ["scalp", /scalp|smp/i],
  ["scars", /scar|stretch/i],
  ["areola", /areola/i],
  ["removal", /removal/i],
];
const NICE: Record<string, string> = { brows: "brows", lips: "lips", eyeliner: "eyeliner", scalp: "scalp", scars: "scar camouflage", areola: "areola", removal: "tattoo removal" };

export const CORE_FIELDS = ["owner_name", "studio_name", "deposit", "brows_price_new", "offer", "hours", "first_touchup_time", "results_last", "services", "address"] as const;
export const SOFT_FIELDS = ["lips_price", "eyeliner_price", "touchup_price", "brows_price_had_pmu", "years_in_business", "ig_link"] as const;

/** fieldKey "{{ custom_values.cc__owners_name }}" → "cc__owners_name". */
export function cvKeyOf(fieldKey: unknown): string {
  const k = String(fieldKey ?? "");
  const m = /^\{\{\s*custom_values\.([^\s}]+)\s*\}\}$/.exec(k.trim());
  return m ? m[1] : rep(rep(k, "{{ custom_values.", ""), " }}", "");
}
/** The custom-values list as {key: value}; a later duplicate key wins (as the generator's dict did). */
export function valuesByKey(list: Array<{ fieldKey?: unknown; key?: unknown; value?: unknown }>): KbValues {
  const m: KbValues = {};
  for (const v of list) m[cvKeyOf(v.fieldKey ?? v.key)] = v.value === null || v.value === undefined ? null : String(v.value);
  return m;
}

/** Why a text must never be written, or null. */
export function unsafeReason(t: string, studio: string): string | null {
  if (!studio.trim()) return "no studio name (Business Name and the GHL location name are both empty)";
  if (/\{\{|\}\}/.test(t)) return "a {{...}} chip is left in the text (chips inside a custom value do not resolve)";
  const marker = /\[(artist name|studio name|how long results last|today's brows price|the normal brows price)\]/.exec(t);
  if (marker) return `the marker ${marker[0]} is left in the text`;
  if (PH_RE.test(rep(t, "shows ❓ or 🫴, says UNRESOLVED", ""))) return "a snapshot placeholder (❓ 🫴 📍 🧳 👩, V3 ONLY or UNRESOLVED) is in the text";
  if (/\bundefined\b|\bNaN\b|\bnull\b|\bNone\b/.test(t)) return "a broken value (undefined / NaN / null / None) is in the text";
  if (t.length < 8_000 || t.length > 20_000) return `the text is ${t.length} characters (expected about 14,000)`;
  return null;
}

/* ── The render ───────────────────────────────────────────────────────────── */
export function renderKnowledgeBox(input: { values: KbValues; location: KbLocation; bot: BotKind; override?: KbOverride | null; template?: string }): KbRender {
  const c = input.values;
  const L = input.location ?? {};
  const nsp = input.bot === "nsp";
  const TPL = input.template ?? TEMPLATE;
  const has = (k: string) => Object.prototype.hasOwnProperty.call(c, k);
  const get = (k: string) => (has(k) ? c[k] : null);
  const F: Record<string, [string, string, string]> = {};
  const warnings: string[] = [];
  /* One price value (only read when its status is OK — a placeholder or an
     empty value keeps its own status). An unclear one → null + a warning. */
  const price = (label: string, raw: string): PriceParse => {
    const p = parsePrice(raw);
    if (p.problem) warnings.push(`${label} '${raw}': ${p.problem} — the box uses the fallback wording, no number`);
    return p;
  };

  // ---- owner name
  const hasKey = has("cc__owners_name");
  let [st, note] = statusBasic(get("cc__owners_name"), !hasKey);
  let owner = clean(get("cc__owners_name"));
  if (st !== "OK") {
    const alt = clean(get("cc__owners_name_v3"));
    if (alt && statusBasic(alt)[0] === "OK") {
      note = (note ? note + "; " : "") + "name only in 'cc__owners_name_v3' (prompt chip cc__owners_name is empty/missing); text uses it";
      owner = alt;
    } else owner = "";
  }
  const artist = owner ? (pySplit(owner.replace(/\(.*?\)/g, ""))[0] ?? "") : "";
  F.owner_name = [st, owner, note];

  // ---- studio name
  const bn = rstrip(clean(get("business_name")), ".");
  const ln = strip(rstrip(clean(L.name).replace(new RegExp(`${S}*-${S}*ad account${S}*$`, "i"), ""), "."));
  const low = (s: string) => rep(s.toLowerCase(), "’", "'");
  let studio: string;
  if (bn && statusBasic(bn)[0] === "OK") {
    if (!low(ln).includes(low(bn)) && !low(bn).includes(low(ln))) {
      F.studio_name = ["suspicious", ln, `Business Name value '${bn}' does not match the GHL location name '${clean(L.name)}'; text uses the location name`];
      studio = ln;
    } else { studio = bn; F.studio_name = ["OK", bn, ""]; }
  } else { studio = ln; F.studio_name = ["empty", ln, "Business Name empty; used location name"]; }

  // ---- deposit
  [st, note] = statusBasic(get("cc__deposit_amount_"), !has("cc__deposit_amount_"));
  const depP = st === "OK" ? price("fee (Deposit Amount)", clean(get("cc__deposit_amount_"))) : null;
  const dep = depP?.price ?? null;
  if (st === "OK" && !dep) { st = "suspicious"; note = depP?.problem ?? "no dollar amount"; }
  F.deposit = [st, dep ?? "", note];
  const feeWord = dep ? `the ${dep} fee` : "the fee";

  // ---- brows prices
  const bdRaw = clean(get("cc__price_for_brows__v3")), boRaw = clean(get("cc__original_price_for_brows__v3"));
  const [s1, n1] = statusBasic(bdRaw), [s2, n2] = statusBasic(boRaw);
  const bdP = s1 === "OK" ? price("brows price", bdRaw) : null, boP = s2 === "OK" ? price("brows original price", boRaw) : null;
  let bd = bdP?.price ?? null, bo = boP?.price ?? null;
  note = "";
  if (s1 === "OK" && s2 === "OK" && bd && bo) {
    st = "OK";
    if (/[a-z]/i.test(bdRaw + boRaw)) { st = "suspicious"; note = `price field has extra text ('${bdRaw}' / '${boRaw}')`; }
    else if (!bdRaw.startsWith("$") || !boRaw.startsWith("$")) note = "missing $ sign (formatted in text)";
    if (num(bd) > num(bo)) { st = "suspicious"; note = "discounted price is higher than the original"; }
  } else {
    st = s1 !== "OK" ? s1 : s2;
    if (st === "OK") st = "suspicious";
    note = n1 || n2 || bdP?.problem || boP?.problem || "no dollar amount";
    bd = bo = null;
  }
  F.brows_price_new = [st, bd ? `${bd} / ${bo}` : "", note];

  // ---- had PMU
  const hdRaw = clean(get("cc__discounted_price_brows_had_pmu__v3")), hoRaw = clean(get("cc__original_price_brows_had_pmu__v3"));
  const hs = statusBasic(hdRaw)[0];
  const hdP = hs === "OK" ? price("had-PMU brows price", hdRaw) : null;
  const hoP = statusBasic(hoRaw)[0] === "OK" ? price("had-PMU brows original price", hoRaw) : null;
  const hd = hdP?.price ?? null, ho = hoP?.price ?? null;
  const hProblem = hdP?.problem ?? hoP?.problem ?? null;
  if (hs === "OK" && hd && ho && bd) {
    if (hd === bd && ho === bo) F.brows_price_had_pmu = ["same_as_new", `${hd} / ${ho}`, "same as new-brows price (may be a copy; text says same price)"];
    else F.brows_price_had_pmu = ["OK", `${hd} / ${ho}`, ""];
  } else if (hs === "OK" && hProblem) F.brows_price_had_pmu = ["suspicious", "", hProblem];
  else F.brows_price_had_pmu = [hs !== "OK" ? hs : "empty", "", ""];

  // ---- services → areas
  const svc = clean(get("cc__services_that_the_pmu_artist_offer"));
  let [sst, snote] = statusBasic(svc);
  let areas = sst === "OK" ? AREA_MAP.filter(([, rx]) => rx.test(svc)).map(([a]) => a) : [];
  if (sst === "OK" && !areas.includes("brows")) {
    sst = "suspicious";
    snote = `services list '${svc}' has no brows, but the studio has brows prices and a brows funnel; text adds brows - check`;
    areas = ["brows", ...areas];
  }
  if (sst !== "OK" && !areas.length) areas = ["brows"];
  F.services = [sst, areas.join(", "), snote || `from '${svc}'`];

  // ---- lips / eyeliner
  const areaPrice = (keyD: string, keyO: string, area: string): [[string, string, string], [string, string] | null] => {
    const dr = clean(get(keyD)), orr = clean(get(keyO));
    const st0 = statusBasic(dr)[0];
    if (!areas.includes(area)) return [["not_listed", "", "area not in services list"], null];
    const dP = st0 === "OK" ? price(`${area} price`, dr) : null;
    const oP = statusBasic(orr)[0] === "OK" ? price(`${area} original price`, orr) : null;
    const d = dP?.price ?? null, o = oP?.price ?? null;
    if (dP?.problem) return [["suspicious", "", dP.problem], null];
    if (st0 !== "OK" || !d) return [[st0 !== "OK" ? st0 : "empty", "", ""], null];
    if (oP?.problem) return [["suspicious", `${d} / ?`, oP.problem], null];
    if (bd && d === bd && o === bo) return [["suspicious", `${d} / ${o}`, "same as brows price (copied)"], null];
    // The generator printed the original as-is; a missing one would have read "None" (never happened, 11/30).
    if (!o) return [["suspicious", `${d} / ?`, "no original price"], null];
    return [["OK", `${d} / ${o}`, ""], [d, o]];
  };
  const [lipsF, lipsP] = areaPrice("cc__discounted_price_lips__v3", "cc__original_price_lips__v3", "lips");
  const [eyeF, eyeP] = areaPrice("cc__discounted_price_eyeliner__v3", "cc__original_price_eyeliner__v3", "eyeliner");
  F.lips_price = lipsF; F.eyeliner_price = eyeF;

  // ---- offer
  const offRaw = clean(get("offer"));
  let [ost, onote] = statusBasic(offRaw);
  let off = offRaw;
  if (ost === "OK") {
    off = strip(rep(rep(off.replace(/[\u{1F534}\u{1F7E2}\u{1F535}⭐️✨]/gu, ""), "[", ""), "]", ""));
    if (off.includes("(")) {
      const paren = /\(.*?\)/.exec(off);
      if (paren) { onote = `internal note in offer removed: '${paren[0]}'`; off = strip(off.replace(new RegExp(`${S}*\\(.*?\\)`, "g"), "")); }
    }
    if (off !== offRaw && !onote) onote = "emoji/brackets removed from offer";
    const m = new RegExp(`\\$?(\\d{1,3}(?:,\\d{3})+|\\d{2,4})${S}*off`, "i").exec(off);
    if (m && bd && bo && num(bo) - num(bd) !== num(m[1])) {
      ost = "suspicious";
      onote = `offer says $${m[1]} off, but brows prices differ by $${num(bo) - num(bd)} (${bd} vs ${bo})`;
    } else if (onote) ost = "OK";
  }
  if (ost === "OK" && /model/i.test(off)) onote = (onote ? onote + "; " : "") + "offer is a MODELS price; the AI quotes it to every lead as the special (same as the live prompt today) - check";
  F.offer = [ost, off, onote];
  const kit = new RegExp(`after${S}*care kit`, "i").test(off);

  // ---- hours
  const hrRaw = get("cc__business_open_hours");
  let [hst, hnote] = statusBasic(hrRaw);
  let hr = rep(clean(hrRaw), "\n", " | ");
  hr = rstrip(strip(hr.replace(new RegExp(`${S}*\\|${S}*`, "g"), " | "), " |"), ".");
  if (hst === "OK" && /open 24 hours/i.test(hr)) { hst = "suspicious"; hnote = "says 'Open 24 hours' every day (Google listing text?)"; }
  if (hst === "OK" && !/\d/.test(hr)) { hst = "suspicious"; hnote = "no times in hours"; }
  F.hours = [hst, hst === "OK" ? hr : "", hnote];

  // ---- first touch-up time + price
  const ttRaw = clean(get("cc__when_is_the_first_touchup"));
  let [tst, tnote] = statusBasic(ttRaw);
  const tm = new RegExp(`(\\d+)${S}*[-–]${S}*(\\d+)${S}*weeks`, "i").exec(ttRaw);
  const tt = tm ? `${tm[1]}-${tm[2]} weeks` : "";
  let tpExtra: string | null = null;
  let tpExtraBad: string | null = null;
  if (tst === "OK" && !tt) { tst = "suspicious"; tnote = `not a time: '${ttRaw}'`; }
  if (tst === "OK" && /\$/.test(ttRaw)) tnote = `also holds a price: '${ttRaw}'`;
  if (/\$/.test(ttRaw)) {
    // Each $ amount read on its own ("$150-$275" is a range here, said as one); any unclear one → none used.
    const amounts = [...ttRaw.matchAll(new RegExp(`\\$${S}*\\d(?:[\\d,.]*\\d)?[a-z]?`, "gi"))].map((x) => parsePrice(x[0]));
    const badAmt = amounts.find((p) => !p.price);
    if (badAmt) tpExtraBad = badAmt.problem ?? "unclear";
    const r = badAmt ? [] : amounts.map((p) => p.price as string);
    tpExtra = r.length ? (r.length >= 2 ? `between ${r[0]} and ${r[1]}` : r[0]) : null;
  }
  F.first_touchup_time = [tst, tt || "6-8 weeks (fallback = shared prompt default)", tnote];
  const ttUsed = tst === "OK" && tt ? tt : "6-8 weeks";

  const tprRaw = clean(get("cc__touchup_price_v3"));
  let [pst, pnote] = statusBasic(tprRaw);
  const tprP = pst === "OK" ? price("touch-up price", tprRaw) : null;
  let tpr = tprP?.price ?? null;
  if (pst === "OK" && !tpr) { pst = "suspicious"; pnote = tprP?.problem ? `${tprP.problem}: '${tprRaw}'` : `no dollar amount: '${tprRaw}'`; }
  if (tpr && bo && tpr === bo) { pst = "suspicious"; pnote = `touch-up price ${tprRaw} equals the brows original price (copy?)`; tpr = null; }
  if (pst !== "OK" && tpExtra) { pnote = `touch-up price field ${pst === "empty" ? "empty" : pst}; price taken from the touch-up TIME field: '${ttRaw}'`; pst = "OK*"; tpr = tpExtra; }
  // The time field's $ amount stands in only when the price field has none; an unclear one is not used.
  if (pst !== "OK" && pst !== "OK*" && tpExtraBad) warnings.push(`touch-up price inside the touch-up time '${ttRaw}': ${tpExtraBad} — the box uses the fallback wording, no number`);
  if (tpr && !tprRaw.startsWith("$") && pst === "OK") pnote = "missing $ sign (formatted in text)";
  F.touchup_price = [pst, tpr ?? "", pnote];
  if (/includes? 2 visits|touch.?up (is )?included|includ\w* (the )?touch/i.test(`${bdRaw} ${tprRaw} ${clean(get("cc__extra_notes_v3"))}`)) {
    F.touchup_price = ["conflict", tpr ?? "", "studio value says the price INCLUDES the touch-up (2 visits); owner rule says not included - owner decision"];
  }

  // ---- results last
  const rlRaw = clean(get("cc__how_long_results_last_v3"));
  const [rst, rnote0] = statusBasic(rlRaw, !has("cc__how_long_results_last_v3"));
  let rnote = rnote0;
  const rl = rst === "OK" ? rlRaw.replace(new RegExp(`${S}*-${S}*`, "g"), "-") : "2-3 years";
  if (rst !== "OK") rnote = (rnote ? rnote + "; " : "") + "fallback 2-3 years (shared prompt rule)";
  F.results_last = [rst, rl, rnote];

  // ---- years
  const yrRaw = clean(get("cc__years_in_business"));
  let [yst, ynote] = statusBasic(yrRaw);
  let yfix = false;
  if (yst === "OK") {
    const n = new RegExp(`^(\\d+)${S}*(years?)?\\.?$`, "i").exec(yrRaw);
    if (n && (n[1] === "20" || n[1] === "5")) { yst = "suspicious"; ynote = `'${yrRaw}' is a common default (24x '20', 18x '5' on 11/29); not verified`; }
    else if (!/\d/.test(yrRaw)) { yst = "suspicious"; ynote = `not a number: '${yrRaw}'`; yfix = true; }
    else if (yrRaw.toLowerCase().replace(WS_ALL, "") === rlRaw.toLowerCase().replace(WS_ALL, "")) { yst = "suspicious"; ynote = `'${yrRaw}' equals the results-last value (copied?)`; yfix = true; }
  } else yfix = true;
  F.years_in_business = [yst, yrRaw, ynote];

  // ---- address
  const la = [strip(clean(L.address), " ,"), strip(clean(L.city), " ,"), strip(`${clean(L.state)} ${clean(L.postalCode)}`)].filter(Boolean).join(", ");
  const faRaw = clean(get("full_business_address"));
  let [ast, anote] = statusBasic(faRaw);
  let addr = "";
  if (ast === "OK") {
    const zf = zipOf(faRaw), zl = zipOf(la);
    if (zf && zl && zf !== zl) { ast = "suspicious"; anote = `Full Business Address '${faRaw}' does not match the GHL location address '${la}' (the prompt uses the location address); no address written`; }
    else if (!zf) { addr = la; anote = "Full Business Address has no ZIP; text uses the GHL location address"; }
    else addr = faRaw;
  } else if (la) { addr = la; anote = (anote ? anote + "; " : "") + "text uses the GHL location address"; }
  F.address = [ast, addr, anote];

  // ---- IG link (report only)
  const ig = clean(get("ig_business_page_link"));
  let [ist, inote] = statusBasic(ig);
  if (ist === "OK" && !ig.toLowerCase().includes("instagram.com")) { ist = "suspicious"; inote = `not an Instagram link: ${ig.slice(0, 60)}`; }
  F.ig_link = [ist, ist === "OK" ? ig : "", inote];

  // ================= build text =================
  const fields: Record<string, KbField> = Object.fromEntries(Object.entries(F).map(([k, v]) => [k, { status: v[0], value: v[1], note: v[2] }]));
  const coreGaps = CORE_FIELDS.filter((f) => F[f][0] !== "OK");
  const softGaps = SOFT_FIELDS.filter((f) => !["OK", "OK*", "same_as_new", "not_listed"].includes(F[f][0]));
  const broken = templateProblems(TPL);
  if (broken.length) return { text: "", artist, studio, fields, coreGaps, softGaps, warnings, unsafe: `the template no longer has these lines exactly once: ${broken.join(", ")}` };

  const T = TEMPLATE_LINES;
  let t = TPL;
  const an = artist || "your artist";
  t = rep(t, T.names, artist ? `- The artist is ${artist} and the studio is ${studio}.` : `- The studio is ${studio}. The artist's name is not set here, so always say "your artist".`);
  t = rep(t, T.fee, rep(T.fee, "(the fee amount in the prompt)", dep ? `(${feeWord})` : "(the fee amount in the prompt)"));

  let deal: string;
  const DEAL_HEAD = "- Any deal she asks about (Black Friday, holiday, new year, military, senior, Groupon, coupon, or keeping the discount for a later date):";
  if (nsp || !bd) {
    const dealQ = kit
      ? "Yes! The special is on right now: a free consultation and a free aftercare kit. Booking now locks it in, even for a later date."
      : "Great question! Your consultation is free, and you only need the fee today to hold your spot.";
    deal = nsp ? `${DEAL_HEAD} "${dealQ}" Never give a dollar price, and never invent a deal.` : `${DEAL_HEAD} "${dealQ}" Never invent a deal.`;
  } else {
    const extra = kit ? ", plus a free aftercare kit" : "";
    deal = `${DEAL_HEAD} "Yes! The special is on right now: brows are ${bd} instead of ${bo}${extra}. Booking now locks it in, even for a later date." Never invent a deal.`;
  }
  if ((ost === "OK" || ost === "suspicious") && off && !nsp) {
    const offTxt = rstrip(off.replace(/\bOFF\b/g, "off"), ".!? ");
    deal += ` This studio's current special is: ${offTxt}.`;
  }
  t = rep(t, T.deal, deal);

  t = rep(t, T.hours, F.hours[0] === "OK"
    ? `- Hours: ${hr}. Give them, then offer times.`
    : "- Hours (not set for this studio): never guess hours. Say: \"Openings change week to week, so here are the earliest times I have!\" Then offer times.");

  const tq = `"The touch-up is a separate quick visit about ${ttUsed} after your first session. It isn't in the price, but it's a quick way to perfect your look!"`;
  const tpOk = !!tpr && (F.touchup_price[0] === "OK" || F.touchup_price[0] === "OK*");
  t = rep(t, T.touch, nsp
    ? `- Touch-up, only if asked: ${tq} Never give its price; she gets it at her free consultation.`
    : tpOk ? `- Touch-up, only if asked: ${tq} Its price is ${tpr}; give it only if she asks the price.`
      : `- Touch-up, only if asked: ${tq} If she asks its price: she gets it at her first visit.`);

  let priceL: string;
  if (nsp || !bd) {
    priceL = nsp
      ? "- Price: never give a dollar price here; her exact price is set at her free consultation, before anything starts, and the fee goes toward it."
      : "- Price: the brows price is not set here; her exact price is set at her free consultation, before anything starts, and the fee goes toward it.";
  } else {
    const hp = F.brows_price_had_pmu;
    const had = hp[0] === "OK" ? ` Had PMU before: ${hp[1].split(" / ")[0]} (normally ${hp[1].split(" / ")[1]}).`
      : hp[0] === "same_as_new" ? " Had PMU before: the same brows price."
        : " Had PMU before: the same brows price, and the artist checks the old work at the visit.";
    priceL = `- Price: brows are ${bd} for both brows (normally ${bo}).${had}`;
  }
  t = rep(t, T.price, priceL);

  const consult = "the exact price is set at her free consultation, before anything starts, and the fee goes toward it";
  const parts: string[] = [];
  for (const [area, p, label] of [["lips", lipsP, "Lips"], ["eyeliner", eyeP, "Eyeliner"]] as const) {
    if (!areas.includes(area)) parts.push(`${label}: not one of this studio's areas; use the 'Not listed' line below.`);
    else if (p && !nsp) parts.push(`${label}: ${p[0]} (normally ${p[1]}), and the fee goes toward it.`);
    else parts.push(`${label}: ${consult}.`);
  }
  t = rep(t, T.lips, parts[0].startsWith("Lips: the exact") && parts[1].startsWith("Eyeliner: the exact") ? T.lips : `- ${parts.join(" ")}`);

  t = rep(t, T.cheaper, rep(T.cheaper, "[how long results last]", rl));
  if (nsp) t = rep(t, T.adprice, "- Ad showed another price: her exact price is set at her free consultation, before anything starts.");
  else if (bd) t = rep(t, T.adprice, `- Ad showed another price: give today's brows price, ${bd} (normally ${bo}).`);
  t = rep(t, T.late, rep(T.late, "give the full address.", addr ? `give the full address: ${addr}.` : "give the full address from the prompt."));
  t = rep(t, T.rtouch, nsp
    ? `- Touch-up: a separate quick visit about ${ttUsed} after the first session, once healed, not in the price; she gets its price at her free consultation. Always add that it's a quick way to perfect her look.`
    : tpOk ? `- Touch-up: a separate quick visit about ${ttUsed} after the first session, once healed, not in the price; its price is ${tpr}. Always add that it's a quick way to perfect her look.`
      : `- Touch-up: a separate quick visit about ${ttUsed} after the first session, once healed, not in the price; she gets its price at her first visit. Always add that it's a quick way to perfect her look.`);
  t = rep(t, T.lasts, `- Lasts: always say ${rl}; a quick refresh when it fades. It doesn't wash off and fades slowly.`);

  /* Payment plans (owner, 12/02/2026; Valeria Vidal asked 11/28): the AI
     says "we have payment plans available" ONLY where the studio's own
     "CC - Payment Plans (V3)🔵" value is filled (the team may list what it
     accepts there, but the AI never names a plan — owner 12/02). Empty, "no", "none"
     or a placeholder → the approved "never promise one" line stays. */
  const pp = paymentPlansOf(c);
  const ppRaw = Object.keys(c).filter((k) => /^cc__payment_plans/.test(k)).map((k) => clean(c[k])).find((v) => statusBasic(v)[0] === "OK") ?? "";
  if (!pp && ppRaw && !/^(no|none|nope|not offered|not available|we don'?t|do not|don'?t)\b/i.test(ppRaw)) {
    warnings.push(`payment plans '${ppRaw.slice(0, 60)}': too long or has brackets — the AI keeps "never promise one"; write a short list like "Afterpay, Klarna"`);
  }
  /* Owner 12/02: never name WHICH plans — only that plans are available. */
  if (pp) t = rep(t, T.payplan, "- Payment plans, Afterpay, Klarna, financing: this studio offers payment plans. Say only: 'Yes, we have payment plans available! You'll get all the details at your appointment.' If she asks more (which company, how it works), keep it short: every detail is explained at her appointment. Never name a plan or company.");
  /* Owner 12/29/2026 (INBOX 340: a lead "over my budget… I'll save and wait for another promotion"
     got only the fee, then a goodbye): where the studio offers plans, a woman who steps back over
     price hears the same approved plans sentence (owner 12/02: that sentence only). */
  if (pp) t = rep(t, T.toomuch, "- Too much right now, over her budget, saving up, or waiting for a promotion or payday: before any goodbye, say 'I totally understand! Good news, we have payment plans available, and you'll get all the details at your appointment. You only need the fee now to hold your spot.' Never name a plan or company.");

  t = rep(t, T.otherhdr, `OTHER SERVICES (this studio's areas: ${areas.map((a) => NICE[a]).join(", ")}. These are areas only, and technique questions follow the technique rule)`);
  t = rep(t, T.notlisted, rep(T.notlisted, "[artist name]", an));
  t = rep(t, T.removal, areas.includes("removal")
    ? "- Removal (listed): several sessions, weeks apart; plan and price at the free consultation."
    : "- Removal (not listed): full removal is hard, which is why looks are designed soft and natural.");
  const sp: string[] = [];
  if (areas.includes("scalp")) sp.push("Scalp: 2 to 3 sessions, a week or two apart.");
  if (areas.includes("scars")) sp.push("Scars or stretch marks: fully healed first, often a year or more.");
  if (areas.includes("areola")) sp.push("Areola: wait for the surgeon's OK; some insurance helps after a mastectomy.");
  t = rep(t, T.special + "\n", sp.length ? `- ${sp.join(" ")}\n` : "");
  t = rep(t, T.classes, rep(T.classes, "[artist name]", an));
  if (yfix) t = rep(t, T.years, `- Pictures or website: the Instagram link. Years or licensed or insured: never give a number of years; say she can ask ${an} about her training and experience at the visit, and share the Instagram link to see the work.`);
  t = rep(t, T.areyou, rep(rep(T.areyou, "[studio name]", studio), "[artist name]", an));

  // ---- studio-specific overrides (owner decisions)
  let unsafe: string | null = null;
  if (input.override) {
    const lines = t.split("\n");
    for (const o of input.override.lines) {
      let hit = 0;
      for (let i = 0; i < lines.length; i++) if (lines[i].startsWith(o.startsWith)) { lines[i] = o.line; hit++; }
      if (!hit) unsafe = `override "${o.startsWith}" matches no line (the template changed under it)`;
    }
    t = lines.join("\n");
  }
  return { text: t, artist, studio, fields, coreGaps, softGaps, warnings, unsafe: unsafe ?? unsafeReason(t, studio) };
}

/* The studio's payment-plan value ("cc__payment_plans_v3", the key GHL
   gives "CC - Payment Plans (V3)🔵"; any key starting cc__payment_plans is
   read, the first non-empty wins) as a short list for the AI, or null when
   the studio offers none. "Yes - Klarna" → "Klarna"; a bare "yes" →
   "payment plans". Over 120 characters → null (a sentence, not a list;
   the team shortens it). */
export function paymentPlansOf(values: KbValues): string | null {
  const keys = Object.keys(values).filter((k) => /^cc__payment_plans/.test(k)).sort();
  for (const k of keys) {
    const raw = clean(values[k]);
    if (statusBasic(raw)[0] !== "OK") continue;
    if (/^(no|none|nope|not offered|not available|we don'?t|do not|don'?t)\b/i.test(raw)) return null;
    let v = rstrip(raw.replace(/^yes\b[\s,:;.!-]*/i, ""), ".!?;, ");
    if (!v) v = "payment plans";
    if (v.length > 120 || /\{\{|\[|\]/.test(v)) return null;
    return v;
  }
  return null;
}

/** Line-level change summary: lines only in the new text (+) and only in the old one (-). */
export function lineDiff(oldText: string, newText: string, max = 12): { added: number; removed: number; lines: string[] } {
  const a = oldText.split("\n"), b = newText.split("\n");
  const count = (ls: string[]) => { const m = new Map<string, number>(); for (const l of ls) m.set(l, (m.get(l) ?? 0) + 1); return m; };
  const onlyIn = (ls: string[], other: Map<string, number>) => ls.filter((l) => { const n = other.get(l) ?? 0; if (n > 0) { other.set(l, n - 1); return false; } return true; });
  const removed = onlyIn(a, count(b));
  const added = onlyIn(b, count(a));
  const cut = (s: string) => (s.length > 700 ? `${s.slice(0, 697)}...` : s);
  return { added: added.length, removed: removed.length, lines: [...removed.map((l) => `- ${cut(l)}`), ...added.map((l) => `+ ${cut(l)}`)].slice(0, max) };
}

import { STATE_NAMES } from "@/lib/geocode";

/* Studio address rules, no server code (used by the address check, the
   Alerts tab card and the new-studio setup). See src/lib/address-check.ts for
   the owner rules (11/28/2026). */

export type AddrFields = { address: string; city: string; state: string; postalCode: string };

const CODES = new Set(Object.values(STATE_NAMES).concat("DC", "PR"));
const NAMES: Record<string, string> = { ...STATE_NAMES, "district of columbia": "DC", "puerto rico": "PR" };

export const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim();
export const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Exactly what the texts print today: a plain join of the 4 fields. */
export function printedLine(f: AddrFields): string {
  return `${f.address ?? ""}, ${f.city ?? ""} ${f.state ?? ""} ${f.postalCode ?? ""}`;
}

export function fieldsOf(loc: Record<string, unknown>): AddrFields {
  return { address: String(loc.address ?? ""), city: String(loc.city ?? ""), state: String(loc.state ?? ""), postalCode: String(loc.postalCode ?? "") };
}

export const sameFields = (a: AddrFields, b: AddrFields) =>
  a.address === b.address && a.city === b.city && a.state === b.state && a.postalCode === b.postalCode;

export const memoryLine = (f: AddrFields) => [f.address, f.city, f.state, f.postalCode].map(clean).join("|").toLowerCase();

/** A state field as a 2-letter code, or "" when it is not one. */
export function stateCode(s: string): string {
  const v = clean(s).replace(/\./g, "");
  if (v.length === 2 && CODES.has(v.toUpperCase())) return v.toUpperCase();
  return NAMES[v.toLowerCase()] ?? "";
}

export type AddressVerdict = {
  /** What to save, when the fix is safe to suggest (null = no change or needs a person). */
  suggested: AddrFields | null;
  /** Plain-words list of what was fixed in the suggestion. */
  fixes: string[];
  /** Plain-words list of what only a person can fix. */
  needsPerson: string[];
};

/* Words that end a street (or a unit) — the only things allowed right before
   a repeated city that has no comma in front of it ("742 Mill St. Reno"). */
const STREET_END = /(?:\b(?:st|street|rd|road|ave|av|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|ter|terrace|hwy|highway|pkwy|parkway|cir|circle|trl|trail|way|wy|plaza|plz|sq|square|loop|pike|tpke|turnpike|fwy|freeway|expy|row|run|pt|point|xing|crossing)\.?|\b(?:ste|suite|unit|apt|bldg|building|room|rm)\.?\s*#?\s*[A-Za-z0-9-]+\.?|\d[A-Za-z]?|#\s*[A-Za-z0-9-]+)$/i;

/* The conservative cleanup (owner 11/28/2026; tightened after the 11/28
   review, which showed cutting any trailing state-looking word broke
   "45 Oak Ct" in CT and "2nd Fl" in FL). It removes ONE tail at the end of
   the street line, and only when that tail clearly repeats the studio's OWN
   fields:
     "…, City, ST 12345"  "… City ST 12345"  "…, City, ST"  "… City ST"
     "…, City 12345"      "…, ST 12345"      "…, City" (comma)  "…St City"
   (+ an optional ", USA" / "United States" after it). The city must match
   the city field and start a new part (after a comma or right after a street
   word / unit number), the state must match the state field, the zip the
   zip field. Nothing is ever filled in or guessed: an empty field is for a
   person. Spacing alone is ignored. */
export function checkAddress(cur: AddrFields): AddressVerdict {
  const fixes: string[] = [];
  const needsPerson: string[] = [];
  const raw = { address: clean(cur.address), city: clean(cur.city), state: clean(cur.state), postalCode: clean(cur.postalCode) };
  let address = raw.address.replace(/\s*,(\s*,)+/g, ",").replace(/^[\s,]+|[\s,]+$/g, "");
  const city = raw.city.replace(/^[\s,]+|[\s,]+$/g, "");
  let state = raw.state;
  const zip = raw.postalCode;
  const hadEmptyPart = /,\s*,/.test(raw.address);

  // State as its 2-letter code ("Texas" → "TX", "tx" → "TX").
  const code = stateCode(state);
  if (state && code && code !== state) { fixes.push(`state written as "${code}"`); state = code; }

  // The ONE repeated tail.
  const z5 = /^\d{5}/.test(zip) ? zip.slice(0, 5) : "";
  const stateAlts = code ? [code, ...Object.entries(NAMES).filter(([, c]) => c === code).map(([n]) => n)] : [];
  const ST = stateAlts.length ? `(?:${stateAlts.map(esc).join("|")})\\.?` : "";
  const CITY = city ? esc(city) : "";
  const ZIP = z5 ? `${z5}(?:-\\d{4})?` : "";
  const COUNTRY = `(?:[\\s,]+(?:usa|u\\.s\\.a?\\.?|us|united states(?: of america)?)\\.?)?`;
  const SEP = `[\\s,]+`;
  const tails: string[] = [];
  if (CITY && ST && ZIP) tails.push(`${CITY}${SEP}${ST}${SEP}${ZIP}`);
  if (CITY && ST) tails.push(`${CITY}${SEP}${ST}`);
  if (CITY && ZIP) tails.push(`${CITY}${SEP}${ZIP}`);
  let cut = "";
  for (const t of tails) {
    const m = address.match(new RegExp(`^(.*?)([\\s,]+)${t}${COUNTRY}[\\s,.]*$`, "i"));
    if (m && m[1] && (/,/.test(m[2]) || STREET_END.test(m[1]) || /\b(n|s|e|w|ne|nw|se|sw)\.?$/i.test(m[1]))) { cut = m[1]; break; }
  }
  if (!cut && ST && ZIP) {
    // "…, ST 12345" without the city — the state must be set off by a comma.
    const m = address.match(new RegExp(`^(.*?),\\s*${ST}${SEP}${ZIP}${COUNTRY}[\\s,.]*$`, "i"));
    if (m && m[1]) cut = m[1];
  }
  if (!cut && CITY) {
    // The city alone: after a comma, or right after a street word / unit
    // number ("5967 Ball Rd. Cypress", "…Ste 17 Henderson") — never after a
    // direction ("15000 N Scottsdale" is a street).
    const m = address.match(new RegExp(`^(.*?)([\\s,]+)${CITY}[\\s,.]*$`, "i"));
    if (m && m[1] && (/,/.test(m[2]) || STREET_END.test(m[1]))) cut = m[1];
  }
  if (!cut && ST && hadEmptyPart) {
    // "2332 Poplar Dr, , OR" — a state left after an empty part.
    const m = address.match(new RegExp(`^(.*?),\\s*${ST}[\\s,.]*$`, "i"));
    if (m && m[1]) cut = m[1];
  }
  if (cut && CITY) {
    // "…Ste 4 Austin, TX 78701" cut down to "…Ste 4 Austin": the city is still
    // repeated — take it off too (same rule as the city alone).
    const m = cut.replace(/[\s,]+$/, "").match(new RegExp(`^(.*?)([\\s,]+)${CITY}[\\s,.]*$`, "i"));
    if (m && m[1] && (/,/.test(m[2]) || STREET_END.test(m[1]))) cut = m[1];
  }
  if (cut) {
    const left = cut.replace(/[\s,]+$/, "");
    // Keep at least a house number and a word.
    if (/\d/.test(left) && /[A-Za-z]/.test(left)) { address = left; fixes.push("removed the city/state/zip typed twice in the street line"); }
  }
  if (!fixes.length) fixes.push("removed an extra comma");

  // What only a person can fix.
  if (!address || !/\d/.test(address)) needsPerson.push("the street line has no house number");
  if (/\b(ste|suite|unit|apt)\.?\s*$|#\s*$/i.test(address)) needsPerson.push("the suite has no number");
  if (/\b[A-Za-z]{2}\.?\s+\d{5}\b/.test(address)) needsPerson.push("the street line seems to hold a second address");
  if (!city) needsPerson.push("the city is empty");
  else if (/,|\d|#|\b(ste|suite|unit|apt|bldg|building|room|rm)\b/i.test(city) || /\s(?:[A-Z]{2})$/.test(city) && stateCode(city.split(" ").pop() ?? "")) needsPerson.push(`the city field holds more than the city ("${city}")`);
  else if (/^(?![NSEW]\s)[A-Za-z]\s+\S/.test(city)) needsPerson.push(`the city starts with a stray letter ("${city}")`);
  if (!state) needsPerson.push("the state is empty");
  else if (!stateCode(state)) needsPerson.push(`the state "${state}" is not a US state`);
  if (!zip) needsPerson.push("the zip is empty");
  else if (!/^\d{5}(-\d{4})?$/.test(zip)) needsPerson.push(`the zip "${zip}" is not 5 digits`);

  const next: AddrFields = { address, city, state, postalCode: zip };
  /* Spacing alone ("Phoenix  AZ", "Street , City") is not worth a card: it
     barely shows in a text. Only real fixes count. */
  const squash = (x: string) => x.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
  const real = (Object.keys(next) as (keyof AddrFields)[]).some((k) => squash(next[k]) !== squash(String(cur[k] ?? "")));
  return { suggested: real && !needsPerson.length ? next : null, fixes: real ? fixes : [], needsPerson };
}

/* The studio's own typed address ("street, city, ST zip") split into the 4
   Business Profile fields WITHOUT rewording anything: the suite, the street
   direction and the typed zip stay exactly as typed (the old setup rebuilt
   the street from a map lookup and dropped suites: "100 N 3rd St, Suite 503"
   became "100 N 3rd St"). `hintCity` (from a map lookup) is only used to find
   where the city starts when the text has no commas. null = not splittable. */
export function splitTypedAddress(raw: string, hintCity = ""): AddrFields | null {
  let s = clean(raw).replace(/[\s,]*\b(united states( of america)?|usa|u\.s\.a\.?)\.?\s*$/i, "");
  const z = s.match(/[\s,]+(\d{5})(?:-\d{4})?\.?\s*$/);
  if (!z || z.index === undefined) return null;
  const zip = z[1];
  s = s.slice(0, z.index);
  const words = s.split(/[\s,]+/);
  let state = "";
  for (let n = Math.min(3, words.length - 2); n >= 1 && !state; n--) {
    const tail = words.slice(-n).join(" ");
    const c = stateCode(tail);
    if (c) { state = c; s = s.replace(new RegExp(`[\\s,]+${esc(tail)}\\.?\\s*$`), ""); }
  }
  if (!state) return null;
  s = s.replace(/[\s,]+$/, "");
  const hint = clean(hintCity);
  const comma = s.lastIndexOf(",");
  const commaCity = comma > 0 ? s.slice(comma + 1).trim() : "";
  const unitLike = /\d|#|\b(ste|suite|unit|apt|bldg|building|room|rm|fl|floor)\b/i;
  let city = "";
  let street = "";
  if (commaCity && !unitLike.test(commaCity) && (!hint || commaCity.toLowerCase() === hint.toLowerCase())) {
    city = commaCity; street = s.slice(0, comma);
  } else if (hint && s.length > hint.length && s.toLowerCase().endsWith(hint.toLowerCase())) {
    /* The map says where the city starts ("…, Ste B Austin", "…Rd Mesa"):
       accept only when what is left ends like a street or a unit, so a street
       NAMED after the city ("1555 Camino Del Mar" in Del Mar) is never cut. */
    const before = s.slice(0, s.length - hint.length);
    const left = before.replace(/[\s,]+$/, "");
    if (!/[\s,]$/.test(before) || !(/,\s*$/.test(before) || STREET_END.test(left))) return null;
    city = s.slice(s.length - hint.length); street = left;
  } else return null;
  street = street.replace(/[\s,]+$/, "");
  if (!street || !/\d/.test(street) || !city || /\d/.test(city)) return null;
  return { address: street, city, state, postalCode: zip };
}

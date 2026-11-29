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

export const memoryLine = (f: AddrFields) => [f.address, f.city, f.state, f.postalCode].map(clean).join("|");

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
const STREET_END = /(?:\b(?:st|street|rd|road|ave|av|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|ter|terrace|hwy|highway|pkwy|parkway|cir|circle|trl|trail|way|wy|plaza|plz|sq|square|loop|pike|tpke|turnpike|fwy|freeway|expy|row|run|pt|point|xing|crossing)\.?|\b(?:ste|suite|unit|apt|bldg|building|room|rm)\.?\s*#?\s*[A-Za-z0-9&-]+\.?|\b\d+(?:st|nd|rd|th)\s+(?:fl|floor)\.?|\b(?:fl|floor)\.?\s*\d+|\d[A-Za-z]?|#\s*[A-Za-z0-9-]+)$/i;

/* What is left of a street line after a cut must still be a street: a house
   number AND a name word that is not just a direction or a lone suffix
   ("15000 N", "100 Plaza", "45A" are not streets). */
const DIRS = /^(n|s|e|w|ne|nw|se|sw|north|south|east|west)\.?$/i;
const SUFFIX_ONLY = /^(st|street|rd|road|ave|av|avenue|blvd|boulevard|dr|drive|ln|lane|ct|court|pl|place|ter|terrace|hwy|highway|pkwy|parkway|cir|circle|trl|trail|way|wy|plaza|plz|sq|square|loop|pike|fwy|freeway|row|run|pt|point)\.?$/i;
function keepsStreet(left: string): boolean {
  const words = left.replace(/,/g, " ").split(/\s+/).filter(Boolean);
  const num = words.findIndex((w) => /\d/.test(w));
  if (num < 0) return false;
  const name = words.slice(num + 1).filter((w) => !DIRS.test(w));
  if (!name.length) return /[A-Za-z]{2,}/.test(words.slice(0, num).join(" ")); // "Highway 1" style: words before the number
  return !(name.length === 1 && SUFFIX_ONLY.test(name[0]));
}
/* Loose "same city" test: case, periods, hyphens, apostrophes ignored;
   St/Saint, Ft/Fort, Mt/Mount treated alike. */
const cityWords = (s: string) => s.toLowerCase().replace(/[.'’-]/g, " ").split(/\s+/).filter(Boolean)
  .map((w) => ({ saint: "st", fort: "ft", mount: "mt" } as Record<string, string>)[w] ?? w);
/* Split "street … City" at the city when the last 1-4 words ARE the city
   (loosely: "St Petersburg" = "Saint Petersburg", "Winston Salem" =
   "Winston-Salem"). Returns [street, typed city] or null. */
export function cutTrailingCity(s: string, city: string): [string, string] | null {
  const toks = s.split(" ");
  for (let k = 1; k <= Math.min(4, toks.length - 1); k++) {
    const tail = toks.slice(-k).join(" ").replace(/^,+/, "");
    if (sameCity(tail.replace(/[,]+$/, ""), city)) return [toks.slice(0, -k).join(" "), tail.replace(/[,]+$/, "")];
  }
  return null;
}
export function sameCity(a: string, b: string): boolean {
  const x = cityWords(a), y = cityWords(b);
  return x.length > 0 && x.length === y.length && x.every((w, i) => w === y[i]);
}
export function endsWithCity(street: string, city: string): boolean {
  const s = cityWords(street.replace(/,/g, " "));
  const c = cityWords(city);
  if (!c.length || s.length <= c.length) return false;
  return c.every((w, i) => s[s.length - c.length + i] === w);
}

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

  // The ONE repeated tail. Every candidate cut must leave a real street.
  const z5 = /^\d{5}/.test(zip) ? zip.slice(0, 5) : "";
  const stateAlts = code ? [code, ...Object.entries(NAMES).filter(([, c]) => c === code).map(([n]) => n)] : [];
  const ST = stateAlts.length ? `(?:${stateAlts.map(esc).join("|")})\\.?` : "";
  const CITY = city ? esc(city) : "";
  const ZIP = z5 ? `${z5}(?:-\\d{4})?` : "";
  const COUNTRY = `(?:[\\s,]+(?:usa|u\\.s\\.a?\\.?|us|united states(?: of america)?)\\.?)?`;
  const SEP = `[\\s,]+`;
  const DIR_END = /\b(n|s|e|w|ne|nw|se|sw)\.?$/i;
  /* A state written as a word that could be a street suffix ("Bristol Ct" in
     CT, "Monroe La" in LA) only counts when it is set off by a comma or
     written in capitals. */
  const stateOk = (tok: string, sepBefore: string) => tok.length > 3 || /,/.test(sepBefore) || tok.replace(/\./g, "") === tok.replace(/\./g, "").toUpperCase();
  const candidates: string[] = [];
  const tryTail = (re: RegExp, guard: (m: RegExpMatchArray) => boolean) => {
    const m = address.match(re);
    if (m && m[1] && guard(m)) candidates.push(m[1]);
  };
  if (CITY && ST && ZIP) tryTail(new RegExp(`^(.*?)([\\s,]+)${CITY}${SEP}${ST}${SEP}${ZIP}${COUNTRY}[\\s,.]*$`, "i"),
    (m) => /,/.test(m[2]) || STREET_END.test(m[1]) || DIR_END.test(m[1]));
  if (CITY && ST) tryTail(new RegExp(`^(.*?)([\\s,]+)${CITY}([\\s,]+)(${ST})${COUNTRY}[\\s,.]*$`, "i"),
    (m) => (/,/.test(m[2]) || STREET_END.test(m[1]) || DIR_END.test(m[1])) && stateOk(m[4], m[3]));
  if (CITY && ZIP) tryTail(new RegExp(`^(.*?)([\\s,]+)${CITY}${SEP}${ZIP}${COUNTRY}[\\s,.]*$`, "i"),
    (m) => /,/.test(m[2]) || STREET_END.test(m[1]) || DIR_END.test(m[1]));
  // "…, ST 12345" without the city — the state must be set off by a comma.
  if (ST && ZIP) tryTail(new RegExp(`^(.*?),\\s*${ST}${SEP}${ZIP}${COUNTRY}[\\s,.]*$`, "i"), () => true);
  /* The city alone: after a comma, or right after a street word / unit
     number ("5967 Ball Rd. Cypress", "…Ste 17 Henderson") — never after a
     direction ("15000 N Scottsdale" is a street). */
  if (CITY) tryTail(new RegExp(`^(.*?)([\\s,]+)${CITY}[\\s,.]*$`, "i"), (m) => /,/.test(m[2]) || STREET_END.test(m[1]));
  // "2332 Poplar Dr, , OR" — a state left after an empty part.
  if (ST && hadEmptyPart) tryTail(new RegExp(`^(.*?),\\s*${ST}[\\s,.]*$`, "i"), () => true);

  let cut = "";
  for (const c of candidates) {
    let left = c.replace(/[\s,]+$/, "");
    // "…Ste 4 Austin, TX 78701" cut down to "…Ste 4 Austin": take the city
    // off too when it is clearly a repeat (same rule as the city alone).
    if (CITY) {
      const m = left.match(new RegExp(`^(.*?)([\\s,]+)${CITY}[\\s,.]*$`, "i"));
      if (m && m[1] && (/,/.test(m[2]) || STREET_END.test(m[1])) && keepsStreet(m[1].replace(/[\s,]+$/, ""))) left = m[1].replace(/[\s,]+$/, "");
    }
    if (keepsStreet(left)) { cut = left; break; }
  }
  if (cut) {
    /* Half fixes go to a person instead of a suggestion:
       - the street still ends with the city ("123 Broadway Austin" — or a
         street really named after it, "1555 Camino Del Mar");
       - the last comma part is another place name, not a street or unit
         ("123 Main St, Round Rock" when the city field says Austin). */
    const lastPart = cut.includes(",") ? cut.slice(cut.lastIndexOf(",") + 1).trim() : "";
    if (city && endsWithCity(cut, city)) needsPerson.push("the street line may still end with the city (or the street is named after it) — check and fix by hand");
    else if (lastPart && !/\d/.test(lastPart) && !STREET_END.test(lastPart) && !/\b(ste|suite|unit|apt|bldg|building|room|rm|fl|floor)\b/i.test(lastPart)) needsPerson.push(`the street line ends with a place name ("${lastPart}") — check and fix by hand`);
    else { address = cut; fixes.push("removed the city/state/zip typed twice in the street line"); }
  }
  if (!cut && city && endsWithCity(address, city) && !needsPerson.length) needsPerson.push("the street line may end with the city (or the street is named after it) — check and fix by hand");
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
  const z = s.match(/[\s,]+(\d{5}(?:-\d{4})?)\.?\s*$/);
  if (!z || z.index === undefined) return null;
  const zip = z[1]; // as typed, ZIP+4 kept
  s = s.slice(0, z.index);
  const hint = clean(hintCity);
  const words = s.split(/[\s,]+/);
  let state = "";
  for (let n = Math.min(3, words.length - 2); n >= 1 && !state; n--) {
    const tail = words.slice(-n).join(" ");
    const c = stateCode(tail);
    if (!c) continue;
    /* A spelled-out state with no comma before it and no map hint may be
       the end of the city ("Fort Washington 20744" is not Washington state). */
    const sep = (s.match(new RegExp(`([\\s,]+)${esc(tail)}\\.?\\s*$`)) ?? [])[1] ?? "";
    if (tail.replace(/\./g, "").length > 2 && !hint && !/,/.test(sep)) continue;
    state = c; s = s.replace(new RegExp(`[\\s,]+${esc(tail)}\\.?\\s*$`), "");
  }
  if (!state) return null;
  s = s.replace(/[\s,]+$/, "");
  const comma = s.lastIndexOf(",");
  const commaCity = comma > 0 ? s.slice(comma + 1).trim() : "";
  const unitLike = /\d|#|\b(ste|suite|unit|apt|bldg|building|room|rm|fl|floor)\b/i;
  let city = "";
  let street = "";
  if (commaCity && !unitLike.test(commaCity) && (!hint || sameCity(commaCity, hint))) {
    city = commaCity; street = s.slice(0, comma);
  } else if (hint && cutTrailingCity(s, hint)) {
    /* The map says where the city starts ("…, Ste B Austin", "…Rd Mesa",
       "…Ave NE Atlanta"): accept only when what is left ends like a street,
       a unit or a direction AND is still a whole street, so a street NAMED
       after the city ("1555 Camino Del Mar" in Del Mar, "15000 N
       Scottsdale") is never cut. */
    const [before, typedCity] = cutTrailingCity(s, hint)!;
    const left = before.replace(/[\s,]+$/, "");
    if (!(/,\s*$/.test(before) || STREET_END.test(left) || /\b(n|s|e|w|ne|nw|se|sw)\.?$/i.test(left)) || !keepsStreet(left)) return null;
    city = typedCity; street = left;
  } else return null;
  street = street.replace(/[\s,]+$/, "");
  if (!street || !/\d/.test(street) || !city || /\d/.test(city)) return null;
  return { address: street, city, state, postalCode: zip };
}

/* When the typed address can't be split cleanly, the setup still keeps the
   studio's OWN street text (suite, floor, direction and all): everything
   before the map's city, or — if the city isn't there — everything before
   the typed state/zip. The zip is taken only when typed LAST (a 5-digit
   house number is never a zip). The address check then flags whatever is
   left for a person. */
export function typedStreetFallback(raw: string, mapCity: string): { address: string; postalCode: string } {
  let s = clean(raw).replace(/[\s,]*\b(united states( of america)?|usa|u\.s\.a\.?)\.?\s*$/i, "");
  let postalCode = "";
  const z = s.match(/[\s,]+(\d{5}(?:-\d{4})?)\.?\s*$/);
  if (z && z.index !== undefined) { postalCode = z[1]; s = s.slice(0, z.index); }
  /* A trailing state is taken off only when it is set off by a comma or
     comes right after the map's city — "45 Oak Ct", "Peachtree St NE",
     "2nd Fl" keep their last word ("Fort Washington" is a city). */
  const c = clean(mapCity);
  const words = s.split(/[\s,]+/);
  for (let n = Math.min(3, words.length - 2); n >= 1; n--) {
    const tail = words.slice(-n).join(" ");
    if (!stateCode(tail)) continue;
    const m = s.match(new RegExp(`^(.*?)([\\s,]+)${esc(tail)}\\.?\\s*$`));
    if (!m) continue;
    if (!/,/.test(m[2]) && !(c && cutTrailingCity(m[1], c))) continue;
    s = m[1];
    break;
  }
  s = s.replace(/[\s,]+$/, "");
  // The map's city, only when it clearly starts a new part (after a comma or
  // a street word / unit): "1555 Camino Del Mar" keeps its name.
  const cutC = c ? cutTrailingCity(s, c) : null;
  if (cutC) {
    const left = cutC[0].replace(/[\s,]+$/, "");
    if ((/,\s*$/.test(cutC[0]) || STREET_END.test(left) || /\b(n|s|e|w|ne|nw|se|sw)\.?$/i.test(left)) && keepsStreet(left)) s = left;
  }
  return { address: s, postalCode };
}

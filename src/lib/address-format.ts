import { STATE_NAMES } from "@/lib/geocode";

/* Studio address rules, no server code (used by the address check, the
   Alerts tab card and the new-studio setup). See src/lib/address-check.ts for
   the owner rules (11/28/2026). */

export type AddrFields = { address: string; city: string; state: string; postalCode: string };

const CODES = new Set(Object.values(STATE_NAMES).concat("DC"));
const NAMES: Record<string, string> = { ...STATE_NAMES, "district of columbia": "DC" };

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
  const v = clean(s).replace(/\.$/, "");
  if (CODES.has(v.toUpperCase()) && v.length === 2) return v.toUpperCase();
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

/* The conservative cleanup. It only:
   - trims spaces and stray commas,
   - turns a spelled-out state into its 2-letter code,
   - cuts the city / state / zip / country that were typed AGAIN at the end
     of the street line (only when they match the studio's own fields),
   - fills an empty city/state/zip from that repeated tail.
   Everything else is reported for a person. */
export function checkAddress(cur: AddrFields): AddressVerdict {
  const fixes: string[] = [];
  const needsPerson: string[] = [];
  const raw = { address: clean(cur.address), city: clean(cur.city), state: clean(cur.state), postalCode: clean(cur.postalCode) };
  let address = raw.address.replace(/\s*,(\s*,)+/g, ",").replace(/^[\s,]+|[\s,]+$/g, "");
  const city = raw.city.replace(/^[\s,]+|[\s,]+$/g, "");
  let state = raw.state;
  let zip = raw.postalCode;

  // State: 2-letter code.
  const code = stateCode(state);
  if (state && code && code !== state) { fixes.push(`state written as "${code}"`); state = code; }

  // Cut a repeated "city, ST zip, United States" tail off the street line.
  const beforeTail = address;
  for (let guard = 0; guard < 6; guard++) {
    const prev = address;
    address = address.replace(/[\s,]*\b(united states( of america)?|usa|u\.s\.a\.?)\.?\s*$/i, "");
    const z = address.match(/[\s,]+(\d{5})(?:-\d{4})?\.?\s*$/);
    if (z && (!zip || z[1] === zip.slice(0, 5))) { if (!zip) zip = z[1]; address = address.slice(0, z.index); }
    // Longest trailing state name or code that matches the studio's state.
    const words = address.split(/[\s,]+/);
    for (let n = Math.min(3, words.length - 2); n >= 1; n--) {
      const tail = words.slice(-n).join(" ");
      const c = stateCode(tail);
      if (c && (!state || c === state)) {
        if (!state) state = c;
        address = address.replace(new RegExp(`[\\s,]+${esc(tail)}\\.?\\s*$`), "");
        break;
      }
    }
    // The city, only when it is the LAST thing on the line and a street
    // (number + a word) is left ("3189 Buford Drive" in Buford stays).
    if (city) {
      const m = address.match(new RegExp(`^(.*\\d.*?[A-Za-z].*?)[\\s,]+${esc(city)}\\.?\\s*$`, "i"));
      if (m) address = m[1];
    }
    address = address.replace(/[\s,]+$/, "");
    if (address === prev) break;
  }
  if (address !== beforeTail) fixes.push("removed the city/state/zip typed twice in the street line");
  if (!raw.postalCode && zip) fixes.push("filled the empty zip");
  if (!raw.state && state) fixes.push("filled the empty state");
  if (!fixes.length) fixes.push("removed an extra comma");

  // What only a person can fix.
  if (!address || !/\d/.test(address)) needsPerson.push("the street line has no house number");
  if (/\b(ste|suite|unit|apt)\.?\s*$|#\s*$/i.test(address)) needsPerson.push("the suite has no number");
  if (/\b[A-Za-z]{2}\.?\s+\d{5}\b/.test(address)) needsPerson.push("the street line seems to hold a second address");
  if (!city) needsPerson.push("the city is empty");
  else if (/^[A-Za-z]\s+\S/.test(city)) needsPerson.push(`the city starts with a stray letter ("${city}")`);
  if (!state) needsPerson.push("the state is empty");
  else if (!stateCode(state)) needsPerson.push(`the state "${state}" is not a US state`);
  if (!zip) needsPerson.push("the zip is empty");
  else if (!/^\d{5}(-\d{4})?$/.test(zip)) needsPerson.push(`the zip "${zip}" is not 5 digits`);

  const next: AddrFields = { address, city, state, postalCode: zip };
  /* Spacing alone ("Phoenix  AZ", "Street , City") is not worth a card: it
     barely shows in a text. Only real fixes count. */
  const squash = (s: string) => s.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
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
  let city = "";
  let street = "";
  const comma = s.lastIndexOf(",");
  const hint = clean(hintCity);
  if (comma > 0) { city = s.slice(comma + 1).trim(); street = s.slice(0, comma).trim(); }
  else if (hint && s.toLowerCase().endsWith(" " + hint.toLowerCase())) { city = s.slice(s.length - hint.length).trim(); street = s.slice(0, s.length - hint.length).trim(); }
  else return null;
  street = street.replace(/[\s,]+$/, "");
  if (!street || !/\d/.test(street) || !city || /\d/.test(city)) return null;
  return { address: street, city, state, postalCode: zip };
}

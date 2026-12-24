/* After-demo series (#179, owner 12/24/2026): the 10 texts and emails use three fill-ins
   that GHL can't work out by itself. The GHL workflow calls /api/webhooks/outreach-fill
   before each message; that route writes these three contact fields:
     - Outreach Sender: first name of the person the artist is assigned to; nobody → "Nicolas".
     - Outreach Month:  this month on days 1–20, next month from day 21 (Pacific time).
     - Outreach Place:  from her free-text "What area do you serve?" answer. A big city
       (about 200k people or more, fixed list below) → the city name. Otherwise her state or
       province by its full name. Only a zip / postal code → its state or province.
       Nothing known → "your area". Never a zip. */

export const FIELD_SENDER = "uRnCboePYFcMAwYFPemf"; // contact.outreach_sender
export const FIELD_PLACE = "keekf4vbUc3DA8byNDgd"; // contact.outreach_place
export const FIELD_MONTH = "Q6AhRd5MlCGEzt1a280s"; // contact.outreach_month

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** [month]: this month on days 1–20, next month from day 21 (Pacific time). */
export function outreachMonth(now = new Date()): string {
  const p = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "numeric", day: "numeric" }).formatToParts(now);
  const m = Number(p.find((x) => x.type === "month")?.value) - 1;
  const d = Number(p.find((x) => x.type === "day")?.value);
  return MONTHS[(d >= 21 ? m + 1 : m) % 12];
}

export function outreachSender(firstName?: string | null): string {
  const n = String(firstName ?? "").trim().split(/\s+/)[0] ?? "";
  return n ? n[0].toUpperCase() + n.slice(1) : "Nicolas";
}

export const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "Washington, DC", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  // Canada
  AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador",
  NS: "Nova Scotia", NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island",
  QC: "Quebec", SK: "Saskatchewan", YT: "Yukon",
};

/* Big cities: about the 100 biggest US cities (~200k people or more) + the 10 biggest in
   Canada. Each: shown name, state code, other spellings. Names shared with a state or a
   province (Ontario CA, Vancouver WA) or by two common cities (Springfield, Pasadena) are left out. */
const CITIES: [string, string, string[]?][] = [
  ["New York", "NY", ["new york city", "nyc", "manhattan", "brooklyn", "queens", "bronx", "staten island"]],
  ["Los Angeles", "CA", ["l.a."]], ["Chicago", "IL"], ["Houston", "TX"], ["Phoenix", "AZ"], ["Philadelphia", "PA", ["philly"]],
  ["San Antonio", "TX"], ["San Diego", "CA"], ["Dallas", "TX"], ["Jacksonville", "FL"], ["Austin", "TX"], ["Fort Worth", "TX", ["ft worth", "ft. worth"]],
  ["San Jose", "CA"], ["Columbus", "OH"], ["Charlotte", "NC"], ["Indianapolis", "IN"], ["San Francisco", "CA"], ["Seattle", "WA"],
  ["Denver", "CO"], ["Oklahoma City", "OK", ["okc"]], ["Nashville", "TN"], ["Washington, DC", "DC", ["washington dc", "washington d.c.", "washington, d.c."]],
  ["El Paso", "TX"], ["Las Vegas", "NV", ["vegas"]], ["Boston", "MA"], ["Detroit", "MI"], ["Portland", "OR"], ["Louisville", "KY"],
  ["Memphis", "TN"], ["Baltimore", "MD"], ["Milwaukee", "WI"], ["Albuquerque", "NM"], ["Tucson", "AZ"], ["Fresno", "CA"],
  ["Sacramento", "CA"], ["Mesa", "AZ"], ["Atlanta", "GA"], ["Kansas City", "MO"], ["Colorado Springs", "CO"], ["Omaha", "NE"],
  ["Raleigh", "NC"], ["Miami", "FL"], ["Virginia Beach", "VA"], ["Long Beach", "CA"], ["Oakland", "CA"], ["Minneapolis", "MN", ["mpls"]],
  ["Bakersfield", "CA"], ["Tulsa", "OK"], ["Tampa", "FL"], ["Arlington", "TX"], ["Wichita", "KS"], ["Aurora", "CO"],
  ["New Orleans", "LA"], ["Cleveland", "OH"], ["Honolulu", "HI"], ["Anaheim", "CA"], ["Henderson", "NV"], ["Orlando", "FL"],
  ["Lexington", "KY"], ["Stockton", "CA"], ["Riverside", "CA"], ["Irvine", "CA"], ["Corpus Christi", "TX"], ["Newark", "NJ"],
  ["Santa Ana", "CA"], ["Cincinnati", "OH"], ["Pittsburgh", "PA"], ["Saint Paul", "MN", ["st paul", "st. paul"]], ["Greensboro", "NC"],
  ["Jersey City", "NJ"], ["Durham", "NC"], ["Lincoln", "NE"], ["North Las Vegas", "NV"], ["Plano", "TX"], ["Anchorage", "AK"],
  ["Gilbert", "AZ"], ["Madison", "WI"], ["Reno", "NV"], ["Chandler", "AZ"], ["St. Louis", "MO", ["st louis", "saint louis"]],
  ["Chula Vista", "CA"], ["Buffalo", "NY"], ["Fort Wayne", "IN"], ["Lubbock", "TX"], ["St. Petersburg", "FL", ["st petersburg", "saint petersburg", "st pete", "st. pete"]],
  ["Toledo", "OH"], ["Laredo", "TX"], ["Port St. Lucie", "FL", ["port st lucie", "port saint lucie"]], ["Glendale", "AZ"], ["Irving", "TX"],
  ["Winston-Salem", "NC", ["winston salem"]], ["Chesapeake", "VA"], ["Garland", "TX"], ["Scottsdale", "AZ"], ["Boise", "ID"],
  ["Hialeah", "FL"], ["Frisco", "TX"], ["Richmond", "VA"], ["Cape Coral", "FL"], ["Norfolk", "VA"], ["Spokane", "WA"],
  ["Huntsville", "AL"], ["Santa Clarita", "CA"], ["Tacoma", "WA"], ["Fremont", "CA"], ["McKinney", "TX"], ["San Bernardino", "CA"],
  ["Baton Rouge", "LA"], ["Modesto", "CA"], ["Fontana", "CA"], ["Salt Lake City", "UT", ["slc"]], ["Des Moines", "IA"],
  ["Worcester", "MA"], ["Yonkers", "NY"], ["Sioux Falls", "SD"], ["Rochester", "NY"], ["Tallahassee", "FL"], ["Little Rock", "AR"],
  // Canada, 10 biggest
  ["Toronto", "ON"], ["Montreal", "QC", ["montréal"]], ["Calgary", "AB"], ["Ottawa", "ON"], ["Edmonton", "AB"], ["Winnipeg", "MB"],
  ["Mississauga", "ON"], ["Vancouver", "BC"], ["Brampton", "ON"], ["Hamilton", "ON"],
];

// US zip: first 3 digits → state. [from, to, state]
const ZIP3: [number, number, string][] = [
  [5, 5, "NY"], [10, 27, "MA"], [28, 29, "RI"], [30, 38, "NH"], [39, 49, "ME"], [50, 54, "VT"], [55, 55, "MA"], [56, 59, "VT"],
  [60, 69, "CT"], [70, 89, "NJ"], [100, 149, "NY"], [150, 196, "PA"], [197, 199, "DE"], [200, 205, "DC"], [206, 219, "MD"],
  [220, 246, "VA"], [247, 268, "WV"], [270, 289, "NC"], [290, 299, "SC"], [300, 319, "GA"], [320, 349, "FL"], [350, 369, "AL"],
  [370, 385, "TN"], [386, 397, "MS"], [398, 399, "GA"], [400, 427, "KY"], [430, 458, "OH"], [460, 479, "IN"], [480, 499, "MI"],
  [500, 528, "IA"], [530, 549, "WI"], [550, 567, "MN"], [569, 569, "DC"], [570, 577, "SD"], [580, 588, "ND"], [590, 599, "MT"],
  [600, 629, "IL"], [630, 658, "MO"], [660, 679, "KS"], [680, 693, "NE"], [700, 714, "LA"], [716, 729, "AR"], [730, 732, "OK"],
  [733, 733, "TX"], [734, 749, "OK"], [750, 799, "TX"], [800, 816, "CO"], [820, 831, "WY"], [832, 838, "ID"], [840, 847, "UT"],
  [850, 865, "AZ"], [870, 884, "NM"], [885, 885, "TX"], [889, 898, "NV"], [900, 961, "CA"], [967, 968, "HI"], [970, 979, "OR"],
  [980, 994, "WA"], [995, 999, "AK"],
];
// Canada postal code: first letter → province.
const POSTAL: Record<string, string> = {
  A: "NL", B: "NS", C: "PE", E: "NB", G: "QC", H: "QC", J: "QC", K: "ON", L: "ON", M: "ON", N: "ON", P: "ON",
  R: "MB", S: "SK", T: "AB", V: "BC", X: "NT", Y: "YT",
};

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (s: string) => new RegExp(`(^|[^a-z])${esc(s)}(?=$|[^a-z])`, "i");

// Other ways people write a state (typos, regions). Checked like full names.
const STATE_ALIASES: [string, string][] = [
  ["conneticut", "CT"], ["connecticutt", "CT"], ["long island", "NY"], ["longisland", "NY"], ["n.y", "NY"], ["n.j", "NJ"],
  ["upstate ny", "NY"], ["socal", "CA"], ["so cal", "CA"], ["norcal", "CA"], ["bay area", "CA"], ["bucks county", "PA"],
  ["rockland county", "NY"], ["westchester", "NY"], ["palm beach", "FL"], ["south florida", "FL"], ["dmv", "MD"],
];

// Full state / province names, longest first ("West Virginia" before "Virginia").
const STATE_NAMES = Object.entries(STATES)
  .filter(([c]) => c !== "DC")
  .sort((a, b) => b[1].length - a[1].length);
// Two-letter codes that are also everyday words: only trusted after a comma or at the end.
const RISKY = new Set(["IN", "OR", "ME", "OK", "HI", "DE", "LA", "PA", "MA", "AL", "CO", "ID", "MS", "MO", "NE", "OH", "SC", "WA", "ON"]);

/** First place found in the text, by position. */
function firstHit(text: string, needles: { re: RegExp; v: string }[]): string | null {
  let best: { i: number; v: string } | null = null;
  for (const n of needles) {
    const m = n.re.exec(text);
    if (m && (best === null || m.index < best.i)) best = { i: m.index, v: n.v };
  }
  return best?.v ?? null;
}

function stateIn(raw: string): string | null {
  const t = raw.replace(/\s+/g, " ");
  // Strip big-city names that contain a state name ("Virginia Beach", "Kansas City",
  // "Washington DC", "New York City") so they don't count as the state.
  let s = t;
  for (const [name, , alt] of CITIES) for (const a of [name, ...(alt ?? [])]) s = s.replace(new RegExp(word(a).source, "gi"), " ");
  const byName = firstHit(s, [...STATE_NAMES.map(([c, n]) => ({ re: word(n), v: c })), ...STATE_ALIASES.map(([a, c]) => ({ re: word(a), v: c }))]);
  if (byName) return byName;
  for (const m of t.matchAll(/(^|[,\s(])([A-Za-z]{2})\.?(?=$|[\s,).])/g)) {
    const code = m[2].toUpperCase();
    if (!STATES[code]) continue;
    const after = t.slice((m.index ?? 0) + m[0].length).trim();
    const commaBefore = m[1] === ",";
    const atEnd = after === "" || /^[,).]/.test(after);
    const upper = m[2] === code;
    if (commaBefore || atEnd || (upper && !RISKY.has(code))) return code;
  }
  return null;
}

/** [her place] from her "What area do you serve?" answer. */
export function outreachPlace(area?: string | null, contactState?: string | null): string {
  const t = String(area ?? "").trim();
  const own = String(contactState ?? "").trim();
  const ownCode = own.length === 2 && STATES[own.toUpperCase()] ? own.toUpperCase() : STATE_NAMES.find(([, n]) => n.toLowerCase() === own.toLowerCase())?.[0];
  if (!t) return ownCode ? STATES[ownCode] : "your area";
  const cityNeedles = CITIES.flatMap(([name, st, alt]) => [name, ...(alt ?? [])].map((a) => ({ re: word(a), v: `${name}|${st}` })));
  const city = firstHit(t, cityNeedles.sort((a, b) => b.re.source.length - a.re.source.length));
  const st = stateIn(t);
  if (city) {
    const [name, cst] = city.split("|");
    // "Columbus, GA" is not Columbus, Ohio: a different state wins.
    if (!st || st === cst) return name;
  }
  if (st) return STATES[st];
  const zip = /(^|\D)(\d{5})(-\d{4})?(?!\d)/.exec(t);
  if (zip) {
    const z3 = Number(zip[2].slice(0, 3));
    const hit = ZIP3.find(([a, b]) => z3 >= a && z3 <= b);
    if (hit) return STATES[hit[2]];
  }
  const postal = /(^|[^A-Za-z0-9])([ABCEGHJ-NPRSTVXY])\d[A-Za-z] ?\d[A-Za-z]\d(?![A-Za-z0-9])/i.exec(t);
  if (postal) return STATES[POSTAL[postal[2].toUpperCase()]];
  return ownCode ? STATES[ownCode] : "your area";
}

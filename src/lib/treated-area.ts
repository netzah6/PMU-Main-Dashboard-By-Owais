/* "Which Area(s) Would You Like Treated?" must hold a BODY AREA — Eyebrows,
   Lips, Eyeliner… — never a brow style. The lead's answer lands in the GHL
   contact field the texts and the AI read back to her ("send me some
   pictures of your {{area}}"), so a style name turns into nonsense.

   Owner, 12/01–12/02/2026: Beauty in the Brows' page offered ONE answer,
   "Microshading" — her ad campaign type ("Microshading Only") had been
   copied as her area at setup, because the old mapping only knew four exact
   words. Leads got "pictures of your Microshading" and answered "I have not
   had micro shading", then "Stop". Six more pages offered only styles
   (Nano / Ombre / Combo / Powder / Microblading). "Potential clients don't
   know what ombre brows, microblading, nano brows are — only eyebrows, lips,
   eyeliner. If that happens it's a red alert" (alerts.ts scanFunnelWords).

   One rule, used everywhere an area is made or saved: setup (services →
   area options), the survey seeded from the GHL field, the page's survey
   (live and frozen), the dashboard save, the answer written to the contact,
   and the words the check-in text, calendar title and emails use. */

/* A brow style for sure — any spelling seen in real sign-ups (Microblaidng,
   Microshaidng, Mircoblading, Nanoblading, Nanobrows, hairstrokes…). */
const STYLE = /\bm(?:icro|ircro|irco|icor|ciro|ikro)\s*-?\s*(?:b|sh)|ombr[eé]|\bnano(?!\s*-?\s*needl)|hair\s*-?\s*strokes?|\bphi\s*brows?|feather(?:ing|touch)?\s*brows?|fusion(?:\s*brows?)?\b|shadow\s*brows?|combination\s*brows?|\b(?:combo|powder)\s*-?\s*(?:eye)?brows?|hybrid\s*brows?|\b\d\s*d\s*brows?|micro\s*-?\s*feather|machine\s*(?:shad|brows?)/i;
/* A style only next to "brow" or on its own ("Combo", "and combo",
   "Powder"): "Combo Package" and "Powder Springs, GA" are not brows. */
const MAYBE_STYLE = /\b(?:combo|powder|shad(?:e|ed|ing))\b/i;
/* Not a brow TREATMENT, or a mixed answer that names something else — keep
   the words as they are ("Microblading Training", "Brow Lamination and
   Tint", "Brows & Lips Combo", "Nano Brows & Beauty Marks", "Microblading y
   labios", "Brow Tattoo Removal"). Whole words only: "Classic Microblading"
   is still a style. */
const KEEP_AS_IS = /\b(?:training|courses?|class(?:es)?|lamination|tint(?:ing)?|threading|wax(?:ing)?|henna|removals?|camouflage|lips?|lip\s*blush(?:ing)?|eyeliner|liner|eyes|scalp|smp|areola|lash(?:es)?|eyelash(?:es)?|freckles?|beauty\s*marks?|tattoos?|labios|needling|lift|extensions?|package|facials?|infusion|nails?|shaping)\b/i;
/* Plain eyebrow AREA words a studio may write — kept exactly as written. */
const PLAIN_BROW = /^(?:permanent\s+makeup\s+)?(?:eye\s*)?brows?$/i;

/** True when the answer is a brow style a lead may not know (→ "Eyebrows"). */
export function isBrowStyle(raw: string): boolean {
  const s = String(raw ?? "").trim();
  if (!s || KEEP_AS_IS.test(s)) return false;
  if (STYLE.test(s)) return true;
  if (!MAYBE_STYLE.test(s)) return false;
  const rest = s.replace(/\b(?:and|only|brows?|eyebrows?)\b|[&+,/()-]/gi, " ").trim();
  return /brow/i.test(s) || /^(?:combo|powder|shad(?:e|ed|ing))(?:\s+(?:combo|powder|shad(?:e|ed|ing)))*$/i.test(rest);
}

/** For the red alert: the answer names a brow style even inside a mixed
    answer kept as written ("Microblading & Lash Lift") — leads still read
    the word. A course or a removal is not a style the lead must pick. */
export function mentionsBrowStyle(raw: string): boolean {
  const s = String(raw ?? "").trim();
  return isBrowStyle(s) || (STYLE.test(s) && !/\b(?:training|courses?|class(?:es)?|removals?|facials?|infusion|nails?|shaping|needling)\b/i.test(s));
}

/** One answer → the body area: a brow style becomes "Eyebrows"; anything
    else keeps its own words exactly. */
export function areaOf(raw: string): string {
  const s = String(raw ?? "").trim();
  return isBrowStyle(s) ? "Eyebrows" : s;
}

/** A list of answers → body areas, in their first order (a page that lists
    "Lips; Eyebrows" keeps that order). A style is dropped when the list
    already has an eyebrow answer; every other answer is only dropped when
    the same words appear twice ("Eyebrows; Brow Touch Up" stays). */
export function areasOf(list: string[]): string[] {
  const out: string[] = [];
  let browFromStyle = false;
  for (const raw of list) {
    const s = String(raw ?? "").trim();
    if (!s) continue;
    if (isBrowStyle(s)) {
      if (browFromStyle || out.some((o) => PLAIN_BROW.test(o))) continue;
      out.push("Eyebrows");
      browFromStyle = true;
      continue;
    }
    if (out.some((o) => o.toLowerCase() === s.toLowerCase())) continue;
    if (browFromStyle && PLAIN_BROW.test(s)) continue; // "Nano Brows; Eyebrow" → one eyebrow answer
    out.push(s);
  }
  return out;
}

/** Find the "Which area" line of a page survey ("Question | a; b; c"). */
export function areaLineOf(surveyRaw: string): string {
  return String(surveyRaw ?? "").split(/\r?\n/).find((l) => l.includes("|") && /which\s*area/i.test(l.slice(0, l.indexOf("|")))) ?? "";
}

/** The page's survey text: only the "Which area" line's answers change;
    every other line — and a clean area line — stays byte-for-byte. */
export function surveyWithAreas(surveyRaw: string): string {
  if (!surveyRaw) return surveyRaw;
  return surveyRaw
    .split("\n")
    .map((line) => {
      const bar = line.indexOf("|");
      if (bar < 0 || !/which\s*area/i.test(line.slice(0, bar))) return line;
      const opts = line.slice(bar + 1).replace(/\r$/, "").split(";").map((o) => o.trim()).filter(Boolean);
      if (!opts.some(isBrowStyle)) return line;
      return `${line.slice(0, bar).trimEnd()} | ${areasOf(opts).join("; ")}${line.endsWith("\r") ? "\r" : ""}`;
    })
    .join("\n");
}

/** Setup: the client's "PMU Services" (sign-up form or Clients Master) →
    the area answers. The cell sometimes holds her ad campaign type
    ("Microshading Only", "Both", "Form - Both", "Messenger - …") or a note
    ("Brows - want to use her videos…"); those never become an answer. */
export function areasFromServiceList(services: string): string[] {
  const items = String(services ?? "").replace(/["“”]/g, "").split(/\s*,\s*|\n/)
    .map((s) => s.replace(/^(?:form|messenger)\s*-\s*/i, "").trim())
    .filter((s) => s && s.length <= 40 && !/\$|\bvideos?\b|\breach out\b|\bgoal\b/i.test(s) && !/^(?:false|true|null|none|n\/?a|-)$/i.test(s))
    .map((s) => (/^both\b/i.test(s) ? "Eyebrows" : /^lip\s*blush(?:ing)?$/i.test(s) ? "Lips" : s));
  return areasOf(items);
}

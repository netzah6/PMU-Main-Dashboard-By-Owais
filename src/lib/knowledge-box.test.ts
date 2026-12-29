/* The AI answer box "CC - PMU Knowledge (AI)" (owner, 11/30/2026): the
   renderer (incl. prices), who is in scope, the per-studio write, the hourly
   run's dry run, its alert cards and the new-studio setup step. GHL and the database are faked — nothing
   leaves this machine.
   Run: npx tsx --test src/lib/knowledge-box.test.ts */
import { afterEach, describe, it } from "node:test";
import { notClientAccounts } from "./knowledge-box";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  KB_KEY, KB_NAME, TEMPLATE, TEMPLATE_LINES, parsePrice, renderKnowledgeBox, templateProblems, unsafeReason, valuesByKey, type BotKind,
} from "@/lib/knowledge-box-render";
import {
  ALLURING_LOCATION, DEMO_LOCATION, KB_OVERRIDES, THE_LOOK_SPA_LOCATION, YENI_LOCATION,
  botKindOf, kbScope, runKnowledgeBoxSync, setupStepOutcome, syncKnowledgeBox, type KbStudioResult,
} from "@/lib/knowledge-box";
import { MINI_STEP_NEEDS, RUNBOOK, stepByKey } from "@/lib/setup-runbook";
import { fileAlert } from "@/lib/alerts";

const FX = join(process.cwd(), "src/lib/__fixtures__/knowledge-box");
type Fixture = {
  locationId: string; bot: BotKind; location: Record<string, string>;
  customValues: Array<{ id: string; name: string; key: string; value: string | null }>;
  expect: { coreGaps: string[]; softGaps: string[]; artist: string; golden: string };
};
const fixtures = (JSON.parse(readFileSync(join(FX, "studios.json"), "utf8")) as { studios: Fixture[] }).studios;
const fx = (id: string) => fixtures.find((f) => f.locationId.startsWith(id))!;

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

// ── Renderer ─────────────────────────────────────────────────────────────────
describe("renderer: same text as the 11/30 rollout generator", () => {
  it("the template is the Demo v6 box and every replaced line is in it once", () => {
    assert.equal(TEMPLATE.length, 14_312); // Demo value read live 11/30 (UTF-16 length)
    assert.deepEqual(templateProblems(), []);
  });

  for (const f of fixtures) {
    it(`${f.locationId} (${f.bot}): byte for byte, same gaps`, () => {
      const r = renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: f.bot });
      const want = readFileSync(join(FX, f.expect.golden), "utf8");
      assert.equal(r.text, want);
      assert.deepEqual(r.coreGaps, f.expect.coreGaps);
      assert.deepEqual(r.softGaps, f.expect.softGaps);
      assert.equal(r.artist || "your artist", f.expect.artist);
      assert.equal(r.unsafe, null);
      assert.deepEqual(r.warnings, []); // every fixture price is clear
    });
  }

  it("writes the studio's own facts and never a chip or a marker", () => {
    const r = renderKnowledgeBox({ values: valuesByKey(fx("fixtureA").customValues), location: fx("fixtureA").location, bot: "slay" });
    assert.match(r.text, /- The artist is Jane and the studio is Brow Lab Studio\./);
    assert.match(r.text, /brows are \$297 instead of \$447/);
    assert.match(r.text, /- Hours: Mon-Fri 9am-5pm \| Sat 10am-2pm\. Give them/);
    assert.match(r.text, /its price is \$150\./);
    assert.doesNotMatch(r.text, /\{\{|\[artist name\]|\[studio name\]|Tuesday to Saturday, 10 AM to 6 PM/);
  });

  it("NSP: no service price anywhere (only the fee)", () => {
    const r = renderKnowledgeBox({ values: valuesByKey(fx("fixtureC").customValues), location: fx("fixtureC").location, bot: "nsp" });
    assert.deepEqual([...r.text.matchAll(/\$\d+/g)].map((m) => m[0]), ["$75"]); // brows $450/$650, touch-up $100 never shown
  });

  it("placeholders fall back to the approved wording", () => {
    const r = renderKnowledgeBox({ values: valuesByKey(fx("fixtureD").customValues), location: fx("fixtureD").location, bot: "picute" });
    assert.match(r.text, /The studio is Placeholder Spa\. The artist's name is not set here, so always say "your artist"\./);
    assert.match(r.text, /Hours \(not set for this studio\): never guess hours/);
    assert.match(r.text, /Lasts: always say 2-3 years;/);
    assert.equal(r.unsafe, null);
  });
});

describe("renderer: payment plans (owner 12/02/2026)", () => {
  const base = () => valuesByKey(fx("fixtureA").customValues);
  const loc = () => fx("fixtureA").location;
  const NEVER = "- Payment plans, Afterpay, Klarna, financing: never promise one.";
  it("empty, missing, 'no', 'none' or a placeholder → the approved 'never promise one' line", () => {
    for (const v of [undefined, "", "No", "none", "N/A", "no payment plans", "❓"]) {
      const values = base(); if (v !== undefined) values.cc__payment_plans_v3 = v;
      const r = renderKnowledgeBox({ values, location: loc(), bot: "slay" });
      assert.ok(r.text.includes(NEVER), String(v));
      assert.deepEqual(r.warnings.filter((w) => w.startsWith("payment plans")), [], String(v));
    }
  });
  it("filled → the AI says plans are available and never names which (owner 12/02)", () => {
    const values = { ...base(), cc__payment_plans_v3: "Yes - Afterpay, Klarna and Cherry." };
    const r = renderKnowledgeBox({ values, location: loc(), bot: "slay" });
    assert.ok(!r.text.includes(NEVER));
    assert.match(r.text, /this studio offers payment plans\. Say only: 'Yes, we have payment plans available! You'll get all the details at your appointment\.'/);
    assert.match(r.text, /Never name a plan or company/);
    assert.doesNotMatch(r.text, /Cherry/);
    assert.equal(r.unsafe, null);
  });
  it("over budget / saving up → the plans sentence too, only where plans are Yes (owner 12/29, INBOX 340)", () => {
    const TOO = "- Too much right now: 'I totally understand. You only need the fee now to hold your spot, and the rest is paid at your appointment.'";
    const yes = renderKnowledgeBox({ values: { ...base(), cc__payment_plans_v3: "Yes" }, location: loc(), bot: "slay" });
    assert.ok(!yes.text.includes(TOO));
    assert.match(yes.text, /- Too much right now, over her budget, saving up, or waiting for a promotion or payday: before any goodbye, say 'I totally understand! Good news, we have payment plans available, and you'll get all the details at your appointment\. You only need the fee now to hold your spot\.' Never name a plan or company\./);
    for (const v of [undefined, "No"]) {
      const values = base(); if (v !== undefined) values.cc__payment_plans_v3 = v;
      const no = renderKnowledgeBox({ values, location: loc(), bot: "slay" });
      assert.ok(no.text.includes(TOO), String(v));
      assert.doesNotMatch(no.text, /payment plans available/, String(v));
    }
  });
  it("a bare 'yes' works; a long sentence → kept off + a warning", () => {
    const yes = renderKnowledgeBox({ values: { ...base(), cc__payment_plans_v3: "yes" }, location: loc(), bot: "slay" });
    assert.match(yes.text, /we have payment plans available/);
    const long = renderKnowledgeBox({ values: { ...base(), cc__payment_plans_v3: "x".repeat(130) }, location: loc(), bot: "slay" });
    assert.ok(long.text.includes(NEVER));
    assert.equal(long.warnings.filter((w) => w.startsWith("payment plans")).length, 1);
  });
});

describe("renderer: never written", () => {
  const ok = renderKnowledgeBox({ values: valuesByKey(fx("fixtureA").customValues), location: fx("fixtureA").location, bot: "slay" }).text;
  it("a chip, a marker, a placeholder, a broken value, a bad size or no studio name", () => {
    assert.equal(unsafeReason(ok, "Brow Lab"), null);
    assert.match(unsafeReason(`${ok} {{custom_values.offer}}`, "x")!, /chip/);
    assert.match(unsafeReason(`${ok} [artist name]`, "x")!, /marker/);
    assert.match(unsafeReason(`${ok} 📍`, "x")!, /placeholder/);
    assert.match(unsafeReason(`${ok} UNRESOLVED(owner)`, "x")!, /placeholder/);
    assert.match(unsafeReason(`${ok} brows are undefined`, "x")!, /broken value/);
    assert.match(unsafeReason(ok.slice(0, 5000), "x")!, /characters/);
    assert.match(unsafeReason(ok, " ")!, /no studio name/);
  });

  it("an area price with no original never prints \"None\" (the generator would have; never happened on 11/30)", () => {
    const f = fx("fixtureE");
    const values = valuesByKey(f.customValues.filter((v) => !v.key.includes("cc__original_price_eyeliner__v3")));
    const r = renderKnowledgeBox({ values, location: f.location, bot: "slay" });
    assert.equal(r.unsafe, null);
    assert.doesNotMatch(r.text, /None/);
    assert.match(r.text, /- Lips or eyeliner: the exact price is set at her free consultation/);
    assert.equal(r.fields.eyeliner_price.status, "suspicious");
  });

  it("a studio with no name at all is blocked", () => {
    const f = fx("fixtureA");
    const values = valuesByKey(f.customValues.filter((v) => !v.key.includes("business_name")));
    const r = renderKnowledgeBox({ values, location: { ...f.location, name: "" }, bot: "slay" });
    assert.match(r.unsafe ?? "", /no studio name/);
  });

  it("a template that lost a replaced line blocks every write", () => {
    const r = renderKnowledgeBox({ values: {}, location: { name: "X" }, bot: "slay", template: TEMPLATE.replace(TEMPLATE_LINES.hours, "- Hours: ask.") });
    assert.match(r.unsafe ?? "", /hours/);
    assert.equal(r.text, "");
  });
});

// ── Prices (review 11/30: "$1,200" used to render as "$200" with status OK) ──
describe("parsePrice", () => {
  const ok = (raw: string, want: string) => it(`'${raw}' → ${want}`, () => assert.deepEqual(parsePrice(raw), { price: want, problem: null }));
  // thousands separators + cents
  ok("$1,200", "$1,200");
  ok("1,200.00", "$1,200");
  ok("$1200", "$1,200");
  ok("$ 1,200", "$1,200");
  ok("1200$", "$1,200");
  ok("$297.00", "$297");
  ok("$297.50", "$297.50");
  ok("$50.00", "$50");
  // today's formats (11/30 fleet read) stay as they were
  ok("$397", "$397");
  ok("735", "$735");
  ok("150", "$150");
  ok("$399 includes 2 visits 5 weeks apart", "$399"); // The Look Spa: one price, small counts are not prices
  ok("$297 / $297", "$297");                           // the same price twice is still one price

  const unclear = (raw: string, why: RegExp) => it(`'${raw}' → no number (${why.source})`, () => {
    const p = parsePrice(raw);
    assert.equal(p.price, null);
    assert.match(p.problem ?? "", why);
  });
  // two different prices in one value
  unclear("$1,200 / $1,500", /two different/);
  unclear("$297-$347", /two different/);
  unclear("$297 (was $447)", /two different/);
  unclear("$297 until 12/31", /two different/);
  unclear("450 or 550", /two different/);
  unclear("555-123-4567", /two different/);
  // letters in the number
  unclear("4OO", /letters/);
  unclear("$3OO", /letters/);
  unclear("$1.2k", /letters/);
  unclear("300ish", /letters/);
  // words that change what the number means
  unclear("$150 per brow", /changes what the number means/);
  unclear("$150 each", /changes what the number means/);
  unclear("from $299", /changes what the number means/);
  unclear("starting at $299", /changes what the number means/);
  unclear("$299+", /changes what the number means/);
  unclear("$50 off", /changes what the number means/);
  // written in an unclear way
  unclear("1.200", /unclear way/);
  unclear("$12,00", /unclear way/);
  unclear("$1,2000", /unclear way/);
  unclear("$297.5", /unclear way/);
  // not a plausible price
  unclear("$5", /not a plausible price/);
  unclear("5", /not a plausible price/);
  unclear("$0", /not a plausible price/);
  unclear("$12,000", /not a plausible price/);
  unclear("$1,200,000", /not a plausible price/);

  it("no number at all → nothing, and no problem (the caller says 'no dollar amount', as before)", () => {
    assert.deepEqual(parsePrice("Free"), { price: null, problem: null });
    assert.deepEqual(parsePrice(""), { price: null, problem: null });
  });
});

describe("renderer: prices", () => {
  const f = fx("fixtureA"); // brows $297 / $447, had PMU $347 / $497, lips $350 / $500, eyeliner $300 / $450, touch-up 150, fee $50.00
  const withValues = (over: Record<string, string>) => {
    const v = valuesByKey(f.customValues);
    for (const [k, val] of Object.entries(over)) v[k] = val;
    return renderKnowledgeBox({ values: v, location: f.location, bot: "slay" });
  };
  const base = renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: "slay" });
  const changed = (r: { text: string }) => {
    const a = base.text.split("\n"), b = r.text.split("\n");
    return b.filter((l, i) => l !== a[i]);
  };

  it("comma prices render whole (was '$200 for both brows (normally $500)', status OK)", () => {
    const r = withValues({ cc__price_for_brows__v3: "$1,200", cc__original_price_for_brows__v3: "$1,500" });
    assert.equal(r.unsafe, null);
    assert.match(r.text, /- Price: brows are \$1,200 for both brows \(normally \$1,500\)\./);
    assert.match(r.text, /brows are \$1,200 instead of \$1,500/);
    assert.ok(!r.text.includes("brows are $200") && !r.text.includes("(normally $500)."));
    assert.equal(r.fields.brows_price_new.status, "OK");
    assert.deepEqual(r.warnings, []);
  });

  it("decimals: '1,200.00' and '$1200' are the same price", () => {
    const r = withValues({ cc__price_for_brows__v3: "1,200.00", cc__original_price_for_brows__v3: "$1500" });
    assert.match(r.text, /brows are \$1,200 for both brows \(normally \$1,500\)/);
  });

  it("brows: two prices in one value → no brows number anywhere, the consultation wording, a warning", () => {
    const r = withValues({ cc__price_for_brows__v3: "$1,200 / $1,500" });
    assert.equal(r.unsafe, null);
    assert.match(r.text, /- Price: the brows price is not set here; her exact price is set at her free consultation/);
    assert.match(r.text, /"Great question! Your consultation is free, and you only need the fee today to hold your spot\."/);
    assert.doesNotMatch(r.text, /\$1,200|\$1,500|\$200\b|\$447/);
    assert.equal(r.fields.brows_price_new.status, "suspicious");
    assert.ok(r.coreGaps.includes("brows_price_new"));
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /^brows price '\$1,200 \/ \$1,500': two different numbers/);
  });

  it("brows original unclear → both brows prices dropped (never half a price pair)", () => {
    const r = withValues({ cc__original_price_for_brows__v3: "$4OO" });
    assert.match(r.text, /the brows price is not set here/);
    assert.doesNotMatch(r.text, /\$297/);
    assert.match(r.warnings.join("\n"), /brows original price '\$4OO': letters/);
  });

  it("fee unclear → '(the fee amount in the prompt)', a warning", () => {
    const r = withValues({ cc__deposit_amount_: "$50 per area" });
    assert.ok(r.text.includes(TEMPLATE_LINES.fee));
    assert.equal(r.fields.deposit.status, "suspicious");
    assert.match(r.warnings.join("\n"), /fee \(Deposit Amount\) '\$50 per area'/);
  });

  it("had-PMU unclear → the had-PMU fallback, a warning; the brows price stays", () => {
    const r = withValues({ cc__discounted_price_brows_had_pmu__v3: "$250-$300" });
    assert.match(r.text, /- Price: brows are \$297 for both brows \(normally \$447\)\. Had PMU before: the same brows price, and the artist checks the old work at the visit\./);
    assert.doesNotMatch(r.text, /\$250/);
    assert.equal(r.fields.brows_price_had_pmu.status, "suspicious");
    assert.equal(r.warnings.length, 1);
    assert.equal(changed(r).length, 1);
  });

  it("lips / eyeliner unclear → the consultation wording for that area only, a warning", () => {
    const r = withValues({ cc__discounted_price_lips__v3: "$1.2k" });
    assert.match(r.text, /- Lips: the exact price is set at her free consultation, before anything starts, and the fee goes toward it\. Eyeliner: \$300 \(normally \$450\)/);
    assert.equal(r.fields.lips_price.status, "suspicious");
    const e = withValues({ cc__original_price_eyeliner__v3: "$450 each" });
    assert.match(e.text, /Lips: \$350 \(normally \$500\), and the fee goes toward it\. Eyeliner: the exact price is set at her free consultation/);
    assert.match(e.warnings.join("\n"), /eyeliner original price '\$450 each'/);
  });

  it("touch-up unclear → 'she gets it at her first visit', a warning", () => {
    const r = withValues({ cc__touchup_price_v3: "$100-$150" });
    assert.match(r.text, /If she asks its price: she gets it at her first visit\./);
    assert.match(r.text, /she gets its price at her first visit\./);
    assert.doesNotMatch(r.text, /its price is \$/);
    assert.match(r.warnings.join("\n"), /touch-up price '\$100-\$150': two different numbers/);
  });

  it("touch-up price in the time field: a range still reads as one, a comma price is understood, an unclear one is not used", () => {
    const range = withValues({ cc__touchup_price_v3: "", cc__when_is_the_first_touchup: "4-6 weeks the price is between $150-$275" });
    assert.match(range.text, /its price is between \$150 and \$275\./);
    assert.deepEqual(range.warnings, []);
    const comma = withValues({ cc__touchup_price_v3: "", cc__when_is_the_first_touchup: "After 4-6 weeks, cost $1,050" });
    assert.match(comma.text, /its price is \$1,050\./);
    const bad = withValues({ cc__touchup_price_v3: "", cc__when_is_the_first_touchup: "6-8 weeks, $1.5k" });
    assert.match(bad.text, /she gets its price at her first visit\./);
    assert.match(bad.warnings.join("\n"), /touch-up time/);
  });

  it("NSP never prints a service price, whatever the value says", () => {
    const r = renderKnowledgeBox({ values: { ...valuesByKey(f.customValues), cc__price_for_brows__v3: "$1,200", cc__original_price_for_brows__v3: "$1,500" }, location: f.location, bot: "nsp" });
    assert.deepEqual([...r.text.matchAll(/\$[\d,]+/g)].map((m) => m[0]), ["$50"]);
  });

  it("a placeholder is not a price problem (its own status, no warning)", () => {
    const r = withValues({ cc__touchup_price_v3: "❓Touch-up price? (V3 ONLY)🔵." });
    assert.equal(r.fields.touchup_price.status, "placeholder");
    assert.deepEqual(r.warnings, []);
  });
});

describe("overrides (owner decisions)", () => {
  const f = fx("fixtureB"); // its price says "$399 includes 2 visits" — like The Look Spa
  it("The Look Spa: both touch-up lines neutral, nothing else changes", () => {
    const base = renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: "slay" });
    const o = renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: "slay", override: KB_OVERRIDES[THE_LOOK_SPA_LOCATION] });
    assert.equal(o.unsafe, null);
    assert.ok(o.text.includes("- Touch-up, only if asked: \"Your artist will share your touch-up details at your first visit.\""));
    assert.ok(o.text.includes("- Touch-up: \"Your artist will share your touch-up details at your first visit.\""));
    assert.doesNotMatch(o.text, /It isn't in the price/);
    const a = base.text.split("\n"), b = o.text.split("\n");
    assert.equal(a.length, b.length);
    assert.equal(a.filter((l, i) => l !== b[i]).length, 2);
  });
  it("an override whose line is gone blocks the write", () => {
    const r = renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: "slay", override: { why: "t", lines: [{ startsWith: "- No such line", line: "x" }] } });
    assert.match(r.unsafe ?? "", /matches no line/);
  });
});

// ── Scope ────────────────────────────────────────────────────────────────────
const SLAY = "1️⃣ PMU Flow - \"Can't wait to slay 😍\"";
const PICUTE = "1️⃣ PMU Flow - \"Thanks for the picute! 🤩״.";
const NSP = "2️⃣ PMU Flow - \"Can't wait to slay 😍\" (Not Share Price)";
const src = (k: string, n: string, flows: Array<[string, boolean]>, c = true) => ({ id: `src_${k}`, k, n, c, f: flows.map(([a, on]) => ({ a, on, t: ["(v3)", "ai on"] })) });
const SNAP = {
  at: new Date().toISOString(), task: "t", total: 9,
  sources: [
    src("locSlay", "Slay Studio", [[SLAY, true]]),
    src("locPicute", "Picute Studio", [[PICUTE, true]]),
    src("locNsp", "Nsp Studio", [[NSP, true]]),
    src("locBoth", "Both Studio", [[SLAY, true], [NSP, true]]),
    src("locOff", "Off Studio", [[SLAY, false]]),
    src("locDisc", "Disconnected Studio", [[SLAY, true]], false),
    src("locKeepOut", "Kept Out Studio", [[SLAY, true]]),
    src(DEMO_LOCATION, "Demo (V3)", [[SLAY, true]]),
    src(YENI_LOCATION, "Yeni", [["Permanent Make Up By Yeni", true]]),
    src(ALLURING_LOCATION, "Alluring", [[SLAY, true]]),
    src("locOther", "Other Bot", [["Someone else's bot", true]]),
  ],
};

describe("scope", () => {
  it("names our three agents", () => {
    assert.equal(botKindOf(SLAY), "slay");
    assert.equal(botKindOf("1️⃣ PMU Flow - Main AI"), "slay"); // renamed 12/04/2026
    assert.equal(botKindOf(PICUTE), "picute");
    assert.equal(botKindOf(NSP), "nsp");
    assert.equal(botKindOf("Permanent Make Up By Yeni"), null);
  });

  it("slay / picute / NSP studios in; Demo, Yeni, keep-out, disconnected out; Alluring in", () => {
    const keepOut = new Set(["locKeepOut", ALLURING_LOCATION, YENI_LOCATION]);
    const s = kbScope(SNAP, keepOut);
    const inIds = s.studios.map((x) => x.locationId).sort();
    assert.deepEqual(inIds, [ALLURING_LOCATION, "locBoth", "locNsp", "locPicute", "locSlay"].sort());
    assert.equal(s.studios.find((x) => x.locationId === "locBoth")!.bot, "nsp"); // NSP wins: never shares prices
    assert.equal(s.studios.find((x) => x.locationId === "locPicute")!.bot, "picute");
    const why = Object.fromEntries(s.leftOut.map((l) => [l.locationId, l.why]));
    assert.match(why[DEMO_LOCATION], /Demo/);
    assert.match(why.locKeepOut, /keep-out/);
    assert.match(why.locDisc, /disconnected/);
    assert.equal(why[YENI_LOCATION], undefined); // not on our agents at all
    assert.ok(!("locOff" in why) && !("locOther" in why));
  });

  it("the job's own skip list", () => {
    const s = kbScope(SNAP, new Set(), new Set(["locSlay"]));
    assert.ok(!s.studios.some((x) => x.locationId === "locSlay"));
    assert.match(s.leftOut.find((l) => l.locationId === "locSlay")!.why, /own skip list/);
  });
});

// ── Per-studio write (fake GHL) ──────────────────────────────────────────────
type Call = { method: string; url: string; body: string };
/** A fake GHL sub-account: one location + its custom values. */
function fakeGhl(f: Fixture, opts: { box?: { id: string; name: string; fieldKey: string; value: string }[]; createKey?: string; readBackValue?: string; failPut?: boolean } = {}) {
  const calls: Call[] = [];
  const list = [...f.customValues.map((v) => ({ id: v.id, name: v.name, fieldKey: v.key, value: v.value })), ...(opts.box ?? [])];
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = String(init?.method ?? "GET").toUpperCase();
    const body = typeof init?.body === "string" ? init.body : "";
    calls.push({ method, url, body });
    const m = /\/locations\/([^/]+)(\/customValues(?:\/([^/?]+))?)?$/.exec(url);
    if (!m) return json({ message: "not in this fake" }, 404);
    if (!m[2]) return json({ location: { id: m[1], ...f.location } });
    if (!m[3] && method === "GET") return json({ customValues: list });
    if (!m[3] && method === "POST") {
      const b = JSON.parse(body) as { name: string; value: string };
      const made = { id: "newBox", name: b.name, fieldKey: `{{ custom_values.${opts.createKey ?? KB_KEY} }}`, value: b.value };
      list.push(made);
      return json({ customValue: made });
    }
    const cv = list.find((v) => v.id === m[3]);
    if (!cv) return json({ message: "no such value" }, 404);
    if (method === "PUT") {
      if (opts.failPut) return json({ message: "nope" }, 422);
      const b = JSON.parse(body) as { name: string; value: string };
      cv.name = b.name; cv.value = b.value;
      return json({ customValue: cv });
    }
    return json({ customValue: { ...cv, value: opts.readBackValue ?? cv.value } });
  }) as typeof fetch;
  return { calls, list, writes: () => calls.filter((c) => c.method !== "GET") };
}
const tokenFor = async () => ({ token: "fake" });
const rendered = (f: Fixture) => renderKnowledgeBox({ values: valuesByKey(f.customValues), location: f.location, bot: f.bot }).text;
const boxOf = (value: string, extra: Partial<{ id: string; name: string; key: string }> = {}) => ({ id: extra.id ?? "box1", name: extra.name ?? KB_NAME, fieldKey: `{{ custom_values.${extra.key ?? KB_KEY} }}`, value });

describe("syncKnowledgeBox", () => {
  const f = fx("fixtureA");

  it("no box → creates it with the studio's own text and reads it back exactly", async () => {
    const g = fakeGhl(f);
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "create");
    assert.equal(r.readBack, "exact");
    const w = g.writes();
    assert.equal(w.length, 1);
    assert.equal(w[0].method, "POST");
    assert.deepEqual(JSON.parse(w[0].body), { name: KB_NAME, value: rendered(f) });
    assert.ok(g.calls.at(-1)!.url.endsWith("/customValues/newBox")); // the read-back
  });

  it("same text → writes nothing", async () => {
    const g = fakeGhl(f, { box: [boxOf(rendered(f))] });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "same");
    assert.equal(g.writes().length, 0);
  });

  it("changed values → updates the box (keeps its name) and lists the changed lines", async () => {
    const old = rendered(f).replace("$297", "$250");
    const g = fakeGhl(f, { box: [boxOf(old, { name: "CC - PMU Knowledge (AI) " })] });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "update");
    assert.equal(r.readBack, "exact");
    const w = g.writes();
    assert.equal(w.length, 1);
    assert.equal(w[0].method, "PUT");
    assert.ok(w[0].url.endsWith("/customValues/box1"));
    assert.deepEqual(JSON.parse(w[0].body), { name: "CC - PMU Knowledge (AI) ", value: rendered(f) });
    assert.equal(r.diff!.added, 1);
    assert.equal(r.diff!.removed, 1);
    assert.ok(r.diff!.lines.some((l) => l.startsWith("- ") && l.includes("brows are $250 instead of $447")));
    assert.ok(r.diff!.lines.some((l) => l.startsWith("+ ") && l.includes("brows are $297 instead of $447")));
  });

  it("the Demo copy the snapshot brought is replaced (and said so)", async () => {
    const g = fakeGhl(f, { box: [boxOf(TEMPLATE)] });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "update");
    assert.equal(r.replacedTemplateCopy, true);
    assert.equal(g.list.find((v) => v.id === "box1")!.value, rendered(f));
    assert.match(setupStepOutcome(r).note, /replaced the Demo copy/);
  });

  it("dry run → reports, writes nothing", async () => {
    const g = fakeGhl(f);
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: true, tokenFor, withText: true });
    assert.equal(r.action, "create");
    assert.equal(r.wrote, false);
    assert.equal(r.text, rendered(f));
    assert.equal(g.writes().length, 0);
  });

  it("a read-back that differs is an error", async () => {
    fakeGhl(f, { readBackValue: "something else" });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "error");
    assert.equal(r.readBack, "mismatch");
  });

  it("a key GHL did not give the AI's key is an error", async () => {
    fakeGhl(f, { createKey: "cc__pmu_knowledge_ai_1" });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "error");
    assert.match(r.error!, /cc__pmu_knowledge_ai_1/);
  });

  it("two boxes, or a box under another key → never guesses, writes nothing", async () => {
    let g = fakeGhl(f, { box: [boxOf("a"), boxOf("b", { id: "box2", key: "cc__pmu_knowledge_ai_1" })] });
    let r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "error");
    assert.match(r.error!, /2 boxes/);
    assert.equal(g.writes().length, 0);
    g = fakeGhl(f, { box: [boxOf("a", { key: "cc__pmu_knowledge" })] });
    r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "error");
    assert.equal(g.writes().length, 0);
  });

  it("a near-empty custom values read is not a studio with no data", async () => {
    const g = fakeGhl({ ...f, customValues: f.customValues.slice(0, 5) });
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "error");
    assert.match(r.error!, /bad read/);
    assert.equal(g.writes().length, 0);
  });

  it("an unsafe render is blocked, nothing written", async () => {
    const bad = { ...f, location: { ...f.location, name: "" }, customValues: f.customValues.filter((v) => !v.key.includes("business_name")) };
    const g = fakeGhl(bad);
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor });
    assert.equal(r.action, "blocked");
    assert.equal(g.writes().length, 0);
  });

  it("Demo, Yeni and the agency account are never touched (not even read)", async () => {
    for (const loc of [DEMO_LOCATION, YENI_LOCATION, "SfpNMJ5YU9lBkxss47lK"]) {
      const g = fakeGhl(f);
      const r = await syncKnowledgeBox(loc, { bot: "slay", dryRun: false, tokenFor });
      assert.equal(r.action, "blocked");
      assert.equal(g.calls.length, 0);
    }
  });

  it("an unclear price → written with the fallback wording, the warning in the result", async () => {
    const bad = { ...f, customValues: f.customValues.map((v) => (v.key.includes("cc__touchup_price_v3") ? { ...v, value: "$100 or $150" } : v)) };
    fakeGhl(bad);
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: false, tokenFor, withText: true });
    assert.equal(r.action, "create");
    assert.equal(r.readBack, "exact");
    assert.equal(r.warnings?.length, 1);
    assert.match(r.warnings![0], /touch-up price '\$100 or \$150'/);
    assert.match(r.text!, /If she asks its price: she gets it at her first visit\./);
    assert.doesNotMatch(r.text!, /\$100|its price is \$/);
    const s = setupStepOutcome(r);
    assert.equal(s.status, "warn");
    assert.match(s.note, /touch-up price '\$100 or \$150'.*Fix the value in GHL/);
  });

  it("clear prices → no warnings key in the result", async () => {
    fakeGhl(f);
    const r = await syncKnowledgeBox(f.locationId, { bot: "slay", dryRun: true, tokenFor });
    assert.equal(r.warnings, undefined);
  });

  it("The Look Spa gets its neutral touch-up lines", async () => {
    fakeGhl(fx("fixtureB"));
    const r = await syncKnowledgeBox(THE_LOOK_SPA_LOCATION, { bot: "slay", dryRun: true, tokenFor, withText: true });
    assert.match(r.override ?? "", /Look Spa/);
    assert.ok(r.text!.includes("Your artist will share your touch-up details at your first visit."));
  });
});

// ── New-studio setup step ────────────────────────────────────────────────────
describe("new-studio setup", () => {
  const base: KbStudioResult = { locationId: "l", studio: "S", bot: "slay", action: "create", wrote: true, readBack: "exact", chars: 13_800, artist: "Jane", coreGaps: [], softGaps: [] };
  it("green when written and read back, amber with gaps, red when not written", () => {
    assert.equal(setupStepOutcome(base).status, "done");
    assert.equal(setupStepOutcome({ ...base, coreGaps: ["hours"] }).status, "warn");
    assert.equal(setupStepOutcome({ ...base, action: "error", error: "x" }).status, "failed");
    assert.equal(setupStepOutcome({ ...base, action: "blocked", wrote: false, error: "x" }).status, "failed");
    assert.equal(setupStepOutcome({ ...base, readBack: "mismatch" }).status, "failed");
    assert.equal(setupStepOutcome({ ...base, action: "same", wrote: false, readBack: undefined }).status, "done");
  });
  it("the step exists, runs by itself, and CloseBot waits for it", () => {
    const s = stepByKey("ai_knowledge")!;
    assert.ok(s && s.who === "api" && s.hidden && s.v3Only);
    assert.ok(RUNBOOK.indexOf(s) < RUNBOOK.indexOf(stepByKey("closebot_connect")!));
    assert.ok(MINI_STEP_NEEDS.closebot_connect.includes("ai_knowledge"));
    assert.equal(new Set(RUNBOOK.map((x) => x.n)).size, RUNBOOK.length); // step numbers stay unique
  });
});

// ── The hourly run (fake database) ───────────────────────────────────────────
function fakeSvc(settings: Record<string, unknown>) {
  const writes: string[] = [];
  const svc = {
    from(table: string) {
      const filters: Array<(r: Record<string, unknown>) => boolean> = [];
      const rows = () => (table === "app_settings" ? Object.entries(settings).map(([key, value]) => ({ key, value })) : []).filter((r) => filters.every((f) => f(r)));
      const b = {
        select: () => b,
        eq: (col: string, v: unknown) => { filters.push((r) => r[col] === v); return b; },
        in: (col: string, vs: unknown[]) => { filters.push((r) => vs.includes(r[col])); return b; },
        maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
        upsert: () => { writes.push(`upsert ${table}`); return Promise.resolve({ data: null, error: null }); },
        update: () => { writes.push(`update ${table}`); return b; },
        then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res, rej),
      };
      return b;
    },
  };
  return { svc: svc as unknown as SupabaseClient, writes };
}

describe("runKnowledgeBoxSync", () => {
  it("off → a real run does nothing", async () => {
    const { svc, writes } = fakeSvc({ knowledge_box_sync: { enabled: false } });
    globalThis.fetch = (async () => { throw new Error("no GHL call expected"); }) as typeof fetch;
    const r = await runKnowledgeBoxSync(svc, { dryRun: false, tokenFor });
    assert.equal(r.skipped, "off");
    assert.equal(writes.length, 0);
  });

  it("only a real true switches it on", async () => {
    const { svc } = fakeSvc({ knowledge_box_sync: { enabled: "true" } });
    const r = await runKnowledgeBoxSync(svc, { dryRun: false, tokenFor });
    assert.equal(r.skipped, "off");
  });

  it("no keep-out list → nothing done (fails closed)", async () => {
    const { svc } = fakeSvc({ closebot_sources: SNAP });
    await assert.rejects(runKnowledgeBoxSync(svc, { dryRun: true, tokenFor }), /keep-out list/);
  });

  it("dry run: lists every studio in scope, writes nothing", async () => {
    const { svc, writes } = fakeSvc({ closebot_sources: SNAP, address_check_skip: ["locKeepOut", ALLURING_LOCATION] });
    const g = fakeGhl(fx("fixtureA"));
    const r = await runKnowledgeBoxSync(svc, { dryRun: true, tokenFor });
    assert.equal(r.inScope, 5);
    assert.equal(r.counts.create, 5);
    assert.ok(r.studios.some((s) => s.locationId === ALLURING_LOCATION));
    assert.ok(!r.studios.some((s) => s.locationId === DEMO_LOCATION));
    assert.equal(g.writes().length, 0);
    assert.equal(writes.length, 0);
  });

  it("price warnings are listed in the run result, one line per value, with the studio", async () => {
    const { svc } = fakeSvc({ closebot_sources: SNAP, address_check_skip: [] });
    const f = fx("fixtureA");
    fakeGhl({ ...f, customValues: f.customValues.map((v) => (v.key.includes("cc__deposit_amount_") ? { ...v, value: "$1.5k" } : v)) });
    const r = await runKnowledgeBoxSync(svc, { dryRun: true, tokenFor, only: ["locSlay"] });
    assert.equal(r.studios.length, 1);
    assert.equal(r.warnings.length, 1);
    assert.match(r.warnings[0], /^Brow Lab Studio: fee \(Deposit Amount\) '\$1\.5k': letters/);
  });

  it("dry run with only=", async () => {
    const { svc } = fakeSvc({ closebot_sources: SNAP, address_check_skip: [] });
    fakeGhl(fx("fixtureA"));
    const r = await runKnowledgeBoxSync(svc, { dryRun: true, tokenFor, only: ["locNsp", DEMO_LOCATION, "locNowhere"] });
    assert.deepEqual(r.studios.map((s) => [s.locationId, s.bot]), [["locNsp", "nsp"]]);
    const why = Object.fromEntries(r.leftOut.map((l) => [l.locationId, l.why]));
    assert.match(why[DEMO_LOCATION], /Demo/);
    assert.match(why.locNowhere, /not on slay/);
  });
});

// ── Hourly runs (11/30/2026: daily → every hour at :19) ──────────────────────
describe("hourly", () => {
  it("vercel.json runs the box job every hour at minute 19", () => {
    const v = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: Array<{ path: string; schedule: string }> };
    const c = v.crons.filter((x) => x.path === "/api/cron/knowledge-box");
    assert.deepEqual(c.map((x) => x.schedule), ["19 * * * *"]);
  });

  /* The job files its card with resurfaceAfterDays 3 (knowledge-box.ts). An
     hourly run that hits the same cause must not file a second card. */
  const fakeAlerts = (existing: Record<string, unknown> | null) => {
    const inserts: unknown[] = [];
    const b = {
      select: () => b, eq: () => b, order: () => b, limit: () => b,
      maybeSingle: () => Promise.resolve({ data: existing, error: null }),
      insert: (row: unknown) => { inserts.push(row); return Promise.resolve({ error: null }); },
    };
    return { svc: { from: () => b } as unknown as Parameters<typeof fileAlert>[0], inserts };
  };
  const card = { type: "knowledge_box" as const, severity: "medium" as const, title: "S: the AI answer box was not written", source_key: "knowledge_box:loc", resurfaceAfterDays: 3 };
  const ago = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

  it("same cause while the card is open → no new card", async () => {
    const { svc, inserts } = fakeAlerts({ id: "1", status: "open", created_at: ago(1), resolved_at: null, muted: false });
    assert.equal(await fileAlert(svc, card), false);
    assert.equal(inserts.length, 0);
  });
  it("closed by the job an hour ago, fails again → no new card (waits 3 days)", async () => {
    const { svc, inserts } = fakeAlerts({ id: "1", status: "resolved", created_at: ago(2), resolved_at: ago(1), muted: false });
    assert.equal(await fileAlert(svc, card), false);
    assert.equal(inserts.length, 0);
  });
  it("muted → never again", async () => {
    const { svc } = fakeAlerts({ id: "1", status: "resolved", created_at: ago(200), resolved_at: ago(100), muted: true });
    assert.equal(await fileAlert(svc, card), false);
  });
  it("closed more than 3 days ago, fails again → one new card", async () => {
    const { svc, inserts } = fakeAlerts({ id: "1", status: "resolved", created_at: ago(100), resolved_at: ago(80), muted: false });
    assert.equal(await fileAlert(svc, card), true);
    assert.equal(inserts.length, 1);
  });
});

/* 12/20/2026: accounts wiped into the clean pool must be left out. */
it("notClientAccounts: pool (not handed out), cleaned, offboarded → out; handed-out pool account, live and PAUSED client → in", async () => {
  const tables: Record<string, unknown[]> = {
    pool_accounts: [{ location_id: "P1", pool_name: "Clean New Account 187", status: "available", used_as: null }, { location_id: "U1", pool_name: "Clean New Account 9", status: "used", used_as: "New Studio" }],
    cleanup_log: [{ location_id: "C1", pool_name: null, cleaned_at: "2026-12-19T15:00:00Z" }, { location_id: "U1", pool_name: "x", cleaned_at: "2026-11-01T00:00:00Z" }],
    ghl_sync_status: [{ location_id: "O1", owner_key: "ann off" }, { location_id: "L1", owner_key: "lia live" }, { location_id: "R1", owner_key: "ret urn" }, { location_id: "Z1", owner_key: "pat paused" }],
    clients_master: [{ owner: "Ann Off", status: "Offboarded" }, { owner: "Lia Live", status: "Live" }, { owner: "Ret Urn", status: "Offboarded" }, { owner: "Ret Urn", status: "Live" }, { owner: "Pat Paused", status: "Paused" }],
  };
  const q = (t: string) => { const b = { select: () => b, in: () => Promise.resolve({ data: tables[t] }), then: (f: (v: unknown) => unknown) => Promise.resolve({ data: tables[t] }).then(f) }; return b; };
  const svc = { from: q } as unknown as Parameters<typeof notClientAccounts>[0];
  const m = await notClientAccounts(svc, ["P1", "U1", "C1", "O1", "L1", "R1", "Z1"]);
  assert.deepEqual([...m.keys()].sort(), ["C1", "O1", "P1"]);
  assert.match(m.get("P1")!, /clean pool/);
});

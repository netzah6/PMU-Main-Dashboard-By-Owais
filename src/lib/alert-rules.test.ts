/* Guard (owner 12/11/2026, task 46: "don't give me false alerts"): no alert
   type may go live without a "what makes this normal?" list in
   lib/alert-rules.ts, and the shared rule helpers behave.
   Nothing leaves this machine.
   Run: npx tsx --test src/lib/alert-rules.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { ALERT_NORMAL_CHECKS, normalRulesFrom } from "./alert-rules";

const SRC = join(__dirname, "..");
const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) && !/\.test\.ts$/.test(n) ? [p] : [];
});

/** Every member of NewAlert["type"], read from the source itself. */
function unionTypes(): string[] {
  const src = readFileSync(join(SRC, "lib", "alerts.ts"), "utf8");
  const m = /export type NewAlert = \{\s*type:([^;]+);/.exec(src);
  assert.ok(m, "NewAlert type not found in lib/alerts.ts");
  return [...m[1].matchAll(/"([a-z0-9_]+)"/g)].map((x) => x[1]);
}

test("every NewAlert type has a non-empty 'what makes this normal?' list", () => {
  const types = unionTypes();
  assert.ok(types.length > 20);
  for (const t of types) {
    const c = (ALERT_NORMAL_CHECKS as Record<string, { normal: string[]; live: string }>)[t];
    assert.ok(c, `alert type "${t}" has no entry in lib/alert-rules.ts — list what makes it normal first`);
    assert.ok(c.normal.length > 0 && c.normal.every((s) => s.trim().length > 5), `"${t}": empty normal-rules list`);
    assert.ok(c.live.trim().length > 3, `"${t}": say what is read live`);
  }
  for (const k of Object.keys(ALERT_NORMAL_CHECKS)) assert.ok(types.includes(k), `"${k}" is in alert-rules but not in NewAlert`);
});

test("every alert type written to the alerts table anywhere is listed", () => {
  const known = new Set(Object.keys(ALERT_NORMAL_CHECKS));
  const missing: string[] = [];
  for (const f of files(SRC)) {
    const src = readFileSync(f, "utf8");
    if (!/from\("alerts"\)\s*\.insert|fileAlert\(|fileOrAppendAlert\(/.test(src)) continue;
    // Direct inserts and the TYPE constants they use.
    for (const m of src.matchAll(/(?:const (?:ALERT_)?TYPE\s*=\s*|from\("alerts"\)\s*\.insert\(\{\s*type:\s*)"([a-z0-9_]+)"/g)) {
      if (!known.has(m[1])) missing.push(`${f.replace(SRC, "src")}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, [], "alert types without a normal-rules list");
});

test("V1 / Live helpers read Clients Master the same way the board does", () => {
  const r = normalRulesFrom([
    { sheet_row: 37, business_name: "Maoli Permanent Makeup", version: "(V1)", owner_name: "C", client_status: "Live" },
    { sheet_row: 45, business_name: "Daisi PMU & Skincare Aesthetics", version: "(V1)", owner_name: "L", client_status: "Live" },
    { sheet_row: 619, business_name: "Blossom Beauty.", version: "(V3)", owner_name: "V", client_status: "Live" },
    { sheet_row: 697, business_name: "Julia Aesthetics", version: "(V3)", owner_name: "J", client_status: "Onboarding" },
  ]);
  assert.equal(r.isV1("Maoli Permanent Makeup"), true);
  assert.equal(r.isV1("Daisi PMU & Skincare Aesthetics"), true);
  assert.equal(r.isV1("Blossom Beauty"), false);
  assert.equal(r.isLive("Julia Aesthetics"), false);
  assert.equal(r.isLive("Blossom Beauty"), true);
  assert.equal(r.isLive("Somebody Not On The Sheet"), null); // unknown, never a guess
  assert.equal(r.isV1("Somebody Not On The Sheet"), false);
});

/* Run: npx tsx --test src/lib/zip-place.test.ts (nothing leaves this machine) */
import { test } from "node:test";
import assert from "node:assert/strict";
import { dialerText } from "./power-dialer";
import { cleanCity, lookupZip, parseZip } from "./zip-place";

test("US and Canada codes are accepted, cleaned", () => {
  assert.deepEqual(parseZip(" 33130 "), { country: "us", code: "33130", lookup: "33130" });
  assert.equal(parseZip("33130-1234")?.code, "33130");
  assert.deepEqual(parseZip("m5v2t6"), { country: "ca", code: "M5V 2T6", lookup: "M5V" });
  assert.equal(parseZip("V6B-1A1")?.code, "V6B 1A1");
  assert.equal(parseZip("00901")?.country, "pr");
});
test("anything else is refused", () => {
  for (const x of ["Miami", "", null, "3313", "331300", "SW1A 1AA", "D08 X4Y5", "M5V", "1234 AB", "Z5V 2T6"]) assert.equal(parseZip(x), null, String(x));
});
test("city names", () => {
  assert.equal(cleanCity("Downtown Toronto (CN Tower / King and Spadina)"), "Toronto");
  assert.equal(cleanCity("Vancouver (NE Downtown / Gastown)"), "Vancouver");
  assert.equal(cleanCity("North York (York Mills)"), "North York");
  assert.equal(cleanCity("Government of Canada Ottawa and Gatineau offices"), "");
});
test("lookup: found, unknown code, service down", async () => {
  const z = parseZip("33130")!;
  const say = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });
  assert.deepEqual(await lookupZip(z, say(200, { places: [{ "place name": "Miami", "state abbreviation": "FL" }] })), { city: "Miami", state: "FL" });
  assert.equal(await lookupZip(z, say(404, {})), null);
  await assert.rejects(lookupZip(z, say(500, {})));
});
test("the call text says the city, never the code", () => {
  const say = (area: string) => dialerText("discovery_noshow", "Nicolas", { first: "Ana", area, bookings: "", goal: "" });
  assert.match(say("Miami, FL 33130"), /clients in Miami, FL\. /);
  assert.match(say("Toronto, ON M5V 2T6"), /clients in Toronto, ON\. /);
  for (const a of ["33130", "M5V 2T6"]) assert.match(say(a), /clients in your area\. /);
});

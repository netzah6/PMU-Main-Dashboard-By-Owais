/* Copy message for the "Stuck after call" box. Nothing leaves this machine.
   Run: npx tsx --test src/lib/stuck-copy.test.ts */
import { test } from "node:test";
import assert from "node:assert/strict";
import { copyMessage, groupByMember } from "./stuck-copy";

const it = (name: string, assigned: string | null, hoursAgo: number) => ({ name, assigned, callEndedAt: new Date(Date.UTC(2026, 11, 13) - hoursAgo * 3600_000).toISOString() });
const list = [
  it("anna lee", "Jennifer Roman", 10), it("Bea Cruz", "Diego Ruiz Mendoza", 50), it("cleo dunn", "Jennifer Roman", 90),
  it("Dora Eng", "Jennifer Roman", 30), it("Eva Fox", null, 5),
];

test("grouped by team member, biggest first, not assigned last, longest stuck first", () => {
  const g = groupByMember(list);
  assert.deepEqual(g.map((x) => x.member), ["Jennifer Roman", "Diego Ruiz Mendoza", null]);
  assert.deepEqual(g[0].items.map((x) => x.name), ["cleo dunn", "Dora Eng", "anna lee"]);
});

test("exact copy text, only that person's clients, one per line", () => {
  const g = groupByMember(list);
  assert.equal(copyMessage("Jennifer Roman", g[0].items),
    "Hey Jennifer, please do not forget to update the status of those clients:\nCleo Dunn\nDora Eng\nAnna Lee");
  assert.equal(copyMessage("Diego Ruiz Mendoza", g[1].items),
    "Hey Diego, please do not forget to update the status of those clients:\nBea Cruz");
});

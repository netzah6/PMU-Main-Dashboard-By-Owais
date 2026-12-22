/* Run: npx tsx --test src/lib/business-aliases.test.ts */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { aliasName, buildBusinessAliases, KNOWN_RENAMES } from "./business-aliases";

describe("renamed studios", () => {
  it("moves an old name to the current client when they share one pay product", () => {
    const a = buildBusinessAliases(
      [{ business: "Old.Name Studio", productId: "P1" }, { business: "New Name Studio", productId: "P1" }],
      ["New Name Studio"],
    );
    assert.equal(aliasName(a, "Old.Name Studio"), "New Name Studio");
    assert.equal(aliasName(a, "New Name Studio"), "New Name Studio");
  });
  it("works the other way too (rows under a longer name, client under the short one)", () => {
    const a = buildBusinessAliases(
      [{ business: "Spa X - ad account", productId: "P2" }, { business: "Spa X", productId: "P2" }],
      ["Spa X"],
    );
    assert.equal(aliasName(a, "Spa X - ad account"), "Spa X");
  });
  it("skips a pay product reused by two real clients (recycled account)", () => {
    const a = buildBusinessAliases(
      [{ business: "Studio A", productId: "P3" }, { business: "Studio B", productId: "P3" }],
      ["Studio A", "Studio B"],
    );
    assert.equal(a.size, 0);
  });
  it("skips when no name is a client, and names that differ only by spaces or dots", () => {
    const a = buildBusinessAliases(
      [{ business: "Gone 1", productId: "P4" }, { business: "Gone 2", productId: "P4" },
       { business: "Same Name ", productId: "P5" }, { business: "Same Name.", productId: "P5" }],
      ["Same Name"],
    );
    assert.equal(a.size, 0);
  });
  it("adds hand-proven renames only while the current name is a client", () => {
    const [from, to] = KNOWN_RENAMES[0];
    assert.equal(aliasName(buildBusinessAliases([], [to]), from), to);
    assert.equal(aliasName(buildBusinessAliases([], []), from), from);
    assert.equal(aliasName(buildBusinessAliases([], [to, from]), from), from);
  });
});

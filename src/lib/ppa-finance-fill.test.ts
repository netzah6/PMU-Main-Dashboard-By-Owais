import { test } from "node:test";
import assert from "node:assert/strict";
import { sameClient, money } from "./ppa-finance-fill";

test("matches sheet names to charge owners", () => {
  assert.ok(sameClient("Anna Tran (Ann)", "anna tran (ann)"));
  assert.ok(sameClient("Rosa Diaz (Rosie)", "rosa diaz"));
  assert.ok(sameClient("Mary Ann Lee (Mia Lee)", "mia lee"));
  assert.ok(sameClient("Kate Holt (Kate Ng)", "kate holt (kate ng)"));
});

test("does not mix different people", () => {
  assert.ok(!sameClient("Anna Tran (Ann)", "ann yen cao"));
  assert.ok(!sameClient("Jane Doe (Janie)", "janie"));
  assert.ok(!sameClient("Lisa Peña", "lisa bee"));
  assert.ok(!sameClient("", "anyone"));
});

test("reads sheet money", () => {
  assert.equal(money(" $ 1,250.50 "), 1250.5);
  assert.equal(money("$ -"), 0);
});

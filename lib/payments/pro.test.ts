import { test } from "node:test";
import assert from "node:assert/strict";
import { canBuy, isPaidPlan, PRODUCTS, productFor } from "./pro.ts";

test("the price list: Plus and Pro are 30-day passes, a top-up adds credits only", () => {
  assert.deepEqual([PRODUCTS.plus.amount, PRODUCTS.plus.days, PRODUCTS.plus.credits], [29_900, 30, 2_000]);
  assert.deepEqual([PRODUCTS.pro.amount, PRODUCTS.pro.days, PRODUCTS.pro.credits], [59_900, 30, 6_000]);
  assert.deepEqual([PRODUCTS.topup.amount, PRODUCTS.topup.days, PRODUCTS.topup.credits], [5_900, 0, 500]);
});

test("only known product ids resolve", () => {
  assert.equal(productFor("plus"), PRODUCTS.plus);
  assert.equal(productFor("topup"), PRODUCTS.topup);
  assert.equal(productFor("free"), null);
  assert.equal(productFor("toString"), null);
  assert.equal(productFor(undefined), null);
  assert.equal(productFor(3), null);
});

test("paid plans are Plus and Pro", () => {
  assert.equal(isPaidPlan("plus"), true);
  assert.equal(isPaidPlan("pro"), true);
  assert.equal(isPaidPlan("free"), false);
  assert.equal(isPaidPlan("student"), false);
  assert.equal(isPaidPlan(null), false);
});

test("a top-up needs a running Plus or Pro; plans can be bought by anyone", () => {
  assert.deepEqual(canBuy("topup", "free"), { ok: false, reason: "plan_required" });
  assert.deepEqual(canBuy("topup", "plus"), { ok: true });
  assert.deepEqual(canBuy("plus", "free"), { ok: true });
  assert.deepEqual(canBuy("pro", "plus"), { ok: true });
});

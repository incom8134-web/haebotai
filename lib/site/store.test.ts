import { test } from "node:test";
import assert from "node:assert/strict";
import { storeOpen, storeUrl } from "./store.ts";

const empty = { home: "", products: { plus: "", pro: "", topup: "" } };

test("nothing listed: no link, and the store counts as closed", () => {
  assert.equal(storeUrl("plus", empty), null);
  assert.equal(storeOpen(empty), false);
});

test("a product's own page wins over the store front page", () => {
  const store = { home: "https://smartstore.naver.com/aihaeba", products: { ...empty.products, pro: "https://smartstore.naver.com/aihaeba/products/123" } };
  assert.equal(storeUrl("pro", store), "https://smartstore.naver.com/aihaeba/products/123");
  assert.equal(storeUrl("plus", store), "https://smartstore.naver.com/aihaeba");
  assert.equal(storeOpen(store), true);
});

test("only https Naver pages are used", () => {
  const bad = (url: string) => storeUrl("plus", { home: "", products: { ...empty.products, plus: url } });
  assert.equal(bad("http://smartstore.naver.com/aihaeba"), null);
  assert.equal(bad("https://smartstore.naver.com.evil.example/aihaeba"), null);
  assert.equal(bad("https://evilnaver.com/aihaeba"), null);
  assert.equal(bad("javascript:alert(1)"), null);
  assert.equal(bad("not a url"), null);
  assert.equal(bad("https://naver.me/abc"), null);
  assert.equal(bad("https://blog.naver.com/someone"), null);
  assert.equal(bad("https://brand.naver.com/aihaeba"), "https://brand.naver.com/aihaeba");
  assert.equal(bad("  https://smartstore.naver.com/aihaeba  "), "https://smartstore.naver.com/aihaeba");
});

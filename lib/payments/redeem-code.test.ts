import { test } from "node:test";
import assert from "node:assert/strict";
import { CODE_ALPHABET, CODE_LENGTH, codeHint, formatCode, hashCode, newCode, normalizeCode, redeemOrderId } from "./redeem-code.ts";

test("a new code is 16 characters from the unambiguous alphabet", () => {
  for (let i = 0; i < 200; i++) {
    const code = newCode();
    assert.equal(code.length, CODE_LENGTH);
    for (const ch of code) assert.ok(CODE_ALPHABET.includes(ch), `unexpected ${ch}`);
  }
});

test("codes don't repeat", () => {
  const seen = new Set(Array.from({ length: 2_000 }, () => newCode()));
  assert.equal(seen.size, 2_000);
});

test("a code is shown in groups of four", () => {
  assert.equal(formatCode("ABCDEFGHJKLMNPQR"), "ABCD-EFGH-JKLM-NPQR");
});

test("what a buyer types is normalized: case, spaces and dashes don't matter", () => {
  assert.equal(normalizeCode(" abcd-efgh jklm–npqr "), "ABCDEFGHJKLMNPQR");
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQR"), "ABCDEFGHJKLMNPQR");
});

test("characters outside the alphabet (0, O, 1, I) are rejected", () => {
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NP0R"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQ1"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQO"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQI"), null);
});

test("anything else is rejected before it reaches the database", () => {
  assert.equal(normalizeCode(""), null);
  assert.equal(normalizeCode("ABCD-EFGH"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQRS"), null);
  assert.equal(normalizeCode("ABCD-EFGH-JKLM-NPQ!"), null);
  assert.equal(normalizeCode(null), null);
  assert.equal(normalizeCode(12345), null);
});

test("the stored hash is stable, hex and never the code itself", () => {
  const code = "ABCDEFGHJKLMNPQR";
  const hash = hashCode(code);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(hash, hashCode(code));
  assert.notEqual(hash, hashCode("ABCDEFGHJKLMNPQS"));
  assert.ok(!hash.includes(code));
});

test("staff see only the last four characters", () => {
  assert.equal(codeHint("ABCDEFGHJKLMNPQR"), "NPQR");
});

test("a redeemed code's order id is stable and fits the payments ledger", () => {
  const id = redeemOrderId("3f1c2b4a-1111-4222-8333-944445555666");
  assert.equal(id, "naver_3f1c2b4a111142228333944445555666");
  assert.match(id, /^[A-Za-z0-9_-]{6,64}$/);
});

import { createHash, getRandomValues } from "node:crypto";

// Purchase codes for plans bought on the Naver Smart Store (lib/site/store.ts).
// Staff create a code in /admin/payments for each Naver order and send it to
// the buyer; the buyer enters it on the site and gets the plan
// (redeem_code, migration 0026).
//
// A code is 16 characters from a 32-letter alphabet without look-alikes
// (no 0/O, 1/I): 80 random bits, so guessing one is hopeless even without
// the rate limit. Only its SHA-256 is stored; staff see the last four.

export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 16;

/** A fresh code. 256 is a multiple of 32, so masking each byte keeps every letter equally likely. */
export function newCode(): string {
  const bytes = getRandomValues(new Uint8Array(CODE_LENGTH));
  return Array.from(bytes, (b) => CODE_ALPHABET[b & 31]).join("");
}

/** "ABCD-EFGH-JKLM-NPQR" — how a code is shown and sent. */
export function formatCode(code: string): string {
  return code.match(/.{1,4}/g)?.join("-") ?? code;
}

/** Room for a pasted code with separators and stray spaces; anything longer isn't a code. */
const MAX_INPUT = 64;

/** What a buyer typed, as a bare code; null when it can't be one. Spaces, dashes and case don't matter. */
export function normalizeCode(input: unknown): string | null {
  if (typeof input !== "string" || input.length > MAX_INPUT) return null;
  const code = input.toUpperCase().replace(/[\s\-‐-―]/g, "");
  if (code.length !== CODE_LENGTH) return null;
  for (const ch of code) if (!CODE_ALPHABET.includes(ch)) return null;
  return code;
}

/** What the database stores and looks codes up by. */
export function hashCode(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

/** The last four characters, so staff can tell codes apart. */
export function codeHint(code: string): string {
  return code.slice(-4);
}

/** The payments row a redeemed code becomes (mirrors redeem_code in migration 0026). */
export function redeemOrderId(codeId: string): string {
  return `naver_${codeId.replace(/-/g, "")}`;
}

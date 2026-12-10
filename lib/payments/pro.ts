// What Plus and Pro cost and grant. Plans are sold on the Naver
// Smart Store (lib/site/store.ts) and granted when the buyer redeems the
// code staff send them (lib/payments/redeem-code.ts, migration 0026); the
// grant always comes from this list on the server, never from the buyer.
// Plus and Pro are 30-day passes with no auto-renewal: buying again
// stacks 30 days. Top-ups (500 extra credits) are no longer sold; the id
// stays so earlier top-up payments keep their label and refund rules.
//
// 1 credit ≈ ₩5 of AI cost (tool prices in lib/tools/registry). Each
// purchase grants at most this much AI cost (prices include 10% VAT):
//   Plus  ₩29,900 → 2,000 credits ≈ ₩10,000
//   Pro   ₩59,900 → 6,000 credits ≈ ₩30,000
//   Top-up ₩5,900 →   500 credits ≈ ₩2,500 (no longer sold)

export type ProductId = "plus" | "pro" | "topup";

export interface Product {
  id: ProductId;
  amount: number;
  /** Days of membership added (0 for a top-up). */
  days: number;
  credits: number;
  orderName: string;
}

export const PRODUCTS: Record<ProductId, Product> = {
  plus: { id: "plus", amount: 29_900, days: 30, credits: 2_000, orderName: "AI 해바 플러스 30일" },
  pro: { id: "pro", amount: 59_900, days: 30, credits: 6_000, orderName: "AI 해바 프로 30일" },
  topup: { id: "topup", amount: 5_900, days: 0, credits: 500, orderName: "AI 해바 크레딧 500" },
};

/** The product for an id from a form or the database; own keys only, so "toString" and friends don't resolve. */
export function productFor(id: unknown): Product | null {
  return typeof id === "string" && Object.hasOwn(PRODUCTS, id) ? PRODUCTS[id as ProductId] : null;
}

/** Plans that can run tools. */
export function isPaidPlan(plan: string | null | undefined): plan is "plus" | "pro" {
  return plan === "plus" || plan === "pro";
}

/** What is on sale now. */
export const ON_SALE: readonly ProductId[] = ["plus", "pro"];

/** A product that can be bought or get a purchase code today; null for anything else, top-ups included. */
export function saleProductFor(id: unknown): Product | null {
  const product = productFor(id);
  return product && ON_SALE.includes(product.id) ? product : null;
}

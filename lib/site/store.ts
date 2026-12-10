import type { ProductId } from "@/lib/payments/pro";

// Where paid plans are sold: the operator's Naver Smart Store. Free
// accounts run every tool on their own Gemini key (lib/site/access.ts);
// buying Plus, Pro or a top-up happens on Naver, and the buyer then enters
// the purchase code staff send them (/account/membership/checkout,
// lib/payments/redeem-code.ts).
//
// Paste each product's page (https://smartstore.naver.com/<store>/products/<no>)
// once it's listed. An empty product link falls back to the store's front
// page; with both empty, the buy button shows "준비 중".

type StoreLinks = { home: string; products: Record<ProductId, string> };

const NAVER_STORE: StoreLinks = {
  /** The store's front page, e.g. https://smartstore.naver.com/aihaeba */
  home: "https://smartstore.naver.com/jcode_edu",
  products: {
    plus: "https://smartstore.naver.com/jcode_edu/products/13832942780",
    pro: "https://smartstore.naver.com/jcode_edu/products/13832949684",
    topup: "",
  },
};

/** Naver's shop hosts. Blogs, cafes and the naver.me shortener can carry anyone's page, so they're left out. */
const SHOP_HOSTS = new Set([
  "smartstore.naver.com",
  "m.smartstore.naver.com",
  "brand.naver.com",
  "m.brand.naver.com",
]);

/** Only Naver shop pages over https, so a typo can't send buyers somewhere else. */
function naverUrl(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return url.protocol === "https:" && SHOP_HOSTS.has(url.hostname)
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** The page to buy `product` on, or null while nothing is listed. */
export function storeUrl(
  product: ProductId,
  store: StoreLinks = NAVER_STORE,
): string | null {
  return naverUrl(store.products[product]) ?? naverUrl(store.home);
}

/** True once at least one product can be bought. */
export function storeOpen(store: StoreLinks = NAVER_STORE): boolean {
  return (["plus", "pro", "topup"] as const).some(
    (p) => storeUrl(p, store) !== null,
  );
}

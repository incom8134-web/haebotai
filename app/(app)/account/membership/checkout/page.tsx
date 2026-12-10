import { redirect } from "next/navigation";
import { NaverCheckout } from "@/components/account/naver-checkout";
import { getMembership } from "@/lib/membership";
import { getCurrentUser } from "@/lib/supabase/user";
import { titled } from "@/lib/site/meta";
import { saleProductFor } from "@/lib/payments/pro";
import { SAAS } from "@/lib/site/access";
import { storeUrl } from "@/lib/site/store";

export const generateMetadata = titled("구매", "Buy");

// ?product=plus | pro (Plus when missing, unknown or no longer sold). Buying happens
// on the Naver Smart Store; this page links there and takes the code.
export default async function CheckoutPage({ searchParams }: { searchParams: Promise<{ product?: string }> }) {
  if (!SAAS) redirect("/account");
  const { product: requested } = await searchParams;
  const product = saleProductFor(requested) ?? saleProductFor("plus")!;
  const user = await getCurrentUser();
  if (!user) redirect(`/auth?next=${encodeURIComponent(`/account/membership/checkout?product=${product.id}`)}`);
  return <NaverCheckout membership={await getMembership()} product={product} storeLink={storeUrl(product.id)} />;
}

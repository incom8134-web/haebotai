"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";
import { checkRateLimit, redeemLimiter } from "@/lib/rate-limit";
import { hashCode, normalizeCode } from "@/lib/payments/redeem-code";
import { productFor, type ProductId } from "@/lib/payments/pro";
import { SAAS } from "@/lib/site/access";

// A member enters the purchase code staff sent them after a Naver Smart
// Store order (lib/site/store.ts). redeem_code (migration 0026) checks it,
// records the order and grants the plan in one transaction; the price,
// days and credits come from lib/payments/pro.ts, never from the form.

export type RedeemState = { ok: boolean; message: string; product?: ProductId } | null;

const REASONS = new Set(["invalid", "used", "revoked", "mismatch", "plan_required"]);

export async function redeemPurchaseCode(_prev: RedeemState, formData: FormData): Promise<RedeemState> {
  if (!SAAS) return { ok: false, message: "closed" };
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "signed_out" };
  const rate = await checkRateLimit(redeemLimiter, user.id);
  if (!rate.ok) return { ok: false, message: "rate_limited" };
  const code = normalizeCode(formData.get("code"));
  if (!code) return { ok: false, message: "format" };

  const admin = createAdminClient();
  const codeHash = hashCode(code);
  const { data: row, error: lookupError } = await admin.from("redeem_codes").select("product").eq("code_hash", codeHash).maybeSingle();
  if (lookupError) {
    console.error("[redeem] lookup failed", lookupError.message);
    return { ok: false, message: "failed" };
  }
  const product = productFor(row?.product);
  if (!product) return { ok: false, message: "invalid" };

  const { data, error } = await admin.rpc("redeem_code", {
    p_code_hash: codeHash,
    p_user_id: user.id,
    p_product: product.id,
    p_amount: product.amount,
    p_days: product.days,
    p_credits: product.credits,
  });
  if (error) {
    console.error("[redeem] redeem_code failed", error.message);
    return { ok: false, message: "failed" };
  }
  const result = data as { ok?: boolean; reason?: string } | null;
  if (!result?.ok) return { ok: false, message: result?.reason && REASONS.has(result.reason) ? result.reason : "failed" };

  revalidatePath("/account", "layout");
  return { ok: true, message: "redeemed", product: product.id };
}

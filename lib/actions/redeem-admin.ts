"use server";

import { revalidatePath } from "next/cache";
import { getAdminUser, logAdminAction } from "@/lib/admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { codeHint, formatCode, hashCode, newCode } from "@/lib/payments/redeem-code";
import { saleProductFor, type ProductId } from "@/lib/payments/pro";

// Staff side of Naver Smart Store sales (/admin/payments): make one code
// per Naver order and send it to the buyer, or cancel a code that hasn't
// been used. Plain codes leave the server once, in this action's answer;
// the database keeps only their hashes.

export type CodesState = { ok: boolean; message: string; codes?: string[]; product?: ProductId } | null;

const MAX_CODES = 50;

export async function createRedeemCodes(_prev: CodesState, formData: FormData): Promise<CodesState> {
  const staff = await getAdminUser();
  if (!staff) return { ok: false, message: "not_admin" };
  const product = saleProductFor(formData.get("product"));
  if (!product) return { ok: false, message: "code_product_invalid" };
  const count = Number(String(formData.get("count") ?? "1").trim() || "1");
  if (!Number.isInteger(count) || count < 1 || count > MAX_CODES) return { ok: false, message: "code_count_invalid" };
  const note = String(formData.get("note") ?? "").trim().slice(0, 200);

  const codes = Array.from({ length: count }, () => newCode());
  const { error } = await createAdminClient()
    .from("redeem_codes")
    .insert(codes.map((code) => ({ code_hash: hashCode(code), hint: codeHint(code), product: product.id, note: note || null, created_by: staff.id })));
  if (error) {
    console.error("[redeem-admin] create failed", error.message);
    return { ok: false, message: "code_not_ready" };
  }
  await logAdminAction(staff.id, "redeem_codes_created", "redeem_codes", product.id, { count, note, hints: codes.map(codeHint) });
  revalidatePath("/admin/payments");
  return { ok: true, message: "codes_created", codes: codes.map(formatCode), product: product.id };
}

export async function revokeRedeemCode(_prev: CodesState, formData: FormData): Promise<CodesState> {
  const staff = await getAdminUser();
  if (!staff) return { ok: false, message: "not_admin" };
  const id = String(formData.get("id") ?? "");
  if (!id) return { ok: false, message: "code_missing" };
  const { data, error } = await createAdminClient()
    .from("redeem_codes")
    .update({ revoked_at: new Date().toISOString(), revoked_by: staff.id })
    .eq("id", id)
    .is("redeemed_at", null)
    .is("revoked_at", null)
    .select("hint");
  if (error || !data?.length) return { ok: false, message: "code_missing" };
  await logAdminAction(staff.id, "redeem_code_revoked", "redeem_codes", id, { hint: data[0].hint });
  revalidatePath("/admin/payments");
  return { ok: true, message: "code_revoked" };
}

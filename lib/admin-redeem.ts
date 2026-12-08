import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";

// The latest Naver purchase codes for /admin/payments. Staff only (callers check getAdminUser).

export interface AdminRedeemCode {
  id: string;
  hint: string;
  product: string;
  note: string | null;
  createdAt: string;
  state: "open" | "redeemed" | "revoked";
  redeemedAt: string | null;
  redeemedEmail: string | null;
  orderId: string | null;
}

/** null while migration 0026 isn't applied. */
export async function listRedeemCodes(limit = 100): Promise<AdminRedeemCode[] | null> {
  const admin = createAdminClient();
  const { data, error } = await admin
    .from("redeem_codes")
    .select("id, hint, product, note, created_at, redeemed_by, redeemed_at, order_id, revoked_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return null;
  const people = [...new Set(data.map((r) => r.redeemed_by).filter((id): id is string => !!id))];
  const emails = new Map<string, string>();
  await Promise.all(
    people.map(async (id) => {
      const { data: found } = await admin.auth.admin.getUserById(id);
      emails.set(id, found.user?.email ?? "");
    }),
  );
  return data.map((r) => ({
    id: r.id,
    hint: r.hint,
    product: r.product,
    note: r.note,
    createdAt: r.created_at,
    state: r.revoked_at ? "revoked" : r.redeemed_at ? "redeemed" : "open",
    redeemedAt: r.redeemed_at,
    redeemedEmail: r.redeemed_by ? (emails.get(r.redeemed_by) ?? null) : null,
    orderId: r.order_id,
  }));
}

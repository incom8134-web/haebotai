import { PaymentsView } from "@/components/admin/payments-view";
import { getAdminPayments } from "@/lib/admin";
import { listRedeemCodes } from "@/lib/admin-redeem";

export const metadata = { title: "매출·결제 — AI 해바 관리자" };

export default async function AdminPaymentsPage() {
  const [data, codes] = await Promise.all([getAdminPayments(), listRedeemCodes()]);
  return <PaymentsView data={data} codes={codes} />;
}

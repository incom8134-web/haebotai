"use client";

import { useActionState } from "react";
import Link from "next/link";
import { CircleCheck, KeyRound } from "lucide-react";
import { useBi } from "@/lib/i18n/context";
import { redeemPurchaseCode, type RedeemState } from "@/lib/actions/redeem";
import { useKeepInputForm } from "@/lib/hooks/use-keep-input-form";
import type { ProductId } from "@/lib/payments/pro";
import { inputClass, primaryButton, secondaryButton } from "@/components/site/page";
import { cn } from "@/lib/utils";

// The box where a buyer enters the code staff sent after their Naver Smart
// Store order (lib/actions/redeem.ts). Used on the buy page and on Membership.

const MSG: Record<string, { ko: string; en: string }> = {
  format: { ko: "코드는 16자리예요 (예: ABCD-EFGH-JKLM-NPQR). 다시 확인해 주세요.", en: "Codes have 16 characters (e.g. ABCD-EFGH-JKLM-NPQR). Please check it." },
  invalid: { ko: "맞는 코드가 아니에요. 받은 코드를 그대로 붙여 넣어 주세요.", en: "That code doesn't match. Paste it exactly as you received it." },
  used: { ko: "이미 등록된 코드예요. 결제 내역에서 확인할 수 있어요.", en: "This code was already used. Check your payment history." },
  revoked: { ko: "취소된 코드예요. 고객센터로 문의해 주세요.", en: "This code was canceled. Please contact support." },
  mismatch: { ko: "코드를 확인하지 못했어요. 고객센터로 문의해 주세요.", en: "Couldn't verify this code. Please contact support." },
  plan_required: { ko: "충전 코드는 플러스·프로 이용 중에만 등록할 수 있어요. 플랜 코드를 먼저 등록해 주세요.", en: "Top-up codes need a running Plus or Pro plan. Redeem a plan code first." },
  rate_limited: { ko: "시도가 너무 많아요. 10분 뒤 다시 해 주세요.", en: "Too many tries. Please try again in 10 minutes." },
  signed_out: { ko: "로그인이 필요해요.", en: "Please sign in." },
  closed: { ko: "지금은 코드를 등록할 수 없어요.", en: "Codes can't be redeemed right now." },
  failed: { ko: "등록하지 못했어요. 잠시 후 다시 시도해 주세요.", en: "Couldn't redeem it. Please try again shortly." },
};

const DONE: Record<ProductId, { ko: string; en: string }> = {
  plus: { ko: "플러스가 시작됐어요. 30일과 크레딧이 더해졌어요.", en: "Plus is on. 30 days and credits were added." },
  pro: { ko: "프로가 시작됐어요. 30일과 크레딧이 더해졌어요.", en: "Pro is on. 30 days and credits were added." },
  topup: { ko: "크레딧을 충전했어요.", en: "Credits topped up." },
};

export function RedeemForm({ className }: { className?: string }) {
  const L = useBi();
  const [state, action, pending] = useActionState<RedeemState, FormData>(redeemPurchaseCode, null);
  const [ref, onSubmit] = useKeepInputForm(action, state);
  if (state?.ok) {
    return (
      <div role="status" className={cn("rounded-2xl bg-studio-success/10 p-5", className)}>
        <p className="flex items-center gap-2 font-semibold text-studio-success">
          <CircleCheck size={18} aria-hidden /> {L(DONE[state.product ?? "plus"])}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/studio" className={cn(primaryButton, "h-10")}>{L({ ko: "도구 실행하러 가기", en: "Start using tools" })}</Link>
          <Link href="/account/membership" className={cn(secondaryButton, "h-10")}>{L({ ko: "멤버십 보기", en: "View membership" })}</Link>
        </div>
      </div>
    );
  }
  return (
    <form ref={ref} onSubmit={onSubmit} className={cn("space-y-3", className)}>
      <label className="block">
        <span className="flex items-center gap-2 text-sm font-medium text-fg">
          <KeyRound size={15} className="text-studio-cyan" aria-hidden /> {L({ ko: "구매 코드", en: "Purchase code" })}
        </span>
        <input
          name="code"
          required
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          placeholder="ABCD-EFGH-JKLM-NPQR"
          className={cn(inputClass, "mt-1.5 font-mono tracking-wider uppercase")}
        />
      </label>
      {state && !state.ok ? <p role="alert" className="text-sm text-danger">{L(MSG[state.message] ?? MSG.failed)}</p> : null}
      <button type="submit" disabled={pending} className={cn(primaryButton, "h-10")}>
        {pending ? L({ ko: "확인하는 중…", en: "Checking…" }) : L({ ko: "코드 등록", en: "Redeem code" })}
      </button>
    </form>
  );
}

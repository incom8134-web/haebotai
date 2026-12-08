"use client";

import { useActionState, useState } from "react";
import { Copy, KeyRound, Store, X } from "lucide-react";
import { useBi } from "@/lib/i18n/context";
import { createRedeemCodes, revokeRedeemCode, type CodesState } from "@/lib/actions/redeem-admin";
import type { AdminRedeemCode } from "@/lib/admin-redeem";
import { PRODUCTS, type ProductId } from "@/lib/payments/pro";
import { Card, Pill } from "@/components/admin/ui";
import { ActionNote, btnGhost, btnPrimary, field, fmtDateTime, num } from "@/components/admin/kit";
import { cn } from "@/lib/utils";

// /admin/payments: one purchase code per Naver Smart Store order. Staff send
// the code to the buyer (Naver 톡톡 or the order's message), the buyer enters
// it at /account/membership/checkout. Plain codes are shown once, right after
// they're made; only the last four characters are kept for this list.

const PRODUCT_NAME: Record<ProductId, { ko: string; en: string }> = {
  plus: { ko: "플러스 30일", en: "Plus · 30 days" },
  pro: { ko: "프로 30일", en: "Pro · 30 days" },
  topup: { ko: "크레딧 500 충전", en: "500-credit top-up" },
};

const STATE: Record<AdminRedeemCode["state"], { ko: string; en: string; tone: "green" | "amber" | "gray" }> = {
  open: { ko: "사용 전", en: "Unused", tone: "amber" },
  redeemed: { ko: "사용됨", en: "Redeemed", tone: "green" },
  revoked: { ko: "취소됨", en: "Canceled", tone: "gray" },
};

const won = (n: number) => `₩${num(n)}`;

function NewCodes({ state }: { state: CodesState }) {
  const L = useBi();
  const [copied, setCopied] = useState(false);
  if (!state?.ok || !state.codes?.length) return null;
  const text = state.codes.join("\n");
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div role="status" className="mt-4 rounded-2xl border border-studio-success/40 bg-studio-success/10 p-4">
      <p className="text-sm font-semibold">
        {L({ ko: `${PRODUCT_NAME[state.product ?? "plus"].ko} 코드 ${state.codes.length}개를 만들었어요.`, en: `${state.codes.length} ${PRODUCT_NAME[state.product ?? "plus"].en} code(s) made.` })}
      </p>
      <p className="mt-1 text-xs break-keep text-fg-muted">
        {L({ ko: "지금만 보여요. 복사해서 구매자에게 보내 주세요. 다시 열 수 없고, 잃어버리면 취소하고 새로 만들어요.", en: "Shown only now. Copy them and send them to the buyer. They can't be shown again; if one is lost, cancel it and make a new one." })}
      </p>
      <pre className="mt-3 overflow-x-auto rounded-xl bg-surface p-3 font-mono text-sm select-all">{text}</pre>
      <button type="button" onClick={copy} className={cn(btnGhost, "mt-3 h-9 px-3 text-xs")}>
        <Copy className="size-3.5" aria-hidden /> {copied ? L({ ko: "복사했어요", en: "Copied" }) : L({ ko: "모두 복사", en: "Copy all" })}
      </button>
    </div>
  );
}

function RevokeCode({ id }: { id: string }) {
  const L = useBi();
  const [state, action, pending] = useActionState<CodesState, FormData>(revokeRedeemCode, null);
  if (state?.ok) return <ActionNote state={state} />;
  return (
    <form action={action} className="flex flex-col items-end gap-1">
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={pending}
        onClick={(e) => {
          if (!window.confirm(L({ ko: "이 코드를 취소할까요? 취소하면 쓸 수 없어요.", en: "Cancel this code? It can't be used afterwards." }))) e.preventDefault();
        }}
        className={cn(btnGhost, "h-8 px-3 text-xs text-danger")}
      >
        <X className="size-3.5" aria-hidden /> {L({ ko: "취소", en: "Cancel" })}
      </button>
      <ActionNote state={state} />
    </form>
  );
}

export function RedeemCodes({ codes }: { codes: AdminRedeemCode[] | null }) {
  const L = useBi();
  const [state, action, pending] = useActionState<CodesState, FormData>(createRedeemCodes, null);
  return (
    <Card
      title={L({ ko: "네이버 구매 코드", en: "Naver purchase codes" })}
      lead={L({
        ko: "스마트스토어 주문 1건마다 코드를 만들어 구매자에게 보내요. 구매자가 코드를 입력하면 플랜과 크레딧이 바로 들어가요. 환불은 네이버에서 한 뒤 아래 [최근 결제]에서 기록해요.",
        en: "Make a code for each Smart Store order and send it to the buyer. Entering it grants the plan and credits at once. Refund on Naver first, then record it under Latest payments.",
      })}
      className="mb-5"
    >
      <form action={action} className="grid gap-3 sm:grid-cols-[1fr_110px_1.4fr_auto] sm:items-end">
        <label className="text-xs font-semibold text-fg-muted">
          {L({ ko: "상품", en: "Product" })}
          <select name="product" defaultValue="plus" className={cn(field, "mt-1")}>
            {(Object.keys(PRODUCTS) as ProductId[]).map((p) => (
              <option key={p} value={p}>{L(PRODUCT_NAME[p])} · {won(PRODUCTS[p].amount)}</option>
            ))}
          </select>
        </label>
        <label className="text-xs font-semibold text-fg-muted">
          {L({ ko: "개수", en: "How many" })}
          <input name="count" type="number" min={1} max={50} defaultValue={1} className={cn(field, "mt-1")} />
        </label>
        <label className="text-xs font-semibold text-fg-muted">
          {L({ ko: "메모 (네이버 주문번호)", en: "Note (Naver order no.)" })}
          <input name="note" maxLength={200} placeholder="2026120812345678" className={cn(field, "mt-1")} />
        </label>
        <button type="submit" disabled={pending} className={cn(btnPrimary, "h-10")}>
          <KeyRound className="size-4" aria-hidden /> {pending ? L({ ko: "만드는 중…", en: "Making…" }) : L({ ko: "코드 만들기", en: "Make codes" })}
        </button>
      </form>
      {state && !state.ok ? <div className="mt-3"><ActionNote state={state} /></div> : null}
      <NewCodes state={state} />

      {codes === null ? (
        <p className="mt-5 text-sm text-fg-muted">{L({ ko: "데이터베이스 마이그레이션 0026이 아직 적용되지 않았어요.", en: "Database migration 0026 isn't applied yet." })}</p>
      ) : codes.length === 0 ? (
        <p className="mt-5 flex items-center gap-2 text-sm text-fg-muted"><Store className="size-4" aria-hidden /> {L({ ko: "아직 만든 코드가 없어요.", en: "No codes yet." })}</p>
      ) : (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-hairline text-left text-xs text-fg-subtle">
              <tr>
                <th className="py-2 pr-3 font-medium">{L({ ko: "코드", en: "Code" })}</th>
                <th className="px-3 py-2 font-medium">{L({ ko: "상품", en: "Product" })}</th>
                <th className="px-3 py-2 font-medium">{L({ ko: "메모", en: "Note" })}</th>
                <th className="px-3 py-2 font-medium">{L({ ko: "상태", en: "State" })}</th>
                <th className="py-2 pl-3" />
              </tr>
            </thead>
            <tbody>
              {codes.map((c) => (
                <tr key={c.id} className="border-b border-hairline align-top last:border-0">
                  <td className="py-2.5 pr-3">
                    <span className="font-mono text-xs">····-····-····-{c.hint}</span>
                    <span className="block text-[11px] text-fg-subtle">{fmtDateTime(c.createdAt)}</span>
                  </td>
                  <td className="px-3 py-2.5">{L(PRODUCT_NAME[c.product as ProductId] ?? { ko: c.product, en: c.product })}</td>
                  <td className="px-3 py-2.5 text-xs break-all text-fg-muted">{c.note ?? "—"}</td>
                  <td className="px-3 py-2.5">
                    <Pill tone={STATE[c.state].tone}>{L(STATE[c.state])}</Pill>
                    {c.state === "redeemed" ? <span className="mt-1 block text-[11px] text-fg-muted">{c.redeemedEmail ?? "—"} · {fmtDateTime(c.redeemedAt)}</span> : null}
                  </td>
                  <td className="py-2.5 pl-3 text-right">{c.state === "open" ? <RevokeCode id={c.id} /> : null}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

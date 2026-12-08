"use client";

import Link from "next/link";
import { ArrowLeft, Crown, ExternalLink, Store } from "lucide-react";
import { useBi } from "@/lib/i18n/context";
import type { Membership } from "@/lib/membership";
import { canBuy, type Product, type ProductId } from "@/lib/payments/pro";
import { PageHeader, primaryButton } from "@/components/site/page";
import { RedeemForm } from "@/components/account/redeem-form";
import { cn } from "@/lib/utils";

// Buying a plan (/account/membership/checkout?product=plus|pro|topup): the
// purchase itself happens on the operator's Naver Smart Store
// (lib/site/store.ts); staff then send a code, and the buyer enters it here.

const won = (n: number) => `₩${n.toLocaleString("ko-KR")}`;

const NAME: Record<ProductId, { ko: string; en: string }> = {
  plus: { ko: "플러스", en: "Plus" },
  pro: { ko: "프로", en: "Pro" },
  topup: { ko: "크레딧 500 충전", en: "500-credit top-up" },
};

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="glass rounded-[24px] p-5 md:p-6" aria-labelledby={`step-${n}`}>
      <h2 id={`step-${n}`} className="flex items-center gap-3 font-semibold">
        <span className="studio-gradient-bg grid size-7 shrink-0 place-items-center rounded-full text-xs font-bold text-white">{n}</span>
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

export function NaverCheckout({ membership, product, storeLink }: { membership: Membership; product: Product; storeLink: string | null }) {
  const L = useBi();
  const allowed = canBuy(product.id, membership.plan).ok;
  return (
    <>
      <Link href="/account/membership" className="mb-5 inline-flex items-center gap-1.5 text-sm text-fg-muted transition-colors hover:text-fg">
        <ArrowLeft size={15} aria-hidden /> {L({ ko: "멤버십", en: "Membership" })}
      </Link>
      <PageHeader
        title={product.id === "topup" ? L({ ko: "크레딧 충전", en: "Top up credits" }) : L({ ko: `${NAME[product.id].ko} 시작하기`, en: `Get ${NAME[product.id].en}` })}
        lead={L(
          product.id === "topup"
            ? { ko: `${won(product.amount)}로 ${product.credits.toLocaleString()} 크레딧을 더해요. 충전한 크레딧은 유효기간이 없어요.`, en: `${won(product.amount)} adds ${product.credits.toLocaleString()} credits. Top-up credits never expire.` }
            : {
                ko: `${won(product.amount)}로 ${product.days}일 동안 ${NAME[product.id].ko}를 쓰고 ${product.credits.toLocaleString()} 크레딧을 받아요. 자동 결제는 없어요.`,
                en: `${won(product.amount)} for ${product.days} days of ${NAME[product.id].en} and ${product.credits.toLocaleString()} credits. No automatic renewal.`,
              },
        )}
      />

      <div className="grid gap-4 lg:grid-cols-[1fr_320px] lg:items-start">
        <div className="space-y-4">
          <Step n={1} title={L({ ko: "네이버 스마트스토어에서 구매하기", en: "Buy on the Naver Smart Store" })}>
            {!allowed ? (
              <p className="text-sm break-keep text-fg-muted">
                {L({ ko: "크레딧 충전은 플러스·프로 이용 중에만 할 수 있어요.", en: "Top-ups are for active Plus or Pro members." })}{" "}
                <Link href="/account/membership" className="text-studio-cyan underline underline-offset-2">{L({ ko: "플랜 고르기", en: "Choose a plan" })}</Link>
              </p>
            ) : storeLink ? (
              <>
                <p className="text-sm leading-relaxed break-keep text-fg-muted">
                  {L({
                    ko: "결제는 네이버페이로 해요. 주문하면 영업일 1일 안에 네이버 톡톡으로 구매 코드를 보내 드려요.",
                    en: "You pay with Naver Pay. After you order, we send your purchase code through Naver TalkTalk within one business day.",
                  })}
                </p>
                <a href={storeLink} target="_blank" rel="noopener noreferrer" className={cn(primaryButton, "mt-4 h-11")}>
                  <Store size={16} aria-hidden /> {L({ ko: `스마트스토어에서 ${won(product.amount)} 구매`, en: `Buy for ${won(product.amount)} on Smart Store` })} <ExternalLink size={13} aria-hidden />
                </a>
              </>
            ) : (
              <p className="text-sm break-keep text-fg-muted">{L({ ko: "스마트스토어 판매를 준비하고 있어요. 곧 열어요.", en: "Our Smart Store is getting ready. It opens soon." })}</p>
            )}
          </Step>

          <Step n={2} title={L({ ko: "받은 코드 등록하기", en: "Enter the code you received" })}>
            <p className="mb-4 text-sm break-keep text-fg-muted">
              {L({ ko: "코드를 등록하면 바로 플랜과 크레딧이 들어가요. 이 계정에만 한 번 쓸 수 있어요.", en: "Your plan and credits arrive as soon as you redeem it. A code works once, for this account." })}
            </p>
            <RedeemForm />
          </Step>
        </div>

        <aside className="glass rounded-[24px] p-5 lg:sticky lg:top-24">
          <p className="flex items-center gap-2 font-semibold">
            <Crown size={17} className="text-studio-warning" aria-hidden /> {L({ ko: `AI 해바 ${NAME[product.id].ko}`, en: `AI Haeba ${NAME[product.id].en}` })}
          </p>
          <dl className="mt-4 space-y-2 text-sm">
            {product.days ? <div className="flex justify-between"><dt className="text-fg-muted">{L({ ko: "기간", en: "Period" })}</dt><dd>{L({ ko: `${product.days}일`, en: `${product.days} days` })}</dd></div> : null}
            <div className="flex justify-between"><dt className="text-fg-muted">{L({ ko: "크레딧", en: "Credits" })}</dt><dd>+{product.credits.toLocaleString()}</dd></div>
            {product.days && (membership.plan === "plus" || membership.plan === "pro") && membership.daysLeft ? (
              <div className="flex justify-between"><dt className="text-fg-muted">{L({ ko: "남은 기간", en: "Remaining" })}</dt><dd>{L({ ko: `${membership.daysLeft}일 + ${product.days}일`, en: `${membership.daysLeft} + ${product.days} days` })}</dd></div>
            ) : null}
            <div className="flex justify-between border-t border-hairline pt-2 font-semibold"><dt>{L({ ko: "가격 (부가세 포함)", en: "Price (VAT incl.)" })}</dt><dd>{won(product.amount)}</dd></div>
          </dl>
          <p className="mt-4 rounded-xl bg-surface-2/60 p-3 text-2xs leading-relaxed break-keep text-fg-muted">
            {L({ ko: "결제·환불은 네이버 스마트스토어에서 처리돼요. 코드를 등록하기 전이라면 네이버에서 바로 취소할 수 있어요.", en: "Payment and refunds go through the Naver Smart Store. Until you redeem the code, you can cancel on Naver directly." })}{" "}
            <Link href="/legal/refund" className="underline underline-offset-2 hover:text-fg">{L({ ko: "환불정책", en: "Refund policy" })}</Link>
            {" · "}
            <Link href="/legal/terms" className="underline underline-offset-2 hover:text-fg">{L({ ko: "이용약관", en: "Terms" })}</Link>
          </p>
        </aside>
      </div>
    </>
  );
}

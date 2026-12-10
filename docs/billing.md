# Billing: plans, credits and the road to auto-renewal

Decided 2026-10-29 (lib/site/access.ts `ACCESS_MODEL = "saas"`).

## Plans

| Plan | Price (VAT incl.) | Credits | Max AI cost per payment (1 credit ≈ ₩5) |
|---|---|---|---|
| Free | ₩0 | none — runs use the member's Gemini key | ₩0 on the platform key |
| Plus | ₩29,900 / 30 days | 2,000 | ≈ ₩10,000 |
| Pro | ₩59,900 / 30 days | 6,000 | ≈ ₩30,000 |
| Top-up (no longer sold) | ₩5,900 | 500 | ≈ ₩2,500 |

Prices and credits live in `lib/payments/pro.ts` (`PRODUCTS`); per-tool
credits in `lib/tools/registry/*` (`estimatedCredits`, see the note in
`lib/tools/types.ts` for how they were measured).

### Margin at full use (worst case)

Net revenue = price ÷ 1.1 (VAT) × (1 − store fee). The fee is an estimate
(≈ 3.3%); use the Smart Store and Naver Pay rates on your seller account
(`COSTS.feeRate` in `lib/admin-revenue.ts`).

| | Net revenue | Max AI cost | Gross margin at full use |
|---|---|---|---|
| Plus | ≈ ₩26,280 | ₩10,000 | ≈ 62% |
| Pro | ≈ ₩52,660 | ₩30,000 | ≈ 43% |
| Top-up (no longer sold) | ≈ ₩5,190 | ₩2,500 | ≈ 52% |

On the VAT-inclusive price the cost shares are 33% and 50% (the 67% / 50%
figures). Most members don't use every credit, so the real margin is
higher; re-measure per-tool costs against Google Cloud billing monthly.

## Recommended billing path

1. **Now — 30-day passes on Naver Smart Store.** Members buy Plus or Pro on
   the store (top-ups are no longer sold). Staff create a one-time purchase code in
   `/admin/payments` (note the Naver order number), send it to the buyer,
   and the member enters it under Membership or on the checkout page.
   `redeem_code` (migration 0026) records a `naver_…` payment and calls
   `activate_order`: no auto-renewal, a new plan code stacks 30 days and
   adds the plan's credits. Free members keep running tools on their own
   Gemini key.
2. **Next — automatic codes.** Poll the Naver Commerce API for paid orders
   and issue and send codes without staff. Needs a Commerce API app and a
   fixed outbound IP if Naver requires one.
3. **Later — yearly passes** (two months free) once monthly churn is known.

## Operating notes

- **Refunds:** made on Naver (cancel or refund the order in the seller
  center), then recorded from `/admin/payments`, which calls `revoke_order`
  (migration 0025) to reclaim credits and plan days proportionally and
  adjust referral commissions. An unused code is cancelled instead. Apply migrations 0024–0025
  before relying on this behavior; the older fallback only updates payment
  and commission records. Staff can adjust credits from `/admin`.
- **Terms:** the SaaS terms, privacy policy and refund policy take effect
  on `SAAS_REVISION` in `lib/site/legal.ts`. Announce the change on the
  site at least 7 days before (제3조; 30 days for a change against
  members' interest) and set the date to the real launch date.
- **Store links:** paste each product page into `NAVER_STORE` in
  `lib/site/store.ts`; until then the buy button shows "준비 중".

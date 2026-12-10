"use client";

import { CalendarDays } from "lucide-react";
import { useBi } from "@/lib/i18n/context";
import type { AdminActionState } from "@/lib/actions/admin";
import { NAME_MAX } from "@/lib/member-name";
import { cn } from "@/lib/utils";

// Shared bits for the /admin views (admin-view.tsx, ops-view.tsx).

type Bi = { ko: string; en: string };

// Korea time, formatted by hand: Intl output differs between Node and
// browsers ("AM" vs "오전"), which breaks hydration.
const kst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 60 * 60 * 1000);
const pad = (n: number) => String(n).padStart(2, "0");
export const fmtDate = (iso: string | null) => {
  if (!iso) return "—";
  const d = kst(iso);
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
};
export const fmtDateTime = (iso: string | null) => {
  if (!iso) return "—";
  const d = kst(iso);
  return `${String(d.getUTCFullYear()).slice(2)}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
export const num = (n: number) => n.toLocaleString("ko-KR");
export const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);

export const btn = "inline-flex h-10 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold transition-colors disabled:opacity-50";
export const btnPrimary = cn(btn, "bg-[#3b6fe3] text-white hover:bg-[#2f5fd0]");
export const btnGhost = cn(btn, "border border-hairline bg-surface text-fg hover:bg-surface-2");
export const btnDanger = cn(btn, "bg-danger text-white hover:opacity-90");
export const field = "h-10 w-full rounded-xl border border-hairline bg-surface px-3 text-sm outline-none focus:border-accent";

// ── Messages from the server actions ──────────────────────────────────

const MSG: Record<string, Bi> = {
  replied: { ko: "답변을 보냈어요. 회원 화면에 바로 보여요.", en: "Reply sent. The member sees it right away." },
  closed: { ko: "종료로 표시했어요.", en: "Marked closed." },
  reopened: { ko: "다시 대기로 옮겼어요.", en: "Moved back to open." },
  not_admin: { ko: "관리자 권한이 없어요.", en: "Not authorized." },
  missing_ticket: { ko: "문의를 찾을 수 없어요.", en: "Ticket not found." },
  reply_length: { ko: "답변은 1~4000자로 적어 주세요.", en: "Replies must be 1–4000 characters." },
  bad_status: { ko: "잘못된 상태예요.", en: "Invalid status." },
  save_failed: { ko: "저장하지 못했어요. 잠시 뒤 다시 시도해 주세요.", en: "Couldn't save. Try again shortly." },
  member_created: { ko: "회원을 추가했어요. 같은 이메일로 구글·카카오 로그인하면 이 계정으로 들어와요.", en: "Member added. Signing in with Google or Kakao on the same email lands in this account." },
  member_saved: { ko: "저장했어요.", en: "Saved." },
  member_suspended: { ko: "이용을 정지했어요. 다시 로그인할 수 없어요.", en: "Suspended. They can't sign in." },
  member_restored: { ko: "정지를 풀었어요.", en: "Restored." },
  missing_member: { ko: "회원을 찾을 수 없어요.", en: "Member not found." },
  bad_email: { ko: "이메일 주소를 확인해 주세요.", en: "Check the email address." },
  bad_name: { ko: `이름을 1~${NAME_MAX}자로 적어 주세요.`, en: `Name must be 1–${NAME_MAX} characters.` },
  email_taken: { ko: "이미 가입된 이메일이에요.", en: "That email already has an account." },
  note_length: { ko: "메모는 2000자까지예요.", en: "Notes are up to 2000 characters." },
  staff_protected: { ko: "관리자 계정은 여기서 정지·삭제할 수 없어요.", en: "Staff accounts can't be suspended or deleted here." },
  confirm_mismatch: { ko: "확인용 이메일이 일치하지 않아요.", en: "The confirmation email doesn't match." },
  notice_sent: { ko: "안내를 보냈어요. 회원이 앱을 열면 맨 위에 보여요.", en: "Sent. It shows at the top of their app." },
  notice_empty: { ko: "제목을 적어 주세요.", en: "Add a title." },
  ops_not_ready: { ko: "저장하지 못했어요. 데이터베이스 마이그레이션 0020이 적용됐는지 확인해 주세요.", en: "Couldn't save. Check that database migration 0020 is applied." },
  announcement_title: { ko: "한국어 제목을 적어 주세요.", en: "Add a Korean title." },
  announcement_created: { ko: "만들었어요.", en: "Created." },
  announcement_saved: { ko: "저장했어요.", en: "Saved." },
  announcement_publish: { ko: "게시했어요.", en: "Published." },
  announcement_unpublish: { ko: "내렸어요.", en: "Unpublished." },
  announcement_delete: { ko: "삭제했어요.", en: "Deleted." },
  maintenance_on: { ko: "점검 모드를 켰어요. 15초 안에 모든 서버에 적용돼요.", en: "Maintenance on. Every server picks it up within 15 seconds." },
  maintenance_off: { ko: "점검 모드를 껐어요.", en: "Maintenance off." },
  tool_paused: { ko: "도구를 중지했어요.", en: "Tool paused." },
  tool_resumed: { ko: "도구를 다시 열었어요.", en: "Tool reopened." },
  no_key: { ko: "이 순위에 등록된 키가 없어요.", en: "No key in that slot." },
  tier_unknown: { ko: "Google이 응답하지 않아 확인하지 못했어요. 잠시 뒤 다시 눌러 주세요.", en: "Google didn't answer. Try again shortly." },
  host_added: { ko: "호스트로 추가했어요. 15초 안에 크레딧 없이 실행할 수 있어요.", en: "Host added. They can run without credits within 15 seconds." },
  host_removed: { ko: "호스트에서 뺐어요. 다음 실행부터 플랜이 필요해요.", en: "Removed. From the next run they need a plan." },
  host_invalid: { ko: "이메일(kim@studio.kr) 또는 @도메인(@genie.co.kr) 형식으로 적어 주세요.", en: "Use an email (kim@studio.kr) or a domain starting with @ (@genie.co.kr)." },
  host_exists: { ko: "이미 호스트 목록에 있어요.", en: "Already on the host list." },
  host_missing: { ko: "목록에 없는 항목이에요.", en: "Not on the list." },
  credits_saved: { ko: "크레딧을 바꿨어요. 감사 로그에 남았어요.", en: "Credits changed and logged." },
  credits_invalid: { ko: "1~100,000 사이의 숫자를 적어 주세요. 뺄 때는 -를 붙여요.", en: "Enter 1–100,000. Use a minus sign to take credits back." },
  credits_not_ready: { ko: "바꾸지 못했어요. 데이터베이스 마이그레이션 0023이 적용됐는지 확인해 주세요.", en: "Couldn't change. Check that migration 0023 is applied." },
  reason_required: { ko: "사유를 적어 주세요 (예: 10/29 환불, 장애 보상).", en: "Add a reason (e.g. refund 10/29, outage credit)." },
  plan_saved: { ko: "플랜을 바꿨어요. 회원은 바로 실행할 수 있어요.", en: "Plan updated. They can run right away." },
  plan_cleared: { ko: "무료로 바꿨어요. 남은 크레딧은 그대로예요.", en: "Moved to Free. Their credits stay." },
  plan_invalid: { ko: "플랜을 골라 주세요.", en: "Choose a plan." },
  days_invalid: { ko: "기간은 1~366일이에요.", en: "Days must be 1–366." },
  showcase_added: { ko: "첫 화면 예시에 올렸어요.", en: "Added to the landing page examples." },
  showcase_removed: { ko: "첫 화면 예시에서 내렸어요.", en: "Removed from the landing page." },
  showcase_invalid: { ko: "결과 공유 링크(/share/…)를 붙여 넣어 주세요.", en: "Paste a result share link (/share/…)." },
  showcase_missing: { ko: "살아 있는 공유 링크가 아니에요.", en: "That share link isn't live." },
  showcase_not_team: { ko: "운영진·호스트 계정이 만든 결과만 올릴 수 있어요. 회원 결과는 본인 동의 없이 광고에 쓰지 않아요.", en: "Only results made by staff or host accounts. Members' results aren't used as ads without consent." },
  showcase_exists: { ko: "이미 올라가 있어요.", en: "Already featured." },
  showcase_limit: { ko: "예시는 8개까지예요. 하나를 내린 뒤 올려 주세요.", en: "Up to 8 examples. Remove one first." },
  refunded: { ko: "환불을 기록했어요. 크레딧과 이용 기간을 환불 비율만큼 거둬들였어요.", en: "Refund recorded. Credits and plan days were taken back in proportion." },
  refund_failed: { ko: "환불을 기록하지 못했어요. 이미 환불됐는지 확인해 주세요.", en: "Couldn't record the refund. Check whether it was already refunded." },
  codes_created: { ko: "코드를 만들었어요.", en: "Codes made." },
  code_revoked: { ko: "코드를 취소했어요.", en: "Code canceled." },
  code_missing: { ko: "이미 쓰였거나 취소된 코드예요.", en: "Already used or canceled." },
  code_product_invalid: { ko: "상품을 골라 주세요.", en: "Choose a product." },
  code_count_invalid: { ko: "개수는 1~50개예요.", en: "Make 1–50 codes at a time." },
  code_not_ready: { ko: "만들지 못했어요. 데이터베이스 마이그레이션 0026이 적용됐는지 확인해 주세요.", en: "Couldn't make them. Check that migration 0026 is applied." },
  refund_amount_invalid: { ko: "환불 금액을 확인해 주세요.", en: "Check the refund amount." },
  invoice_issued: { ko: "발행 완료로 표시했어요.", en: "Marked issued." },
  invoice_rejected: { ko: "반려했어요.", en: "Rejected." },
  invoice_missing: { ko: "신청을 찾을 수 없어요.", en: "Request not found." },
  payout_paid: { ko: "입금 완료로 표시했어요.", en: "Marked paid." },
  payout_rejected: { ko: "반려했어요. 금액은 회원 지갑으로 돌아가요.", en: "Rejected. The amount goes back to the member's wallet." },
  payout_missing: { ko: "이미 처리됐거나 없는 신청이에요.", en: "Already processed or not found." },
  rrn_unavailable: { ko: "주민등록번호를 열 수 없어요. 암호화 키(API_KEY_ENCRYPTION_SECRET)를 확인해 주세요.", en: "Couldn't open the ID number. Check API_KEY_ENCRYPTION_SECRET." },
  rrn_shown: { ko: "조회 기록이 감사 로그에 남았어요.", en: "This view was logged." },
  host_limit: { ko: "호스트는 200개까지 넣을 수 있어요. 도메인(@…)으로 묶어 보세요.", en: "Up to 200 hosts. Try grouping them by domain (@…)." },
};

export function ActionNote({ state }: { state: AdminActionState }) {
  const L = useBi();
  if (!state) return null;
  return (
    <p role="status" className={cn("text-sm", state.ok ? "text-studio-success" : "text-danger")}>
      {L(MSG[state.message] ?? { ko: state.message, en: state.message })}
    </p>
  );
}

/** Calendar filter: two date pickers (Korea-time days, inclusive). */
export function DateRange({ from, to, label }: { from: string; to: string; label: string }) {
  const L = useBi();
  return (
    <fieldset className="flex flex-wrap items-end gap-2">
      <legend className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
        <CalendarDays className="size-3.5" aria-hidden />
        {label}
      </legend>
      <input type="date" name="from" defaultValue={from} max={to || undefined} aria-label={L({ ko: `${label} 시작일`, en: `${label} from` })} className={cn(field, "w-[160px]")} />
      <span className="pb-2.5 text-fg-subtle">~</span>
      <input type="date" name="to" defaultValue={to} min={from || undefined} aria-label={L({ ko: `${label} 종료일`, en: `${label} to` })} className={cn(field, "w-[160px]")} />
    </fieldset>
  );
}


import "server-only";
import type { User } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";
import { applyMemberFilters, kstRange, type MemberFacts, type MemberFilters } from "@/lib/admin-filters";
import { consentOf } from "@/lib/consent";
import { formatKoreanPhone, profileNameOf } from "@/lib/member-name";
import { displayName } from "@/lib/site/display-name";
import type { KeyTier } from "@/lib/ai/key-tier";
import { getSiteSettings } from "@/lib/admin-ops-server";
import { canUsePlatformKey } from "@/lib/platform-access";
import { referralRisks, type ReferralRisk } from "@/lib/referral";
import { revenueSummary, type RevenueSummary } from "@/lib/admin-revenue";

/** A membership row's plan if it is a paid plan with days left, else null (expired, free and student rows count as Free). */
function activePlan(row: { plan: string; expires_at: string | null } | null | undefined, now = Date.now()): string | null {
  if (!row || (row.plan !== "plus" && row.plan !== "pro")) return null;
  return row.expires_at && new Date(row.expires_at).getTime() > now ? row.plan : null;
}

// Staff tools behind /admin. Access is an email allow-list (ADMIN_EMAILS,
// comma-separated), not a role system — right for a small team. Unset
// means no one gets in (fails closed). Everything here reads through the
// service-role client, so every caller must check getAdminUser() first:
// the /admin layout does for pages, lib/actions/admin.ts does per action.

function adminEmails(): Set<string> {
  return new Set(
    (process.env.ADMIN_EMAILS ?? "")
      .split(",")
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  );
}

/** The signed-in user if their email is on ADMIN_EMAILS, else null. */
export async function getAdminUser(): Promise<{ id: string; email: string; name: string | null } | null> {
  const allow = adminEmails();
  if (allow.size === 0) return null;
  const user = await getCurrentUser();
  if (!user?.email || !allow.has(user.email.toLowerCase())) return null;
  return { id: user.id, email: user.email, name: profileNameOf(user.app_metadata) ?? displayName(user.user_metadata) };
}

/** Open support tickets — the badge on the sidebar. */
export async function countOpenTickets(): Promise<number> {
  const { count } = await createAdminClient().from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "open");
  return count ?? 0;
}

/**
 * One row per staff action (supabase/migrations/0019_audit_log.sql).
 * Best-effort: a logging failure never blocks the action it records.
 */
export async function logAdminAction(actorUserId: string, action: string, targetTable: string, targetId: string, detail: Record<string, unknown> = {}): Promise<void> {
  try {
    await createAdminClient().from("audit_log").insert({ actor_user_id: actorUserId, action, target_table: targetTable, target_id: targetId, detail });
  } catch {
    // best-effort
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

// ── Members ────────────────────────────────────────────────────────────

const USER_PAGE = 1000;
const USER_PAGE_LIMIT = 10; // up to 10,000 members; plenty for now
const RUN_ROWS = 50000; // run rows read for member stats; past this, move to SQL

/** Every auth user, newest first. Cheap at this scale; page through if it ever isn't. */
async function listAllUsers(): Promise<User[]> {
  const admin = createAdminClient();
  const users: User[] = [];
  for (let page = 1; page <= USER_PAGE_LIMIT; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: USER_PAGE });
    if (error || !data) break;
    users.push(...data.users);
    if (data.users.length < USER_PAGE) break;
  }
  return users.sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
}

/** Sign-in providers on the account (google, kakao, …). */
function providersOf(u: User): string[] {
  const fromIdentities = (u.identities ?? []).map((i) => i.provider);
  const listed = (u.app_metadata?.providers as string[] | undefined) ?? [];
  const all = [...new Set([...fromIdentities, ...listed, ...(u.app_metadata?.provider ? [u.app_metadata.provider as string] : [])])];
  return all.filter((p) => p && p !== "email").length ? all.filter((p) => p !== "email") : all;
}

/** The member's Kakao account number (회원번호), when they signed in with Kakao. */
function kakaoIdOf(u: User): string | null {
  const k = (u.identities ?? []).find((i) => i.provider === "kakao");
  const raw = k?.identity_data?.provider_id ?? k?.identity_data?.sub ?? k?.id;
  return raw ? String(raw) : null;
}

const isSuspended = (u: User) => !!u.banned_until && new Date(u.banned_until).getTime() > Date.now();

type TierCheck = { value: KeyTier; checkedAt: string };

export interface AdminMember extends MemberFacts {
  provider: string;
  /** The member's first Gemini key slot and its last free/paid check (members table). */
  geminiKey: { priority: number; tier: TierCheck | null } | null;
}

function toMember(u: User, keys: string[], runs: { count: number; failed: number; last: string | null }, geminiKey: AdminMember["geminiKey"] = null): AdminMember {
  const providers = providersOf(u);
  return {
    geminiKey,
    id: u.id,
    email: u.email ?? "",
    name: profileNameOf(u.app_metadata),
    providerName: displayName(u.user_metadata),
    providers,
    provider: providers[0] ?? "email",
    kakaoId: kakaoIdOf(u),
    phone: formatKoreanPhone(u.app_metadata?.phone),
    createdAt: u.created_at,
    lastSignInAt: u.last_sign_in_at ?? null,
    suspended: isSuspended(u),
    keys,
    runs: runs.count,
    failedRuns: runs.failed,
    lastRunAt: runs.last,
  };
}

/** Every member with their key and run counts — the rows the list filters. */
async function allMembers(): Promise<AdminMember[]> {
  const admin = createAdminClient();
  const [users, keyRows, runRows, tiers, memberships, credits, settings] = await Promise.all([
    listAllUsers(),
    admin.from("user_api_keys").select("user_id, provider, priority, updated_at").order("priority"),
    admin.from("generations").select("user_id, status, created_at").order("created_at", { ascending: false }).limit(RUN_ROWS),
    lastTierChecks(),
    admin.from("memberships").select("user_id, plan, expires_at"),
    admin.from("user_credits").select("user_id, balance"),
    getSiteSettings(),
  ]);
  const planOf = new Map((memberships.data ?? []).map((m) => [m.user_id, m]));
  const creditsOf = new Map((credits.data ?? []).map((c) => [c.user_id, c.balance as number]));
  const keys = new Map<string, Set<string>>();
  const gemini = new Map<string, NonNullable<AdminMember["geminiKey"]>>();
  for (const r of keyRows.data ?? []) {
    if (!keys.has(r.user_id)) keys.set(r.user_id, new Set());
    keys.get(r.user_id)!.add(r.provider);
    // Rows come in priority order: the first Gemini slot is the one runs use first.
    if (r.provider === "google" && !gemini.has(r.user_id)) gemini.set(r.user_id, { priority: r.priority, tier: freshTier(tiers.get(keyTierTarget(r.user_id, r.priority)), r.updated_at) });
  }
  const runs = new Map<string, { count: number; failed: number; last: string | null }>();
  for (const r of runRows.data ?? []) {
    const cur = runs.get(r.user_id) ?? { count: 0, failed: 0, last: null };
    cur.count += 1;
    if (r.status === "error") cur.failed += 1;
    if (!cur.last) cur.last = r.created_at; // rows arrive newest first
    runs.set(r.user_id, cur);
  }
  return users.map((u) => {
    const m = toMember(u, [...(keys.get(u.id) ?? [])].sort(), runs.get(u.id) ?? { count: 0, failed: 0, last: null }, gemini.get(u.id) ?? null);
    const row = planOf.get(u.id);
    const plan = activePlan(row);
    return { ...m, plan, planExpiresAt: plan ? (row?.expires_at ?? null) : null, credits: creditsOf.get(u.id) ?? 0, host: canUsePlatformKey(u.email, process.env, settings.hostEmails) };
  });
}

/** Latest free/paid check per key slot (audit_log, lib/actions/admin.ts checkMemberKeyTier); pass a member id to read only theirs. */
async function lastTierChecks(userId?: string): Promise<Map<string, TierCheck>> {
  let q = createAdminClient().from("audit_log").select("target_id, detail, created_at").eq("action", "check_key_tier").order("created_at", { ascending: false }).limit(userId ? 30 : 5000);
  if (userId) q = q.like("target_id", `${userId}:%`);
  const { data } = await q;
  const out = new Map<string, TierCheck>();
  for (const r of data ?? []) {
    if (!out.has(r.target_id)) out.set(r.target_id, { value: (r.detail as { tier?: KeyTier })?.tier ?? "unknown", checkedAt: r.created_at });
  }
  return out;
}

/** A check older than the key's last change was about a different key. */
function freshTier(t: TierCheck | undefined, keyUpdatedAt: string | null): TierCheck | null {
  return t && (!keyUpdatedAt || new Date(t.checkedAt).getTime() >= new Date(keyUpdatedAt).getTime()) ? t : null;
}

export async function listMembers(filters: MemberFilters): Promise<{ members: AdminMember[]; total: number; all: number; page: number; pages: number }> {
  const everyone = await allMembers();
  const { rows, total, page, pages } = applyMemberFilters(everyone, filters, Date.now());
  return { members: rows, total, all: everyone.length, page, pages };
}

// ── One member (profile card) ──────────────────────────────────────────

export interface AdminMemberDetail extends AdminMember {
  identities: { provider: string; email: string | null; providerId: string | null; lastSignInAt: string | null }[];
  emailConfirmedAt: string | null;
  bannedUntil: string | null;
  note: string;
  isStaff: boolean;
  consent: { version: string | null; marketing: boolean; agreedAt: string | null };
  keyDetails: { provider: string; priority: number | null; last4: string | null; broken: boolean; updatedAt: string | null; tier: TierCheck | null }[];
  credits: number | null;
  /** The stored membership row (may be expired or student). */
  plan: string | null;
  planExpiresAt: string | null;
  /** "plus" | "pro" while days are left, else null. */
  activePlan: string | null;
  /** Runs free on the platform key; hostEntry says whether that comes from Vercel (can't be undone here). */
  hostEntry: "env" | null;
  brand: { name: string; industry: string | null; region: string | null } | null;
  projects: number;
  toolUsage: { toolId: string; runs: number; failed: number }[];
  recentRuns: { id: string; toolId: string | null; title: string | null; status: string; createdAt: string; error: string | null; provider: string | null }[];
  payments: { orderId: string; amount: number; plan: string | null; status: string; method: string | null; createdAt: string }[];
  tickets: { id: string; kind: string; subject: string; status: string; createdAt: string }[];
}

export async function getMemberDetail(id: string): Promise<AdminMemberDetail | null> {
  const admin = createAdminClient();
  const { data, error } = await admin.auth.admin.getUserById(id);
  if (error || !data.user) return null;
  const u = data.user;

  const [keys, runs, runCount, failedCount, payments, membership, credits, tickets, brand, projects] = await Promise.all([
    admin.from("user_api_keys").select("provider, priority, last4, broken, updated_at").eq("user_id", id).order("priority"),
    admin.from("generations").select("id, tool_id, title, status, created_at, error, provider").eq("user_id", id).order("created_at", { ascending: false }).limit(RUN_ROWS),
    admin.from("generations").select("id", { count: "exact", head: true }).eq("user_id", id),
    admin.from("generations").select("id", { count: "exact", head: true }).eq("user_id", id).eq("status", "error"),
    admin.from("payments").select("order_id, amount, plan, status, method, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(50),
    admin.from("memberships").select("plan, expires_at").eq("user_id", id).maybeSingle(),
    admin.from("user_credits").select("balance").eq("user_id", id).maybeSingle(),
    admin.from("support_tickets").select("id, kind, subject, status, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(50),
    admin.from("brands").select("name, industry, region").eq("user_id", id).maybeSingle(),
    admin.from("projects").select("id", { count: "exact", head: true }).eq("user_id", id),
  ]);
  const lastTier = await lastTierChecks(id);

  const runRows = runs.data ?? [];
  const byTool = new Map<string, { runs: number; failed: number }>();
  for (const r of runRows) {
    if (!r.tool_id) continue;
    const cur = byTool.get(r.tool_id) ?? { runs: 0, failed: 0 };
    cur.runs += 1;
    if (r.status === "error") cur.failed += 1;
    byTool.set(r.tool_id, cur);
  }
  const consent = consentOf(u.app_metadata);
  const base = toMember(
    u,
    [...new Set((keys.data ?? []).map((k) => k.provider))].sort(),
    { count: runCount.count ?? runRows.length, failed: failedCount.count ?? 0, last: runRows[0]?.created_at ?? null },
  );

  return {
    ...base,
    identities: (u.identities ?? []).map((i) => ({
      provider: i.provider,
      email: (i.identity_data?.email as string | undefined) ?? null,
      providerId: i.identity_data?.provider_id ? String(i.identity_data.provider_id) : null,
      lastSignInAt: i.last_sign_in_at ?? null,
    })),
    emailConfirmedAt: u.email_confirmed_at ?? null,
    bannedUntil: base.suspended ? (u.banned_until ?? null) : null,
    note: typeof u.app_metadata?.admin_note === "string" ? u.app_metadata.admin_note : "",
    isStaff: !!u.email && adminEmails().has(u.email.toLowerCase()),
    consent: { version: consent?.v ?? null, marketing: !!consent?.marketing, agreedAt: consent?.terms_at ?? null },
    keyDetails: (keys.data ?? []).map((k) => {
      const tier = k.provider === "google" ? freshTier(lastTier.get(keyTierTarget(id, k.priority)), k.updated_at ?? null) : null;
      return { provider: k.provider, priority: k.priority ?? null, last4: k.last4 ?? null, broken: !!k.broken, updatedAt: k.updated_at ?? null, tier };
    }),
    credits: credits.data?.balance ?? null,
    plan: membership.data?.plan ?? null,
    planExpiresAt: membership.data?.expires_at ?? null,
    activePlan: activePlan(membership.data as { plan: string; expires_at: string | null } | null),
    host: canUsePlatformKey(u.email, process.env, (await getSiteSettings()).hostEmails),
    hostEntry: (() => {
      const e = (u.email ?? "").toLowerCase();
      return e ? (envHostEntry(e) ? "env" : null) : null;
    })(),
    brand: brand.data ? { name: brand.data.name, industry: brand.data.industry ?? null, region: brand.data.region ?? null } : null,
    projects: projects.count ?? 0,
    toolUsage: [...byTool.entries()].map(([toolId, v]) => ({ toolId, ...v })).sort((a, b) => b.runs - a.runs),
    recentRuns: runRows.slice(0, 15).map((r) => ({ id: r.id, toolId: r.tool_id, title: r.title ?? null, status: r.status, createdAt: r.created_at, error: r.error ? String(r.error).slice(0, 200) : null, provider: r.provider ?? null })),
    payments: (payments.data ?? []).map((p) => ({ orderId: p.order_id, amount: p.amount, plan: p.plan ?? null, status: p.status, method: p.method ?? null, createdAt: p.created_at })),
    tickets: (tickets.data ?? []).map((t) => ({ id: t.id, kind: t.kind, subject: t.subject, status: t.status, createdAt: t.created_at })),
  };
}

/** audit_log target for a key slot's free/paid check. */
export function keyTierTarget(userId: string, priority: number | null): string {
  return `${userId}:google:${priority ?? 0}`;
}

/** Whether an email is a host because of the Vercel env (PLATFORM_KEY_EMAILS / ADMIN_EMAILS), not the admin list. */
function envHostEntry(email: string): boolean {
  return canUsePlatformKey(email);
}

/** True if this email is staff (ADMIN_EMAILS) — staff can't be suspended or deleted from /admin. */
export function isStaffEmail(email: string | null | undefined): boolean {
  return !!email && adminEmails().has(email.toLowerCase());
}

// ── Tool usage ─────────────────────────────────────────────────────────

export type UsagePeriod = 7 | 30 | 90 | 0; // 0 = all time

export interface ToolUsageRow {
  toolId: string;
  runs: number;
  failed: number;
  members: number;
  lastRunAt: string | null;
}

/** Runs per tool in a period — or between two Korea-time days (calendar filter) — most used first. */
export async function getToolUsage(period: UsagePeriod, range?: { from: string; to: string }): Promise<{ rows: ToolUsageRow[]; totalRuns: number; totalMembers: number }> {
  let q = createAdminClient().from("generations").select("tool_id, user_id, status, created_at").order("created_at", { ascending: false }).limit(RUN_ROWS);
  if (range && (range.from || range.to)) {
    const { since, until } = kstRange(range.from, range.to);
    if (since) q = q.gte("created_at", since);
    if (until) q = q.lt("created_at", until);
  } else if (period) q = q.gte("created_at", new Date(Date.now() - period * DAY_MS).toISOString());
  const { data } = await q;
  const by = new Map<string, { runs: number; failed: number; members: Set<string>; last: string | null }>();
  const everyone = new Set<string>();
  for (const r of data ?? []) {
    everyone.add(r.user_id);
    if (!r.tool_id) continue;
    const cur = by.get(r.tool_id) ?? { runs: 0, failed: 0, members: new Set<string>(), last: null };
    cur.runs += 1;
    if (r.status === "error") cur.failed += 1;
    cur.members.add(r.user_id);
    if (!cur.last) cur.last = r.created_at;
    by.set(r.tool_id, cur);
  }
  const rows = [...by.entries()]
    .map(([toolId, v]) => ({ toolId, runs: v.runs, failed: v.failed, members: v.members.size, lastRunAt: v.last }))
    .sort((a, b) => b.runs - a.runs || (a.toolId < b.toolId ? -1 : 1));
  return { rows, totalRuns: (data ?? []).length, totalMembers: everyone.size };
}

// ── Overview ───────────────────────────────────────────────────────────

const DAYS = 14;

/** Calendar day in Korea (YYYY-MM-DD) — the team's working day, not UTC's. */
function kstDay(iso: string | number | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(iso));
}

interface AdminDay {
  day: string;
  signups: number;
  runs: number;
  failed: number;
  activeMembers: number;
}

export interface AdminOverview {
  members: number;
  newMembers7d: number;
  membersWithKey: number;
  /** Members on Plus / Pro with days left. */
  plusMembers: number;
  proMembers: number;
  /** Paid orders in the last 30 days (VAT included). */
  revenue30d: number;
  orders30d: number;
  activeMembers7d: number;
  runsToday: number;
  runs7d: number;
  failed7d: number;
  runsAllTime: number;
  openTickets: number;
  topTools7d: { toolId: string; runs: number }[];
  days: AdminDay[];
  /** Members by sign-in provider (a member with both counts once each). */
  providers: { provider: string; members: number }[];
  /** Newest five members. */
  recentMembers: { id: string; name: string | null; email: string; provider: string; createdAt: string }[];
  /** Latest runs across everyone, with who ran them. */
  recentRuns: { userId: string; name: string | null; email: string; toolId: string | null; status: string; createdAt: string }[];
}

export async function getOverview(): Promise<AdminOverview> {
  const admin = createAdminClient();
  const now = Date.now();
  const since = new Date(now - DAYS * DAY_MS).toISOString();
  const weekAgo = now - 7 * DAY_MS;

  const [users, keyRows, recentRuns, allRuns, openTickets, memberships, paid] = await Promise.all([
    listAllUsers(),
    admin.from("user_api_keys").select("user_id"),
    admin.from("generations").select("user_id, tool_id, status, created_at").gte("created_at", since).limit(50000),
    admin.from("generations").select("id", { count: "exact", head: true }),
    admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", "open"),
    admin.from("memberships").select("plan, expires_at"),
    admin.from("payments").select("amount").eq("status", "done").gte("created_at", new Date(now - 30 * DAY_MS).toISOString()),
  ]);
  const active = (memberships.data ?? []).map((m) => activePlan(m as { plan: string; expires_at: string | null }, now));
  const latest = await admin.from("generations").select("user_id, tool_id, status, created_at").order("created_at", { ascending: false }).limit(8);
  const byId = new Map(users.map((u) => [u.id, u]));
  const nameOf = (u: User | undefined) => (u ? (profileNameOf(u.app_metadata) ?? displayName(u.user_metadata)) : null);
  const providerCount = new Map<string, number>();
  for (const u of users) for (const p of providersOf(u)) providerCount.set(p, (providerCount.get(p) ?? 0) + 1);

  const today = kstDay(now);
  const days = new Map<string, AdminDay & { users: Set<string> }>();
  for (let i = DAYS - 1; i >= 0; i--) {
    const day = kstDay(now - i * DAY_MS);
    days.set(day, { day, signups: 0, runs: 0, failed: 0, activeMembers: 0, users: new Set() });
  }

  for (const u of users) {
    const d = days.get(kstDay(u.created_at));
    if (d) d.signups++;
  }

  let runsToday = 0;
  let runs7d = 0;
  let failed7d = 0;
  const active7d = new Set<string>();
  const tools = new Map<string, number>();
  for (const r of recentRuns.data ?? []) {
    const d = days.get(kstDay(r.created_at));
    if (d) {
      d.runs++;
      if (r.status === "error") d.failed++;
      d.users.add(r.user_id);
    }
    if (kstDay(r.created_at) === today) runsToday++;
    if (new Date(r.created_at).getTime() >= weekAgo) {
      runs7d++;
      if (r.status === "error") failed7d++;
      active7d.add(r.user_id);
      if (r.tool_id) tools.set(r.tool_id, (tools.get(r.tool_id) ?? 0) + 1);
    }
  }

  return {
    members: users.length,
    newMembers7d: users.filter((u) => new Date(u.created_at).getTime() >= weekAgo).length,
    membersWithKey: new Set((keyRows.data ?? []).map((r) => r.user_id)).size,
    plusMembers: active.filter((p) => p === "plus").length,
    proMembers: active.filter((p) => p === "pro").length,
    revenue30d: (paid.data ?? []).reduce((sum, p) => sum + (p.amount ?? 0), 0),
    orders30d: (paid.data ?? []).length,
    activeMembers7d: active7d.size,
    runsToday,
    runs7d,
    failed7d,
    runsAllTime: allRuns.count ?? 0,
    openTickets: openTickets.count ?? 0,
    topTools7d: [...tools.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([toolId, runs]) => ({ toolId, runs })),
    days: [...days.values()].reverse().map(({ users: u, ...d }) => ({ ...d, activeMembers: u.size })),
    providers: [...providerCount.entries()].map(([provider, members]) => ({ provider, members })).sort((a, b) => b.members - a.members),
    recentMembers: users.slice(0, 5).map((u) => ({ id: u.id, name: nameOf(u), email: u.email ?? "", provider: providersOf(u)[0] ?? "email", createdAt: u.created_at })),
    recentRuns: (latest.data ?? []).slice(0, 8).map((r) => ({ userId: r.user_id, name: nameOf(byId.get(r.user_id)), email: byId.get(r.user_id)?.email ?? "", toolId: r.tool_id, status: r.status, createdAt: r.created_at })),
  };
}

// ── Support tickets ────────────────────────────────────────────────────

export type TicketStatus = "open" | "answered" | "closed";

export interface AdminTicket {
  id: string;
  kind: string;
  subject: string;
  body: string;
  contact: string | null;
  preferredTime: string | null;
  status: TicketStatus;
  reply: string | null;
  createdAt: string;
  email: string;
  userId: string;
}

/** All members' tickets in one status — the staff side of lib/support.ts. */
export async function listAllTickets(status: TicketStatus): Promise<{ tickets: AdminTicket[]; counts: Record<TicketStatus, number> }> {
  const admin = createAdminClient();
  const count = (s: TicketStatus) => admin.from("support_tickets").select("id", { count: "exact", head: true }).eq("status", s);
  const [rows, open, answered, closed] = await Promise.all([
    admin
      .from("support_tickets")
      .select("id, user_id, kind, subject, body, contact, preferred_time, status, reply, created_at")
      .eq("status", status)
      .order("created_at", { ascending: status === "open" }) // oldest open first; newest answered/closed first
      .limit(100),
    count("open"),
    count("answered"),
    count("closed"),
  ]);

  const ids = [...new Set((rows.data ?? []).map((t) => t.user_id))];
  const emails = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      if (data.user?.email) emails.set(id, data.user.email);
    }),
  );

  return {
    tickets: (rows.data ?? []).map((t) => ({
      id: t.id,
      kind: t.kind,
      subject: t.subject,
      body: t.body,
      contact: t.contact,
      preferredTime: t.preferred_time,
      status: t.status,
      reply: t.reply,
      createdAt: t.created_at,
      email: emails.get(t.user_id) ?? "",
      userId: t.user_id,
    })),
    counts: { open: open.count ?? 0, answered: answered.count ?? 0, closed: closed.count ?? 0 },
  };
}

// ── Hosts (free runs on the platform key) ──────────────────────────────

export interface HostRow {
  /** An email or "@domain" entry. */
  entry: string;
  source: "admin" | "env_platform" | "env_admin";
  addedAt: string | null;
  by: string | null;
  note: string;
  /** Members this entry covers (one for an email, any number for a domain). */
  members: { id: string; email: string; name: string | null }[];
  runs30d: number;
  /** Credits those runs would have cost a paying member — ≈ ₩5 of AI each (lib/tools/types.ts). */
  credits30d: number;
}

/** Every host entry with who it covers and what they ran in the last 30 days. */
export async function listHosts(adminList: { entry: string; addedAt: string; by: string; note: string }[]): Promise<HostRow[]> {
  const split = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const seen = new Set<string>();
  const entries: Omit<HostRow, "members" | "runs30d" | "credits30d">[] = [];
  const add = (row: (typeof entries)[number]) => {
    if (seen.has(row.entry)) return;
    seen.add(row.entry);
    entries.push(row);
  };
  for (const a of adminList) add({ entry: a.entry, source: "admin", addedAt: a.addedAt || null, by: a.by || null, note: a.note });
  for (const e of split(process.env.PLATFORM_KEY_EMAILS)) add({ entry: e, source: "env_platform", addedAt: null, by: null, note: "" });
  for (const e of split(process.env.ADMIN_EMAILS)) add({ entry: e, source: "env_admin", addedAt: null, by: null, note: "" });

  const [users, runs] = await Promise.all([
    listAllUsers(),
    createAdminClient().from("generations").select("user_id, tool_id, status").gte("created_at", new Date(Date.now() - 30 * DAY_MS).toISOString()).limit(RUN_ROWS),
  ]);
  const { getTool } = await import("@/lib/tools/registry");
  const byUser = new Map<string, { runs: number; credits: number }>();
  for (const r of runs.data ?? []) {
    if (r.status === "error" || r.status === "cancelled") continue;
    const cur = byUser.get(r.user_id) ?? { runs: 0, credits: 0 };
    cur.runs += 1;
    cur.credits += (r.tool_id ? getTool(r.tool_id)?.estimatedCredits : 0) ?? 0;
    byUser.set(r.user_id, cur);
  }
  return entries.map((e) => {
    const members = users
      .filter((u) => {
        const email = (u.email ?? "").toLowerCase();
        return e.entry.startsWith("@") ? email.endsWith(e.entry) : email === e.entry;
      })
      .map((u) => ({ id: u.id, email: u.email ?? "", name: profileNameOf(u.app_metadata) ?? displayName(u.user_metadata) }));
    const use = members.reduce((acc, m) => ({ runs: acc.runs + (byUser.get(m.id)?.runs ?? 0), credits: acc.credits + (byUser.get(m.id)?.credits ?? 0) }), { runs: 0, credits: 0 });
    return { ...e, members, runs30d: use.runs, credits30d: use.credits };
  });
}

// ── Referral payouts (migration 0024) ──────────────────────────────────

export interface AdminPayout {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  gross: number;
  tax: number;
  net: number;
  status: "requested" | "paid" | "rejected";
  requestedAt: string;
  processedAt: string | null;
  note: string | null;
  /** Bank details to transfer to (opened server-side for staff); null if the account was removed. */
  bank: { holder: string; bank: string; account: string; rrnMasked: string } | null;
  /** Signs the member may have bought through their own invite (lib/referral.ts referralRisks). */
  risks: ReferralRisk[];
  /** Friends whose purchases earned this member a share. */
  buyers: number;
}

export interface AdminPayoutSummary {
  rows: AdminPayout[];
  /** Shares still in their hold, and confirmed but not yet requested, across everyone. */
  held: number;
  owed: number;
  paidThisMonth: number;
  commissions30d: { count: number; amount: number };
}

/** Open requests first, then the latest processed ones. Opens bank details — staff only (callers check getAdminUser). */
export async function listReferralPayouts(): Promise<AdminPayoutSummary | null> {
  const admin = createAdminClient();
  const [payouts, accounts, commissions] = await Promise.all([
    admin.from("referral_payouts").select("id, user_id, gross, tax, net, status, requested_at, processed_at, note").order("requested_at", { ascending: false }).limit(200),
    admin.from("referral_payout_accounts").select("user_id, holder_name, bank_name, account_sealed, rrn_sealed"),
    admin.from("referral_commissions").select("referrer_id, buyer_id, commission, status, available_at, created_at"),
  ]);
  if (payouts.error || commissions.error) return null;
  const { open } = await import("@/lib/crypto/secret-box");
  const { env } = await import("@/lib/env");
  const secret = env.API_KEY_ENCRYPTION_SECRET;
  const reveal = (sealed: string) => {
    try {
      return secret ? open(sealed, secret) : "";
    } catch {
      return "";
    }
  };
  const acct = new Map((accounts.data ?? []).map((a) => [a.user_id, a]));
  const inviters = [...new Set((payouts.data ?? []).map((p) => p.user_id))];
  const buyersOf = new Map<string, string[]>();
  for (const c of commissions.data ?? []) {
    if (!inviters.includes(c.referrer_id)) continue;
    buyersOf.set(c.referrer_id, [...new Set([...(buyersOf.get(c.referrer_id) ?? []), c.buyer_id])]);
  }
  const people = [...new Set([...inviters, ...[...buyersOf.values()].flat()])];
  // Masked card numbers per person, from stored payment records (older Toss orders carry them).
  const cardsOf = new Map<string, string[]>();
  if (people.length) {
    const { data: cardRows } = await admin.from("payments").select("user_id, card:raw->card->>number").in("user_id", people).in("status", ["done", "canceled"]);
    for (const r of cardRows ?? []) if (typeof r.card === "string") cardsOf.set(r.user_id, [...(cardsOf.get(r.user_id) ?? []), r.card]);
  }
  const users = new Map<string, { email: string; name: string | null }>();
  await Promise.all(
    people.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      if (data.user) users.set(id, { email: data.user.email ?? "", name: profileNameOf(data.user.app_metadata) ?? displayName(data.user.user_metadata) });
    }),
  );
  const rows: AdminPayout[] = (payouts.data ?? []).map((p) => {
    const a = acct.get(p.user_id);
    const rrn = a ? reveal(a.rrn_sealed) : "";
    return {
      id: p.id,
      userId: p.user_id,
      email: users.get(p.user_id)?.email ?? "",
      name: users.get(p.user_id)?.name ?? null,
      gross: p.gross,
      tax: p.tax,
      net: p.net,
      status: p.status,
      requestedAt: p.requested_at,
      processedAt: p.processed_at,
      note: p.note,
      bank: a ? { holder: a.holder_name, bank: a.bank_name, account: reveal(a.account_sealed) || "(열 수 없음)", rrnMasked: rrn ? `${rrn.slice(0, 6)}-${rrn.slice(6, 7)}******` : "(열 수 없음)" } : null,
      risks: referralRisks(
        { email: users.get(p.user_id)?.email ?? "", cards: cardsOf.get(p.user_id) ?? [], name: a?.holder_name ?? users.get(p.user_id)?.name ?? null },
        (buyersOf.get(p.user_id) ?? []).map((b) => ({ email: users.get(b)?.email ?? "", cards: cardsOf.get(b) ?? [], name: users.get(b)?.name ?? null })),
      ),
      buyers: buyersOf.get(p.user_id)?.length ?? 0,
    };
  });
  rows.sort((a, b) => Number(b.status === "requested") - Number(a.status === "requested"));
  const now = Date.now();
  const monthStart = kstDay(now).slice(0, 8) + "01";
  const live = (commissions.data ?? []).filter((c) => c.status !== "canceled");
  const confirmed = live.filter((c) => new Date(c.available_at).getTime() <= now).reduce((s, c) => s + c.commission, 0);
  const requestedOrPaid = (payouts.data ?? []).filter((p) => p.status !== "rejected").reduce((s, p) => s + p.gross, 0);
  const recent = live.filter((c) => new Date(c.created_at).getTime() >= now - 30 * DAY_MS);
  return {
    rows,
    held: live.filter((c) => new Date(c.available_at).getTime() > now).reduce((s, c) => s + c.commission, 0),
    owed: Math.max(0, confirmed - requestedOrPaid),
    paidThisMonth: (payouts.data ?? []).filter((p) => p.status === "paid" && p.processed_at && kstDay(p.processed_at) >= monthStart).reduce((s, p) => s + p.gross, 0),
    commissions30d: { count: recent.length, amount: recent.reduce((s, c) => s + c.commission, 0) },
  };
}

/** The full resident registration number for one payout, for the 지급명세서 — logged by the caller. */
export async function revealPayoutRrn(userId: string): Promise<string | null> {
  const { data } = await createAdminClient().from("referral_payout_accounts").select("rrn_sealed").eq("user_id", userId).maybeSingle();
  if (!data) return null;
  const { open } = await import("@/lib/crypto/secret-box");
  const { env } = await import("@/lib/env");
  try {
    return env.API_KEY_ENCRYPTION_SECRET ? open(data.rrn_sealed, env.API_KEY_ENCRYPTION_SECRET) : null;
  } catch {
    return null;
  }
}

// ── Payments: revenue against costs, refunds, tax invoices ─────────────

export interface AdminPaymentRow {
  orderId: string;
  userId: string;
  email: string;
  plan: string | null;
  amount: number;
  refunded: number;
  status: string;
  method: string | null;
  approvedAt: string | null;
  createdAt: string;
  /** A paid order with money left on it: a refund made on Naver can be recorded from here. */
  refundable: boolean;
}

export interface AdminTaxInvoice {
  id: string;
  orderId: string;
  email: string;
  amount: number;
  businessNo: string;
  company: string;
  ceo: string;
  sendTo: string;
  status: "requested" | "issued" | "rejected";
  createdAt: string;
}

export interface AdminPayments {
  days: number;
  summary: RevenueSummary;
  rows: AdminPaymentRow[];
  invoices: AdminTaxInvoice[] | null;
}

/** The last `days` days of payments with an estimated margin, the latest orders and tax invoice requests. Staff only (callers check getAdminUser). */
export async function getAdminPayments(days = 30): Promise<AdminPayments> {
  const admin = createAdminClient();
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const cols = "order_id, user_id, amount, status, plan, method, approved_at, created_at";
  const withRefunds = await admin.from("payments").select(`${cols}, refunded_amount`).order("created_at", { ascending: false }).limit(500);
  // refunded_amount arrives with migration 0025.
  const payments = withRefunds.error ? await admin.from("payments").select(cols).order("created_at", { ascending: false }).limit(500) : withRefunds;
  const [runs, shares, invoices] = await Promise.all([
    admin.from("generations").select("credits_used").eq("status", "done").gte("created_at", since).gt("credits_used", 0).limit(RUN_ROWS),
    admin.from("referral_commissions").select("commission").eq("status", "pending").gte("created_at", since),
    admin.from("tax_invoice_requests").select("id, order_id, user_id, business_no, company, ceo_name, email, status, created_at").order("created_at", { ascending: false }).limit(100),
  ]);
  type Row = { order_id: string; user_id: string; amount: number; status: string; plan: string | null; method: string | null; approved_at: string | null; created_at: string; refunded_amount?: number };
  const all = (payments.data ?? []) as unknown as Row[];
  const inWindow = all.filter((p) => (p.approved_at ?? p.created_at) >= since);
  const summary = revenueSummary({
    payments: inWindow.map((p) => ({ amount: p.amount, refunded: p.refunded_amount ?? 0, status: p.status, plan: p.plan, approved: !!p.approved_at })),
    creditsUsed: (runs.data ?? []).reduce((s, r) => s + (r.credits_used ?? 0), 0),
    referralShares: (shares.data ?? []).reduce((s, r) => s + r.commission, 0),
  });
  const latest = all.slice(0, 100);
  const ids = [...new Set([...latest.map((p) => p.user_id), ...(invoices.data ?? []).map((i) => i.user_id)])];
  const emails = new Map<string, string>();
  await Promise.all(
    ids.map(async (id) => {
      const { data } = await admin.auth.admin.getUserById(id);
      emails.set(id, data.user?.email ?? "");
    }),
  );
  const amountOf = new Map(all.map((p) => [p.order_id, p.amount]));
  return {
    days,
    summary,
    rows: latest.map((p) => ({
      orderId: p.order_id,
      userId: p.user_id,
      email: emails.get(p.user_id) ?? "",
      plan: p.plan,
      amount: p.amount,
      refunded: p.refunded_amount ?? 0,
      status: p.status,
      method: p.method,
      approvedAt: p.approved_at,
      createdAt: p.created_at,
      refundable: p.status === "done" && (p.refunded_amount ?? 0) < p.amount,
    })),
    invoices: invoices.error
      ? null
      : (invoices.data ?? []).map((i) => ({ id: i.id, orderId: i.order_id, email: emails.get(i.user_id) ?? "", amount: amountOf.get(i.order_id) ?? 0, businessNo: i.business_no, company: i.company, ceo: i.ceo_name, sendTo: i.email, status: i.status, createdAt: i.created_at })),
  };
}

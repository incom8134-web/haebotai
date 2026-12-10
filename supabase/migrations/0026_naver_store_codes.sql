-- Plans are sold on the Naver Smart Store; Toss Payments is gone
-- (lib/site/store.ts, lib/payments/redeem-code.ts).
--
-- For each Naver order, staff create a one-time code in /admin/payments
-- and send it to the buyer. The buyer enters it on the site; redeem_code
-- turns it into a `payments` row (provider 'naver') and finishes it with
-- activate_order (0022), so plan days, credits, the inviter's share (0024),
-- refunds (revoke_order, 0025), payment history and the admin revenue page
-- all work exactly as they did for Toss orders.
--
-- Only the SHA-256 of a code is stored; staff see its last four characters.

-- Where an order was paid. Existing rows were Toss test or live orders.
alter table payments add column if not exists provider text not null default 'toss';
alter table payments drop constraint if exists payments_provider_check;
alter table payments add constraint payments_provider_check check (provider in ('toss', 'naver'));

create table if not exists redeem_codes (
  id           uuid primary key default gen_random_uuid(),
  code_hash    text not null unique,
  hint         text not null,                -- last four characters, for staff
  product      text not null check (product in ('plus', 'pro', 'topup')),
  note         text,                         -- e.g. the Naver order number
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  redeemed_by  uuid references auth.users(id) on delete set null,
  redeemed_at  timestamptz,
  order_id     text unique references payments(order_id) on delete set null,
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users(id) on delete set null
);

create index if not exists redeem_codes_created on redeem_codes (created_at desc);

-- Staff only, through the service role: members never read codes.
alter table redeem_codes enable row level security;
revoke all on redeem_codes from anon, authenticated;
grant select, insert, update, delete on redeem_codes to service_role;

-- Redeems one code for one member, in one transaction. The amount, days
-- and credits come from the server's price list (lib/payments/pro.ts), and
-- p_product must match the code, so a stale caller can't grant the wrong
-- plan. Returns {ok, reason?, order_id?}; reasons: invalid, used, revoked,
-- mismatch, plan_required (a top-up needs a running Plus or Pro).
create or replace function redeem_code(
  p_code_hash text,
  p_user_id uuid,
  p_product text,
  p_amount int,
  p_days int,
  p_credits int
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code redeem_codes%rowtype;
  v_order_id text;
  v_granted boolean;
begin
  select * into v_code from redeem_codes where code_hash = p_code_hash for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid');
  end if;
  if v_code.revoked_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'revoked');
  end if;
  if v_code.redeemed_at is not null then
    return jsonb_build_object('ok', false, 'reason', 'used');
  end if;
  if v_code.product <> p_product then
    return jsonb_build_object('ok', false, 'reason', 'mismatch');
  end if;
  if p_product = 'topup' and not exists (
    select 1 from memberships where user_id = p_user_id and plan in ('plus', 'pro') and expires_at > now()
  ) then
    return jsonb_build_object('ok', false, 'reason', 'plan_required');
  end if;

  v_order_id := 'naver_' || replace(v_code.id::text, '-', '');
  insert into payments (user_id, order_id, amount, plan, status, provider)
  values (p_user_id, v_order_id, p_amount, p_product, 'pending', 'naver');

  v_granted := activate_order(
    v_order_id, null, 'naver_store', now(),
    jsonb_build_object('code_id', v_code.id, 'hint', v_code.hint, 'note', v_code.note),
    p_days, p_credits
  );
  if not v_granted then
    raise exception 'activate_order did not finish %', v_order_id; -- rolls the whole redeem back
  end if;

  update redeem_codes set redeemed_by = p_user_id, redeemed_at = now(), order_id = v_order_id where id = v_code.id;
  return jsonb_build_object('ok', true, 'order_id', v_order_id);
end;
$$;

revoke all on function redeem_code(text, uuid, text, int, int, int) from public, authenticated, anon;
grant execute on function redeem_code(text, uuid, text, int, int, int) to service_role;

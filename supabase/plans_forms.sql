-- Plans + usage limits, payment/donation forms, notices. Run AFTER wallet.sql.
-- Everything here is enforced inside the database or on the server. The browser only displays it.

-- ---------- WhatsApp chat button: the number is set in the admin panel; empty means the button is hidden ----------
alter table platform_settings add column if not exists whatsapp_number text;

-- ---------- plans (days = 0 means free forever, no expiry; exactly one such plan) ----------
create table plans (
  id text primary key, name text not null,
  price_paise bigint not null check (price_paise >= 0),
  txn_limit int not null check (txn_limit > 0), call_limit int not null check (call_limit > 0),
  days int not null check (days >= 0), created_at timestamptz default now());
create unique index one_free_plan on plans (days) where days = 0;
insert into plans (id, name, price_paise, txn_limit, call_limit, days) values
  ('free', 'Free', 0, 50, 500, 0), ('starter', 'Starter', 99900, 500, 5000, 30), ('business', 'Business', 499900, 5000, 50000, 30);

create table subscriptions (
  user_id uuid primary key references auth.users on delete cascade,
  plan_id text not null references plans (id), ends_at timestamptz,
  period_start timestamptz not null default now(), txn_used int not null default 0, call_used int not null default 0);

-- ---------- payment / donation forms (revoking = deleting the row) ----------
create table payment_forms (
  id uuid primary key default gen_random_uuid(), slug text unique not null,
  user_id uuid not null references auth.users on delete cascade,
  type text not null check (type in ('payment', 'donation')), title text not null, description text,
  amounts_paise bigint[] not null default '{}', allow_custom boolean not null default true, min_paise bigint not null default 100,
  ask_name boolean not null default true, ask_email boolean not null default true, ask_phone boolean not null default false,
  button_text text not null default 'Pay now', thanks text not null default 'Thank you!',
  goal_paise bigint check (goal_paise > 0), show_goal boolean not null default true, created_at timestamptz default now());
create index on payment_forms (user_id, created_at desc);

create table notices (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade, text text not null, created_at timestamptz default now());
create table rate_events (id bigserial primary key, bucket text not null, ip text not null, at timestamptz not null default now());
create index on rate_events (bucket, ip, at);

-- ---------- orders: purpose, plan, form, payer ----------
alter table orders alter column user_id drop not null;                      -- anonymous demo payments belong to the platform
alter table orders drop constraint orders_route_check;
alter table orders add constraint orders_route_check check (route in ('direct', 'wallet', 'platform'));
alter table orders
  add column purpose text not null default 'payment' check (purpose in ('payment', 'plan', 'demo')),
  add column plan_id text references plans (id),
  add column form_id uuid references payment_forms (id) on delete set null,   -- deleting a form keeps its payments
  add column form_title text, add column thanks text,
  add column payer_name text, add column payer_email text, add column payer_phone text,
  add constraint plan_orders_need_plan check (purpose <> 'plan' or plan_id is not null);

-- ---------- RLS ----------
alter table plans enable row level security; alter table subscriptions enable row level security;
alter table payment_forms enable row level security; alter table notices enable row level security;
alter table rate_events enable row level security;
create policy plans_read on plans for select using (true);
create policy own on subscriptions for select using (user_id = auth.uid());
create policy own on payment_forms for select using (user_id = auth.uid());
create policy own on notices for select using (user_id = auth.uid());

-- ---------- plan switching (used on confirmed payment and by the admin) ----------
create or replace function activate_plan(p_user uuid, p_plan text) returns void
language plpgsql security definer set search_path = public as $$
declare p plans%rowtype; s subscriptions%rowtype; v_end timestamptz;
begin
  select * into p from plans where id = p_plan;
  if not found then raise exception 'Unknown plan'; end if;
  insert into subscriptions (user_id, plan_id) values (p_user, 'free') on conflict do nothing;
  select * into s from subscriptions where user_id = p_user for update;
  if p.days = 0 then v_end := null;
  elsif s.plan_id = p.id and s.ends_at > now() then v_end := s.ends_at + make_interval(days => p.days);   -- renewing adds time
  else v_end := now() + make_interval(days => p.days); end if;
  update subscriptions set plan_id = p.id, ends_at = v_end, period_start = now(), txn_used = 0, call_used = 0 where user_id = p_user;
end $$;

-- ---------- one atomic quota check per API call ----------
-- returns 'ok', 'api_limit_reached' or 'txn_limit_reached'. Paid plan ended -> back to Free. Free usage resets every 30 days.
create or replace function consume_quota(p_user uuid, p_calls int, p_new_txn boolean) returns text
language plpgsql security definer set search_path = public as $$
declare s subscriptions%rowtype; p plans%rowtype; f plans%rowtype;
begin
  insert into subscriptions (user_id, plan_id) values (p_user, 'free') on conflict do nothing;
  select * into s from subscriptions where user_id = p_user for update;         -- serialises concurrent calls per merchant
  select * into p from plans where id = s.plan_id;
  if p.days > 0 and (s.ends_at is null or s.ends_at < now()) then
    select * into f from plans where days = 0;
    update subscriptions set plan_id = f.id, ends_at = null, period_start = now(), txn_used = 0, call_used = 0 where user_id = p_user returning * into s;
    p := f;
  elsif p.days = 0 and s.period_start < now() - interval '30 days' then
    update subscriptions set period_start = now(), txn_used = 0, call_used = 0 where user_id = p_user returning * into s;
  end if;
  if p_new_txn and s.txn_used >= p.txn_limit then return 'txn_limit_reached'; end if;
  if p_calls > 0 and s.call_used + p_calls > p.call_limit then return 'api_limit_reached'; end if;
  if p_calls > 0 then update subscriptions set call_used = call_used + p_calls where user_id = p_user; end if;
  return 'ok';
end $$;

-- ---------- settlement (replaces the wallet.sql version) ----------
-- plan payment  -> the plan switches on in the same transaction
-- merchant payment -> counts toward the transaction limit; wallet orders credit the full amount;
--                     a donation form that reaches its goal is deleted and the merchant is notified
create or replace function settle_order(p_order_id text, p_utr text, p_paid_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_avail bigint; f payment_forms%rowtype; v_raised bigint;
begin
  update orders set status = 'PAID', utr = p_utr, paid_at = p_paid_at
   where order_id = p_order_id and status = 'PENDING' returning * into o;     -- unique(utr) aborts the whole txn on reuse
  if not found then return false; end if;

  if o.purpose = 'plan' then
    perform activate_plan(o.user_id, o.plan_id);
  elsif o.purpose = 'payment' then
    insert into subscriptions (user_id, plan_id) values (o.user_id, 'free') on conflict do nothing;
    update subscriptions set txn_used = txn_used + 1 where user_id = o.user_id;
    if o.route = 'wallet' then
      insert into wallet_accounts (user_id, available_paise) values (o.user_id, o.amount_paise)
        on conflict (user_id) do update set available_paise = wallet_accounts.available_paise + o.amount_paise, updated_at = now()
        returning available_paise into v_avail;
      insert into wallet_ledger (user_id, kind, order_id, gross_paise, amount_paise, available_after)
        values (o.user_id, 'credit', o.order_id, o.amount_paise, o.amount_paise, v_avail);
    end if;
    if o.form_id is not null then
      select * into f from payment_forms where id = o.form_id;
      if found and f.type = 'donation' and f.goal_paise is not null then
        select coalesce(sum(amount_paise), 0) into v_raised from orders where form_id = f.id and status = 'PAID';
        if v_raised >= f.goal_paise then
          insert into notices (user_id, text) values (f.user_id, 'The donation link “' || f.title || '” reached its goal, so it was revoked and deleted automatically.');
          delete from payment_forms where id = f.id;
        end if;
      end if;
    end if;
  end if;
  return true;
end $$;

revoke all on function activate_plan(uuid, text), consume_quota(uuid, int, boolean), settle_order(text, text, timestamptz) from public, anon, authenticated;

-- Multi-tenant shared wallet + settlement. Run AFTER schema.sql.
-- Admin access is password-only (ADMIN_PASSWORD env var, checked on the server). No user or email is ever an admin.
create table admin_attempts (id bigserial primary key, ip text not null, at timestamptz not null default now());
alter table admin_attempts enable row level security;
revoke all on admin_attempts from anon, authenticated;   -- server only: throttles password guesses

alter table api_keys add column if not exists key_enc text;   -- encrypted copy so owners can copy a key any time (never exposed to the browser)

-- ---------- platform settings (single row) ----------
create table platform_settings (
  id int primary key default 1 check (id = 1),
  master_mid_enc text, master_upi_enc text, master_mid_masked text, master_upi_masked text,
  fee_pct numeric(4,2) not null default 2.5 check (fee_pct between 1 and 5),
  updated_at timestamptz default now());
insert into platform_settings (id) values (1) on conflict do nothing;
alter table platform_settings enable row level security;
revoke all on platform_settings from anon, authenticated;
grant select (id, fee_pct) on platform_settings to authenticated;       -- merchants may read the fee, nothing else
create policy fee_read on platform_settings for select to authenticated using (true);

-- ---------- orders: route; QP (wallet) or KP (direct) ids. No fee is taken on a payment. ----------
alter table orders add column route text not null default 'direct' check (route in ('direct','wallet'));
alter table orders drop constraint orders_order_id_check;
alter table orders add constraint orders_order_id_check check (order_id ~ '^(KP|QP)[0-9A-F]{10}$');

-- ---------- balances + immutable ledger ----------
create table wallet_accounts (
  user_id uuid primary key references auth.users on delete cascade,
  available_paise bigint not null default 0 check (available_paise >= 0),
  pending_paise bigint not null default 0 check (pending_paise >= 0),
  updated_at timestamptz default now());
create table wallet_ledger (
  id bigserial primary key, user_id uuid not null references auth.users on delete cascade,
  kind text not null check (kind in ('credit','payout_lock','payout_refund','payout_settled')),
  order_id text, payout_id uuid, gross_paise bigint, fee_paise bigint,
  amount_paise bigint not null, available_after bigint not null, created_at timestamptz default now());
create unique index one_credit_per_order on wallet_ledger (order_id) where kind = 'credit';  -- idempotent credits
create index on wallet_ledger (user_id, created_at desc);

-- ---------- KYC ----------
create table kyc_challenges (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  otp text not null, expires_at timestamptz not null, used boolean not null default false);
create table kyc_submissions (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  legal_name text not null, business_name text not null,
  aadhaar_enc text not null, aadhaar_last4 text not null,
  front_path text not null, back_path text not null, video_path text not null, otp text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  reject_note text, reviewed_by uuid, reviewed_at timestamptz, created_at timestamptz default now());
create unique index one_open_kyc on kyc_submissions (user_id) where status in ('pending','approved');

-- ---------- payout profile + withdrawals ----------
create table payout_profiles (
  user_id uuid primary key references auth.users on delete cascade,
  kind text not null check (kind in ('upi','bank')),
  upi_id text, holder_name text, account_enc text, account_last4 text, ifsc text, updated_at timestamptz default now(),
  check ((kind = 'upi' and upi_id is not null) or (kind = 'bank' and holder_name is not null and account_enc is not null and ifsc is not null)));
create table payouts (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  amount_paise bigint not null check (amount_paise > 0),                 -- amount withdrawn from the wallet
  fee_pct numeric(4,2) not null, fee_paise bigint not null check (fee_paise >= 0),   -- withdrawal fee, fixed when requested
  net_paise bigint not null check (net_paise > 0),                       -- what the admin transfers to the merchant
  status text not null default 'pending' check (status in ('pending','settled','rejected')),
  dest_kind text not null, dest_upi text, dest_holder text, dest_account_enc text, dest_account_last4 text, dest_ifsc text,
  utr text unique check (utr ~ '^\d{12}$'), note text,
  created_at timestamptz default now(), processed_at timestamptz, processed_by uuid);
create index on payouts (user_id, created_at desc);

-- ---------- atomic settlement: the FULL amount is credited, once. The fee is charged at withdrawal. ----------
create or replace function settle_order(p_order_id text, p_utr text, p_paid_at timestamptz) returns boolean
language plpgsql security definer set search_path = public as $$
declare o orders%rowtype; v_avail bigint;
begin
  update orders set status = 'PAID', utr = p_utr, paid_at = p_paid_at
   where order_id = p_order_id and status = 'PENDING' returning * into o;     -- unique(utr) aborts the whole txn on reuse
  if not found then return false; end if;
  if o.route = 'wallet' then
    insert into wallet_accounts (user_id, available_paise) values (o.user_id, o.amount_paise)
      on conflict (user_id) do update set available_paise = wallet_accounts.available_paise + o.amount_paise, updated_at = now()
      returning available_paise into v_avail;
    insert into wallet_ledger (user_id, kind, order_id, gross_paise, amount_paise, available_after)
      values (o.user_id, 'credit', o.order_id, o.amount_paise, o.amount_paise, v_avail);
  end if;
  return true;
end $$;

create or replace function request_payout(p_user uuid, p_amount bigint) returns uuid
language plpgsql security definer set search_path = public as $$
declare w wallet_accounts%rowtype; pr payout_profiles%rowtype; v_id uuid; v_pct numeric; v_fee bigint; v_net bigint;
begin
  if not exists (select 1 from kyc_submissions where user_id = p_user and status = 'approved') then
    raise exception 'Complete KYC before requesting a payout'; end if;
  select * into pr from payout_profiles where user_id = p_user;
  if not found then raise exception 'Save a payout profile first'; end if;
  select * into w from wallet_accounts where user_id = p_user for update;   -- row lock: no overdraft races
  if not found then raise exception 'Your wallet has no balance yet'; end if;
  if p_amount <= 0 or p_amount > w.available_paise then
    raise exception 'Amount must be above 0 and within your available balance'; end if;
  select fee_pct into v_pct from platform_settings where id = 1;
  v_fee := round(p_amount * v_pct / 100)::bigint;                           -- withdrawal fee
  v_net := p_amount - v_fee;                                                 -- what the merchant receives
  update wallet_accounts set available_paise = available_paise - p_amount, pending_paise = pending_paise + p_amount, updated_at = now()
   where user_id = p_user returning * into w;
  insert into payouts (user_id, amount_paise, fee_pct, fee_paise, net_paise, dest_kind, dest_upi, dest_holder, dest_account_enc, dest_account_last4, dest_ifsc)
    values (p_user, p_amount, v_pct, v_fee, v_net, pr.kind, pr.upi_id, pr.holder_name, pr.account_enc, pr.account_last4, pr.ifsc) returning id into v_id;
  insert into wallet_ledger (user_id, kind, payout_id, gross_paise, fee_paise, amount_paise, available_after)
    values (p_user, 'payout_lock', v_id, p_amount, v_fee, p_amount, w.available_paise);
  return v_id;
end $$;

create or replace function settle_payout(p_id uuid, p_utr text, p_admin uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payouts%rowtype; w wallet_accounts%rowtype;
begin
  select * into p from payouts where id = p_id for update;
  if not found or p.status <> 'pending' then raise exception 'This payout is not pending'; end if;
  update payouts set status = 'settled', utr = p_utr, processed_at = now(), processed_by = p_admin where id = p_id;  -- unique(utr)
  update wallet_accounts set pending_paise = pending_paise - p.amount_paise, updated_at = now() where user_id = p.user_id returning * into w;
  insert into wallet_ledger (user_id, kind, payout_id, gross_paise, fee_paise, amount_paise, available_after)
    values (p.user_id, 'payout_settled', p.id, p.amount_paise, p.fee_paise, p.net_paise, w.available_paise);   -- amount = what was transferred
end $$;

create or replace function reject_payout(p_id uuid, p_note text, p_admin uuid) returns void
language plpgsql security definer set search_path = public as $$
declare p payouts%rowtype; w wallet_accounts%rowtype;
begin
  select * into p from payouts where id = p_id for update;
  if not found or p.status <> 'pending' then raise exception 'This payout is not pending'; end if;
  update payouts set status = 'rejected', note = p_note, processed_at = now(), processed_by = p_admin where id = p_id;
  update wallet_accounts set pending_paise = pending_paise - p.amount_paise, available_paise = available_paise + p.amount_paise, updated_at = now()
   where user_id = p.user_id returning * into w;                                  -- locked amount returns to available
  insert into wallet_ledger (user_id, kind, payout_id, amount_paise, available_after) values (p.user_id, 'payout_refund', p.id, p.amount_paise, w.available_paise);
end $$;

create or replace function kyc_review(p_id uuid, p_approve boolean, p_note text, p_admin uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update kyc_submissions set status = case when p_approve then 'approved' else 'rejected' end,
    reject_note = case when p_approve then null else p_note end, reviewed_by = p_admin, reviewed_at = now()
   where id = p_id and status = 'pending';
  if not found then raise exception 'This submission is not pending'; end if;
end $$;

revoke all on function settle_order(text,text,timestamptz), request_payout(uuid,bigint), settle_payout(uuid,text,uuid),
  reject_payout(uuid,text,uuid), kyc_review(uuid,boolean,text,uuid) from public, anon, authenticated;

-- ---------- RLS: a merchant only ever reads rows with their own user_id ----------
alter table wallet_accounts enable row level security; alter table wallet_ledger enable row level security;
alter table kyc_challenges enable row level security; alter table kyc_submissions enable row level security;
alter table payout_profiles enable row level security; alter table payouts enable row level security;
create policy own on wallet_accounts for select using (user_id = auth.uid());
create policy own on wallet_ledger for select using (user_id = auth.uid());
create policy own on kyc_submissions for select using (user_id = auth.uid());
create policy own on payout_profiles for select using (user_id = auth.uid());
create policy own on payouts for select using (user_id = auth.uid());
revoke all on kyc_challenges from anon, authenticated;                       -- server only
revoke select on kyc_submissions, payout_profiles, payouts from anon, authenticated;
grant select (id, user_id, legal_name, business_name, aadhaar_last4, status, reject_note, created_at, reviewed_at) on kyc_submissions to authenticated;
grant select (user_id, kind, upi_id, holder_name, account_last4, ifsc, updated_at) on payout_profiles to authenticated;
grant select (id, user_id, amount_paise, fee_pct, fee_paise, net_paise, status, dest_kind, dest_upi, dest_holder, dest_account_last4, dest_ifsc, utr, note, created_at, processed_at) on payouts to authenticated;

-- ---------- private KYC bucket: each merchant can reach only their own folder; the admin panel reads files through server-signed links ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc', 'kyc', false, 52428800, array['image/jpeg','image/png','image/webp','video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public = false;
create policy kyc_owner_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text);
create policy kyc_owner_read on storage.objects for select to authenticated
  using (bucket_id = 'kyc' and (storage.foldername(name))[1] = auth.uid()::text);

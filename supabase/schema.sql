-- Run in Supabase SQL editor.
create extension if not exists pgcrypto;

create table profiles (id uuid primary key references auth.users on delete cascade, business_name text, email text, created_at timestamptz default now());
create table merchant_connections (
  user_id uuid primary key references auth.users on delete cascade,
  business_name text not null, upi_id_enc text not null, mid_enc text not null,
  upi_masked text, mid_masked text, status text not null default 'pending', created_at timestamptz default now());
create table api_keys (
  id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  prefix text not null, key_hash text not null unique, key_enc text, mode text not null check (mode in ('live','test')),
  revoked_at timestamptz, created_at timestamptz default now());
create table orders (
  order_id text primary key check (order_id ~ '^KP[0-9A-F]{10}$'),
  user_id uuid not null references auth.users on delete cascade, mode text not null,
  amount_paise bigint not null check (amount_paise > 0), status text not null default 'PENDING',
  upi_uri text not null, expires_at timestamptz not null, last_checked_at timestamptz,
  utr text unique check (utr ~ '^\d{12}$'), paid_at timestamptz, created_at timestamptz default now());
create index on orders (user_id, created_at desc);
create table webhooks (id uuid primary key default gen_random_uuid(), user_id uuid not null references auth.users on delete cascade,
  url text not null, secret_enc text not null, active boolean default true, created_at timestamptz default now());
create table webhook_deliveries (id bigserial primary key, webhook_id uuid references webhooks on delete cascade, event text, order_id text,
  payload text, attempt int, status_code int, success boolean, next_retry_at timestamptz, created_at timestamptz default now());
create table api_logs (id bigserial primary key, user_id uuid, endpoint text, method text, status_code int, ip text, created_at timestamptz default now());

-- settlement: one atomic guarded update; unique(utr) blocks reuse
create function settle_order(p_order_id text, p_utr text, p_paid_at timestamptz) returns boolean
language plpgsql security definer as $$
declare n int;
begin
  update orders set status='PAID', utr=p_utr, paid_at=p_paid_at where order_id=p_order_id and status='PENDING';
  get diagnostics n = row_count;
  return n = 1;
end $$;
revoke all on function settle_order(text,text,timestamptz) from public, anon, authenticated;

-- new user -> profile
create function handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, business_name) values (new.id, new.email, new.raw_user_meta_data->>'business_name');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function handle_new_user();

-- RLS: browser can only read its own rows; all writes go through server functions
alter table profiles enable row level security;
alter table merchant_connections enable row level security; alter table api_keys enable row level security;
alter table orders enable row level security; alter table webhooks enable row level security;
alter table webhook_deliveries enable row level security; alter table api_logs enable row level security;
create policy own on profiles for select using (id = auth.uid());
create policy own on merchant_connections for select using (user_id = auth.uid());
create policy own on api_keys for select using (user_id = auth.uid());
create policy own on orders for select using (user_id = auth.uid());
create policy own on webhooks for select using (user_id = auth.uid());
create policy own on api_logs for select using (user_id = auth.uid());
create policy own on webhook_deliveries for select using (webhook_id in (select id from webhooks where user_id = auth.uid()));

-- hide encrypted/hashed columns from the browser entirely
revoke select on merchant_connections, api_keys, webhooks from authenticated, anon;
grant select (user_id, business_name, upi_masked, mid_masked, status, created_at) on merchant_connections to authenticated;
grant select (id, user_id, prefix, mode, revoked_at, created_at) on api_keys to authenticated;
grant select (id, user_id, url, active, created_at) on webhooks to authenticated;
revoke all on orders, api_logs, webhook_deliveries, profiles from anon;

-- There is no admin account or admin email. The admin panel at /saksham opens only with the ADMIN_PASSWORD env var.

-- every minute: retry failed webhooks + expire stale orders (enable pg_cron and pg_net in Database > Extensions)
-- Replace the URL and CRON_SECRET (same value as the Vercel env var CRON_SECRET), then run:
-- select cron.schedule('kwickpay-tick','* * * * *',$$select net.http_get(url:='https://YOUR-APP.vercel.app/api/retry', headers:='{"Authorization":"Bearer YOUR_CRON_SECRET"}'::jsonb)$$);

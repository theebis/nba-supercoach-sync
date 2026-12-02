-- SCHOOPS Supabase schema and Row-Level Security (RLS) rules.
-- Run once in Supabase -> SQL Editor (safe to re-run; idempotent).
--
-- Security guarantees:
--   1. Every user can only SELECT / INSERT / UPDATE / DELETE their own rows (auth.uid() = user_id).
--   2. public.user_data enforces a 1 MB ceiling on the JSON payload so no account can abuse storage.
--   3. public.alerts_sent is written only by the GitHub Actions service role (scripts/send_alerts.mjs);
--      anon / authenticated browser clients have zero access to it.

create table if not exists public.user_data (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint user_data_size_limit check (octet_length(data::text) < 1000000)
);

-- Add the size limit safely if the table already existed before this schema was committed
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'user_data_size_limit'
  ) then
    alter table public.user_data
      add constraint user_data_size_limit check (octet_length(data::text) < 1000000);
  end if;
end $$;

create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique,
  subscription jsonb not null,
  created_at timestamptz not null default now()
);

create table if not exists public.alerts_sent (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  key text not null,
  sent_at timestamptz not null default now(),
  unique (user_id, key)
);

alter table public.user_data enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.alerts_sent enable row level security;

-- user_data: own-row only (including DELETE for "Delete my synced data" in account.js)
drop policy if exists "user_data_select_own" on public.user_data;
create policy "user_data_select_own" on public.user_data
  for select using (auth.uid() = user_id);

drop policy if exists "user_data_insert_own" on public.user_data;
create policy "user_data_insert_own" on public.user_data
  for insert with check (auth.uid() = user_id);

drop policy if exists "user_data_update_own" on public.user_data;
create policy "user_data_update_own" on public.user_data
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "user_data_delete_own" on public.user_data;
create policy "user_data_delete_own" on public.user_data
  for delete using (auth.uid() = user_id);

-- push_subscriptions: own-row only
drop policy if exists "push_subscriptions_select_own" on public.push_subscriptions;
create policy "push_subscriptions_select_own" on public.push_subscriptions
  for select using (auth.uid() = user_id);

drop policy if exists "push_subscriptions_insert_own" on public.push_subscriptions;
create policy "push_subscriptions_insert_own" on public.push_subscriptions
  for insert with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_update_own" on public.push_subscriptions;
create policy "push_subscriptions_update_own" on public.push_subscriptions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "push_subscriptions_delete_own" on public.push_subscriptions;
create policy "push_subscriptions_delete_own" on public.push_subscriptions
  for delete using (auth.uid() = user_id);

-- alerts_sent: service_role only (no client policies = denied for anon & authenticated)

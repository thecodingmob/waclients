-- Sendpitch Phase 1 schema. Paste into Supabase SQL Editor and Run.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text, display_name text, whatsapp text,
  created_at timestamptz not null default now()
);
create table if not exists public.entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  plan text not null default 'free' check (plan in ('free','founding','agency')),
  lead_searches_per_month int not null default 5,
  pitches_per_month int not null default 3,
  status text not null default 'active',
  updated_at timestamptz not null default now()
);
create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('lead_search','pitch')),
  period text not null, -- YYYY-MM
  idempotency_key text not null,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key)
);
create index if not exists usage_user_period on public.usage_events(user_id, kind, period);
create table if not exists public.lead_searches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  niche text not null, city text not null, service text,
  results jsonb not null default '[]',
  created_at timestamptz not null default now()
);
create table if not exists public.pitches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slug text not null unique,
  prospect_domain text, payload jsonb not null,
  watermark boolean not null default true,
  opens int not null default 0,
  status text not null default 'sent' check (status in ('sent','opened','replied','won','lost')),
  created_at timestamptz not null default now()
);
create index if not exists pitches_user on public.pitches(user_id, created_at desc);
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  provider text not null default 'creem',
  provider_order_id text unique,
  plan text, amount_cents int, currency text default 'USD',
  status text not null, raw jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null, event_id text not null,
  payload jsonb not null, processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, event_id)
);

alter table public.profiles enable row level security;
alter table public.entitlements enable row level security;
alter table public.usage_events enable row level security;
alter table public.lead_searches enable row level security;
alter table public.pitches enable row level security;
alter table public.payments enable row level security;
alter table public.webhook_events enable row level security;

-- Owners read their own rows. Writes go through server (service role) only,
-- except profiles which owners may upsert.
create policy "own profile read" on public.profiles for select using (auth.uid() = id);
create policy "own profile write" on public.profiles for all using (auth.uid() = id) with check (auth.uid() = id);
create policy "own entitlement read" on public.entitlements for select using (auth.uid() = user_id);
create policy "own usage read" on public.usage_events for select using (auth.uid() = user_id);
create policy "own searches read" on public.lead_searches for select using (auth.uid() = user_id);
create policy "own pitches read" on public.pitches for select using (auth.uid() = user_id);
create policy "own payments read" on public.payments for select using (auth.uid() = user_id);
-- webhook_events: no policies = service role only.

-- Auto-create profile + free entitlement on signup
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email) on conflict (id) do nothing;
  insert into public.entitlements (user_id) values (new.id) on conflict (user_id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

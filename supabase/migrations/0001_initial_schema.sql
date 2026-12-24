-- 0001_initial_schema.sql
-- Versioned schema for JKR Billing on Supabase PostgreSQL

create extension if not exists pgcrypto;

-- Shared updated_at trigger
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- 1. Business profiles (one per authenticated owner)
create table if not exists public.business_profiles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique references auth.users(id) on delete cascade,
  name text not null default 'JKR ASSOCIATES',
  tag text not null default 'GST Filing • Accounting • Notice Management',
  addr text not null default '',
  phone text not null default '',
  email text not null default '',
  prefix text not null default 'JKR',
  show_svc boolean not null default true,
  logo_path text,
  qr_path text,
  sign_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_business_profiles_updated_at
before update on public.business_profiles
for each row execute function public.set_updated_at();

-- 2. Clients
create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  legacy_id text,
  name text not null check (length(trim(name)) > 0),
  prop text not null default '',
  addr text not null default '',
  city text not null default '',
  gstin text not null default '',
  fee numeric(12,2) not null default 0 check (fee >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, legacy_id)
);

create index if not exists idx_clients_owner_name on public.clients (owner_id, name);

create trigger trg_clients_updated_at
before update on public.clients
for each row execute function public.set_updated_at();

-- 3. Services
create table if not exists public.services (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  legacy_id text,
  name text not null check (length(trim(name)) > 0),
  price numeric(12,2) not null default 0 check (price >= 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, legacy_id)
);

create index if not exists idx_services_owner_sort on public.services (owner_id, sort_order, created_at);

create trigger trg_services_updated_at
before update on public.services
for each row execute function public.set_updated_at();

-- 4. Invoices (with client & business snapshots so historical bills never mutate)
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  client_id uuid references public.clients(id) on delete set null,
  invoice_no text not null check (length(trim(invoice_no)) > 0),
  financial_year text not null check (financial_year ~ '^\d{4}-\d{2}$'),
  invoice_date date not null,
  client_snapshot jsonb not null default '{}'::jsonb,
  biz_snapshot jsonb not null default '{}'::jsonb,
  disc numeric(12,2) not null default 0 check (disc >= 0),
  note text not null default '',
  subtotal numeric(12,2) not null default 0 check (subtotal >= 0),
  total numeric(12,2) not null default 0 check (total >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, invoice_no)
);

create index if not exists idx_invoices_owner_date on public.invoices (owner_id, invoice_date desc, created_at desc);
create index if not exists idx_invoices_owner_fy on public.invoices (owner_id, financial_year);
create index if not exists idx_invoices_client_id on public.invoices (client_id);

create trigger trg_invoices_updated_at
before update on public.invoices
for each row execute function public.set_updated_at();

-- 5. Invoice line items
create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position integer not null check (position >= 0),
  description text not null default '',
  amount numeric(12,2) not null default 0 check (amount >= 0),
  created_at timestamptz not null default now()
);

create index if not exists idx_invoice_items_invoice_pos on public.invoice_items (invoice_id, position);
create index if not exists idx_invoice_items_owner on public.invoice_items (owner_id);

-- 6. Per-owner, per-financial-year invoice sequence counter (for concurrency-safe numbering)
create table if not exists public.invoice_sequences (
  owner_id uuid not null references auth.users(id) on delete cascade,
  financial_year text not null check (financial_year ~ '^\d{4}-\d{2}$'),
  last_seq integer not null default 0 check (last_seq >= 0),
  updated_at timestamptz not null default now(),
  primary key (owner_id, financial_year)
);

create trigger trg_invoice_sequences_updated_at
before update on public.invoice_sequences
for each row execute function public.set_updated_at();

-- 7. Uploaded business assets metadata (logo, payment QR, signature)
create table if not exists public.business_assets (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  asset_type text not null check (asset_type in ('logo', 'qr', 'sign')),
  storage_path text not null unique,
  mime_type text not null,
  size_bytes integer check (size_bytes is null or size_bytes >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, asset_type)
);

create trigger trg_business_assets_updated_at
before update on public.business_assets
for each row execute function public.set_updated_at();

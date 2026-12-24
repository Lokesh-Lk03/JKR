-- 0004_shared_business_and_roles.sql
-- Non-destructive migration from single-owner model to shared business + admin/employee roles.
-- Preserves all existing business_profiles, clients, services, invoices, snapshots, and assets.

-- 1. Create business_members table
create table if not exists public.business_members (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.business_profiles(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null default '',
  role text not null check (role in ('admin', 'employee')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, user_id)
);

create index if not exists idx_business_members_user on public.business_members (user_id);
create index if not exists idx_business_members_biz on public.business_members (business_id, role);

create trigger trg_business_members_updated_at
before update on public.business_members
for each row execute function public.set_updated_at();

-- 2. Allow business_profiles.owner_id to be nullable for future admin-bootstrapped businesses
alter table public.business_profiles
  alter column owner_id drop not null;

-- 3. Add business_id to all business-scoped tables (nullable first for safe backfill)
alter table public.clients add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;
alter table public.services add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;
alter table public.invoices add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;
alter table public.invoice_items add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;
alter table public.invoice_sequences add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;
alter table public.business_assets add column if not exists business_id uuid references public.business_profiles(id) on delete cascade;

-- Make owner_id default to auth.uid() and nullable so created_by tracking stays optional
-- (invoice_sequences.owner_id is altered after its primary key is moved to business_id below)
alter table public.clients alter column owner_id drop not null, alter column owner_id set default auth.uid();
alter table public.services alter column owner_id drop not null, alter column owner_id set default auth.uid();
alter table public.invoices alter column owner_id drop not null, alter column owner_id set default auth.uid();
alter table public.invoice_items alter column owner_id drop not null, alter column owner_id set default auth.uid();
alter table public.business_assets alter column owner_id drop not null, alter column owner_id set default auth.uid();

-- 4. Safe, non-destructive backfill of existing owner data into business_members + business_id
insert into public.business_members (business_id, user_id, email, role)
select
  bp.id,
  bp.owner_id,
  coalesce(u.email, bp.email, ''),
  'admin'
from public.business_profiles bp
left join auth.users u on u.id = bp.owner_id
where bp.owner_id is not null
on conflict (business_id, user_id) do nothing;

update public.clients c
set business_id = bp.id
from public.business_profiles bp
where c.business_id is null and c.owner_id = bp.owner_id;

update public.services s
set business_id = bp.id
from public.business_profiles bp
where s.business_id is null and s.owner_id = bp.owner_id;

update public.invoices i
set business_id = bp.id
from public.business_profiles bp
where i.business_id is null and i.owner_id = bp.owner_id;

update public.invoice_items ii
set business_id = i.business_id
from public.invoices i
where ii.business_id is null and ii.invoice_id = i.id;

update public.invoice_sequences seq
set business_id = bp.id
from public.business_profiles bp
where seq.business_id is null and seq.owner_id = bp.owner_id;

update public.business_assets ba
set business_id = bp.id
from public.business_profiles bp
where ba.business_id is null and ba.owner_id = bp.owner_id;

-- 5. Enforce NOT NULL and business-scoped unique constraints & indexes
alter table public.clients alter column business_id set not null;
alter table public.services alter column business_id set not null;
alter table public.invoices alter column business_id set not null;
alter table public.invoice_items alter column business_id set not null;
alter table public.invoice_sequences alter column business_id set not null;
alter table public.business_assets alter column business_id set not null;

-- Update unique constraints from owner_id to business_id
alter table public.clients drop constraint if exists clients_owner_id_legacy_id_key;
alter table public.clients add constraint clients_business_id_legacy_id_key unique (business_id, legacy_id);

alter table public.services drop constraint if exists services_owner_id_legacy_id_key;
alter table public.services add constraint services_business_id_legacy_id_key unique (business_id, legacy_id);

alter table public.invoices drop constraint if exists invoices_owner_id_invoice_no_key;
alter table public.invoices add constraint invoices_business_id_invoice_no_key unique (business_id, invoice_no);

alter table public.business_assets drop constraint if exists business_assets_owner_id_asset_type_key;
alter table public.business_assets add constraint business_assets_business_id_asset_type_key unique (business_id, asset_type);

alter table public.invoice_sequences drop constraint if exists invoice_sequences_pkey;
alter table public.invoice_sequences add primary key (business_id, financial_year);
alter table public.invoice_sequences alter column owner_id drop not null, alter column owner_id set default auth.uid();

create index if not exists idx_clients_business_name on public.clients (business_id, name);
create index if not exists idx_services_business_sort on public.services (business_id, sort_order, created_at);
create index if not exists idx_invoices_business_date on public.invoices (business_id, invoice_date desc, created_at desc);
create index if not exists idx_invoices_business_fy on public.invoices (business_id, financial_year);
create index if not exists idx_invoice_items_business on public.invoice_items (business_id);

-- 6. Security-definer membership helpers (avoids RLS recursion)
create or replace function public.is_business_member(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
  );
$$;

create or replace function public.is_business_admin(p_business_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.business_members bm
    where bm.business_id = p_business_id
      and bm.user_id = auth.uid()
      and bm.role = 'admin'
  );
$$;

create or replace function public.current_user_business_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select bm.business_id
  from public.business_members bm
  where bm.user_id = auth.uid()
  order by (bm.role = 'admin') desc, bm.created_at asc
  limit 1;
$$;

-- 7. Replace owner-only RLS policies with shared business-member RLS policies
alter table public.business_members enable row level security;

-- business_members: members can read roster; only admins can manage
create policy "business_members_select_member" on public.business_members
  for select to authenticated using (public.is_business_member(business_id));
create policy "business_members_insert_admin" on public.business_members
  for insert to authenticated with check (public.is_business_admin(business_id));
create policy "business_members_update_admin" on public.business_members
  for update to authenticated using (public.is_business_admin(business_id)) with check (public.is_business_admin(business_id));
create policy "business_members_delete_admin" on public.business_members
  for delete to authenticated using (public.is_business_admin(business_id));

-- business_profiles
drop policy if exists "business_profiles_select_own" on public.business_profiles;
drop policy if exists "business_profiles_insert_own" on public.business_profiles;
drop policy if exists "business_profiles_update_own" on public.business_profiles;
drop policy if exists "business_profiles_delete_own" on public.business_profiles;

create policy "business_profiles_select_member" on public.business_profiles
  for select to authenticated using (public.is_business_member(id));
create policy "business_profiles_update_member" on public.business_profiles
  for update to authenticated using (public.is_business_member(id)) with check (public.is_business_member(id));

-- clients
drop policy if exists "clients_select_own" on public.clients;
drop policy if exists "clients_insert_own" on public.clients;
drop policy if exists "clients_update_own" on public.clients;
drop policy if exists "clients_delete_own" on public.clients;

create policy "clients_select_member" on public.clients
  for select to authenticated using (public.is_business_member(business_id));
create policy "clients_insert_member" on public.clients
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "clients_update_member" on public.clients
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "clients_delete_member" on public.clients
  for delete to authenticated using (public.is_business_member(business_id));

-- services
drop policy if exists "services_select_own" on public.services;
drop policy if exists "services_insert_own" on public.services;
drop policy if exists "services_update_own" on public.services;
drop policy if exists "services_delete_own" on public.services;

create policy "services_select_member" on public.services
  for select to authenticated using (public.is_business_member(business_id));
create policy "services_insert_member" on public.services
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "services_update_member" on public.services
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "services_delete_member" on public.services
  for delete to authenticated using (public.is_business_member(business_id));

-- invoices
drop policy if exists "invoices_select_own" on public.invoices;
drop policy if exists "invoices_insert_own" on public.invoices;
drop policy if exists "invoices_update_own" on public.invoices;
drop policy if exists "invoices_delete_own" on public.invoices;

create policy "invoices_select_member" on public.invoices
  for select to authenticated using (public.is_business_member(business_id));
create policy "invoices_insert_member" on public.invoices
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "invoices_update_member" on public.invoices
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "invoices_delete_member" on public.invoices
  for delete to authenticated using (public.is_business_member(business_id));

-- invoice_items
drop policy if exists "invoice_items_select_own" on public.invoice_items;
drop policy if exists "invoice_items_insert_own" on public.invoice_items;
drop policy if exists "invoice_items_update_own" on public.invoice_items;
drop policy if exists "invoice_items_delete_own" on public.invoice_items;

create policy "invoice_items_select_member" on public.invoice_items
  for select to authenticated using (public.is_business_member(business_id));
create policy "invoice_items_insert_member" on public.invoice_items
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "invoice_items_update_member" on public.invoice_items
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "invoice_items_delete_member" on public.invoice_items
  for delete to authenticated using (public.is_business_member(business_id));

-- invoice_sequences
drop policy if exists "invoice_sequences_select_own" on public.invoice_sequences;
drop policy if exists "invoice_sequences_insert_own" on public.invoice_sequences;
drop policy if exists "invoice_sequences_update_own" on public.invoice_sequences;
drop policy if exists "invoice_sequences_delete_own" on public.invoice_sequences;

create policy "invoice_sequences_select_member" on public.invoice_sequences
  for select to authenticated using (public.is_business_member(business_id));
create policy "invoice_sequences_insert_member" on public.invoice_sequences
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "invoice_sequences_update_member" on public.invoice_sequences
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "invoice_sequences_delete_member" on public.invoice_sequences
  for delete to authenticated using (public.is_business_member(business_id));

-- business_assets
drop policy if exists "business_assets_select_own" on public.business_assets;
drop policy if exists "business_assets_insert_own" on public.business_assets;
drop policy if exists "business_assets_update_own" on public.business_assets;
drop policy if exists "business_assets_delete_own" on public.business_assets;

create policy "business_assets_select_member" on public.business_assets
  for select to authenticated using (public.is_business_member(business_id));
create policy "business_assets_insert_member" on public.business_assets
  for insert to authenticated with check (public.is_business_member(business_id));
create policy "business_assets_update_member" on public.business_assets
  for update to authenticated using (public.is_business_member(business_id)) with check (public.is_business_member(business_id));
create policy "business_assets_delete_member" on public.business_assets
  for delete to authenticated using (public.is_business_member(business_id));

-- 8. Update Storage policies for business-assets bucket
-- New uploads live under <business_id>/<asset_type>.jpg; legacy <owner_id>/... paths remain readable by members of that owner's business.
drop policy if exists "business_assets_storage_select_own" on storage.objects;
drop policy if exists "business_assets_storage_insert_own" on storage.objects;
drop policy if exists "business_assets_storage_update_own" on storage.objects;
drop policy if exists "business_assets_storage_delete_own" on storage.objects;

create policy "business_assets_storage_select_member"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'business-assets'
  and (
    public.is_business_member(((storage.foldername(name))[1])::uuid)
    or exists (
      select 1
      from public.business_profiles bp
      where bp.owner_id::text = (storage.foldername(name))[1]
        and public.is_business_member(bp.id)
    )
  )
);

create policy "business_assets_storage_insert_member"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'business-assets'
  and public.is_business_member(((storage.foldername(name))[1])::uuid)
);

create policy "business_assets_storage_update_member"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'business-assets'
  and public.is_business_member(((storage.foldername(name))[1])::uuid)
)
with check (
  bucket_id = 'business-assets'
  and public.is_business_member(((storage.foldername(name))[1])::uuid)
);

create policy "business_assets_storage_delete_member"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'business-assets'
  and public.is_business_member(((storage.foldername(name))[1])::uuid)
);

-- 9. Update RPC functions to use business_id scope
create or replace function public.get_my_business_context()
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_member record;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select bm.business_id, bm.role
  into v_member
  from public.business_members bm
  where bm.user_id = v_uid
  order by (bm.role = 'admin') desc, bm.created_at asc
  limit 1;

  if not found then
    raise exception 'No business access assigned. Contact your administrator.';
  end if;

  return jsonb_build_object(
    'business_id', v_member.business_id,
    'role', v_member.role
  );
end;
$$;

create or replace function public.preview_next_invoice_no(p_date date default current_date)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_biz_id uuid;
  v_date date := coalesce(p_date, current_date);
  v_fy text;
  v_prefix text := 'JKR';
  v_seq integer := 0;
  v_inv_max integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_biz_id := public.current_user_business_id();
  if v_biz_id is null then
    raise exception 'No business access assigned';
  end if;

  v_fy := public.compute_indian_fy(v_date);

  select coalesce(nullif(trim(prefix), ''), 'JKR')
  into v_prefix
  from public.business_profiles
  where id = v_biz_id;

  select coalesce(last_seq, 0)
  into v_seq
  from public.invoice_sequences
  where business_id = v_biz_id and financial_year = v_fy;

  select coalesce(max(public.extract_invoice_seq(invoice_no, v_prefix, v_fy)), 0)
  into v_inv_max
  from public.invoices
  where business_id = v_biz_id and financial_year = v_fy;

  v_seq := greatest(coalesce(v_seq, 0), coalesce(v_inv_max, 0)) + 1;
  return v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0');
end;
$$;

create or replace function public.save_invoice_with_items(
  p_invoice_id uuid default null,
  p_invoice_no text default null,
  p_auto_no boolean default true,
  p_date date default current_date,
  p_client_id uuid default null,
  p_client_snapshot jsonb default '{}'::jsonb,
  p_biz_snapshot jsonb default '{}'::jsonb,
  p_disc numeric default 0,
  p_note text default '',
  p_items jsonb default '[]'::jsonb
)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_biz_id uuid;
  v_date date := coalesce(p_date, current_date);
  v_fy text;
  v_prefix text := 'JKR';
  v_seq integer := 0;
  v_inv_max integer := 0;
  v_invoice_no text;
  v_invoice_id uuid := p_invoice_id;
  v_disc numeric(12,2) := greatest(0, coalesce(p_disc, 0));
  v_subtotal numeric(12,2) := 0;
  v_total numeric(12,2) := 0;
  v_item jsonb;
  v_pos integer := 0;
  v_manual_seq integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_biz_id := public.current_user_business_id();
  if v_biz_id is null then
    raise exception 'No business access assigned';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one service line';
  end if;

  if p_client_id is not null then
    if not exists (select 1 from public.clients where id = p_client_id and business_id = v_biz_id) then
      raise exception 'Selected client not found';
    end if;
  end if;

  v_fy := public.compute_indian_fy(v_date);

  select coalesce(nullif(trim(prefix), ''), 'JKR')
  into v_prefix
  from public.business_profiles
  where id = v_biz_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_subtotal := v_subtotal + greatest(0, coalesce((v_item->>'a')::numeric, (v_item->>'amount')::numeric, 0));
  end loop;
  v_total := greatest(0, v_subtotal - v_disc);

  if v_invoice_id is not null then
    v_invoice_no := nullif(trim(p_invoice_no), '');
    if v_invoice_no is null then
      raise exception 'Bill number is required';
    end if;

    update public.invoices
    set
      client_id = p_client_id,
      invoice_no = v_invoice_no,
      financial_year = v_fy,
      invoice_date = v_date,
      client_snapshot = coalesce(p_client_snapshot, '{}'::jsonb),
      biz_snapshot = coalesce(p_biz_snapshot, '{}'::jsonb),
      disc = v_disc,
      note = coalesce(p_note, ''),
      subtotal = v_subtotal,
      total = v_total
    where id = v_invoice_id and business_id = v_biz_id;

    if not found then
      raise exception 'Invoice not found or access denied';
    end if;

    delete from public.invoice_items
    where invoice_id = v_invoice_id and business_id = v_biz_id;
  else
    if p_auto_no or nullif(trim(p_invoice_no), '') is null then
      insert into public.invoice_sequences (business_id, owner_id, financial_year, last_seq)
      values (v_biz_id, v_uid, v_fy, 0)
      on conflict (business_id, financial_year) do nothing;

      select last_seq into v_seq
      from public.invoice_sequences
      where business_id = v_biz_id and financial_year = v_fy
      for update;

      select coalesce(max(public.extract_invoice_seq(invoice_no, v_prefix, v_fy)), 0)
      into v_inv_max
      from public.invoices
      where business_id = v_biz_id and financial_year = v_fy;

      v_seq := greatest(coalesce(v_seq, 0), coalesce(v_inv_max, 0)) + 1;

      loop
        v_invoice_no := v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0');
        exit when not exists (
          select 1 from public.invoices where business_id = v_biz_id and invoice_no = v_invoice_no
        );
        v_seq := v_seq + 1;
      end loop;

      update public.invoice_sequences
      set last_seq = v_seq
      where business_id = v_biz_id and financial_year = v_fy;
    else
      v_invoice_no := trim(p_invoice_no);
      v_manual_seq := public.extract_invoice_seq(v_invoice_no, v_prefix, v_fy);
      if v_manual_seq > 0 then
        insert into public.invoice_sequences (business_id, owner_id, financial_year, last_seq)
        values (v_biz_id, v_uid, v_fy, v_manual_seq)
        on conflict (business_id, financial_year)
        do update set last_seq = greatest(public.invoice_sequences.last_seq, excluded.last_seq);
      end if;
    end if;

    insert into public.invoices (
      business_id, owner_id, client_id, invoice_no, financial_year, invoice_date,
      client_snapshot, biz_snapshot, disc, note, subtotal, total
    )
    values (
      v_biz_id, v_uid, p_client_id, v_invoice_no, v_fy, v_date,
      coalesce(p_client_snapshot, '{}'::jsonb), coalesce(p_biz_snapshot, '{}'::jsonb),
      v_disc, coalesce(p_note, ''), v_subtotal, v_total
    )
    returning id into v_invoice_id;
  end if;

  v_pos := 0;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.invoice_items (business_id, owner_id, invoice_id, position, description, amount)
    values (
      v_biz_id,
      v_uid,
      v_invoice_id,
      v_pos,
      coalesce(v_item->>'d', v_item->>'description', ''),
      greatest(0, coalesce((v_item->>'a')::numeric, (v_item->>'amount')::numeric, 0))
    );
    v_pos := v_pos + 1;
  end loop;

  return jsonb_build_object(
    'id', v_invoice_id,
    'invoice_no', v_invoice_no,
    'financial_year', v_fy,
    'invoice_date', v_date,
    'subtotal', v_subtotal,
    'total', v_total
  );
end;
$$;

-- Seed default services for the current user's business (only if services table is empty for that business)
create or replace function public.seed_business_default_services()
returns integer
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_biz_id uuid;
  v_default_services text[] := array[
    'Income Tax Registration and Filing',
    'GST Registration and Filing',
    'Company Registration (OPC, LLP, Ltd)',
    'Trademark Registration',
    'Business PAN Registration',
    'MSME Registration',
    'FSSAI Registration and Renewal',
    'PF and EPF Services',
    'Financial Projection Report for Loan',
    'Accounting and Bookkeeping Entries',
    'Internal Auditing',
    'Wealth Management Services'
  ];
  v_i integer;
  v_added integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_biz_id := public.current_user_business_id();
  if v_biz_id is null then
    raise exception 'No business access assigned';
  end if;

  if not exists (select 1 from public.services where business_id = v_biz_id) then
    for v_i in 1..array_length(v_default_services, 1) loop
      insert into public.services (business_id, owner_id, name, price, sort_order)
      values (v_biz_id, v_uid, v_default_services[v_i], 0, v_i - 1);
      v_added := v_added + 1;
    end loop;
  end if;

  return v_added;
end;
$$;

-- 10. Grants for authenticated and service_role
grant usage on schema public to service_role;
grant all on public.business_members to service_role;
grant select, insert, update, delete on public.business_members to authenticated;
grant execute on function
  public.is_business_member(uuid),
  public.is_business_admin(uuid),
  public.current_user_business_id(),
  public.get_my_business_context(),
  public.seed_business_default_services()
to authenticated;

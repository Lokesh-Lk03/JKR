-- 0002_rls_and_functions.sql
-- Row Level Security policies and concurrency-safe RPC functions

-- Grant table and function privileges to authenticated users (RLS still enforces row ownership)
grant usage on schema public to authenticated;
grant select, insert, update, delete on
  public.business_profiles,
  public.clients,
  public.services,
  public.invoices,
  public.invoice_items,
  public.invoice_sequences,
  public.business_assets
to authenticated;

-- Enable RLS on all user-owned tables
alter table public.business_profiles enable row level security;
alter table public.clients enable row level security;
alter table public.services enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.invoice_sequences enable row level security;
alter table public.business_assets enable row level security;

-- Helper macro pattern: owner-only policies for authenticated users
-- business_profiles
create policy "business_profiles_select_own" on public.business_profiles
  for select to authenticated using (auth.uid() = owner_id);
create policy "business_profiles_insert_own" on public.business_profiles
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "business_profiles_update_own" on public.business_profiles
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "business_profiles_delete_own" on public.business_profiles
  for delete to authenticated using (auth.uid() = owner_id);

-- clients
create policy "clients_select_own" on public.clients
  for select to authenticated using (auth.uid() = owner_id);
create policy "clients_insert_own" on public.clients
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "clients_update_own" on public.clients
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "clients_delete_own" on public.clients
  for delete to authenticated using (auth.uid() = owner_id);

-- services
create policy "services_select_own" on public.services
  for select to authenticated using (auth.uid() = owner_id);
create policy "services_insert_own" on public.services
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "services_update_own" on public.services
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "services_delete_own" on public.services
  for delete to authenticated using (auth.uid() = owner_id);

-- invoices
create policy "invoices_select_own" on public.invoices
  for select to authenticated using (auth.uid() = owner_id);
create policy "invoices_insert_own" on public.invoices
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "invoices_update_own" on public.invoices
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "invoices_delete_own" on public.invoices
  for delete to authenticated using (auth.uid() = owner_id);

-- invoice_items
create policy "invoice_items_select_own" on public.invoice_items
  for select to authenticated using (auth.uid() = owner_id);
create policy "invoice_items_insert_own" on public.invoice_items
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "invoice_items_update_own" on public.invoice_items
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "invoice_items_delete_own" on public.invoice_items
  for delete to authenticated using (auth.uid() = owner_id);

-- invoice_sequences
create policy "invoice_sequences_select_own" on public.invoice_sequences
  for select to authenticated using (auth.uid() = owner_id);
create policy "invoice_sequences_insert_own" on public.invoice_sequences
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "invoice_sequences_update_own" on public.invoice_sequences
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "invoice_sequences_delete_own" on public.invoice_sequences
  for delete to authenticated using (auth.uid() = owner_id);

-- business_assets
create policy "business_assets_select_own" on public.business_assets
  for select to authenticated using (auth.uid() = owner_id);
create policy "business_assets_insert_own" on public.business_assets
  for insert to authenticated with check (auth.uid() = owner_id);
create policy "business_assets_update_own" on public.business_assets
  for update to authenticated using (auth.uid() = owner_id) with check (auth.uid() = owner_id);
create policy "business_assets_delete_own" on public.business_assets
  for delete to authenticated using (auth.uid() = owner_id);

-- Compute Indian Financial Year (April-March), e.g. '2026-27'
create or replace function public.compute_indian_fy(p_date date)
returns text
language plpgsql
immutable
as $$
declare
  v_year integer;
  v_month integer;
  v_start integer;
begin
  v_year := extract(year from p_date)::integer;
  v_month := extract(month from p_date)::integer;
  if v_month >= 4 then
    v_start := v_year;
  else
    v_start := v_year - 1;
  end if;
  return v_start::text || '-' || right((v_start + 1)::text, 2);
end;
$$;

-- Extract trailing integer sequence from an invoice number matching PREFIX/FY/NNN
create or replace function public.extract_invoice_seq(p_invoice_no text, p_prefix text, p_fy text)
returns integer
language plpgsql
immutable
as $$
declare
  v_head text;
  v_tail text;
begin
  v_head := p_prefix || '/' || p_fy || '/';
  if p_invoice_no is null or left(p_invoice_no, length(v_head)) <> v_head then
    return 0;
  end if;
  v_tail := substr(p_invoice_no, length(v_head) + 1);
  if v_tail ~ '^\d+$' then
    return v_tail::integer;
  end if;
  return 0;
end;
$$;

-- Non-mutating preview of the next invoice number for a given date
create or replace function public.preview_next_invoice_no(p_date date default current_date)
returns text
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_date date := coalesce(p_date, current_date);
  v_fy text;
  v_prefix text := 'JKR';
  v_seq integer := 0;
  v_inv_max integer := 0;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  v_fy := public.compute_indian_fy(v_date);

  select coalesce(nullif(trim(prefix), ''), 'JKR')
  into v_prefix
  from public.business_profiles
  where owner_id = v_uid;

  if not found then
    v_prefix := 'JKR';
  end if;

  select coalesce(last_seq, 0)
  into v_seq
  from public.invoice_sequences
  where owner_id = v_uid and financial_year = v_fy;

  select coalesce(max(public.extract_invoice_seq(invoice_no, v_prefix, v_fy)), 0)
  into v_inv_max
  from public.invoices
  where owner_id = v_uid and financial_year = v_fy;

  v_seq := greatest(coalesce(v_seq, 0), coalesce(v_inv_max, 0)) + 1;
  return v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0');
end;
$$;

-- Concurrency-safe invoice + line items save (insert or update)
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

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Add at least one service line';
  end if;

  if p_client_id is not null then
    if not exists (select 1 from public.clients where id = p_client_id and owner_id = v_uid) then
      raise exception 'Selected client not found';
    end if;
  end if;

  v_fy := public.compute_indian_fy(v_date);

  select coalesce(nullif(trim(prefix), ''), 'JKR')
  into v_prefix
  from public.business_profiles
  where owner_id = v_uid;

  if not found then
    v_prefix := 'JKR';
  end if;

  -- Compute subtotal from items
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_subtotal := v_subtotal + greatest(0, coalesce((v_item->>'a')::numeric, (v_item->>'amount')::numeric, 0));
  end loop;
  v_total := greatest(0, v_subtotal - v_disc);

  if v_invoice_id is not null then
    -- Updating an existing invoice owned by current user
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
    where id = v_invoice_id and owner_id = v_uid;

    if not found then
      raise exception 'Invoice not found or access denied';
    end if;

    delete from public.invoice_items
    where invoice_id = v_invoice_id and owner_id = v_uid;
  else
    -- Inserting a new invoice
    if p_auto_no or nullif(trim(p_invoice_no), '') is null then
      -- Lock per-(owner_id, financial_year) sequence row to serialize concurrent saves
      insert into public.invoice_sequences (owner_id, financial_year, last_seq)
      values (v_uid, v_fy, 0)
      on conflict (owner_id, financial_year) do nothing;

      select last_seq into v_seq
      from public.invoice_sequences
      where owner_id = v_uid and financial_year = v_fy
      for update;

      select coalesce(max(public.extract_invoice_seq(invoice_no, v_prefix, v_fy)), 0)
      into v_inv_max
      from public.invoices
      where owner_id = v_uid and financial_year = v_fy;

      v_seq := greatest(coalesce(v_seq, 0), coalesce(v_inv_max, 0)) + 1;

      loop
        v_invoice_no := v_prefix || '/' || v_fy || '/' || lpad(v_seq::text, 3, '0');
        exit when not exists (
          select 1 from public.invoices where owner_id = v_uid and invoice_no = v_invoice_no
        );
        v_seq := v_seq + 1;
      end loop;

      update public.invoice_sequences
      set last_seq = v_seq
      where owner_id = v_uid and financial_year = v_fy;
    else
      v_invoice_no := trim(p_invoice_no);
      v_manual_seq := public.extract_invoice_seq(v_invoice_no, v_prefix, v_fy);
      if v_manual_seq > 0 then
        insert into public.invoice_sequences (owner_id, financial_year, last_seq)
        values (v_uid, v_fy, v_manual_seq)
        on conflict (owner_id, financial_year)
        do update set last_seq = greatest(public.invoice_sequences.last_seq, excluded.last_seq);
      end if;
    end if;

    insert into public.invoices (
      owner_id, client_id, invoice_no, financial_year, invoice_date,
      client_snapshot, biz_snapshot, disc, note, subtotal, total
    )
    values (
      v_uid, p_client_id, v_invoice_no, v_fy, v_date,
      coalesce(p_client_snapshot, '{}'::jsonb), coalesce(p_biz_snapshot, '{}'::jsonb),
      v_disc, coalesce(p_note, ''), v_subtotal, v_total
    )
    returning id into v_invoice_id;
  end if;

  -- Insert line items in order
  v_pos := 0;
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    insert into public.invoice_items (owner_id, invoice_id, position, description, amount)
    values (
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

-- Initialize workspace for the signed-in owner (idempotent, owner-scoped)
create or replace function public.initialize_owner_workspace(p_seed_default_services boolean default false)
returns public.business_profiles
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.business_profiles;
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
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  insert into public.business_profiles (owner_id)
  values (v_uid)
  on conflict (owner_id) do nothing;

  if p_seed_default_services and not exists (select 1 from public.services where owner_id = v_uid) then
    for v_i in 1..array_length(v_default_services, 1) loop
      insert into public.services (owner_id, name, price, sort_order)
      values (v_uid, v_default_services[v_i], 0, v_i - 1);
    end loop;
  end if;

  select * into v_profile
  from public.business_profiles
  where owner_id = v_uid;

  return v_profile;
end;
$$;

grant execute on function
  public.compute_indian_fy(date),
  public.extract_invoice_seq(text, text, text),
  public.preview_next_invoice_no(date),
  public.save_invoice_with_items(uuid, text, boolean, date, uuid, jsonb, jsonb, numeric, text, jsonb),
  public.initialize_owner_workspace(boolean)
to authenticated;

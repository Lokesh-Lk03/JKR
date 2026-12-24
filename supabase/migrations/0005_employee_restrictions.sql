-- 0005_employee_restrictions.sql
-- Restrict Services, Clients, Business Details, and Business Assets mutations to Admins only.
-- Employees retain read access to clients, services, business_profiles, and assets so they can
-- create, save, print, and manage invoices in New bill and History.

-- 1. business_profiles: members can read; only admins can update
drop policy if exists "business_profiles_update_member" on public.business_profiles;
create policy "business_profiles_update_admin" on public.business_profiles
  for update to authenticated
  using (public.is_business_admin(id))
  with check (public.is_business_admin(id));

-- 2. clients: members can read; only admins can insert/update/delete
drop policy if exists "clients_insert_member" on public.clients;
drop policy if exists "clients_update_member" on public.clients;
drop policy if exists "clients_delete_member" on public.clients;

create policy "clients_insert_admin" on public.clients
  for insert to authenticated with check (public.is_business_admin(business_id));
create policy "clients_update_admin" on public.clients
  for update to authenticated using (public.is_business_admin(business_id)) with check (public.is_business_admin(business_id));
create policy "clients_delete_admin" on public.clients
  for delete to authenticated using (public.is_business_admin(business_id));

-- 3. services: members can read; only admins can insert/update/delete
drop policy if exists "services_insert_member" on public.services;
drop policy if exists "services_update_member" on public.services;
drop policy if exists "services_delete_member" on public.services;

create policy "services_insert_admin" on public.services
  for insert to authenticated with check (public.is_business_admin(business_id));
create policy "services_update_admin" on public.services
  for update to authenticated using (public.is_business_admin(business_id)) with check (public.is_business_admin(business_id));
create policy "services_delete_admin" on public.services
  for delete to authenticated using (public.is_business_admin(business_id));

-- 4. business_assets: members can read; only admins can insert/update/delete
drop policy if exists "business_assets_insert_member" on public.business_assets;
drop policy if exists "business_assets_update_member" on public.business_assets;
drop policy if exists "business_assets_delete_member" on public.business_assets;

create policy "business_assets_insert_admin" on public.business_assets
  for insert to authenticated with check (public.is_business_admin(business_id));
create policy "business_assets_update_admin" on public.business_assets
  for update to authenticated using (public.is_business_admin(business_id)) with check (public.is_business_admin(business_id));
create policy "business_assets_delete_admin" on public.business_assets
  for delete to authenticated using (public.is_business_admin(business_id));

-- 5. Storage (business-assets): members can read; only admins can upload/update/delete
drop policy if exists "business_assets_storage_insert_member" on storage.objects;
drop policy if exists "business_assets_storage_update_member" on storage.objects;
drop policy if exists "business_assets_storage_delete_member" on storage.objects;

create policy "business_assets_storage_insert_admin"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'business-assets'
  and public.is_business_admin(((storage.foldername(name))[1])::uuid)
);

create policy "business_assets_storage_update_admin"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'business-assets'
  and public.is_business_admin(((storage.foldername(name))[1])::uuid)
)
with check (
  bucket_id = 'business-assets'
  and public.is_business_admin(((storage.foldername(name))[1])::uuid)
);

create policy "business_assets_storage_delete_admin"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'business-assets'
  and public.is_business_admin(((storage.foldername(name))[1])::uuid)
);

-- 6. seed_business_default_services: restrict to admins only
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

  if not public.is_business_admin(v_biz_id) then
    raise exception 'Administrator access required';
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

-- Optional owner-only seed template for initializing the first business owner's
-- profile and starting clients directly in Supabase SQL Editor.
-- Replace '<OWNER_AUTH_USER_UUID>' with the user's UUID from Authentication -> Users.
-- Do NOT commit real private client GSTINs or phone numbers to public repositories.

do $$
declare
  v_owner_id uuid := '<OWNER_AUTH_USER_UUID>'::uuid;
begin
  insert into public.business_profiles (owner_id, name, tag, addr, phone, email, prefix, show_svc)
  values (
    v_owner_id,
    'JKR ASSOCIATES',
    'GST Filing • Accounting • Notice Management',
    'No.9A, Chandra Street, Sennavaram, Vandavasi, Tiruvannamalai District, Tamil Nadu 604408',
    '',
    '',
    'JKR',
    true
  )
  on conflict (owner_id) do update
  set
    name = excluded.name,
    tag = excluded.tag,
    addr = excluded.addr,
    prefix = excluded.prefix;

  -- Example client insert (add your own clients or import via the app's localStorage migration)
  -- insert into public.clients (owner_id, name, prop, addr, city, gstin, fee)
  -- values (v_owner_id, 'EXAMPLE CLIENT', '', '', 'Chennai', '', 500);
end $$;

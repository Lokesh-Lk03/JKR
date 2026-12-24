-- bootstrap_first_admin.sql
-- Run this once in the Supabase SQL Editor AFTER creating your initial admin user
-- in Authentication -> Users.
-- Replace '<ADMIN_AUTH_USER_UUID>' with that user's UUID from Authentication -> Users.
-- Do NOT commit real emails or UUIDs to version control.

do $$
declare
  v_admin_id uuid := '<ADMIN_AUTH_USER_UUID>'::uuid;
  v_admin_email text;
  v_business_id uuid;
begin
  select email into v_admin_email
  from auth.users
  where id = v_admin_id;

  if v_admin_email is null then
    raise exception 'Auth user % not found in auth.users', v_admin_id;
  end if;

  -- Reuse an existing business_profiles row if one was already created for this owner or exists
  select id into v_business_id
  from public.business_profiles
  where owner_id = v_admin_id
  limit 1;

  if v_business_id is null then
    select id into v_business_id
    from public.business_profiles
    order by created_at asc
    limit 1;
  end if;

  if v_business_id is null then
    insert into public.business_profiles (owner_id, name)
    values (v_admin_id, 'JKR ASSOCIATES')
    returning id into v_business_id;
  end if;

  insert into public.business_members (business_id, user_id, email, role, invited_by)
  values (v_business_id, v_admin_id, v_admin_email, 'admin', v_admin_id)
  on conflict (business_id, user_id)
  do update set role = 'admin', email = excluded.email;
end $$;

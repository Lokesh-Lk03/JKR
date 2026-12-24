-- 0006_business_terms_settings.sql
-- Store Terms of Payment, Period of Service (month/year), and 3 Delivery detail columns
-- in business_profiles.settings (and automatically snapshot them in invoices.biz_snapshot).

alter table public.business_profiles
  add column if not exists settings jsonb not null default '{}'::jsonb;

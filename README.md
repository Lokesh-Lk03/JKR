# JKR Billing — Production Setup & Deployment Guide

JKR Billing is a lightweight billing and A4 invoice web application backed by **Supabase** (Authentication, PostgreSQL with Row Level Security, private Storage, and an Edge Function for admin-only employee provisioning). The original single-file HTML (`JKR-Billing (1).html`) was preserved as the behavioral and visual source of truth.

## Project Structure

- `index.html`, `src/styles.css`, `src/main.js` — Preserved UI, A4 print layout, and workflows with sign-in, password setup for invited employees, and an admin-only **Team** tab.
- `src/supabaseClient.js` — Environment-configured Supabase client (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`).
- `src/api.js` — Auth, shared business context, clients, services, concurrency-safe invoice saving, private asset storage, and `manage-team` Edge Function calls.
- `src/migration.js` — Explicit, retry-safe, non-destructive `localStorage` (`jkrbill`) & JSON backup importer.
- `src/utils.js` — Pure formatting, Indian financial year (`April–March`), and amount-in-words helpers.
- `supabase/migrations/` — Versioned SQL migrations:
  - `0001_initial_schema.sql` — Initial tables, primary/foreign keys, constraints, indexes, and triggers.
  - `0002_rls_and_functions.sql` — Grants, RLS policies, and invoice numbering/save RPCs.
  - `0003_storage_policies.sql` — Private `business-assets` bucket and storage policies.
  - `0004_shared_business_and_roles.sql` — Non-destructive migration to shared `business_id` scoping and `business_members` (`admin` / `employee` roles).
  - `0005_employee_restrictions.sql` — Restricts **Services**, **Clients**, **My details**, and asset uploads/deletions to `admin` only; employees keep access to **New bill** and **History**.
- `supabase/bootstrap_first_admin.sql` — Safe SQL script to link your manually created Auth user as the first business administrator.
- `supabase/functions/manage-team/index.ts` — Server-side Edge Function for listing members, inviting employees by email, and revoking business access.
- `vercel.json`, `netlify.toml`, `.env.example` — Static hosting configuration.

---

## 1. Supabase Project & Auth Setup

1. Create a project in [Supabase](https://supabase.com/dashboard).
2. Copy **Project URL** (`VITE_SUPABASE_URL`) and **anon / public** key (`VITE_SUPABASE_ANON_KEY`) from **Project Settings → API**.
   - **Never** put `service_role` in `.env.local`, `VITE_*` variables, or browser code.
3. In **Authentication → Providers → Email**:
   - Keep Email/Password enabled.
   - Disable **Allow new users to sign up** so public account creation is turned off.
4. In **Authentication → URL Configuration**:
   - Add your local URL (`http://localhost:5173`) and production URL (e.g. `https://your-app.vercel.app`) to **Site URL** and **Redirect URLs** (required for employee invite links).

---

## 2. Apply SQL Migrations

Apply all five files in `supabase/migrations/` in exact order (`0001` → `0002` → `0003` → `0004` → `0005`):

- **Supabase Dashboard SQL Editor:** Run each file in **SQL Editor → New query** in order.
- **Supabase CLI:**
  ```bash
  supabase link --project-ref <your-project-ref>
  supabase db push
  ```

`0004_shared_business_and_roles.sql` safely backfills any existing single-owner `business_profiles`, `clients`, `services`, `invoices`, `invoice_items`, `invoice_sequences`, and `business_assets` into the shared business model without deleting or overwriting existing records.

---

## 3. Create & Bootstrap the Initial Administrator

1. In **Supabase → Authentication → Users**, click **Add user → Create new user**:
   - Enter the administrator's email and password.
   - Check **Auto Confirm User**.
   - Copy the new user's **User UID**.
2. Open [supabase/bootstrap_first_admin.sql](file:///Users/macbook/Documents/JKR%20Billing/supabase/bootstrap_first_admin.sql), replace `<ADMIN_AUTH_USER_UUID>` with that User UID, and run it in **Supabase → SQL Editor**.
   - Do not commit your real email or UUID to version control.

---

## 4. Deploy the `manage-team` Edge Function

Employee provisioning runs server-side in `supabase/functions/manage-team/index.ts` so the `service_role` key never touches the browser.

1. Install/login to the Supabase CLI and link your project:
   ```bash
   supabase login
   supabase link --project-ref <your-project-ref>
   ```
2. Set the server-side secrets (Supabase automatically provides `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in hosted Edge Functions, or you can set them explicitly if needed):
   ```bash
   supabase secrets set SUPABASE_URL=https://<your-project-ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<your-service-role-key>
   ```
3. Deploy the function:
   ```bash
   supabase functions deploy manage-team --no-verify-jwt
   ```
   *(The function itself verifies the caller's JWT via `auth.getUser(token)` and checks `business_members.role = 'admin'` before performing any action.)*

---

## 5. Inviting Employees, Employee Sign-In, and Revoking Access

- **Inviting an employee (Admin only):**
  1. Sign in as the administrator and open the **Team** tab.
  2. Enter the employee's email, choose **Employee**, and click **Send invite**.
  3. The employee receives an email invitation link. Clicking the link opens JKR Billing's **Set your password** screen so they choose their own password and enter the shared workspace.
- **Employee sign-in:**
  - Employees sign in on the standard sign-in screen with their own email and password. They see **New bill** and **History** only, can create/save/print/WhatsApp-share/open/delete bills using the business's clients and services, and cannot access **Services**, **Clients**, **My details**, or **Team** (enforced both in the UI and by Supabase RLS).
- **Removing access (Admin only):**
  - Open **Team**, click **Remove access** next to the employee, and confirm.
  - This deletes their `business_members` row and **immediately revokes** all access to JKR Billing data via RLS. Their underlying Auth user remains in Supabase Auth unless you also delete them in **Authentication → Users**.

---

## 6. Local Development & Hosting Deployment

1. Install dependencies and configure `.env.local`:
   ```bash
   npm install
   cp .env.example .env.local
   ```
   Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in `.env.local`.
2. Run locally:
   ```bash
   npm run dev
   ```
3. Run tests and production build:
   ```bash
   npm test
   npm run build
   ```
4. Deploy to **Vercel** or **Netlify** (configs `vercel.json` and `netlify.toml` are included):
   - Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in your host's environment variables.
   - Build command: `npm run build`, output directory: `dist`.

---

## 7. Migrating Existing `localStorage` Data

If you previously used `JKR-Billing (1).html` in the same browser (`localStorage.jkrbill`):
1. Sign in as the administrator.
2. Click **Import to cloud** on the banner (or use **Clients → Restore backup** with an exported `.json` file).
3. Existing cloud invoices with matching `invoice_no` are skipped, and `localStorage.jkrbill` is kept intact as a local backup.

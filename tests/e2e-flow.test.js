import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { importBackupToSupabase, readLocalBackup } from '../src/migration.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

test('SQL migrations enforce RLS, snapshots, concurrency lock, and private storage', () => {
  const m1 = fs.readFileSync(path.join(rootDir, 'supabase/migrations/0001_initial_schema.sql'), 'utf8');
  const m2 = fs.readFileSync(path.join(rootDir, 'supabase/migrations/0002_rls_and_functions.sql'), 'utf8');
  const m3 = fs.readFileSync(path.join(rootDir, 'supabase/migrations/0003_storage_policies.sql'), 'utf8');

  const tables = [
    'business_profiles',
    'clients',
    'services',
    'invoices',
    'invoice_items',
    'invoice_sequences',
    'business_assets',
  ];

  for (const tbl of tables) {
    assert.match(m1, new RegExp(`create table if not exists public\\.${tbl}\\b`, 'i'));
    assert.match(m2, new RegExp(`alter table public\\.${tbl} enable row level security`, 'i'));
    assert.match(m2, new RegExp(`${tbl}_select_own`, 'i'));
    assert.match(m2, new RegExp(`${tbl}_insert_own`, 'i'));
    assert.match(m2, new RegExp(`${tbl}_update_own`, 'i'));
    assert.match(m2, new RegExp(`${tbl}_delete_own`, 'i'));
  }

  // Snapshot columns on invoices
  assert.match(m1, /client_snapshot jsonb not null/i);
  assert.match(m1, /biz_snapshot jsonb not null/i);

  // Concurrency-safe invoice numbering lock
  assert.match(m2, /for update;/i);
  assert.match(m2, /save_invoice_with_items/i);
  assert.match(m2, /preview_next_invoice_no/i);

  // Private storage bucket
  assert.match(m3, /'business-assets'/);
  assert.match(m3, /false,\s*\n\s*2097152/);
  assert.match(m3, /auth\.uid\(\)::text/);
});

test('Frontend source preserves all original IDs, A4 print CSS, and leaks no secrets or private seed data', () => {
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(rootDir, 'src/styles.css'), 'utf8');
  const mainJs = fs.readFileSync(path.join(rootDir, 'src/main.js'), 'utf8');

  const requiredIds = [
    'cl', 'no', 'dt', 'items', 'addi', 'fee', 'sp', 'disc', 'note',
    'pr', 'sv', 'wa', 'nw', 'paper', 'q', 'hl', 'sn', 'sa', 'sadd',
    'sl', 'ci', 'cn', 'cp', 'ca', 'cc', 'cf', 'cg', 'cs', 'cx', 'cll',
    'ex', 'im', 'imf', 'mef', 'mes',
  ];
  for (const id of requiredIds) {
    assert.ok(html.includes(`id="${id}"`), `Missing DOM id="${id}" in index.html`);
  }

  // Print CSS preserved (margin:0 suppresses browser print headers/footers)
  assert.ok(css.includes('@page{size:A4;'));
  assert.ok(css.includes('@media print'));

  // No service_role, sign-up, or private example GSTINs in src/ or .env.example
  const apiJs = fs.readFileSync(path.join(rootDir, 'src/api.js'), 'utf8');
  const envExample = fs.readFileSync(path.join(rootDir, '.env.example'), 'utf8');
  assert.ok(!mainJs.includes('service_role'));
  assert.ok(!apiJs.includes('service_role'));
  assert.ok(!/SERVICE_ROLE/i.test(envExample.replace(/^#.*$/gm, '')));
  assert.ok(!html.includes('Create account'));
  assert.ok(!mainJs.includes('signUpWithPassword'));
  assert.ok(!mainJs.includes('33JNEPK9423D1Z1'));
  assert.ok(!mainJs.includes('MURUGAN AGENCIES'));
});

test('Shared business migration (0004) preserves data and enforces admin/member RLS', () => {
  const m4 = fs.readFileSync(
    path.join(rootDir, 'supabase/migrations/0004_shared_business_and_roles.sql'),
    'utf8'
  );

  // Non-destructive: no table drops or truncates
  assert.doesNotMatch(m4, /\bdrop\s+table\b/i);
  assert.doesNotMatch(m4, /\btruncate\b/i);

  // Membership & role constraints
  assert.match(m4, /create table if not exists public\.business_members/i);
  assert.match(m4, /role text not null check \(role in \('admin', 'employee'\)\)/i);
  assert.match(m4, /is_business_member/i);
  assert.match(m4, /is_business_admin/i);
  assert.match(m4, /get_my_business_context/i);

  // Backfill preserves existing owner data
  assert.match(m4, /insert into public\.business_members/i);
  assert.match(m4, /update public\.invoices i\s+set business_id = bp\.id/i);

  // business_members write policies restricted to admins
  assert.match(m4, /business_members_insert_admin[\s\S]*is_business_admin/i);
  assert.match(m4, /business_members_update_admin[\s\S]*is_business_admin/i);
  assert.match(m4, /business_members_delete_admin[\s\S]*is_business_admin/i);

  // Shared business scoping on invoices & sequences
  assert.match(m4, /where business_id = v_biz_id and financial_year = v_fy\s+for update;/i);
});

test('Edge Function enforces admin auth, email/role validation, rollback, and frontend hides admin UI from employees', () => {
  const fnSrc = fs.readFileSync(
    path.join(rootDir, 'supabase/functions/manage-team/index.ts'),
    'utf8'
  );
  const mainJs = fs.readFileSync(path.join(rootDir, 'src/main.js'), 'utf8');
  const html = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');

  // Edge Function checks JWT + admin role + rollback
  assert.match(fnSrc, /auth\.getUser\(token\)/);
  assert.match(fnSrc, /\.eq\('role',\s*'admin'\)/);
  assert.match(fnSrc, /Forbidden: administrator access required/);
  assert.match(fnSrc, /inviteUserByEmail/);
  assert.match(fnSrc, /deleteUser\(targetUserId\)/);
  assert.match(fnSrc, /target\.user_id === caller\.id/);

  // Frontend hides Team, Services, Clients, My details tabs for non-admins and guards handlers
  assert.ok(html.includes('id="nav-svc" class="hide"'));
  assert.ok(html.includes('id="nav-cli" class="hide"'));
  assert.ok(html.includes('id="nav-me" class="hide"'));
  assert.ok(html.includes('id="nav-team" class="hide"'));
  assert.match(mainJs, /setAdminNavVisibility\(S\.role === 'admin'\)/);
  assert.match(mainJs, /if \(\['svc', 'cli', 'me', 'team'\]\.includes\(t\) && S\.role !== 'admin'\) t = 'new'/);
  assert.match(mainJs, /async function team\(\) \{\s*if \(S\.role !== 'admin'\) return;/);

  // 0005_employee_restrictions.sql enforces admin-only writes on clients, services, business_profiles, assets
  const m5 = fs.readFileSync(
    path.join(rootDir, 'supabase/migrations/0005_employee_restrictions.sql'),
    'utf8'
  );
  assert.match(m5, /clients_insert_admin[\s\S]*is_business_admin/i);
  assert.match(m5, /services_insert_admin[\s\S]*is_business_admin/i);
  assert.match(m5, /business_profiles_update_admin[\s\S]*is_business_admin/i);
  assert.match(m5, /business_assets_insert_admin[\s\S]*is_business_admin/i);
});

test('localStorage migration is explicit, non-destructive, idempotent, and maps legacy IDs', async () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };

  const sampleBackup = {
    biz: {
      name: 'JKR ASSOCIATES',
      addr: 'Vandavasi',
      phone: '9999999999',
      email: 'owner@example.com',
      prefix: 'JKR',
      showSvc: true,
      logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    },
    services: [
      { id: 's0', name: 'GST Registration and Filing', price: 1500 },
      { id: 's1', name: 'Internal Auditing', price: 5000 },
    ],
    clients: [
      { id: 'c0', name: 'Alpha Traders', prop: 'Kumar', addr: 'Main St', city: 'Chennai', gstin: '33AAAAA0000A1Z5', fee: 700 },
    ],
    invoices: [
      {
        no: 'JKR/2026-27/001',
        date: '2026-06-10',
        cid: 'c0',
        client: { name: 'Alpha Traders', city: 'Chennai' },
        items: [{ d: 'Monthly GST filing', a: 700 }],
        disc: 0,
        note: 'UPI',
      },
      {
        no: 'JKR/2026-27/002',
        date: '2026-06-15',
        cid: 'c0',
        client: { name: 'Alpha Traders', city: 'Chennai' },
        items: [{ d: 'Internal Auditing', a: 5000 }],
        disc: 500,
        note: '',
      },
    ],
  };

  localStorage.setItem('jkrbill', JSON.stringify(sampleBackup));
  const summary = readLocalBackup();
  assert.equal(summary.clientCount, 1);
  assert.equal(summary.serviceCount, 2);
  assert.equal(summary.invoiceCount, 2);
  assert.equal(summary.hasAssets, true);

  const calls = { profile: 0, assets: [], services: [], clients: [], invoices: [] };
  const mockApi = {
    saveBusinessProfile: async () => { calls.profile++; },
    uploadBusinessAsset: async (_uid, type, blob) => {
      calls.assets.push({ type, size: blob.size });
      return { path: `u1/${type}.jpg`, signedUrl: 'https://signed' };
    },
    createService: async (_uid, name, price) => {
      const row = { id: `svc-uuid-${calls.services.length + 1}`, name, price };
      calls.services.push(row);
      return row;
    },
    upsertClient: async (_uid, c) => {
      const row = { id: `cli-uuid-${calls.clients.length + 1}`, ...c };
      calls.clients.push(row);
      return row;
    },
    saveInvoice: async (inv) => {
      calls.invoices.push(inv);
      return { id: `inv-uuid-${calls.invoices.length}`, invoice_no: inv.no };
    },
  };

  // Cloud already has JKR/2026-27/001 -> must NOT overwrite it
  const cloudState = {
    biz: { name: 'JKR ASSOCIATES', addr: '', phone: '', email: '', prefix: 'JKR', showSvc: true },
    services: [],
    clients: [],
    invoices: [{ no: 'JKR/2026-27/001' }],
  };

  const report = await importBackupToSupabase('user-1', sampleBackup, cloudState, mockApi);
  assert.equal(report.assetsUploaded, 1);
  assert.equal(report.servicesAdded, 2);
  assert.equal(report.clientsAdded, 1);
  assert.equal(report.invoicesAdded, 1);
  assert.equal(report.invoicesSkipped, 1);
  assert.equal(calls.invoices[0].no, 'JKR/2026-27/002');
  assert.equal(calls.invoices[0].cid, 'cli-uuid-1');

  // Local backup must remain intact (non-destructive)
  assert.ok(localStorage.getItem('jkrbill'));
});

import { dataUrlToBlob } from './utils.js';
import * as api from './api.js';

const LOCAL_KEY = 'jkrbill';
const MIGRATED_PREFIX = 'jkrbill_migrated_';

export function readLocalBackup() {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    const clients = Array.isArray(data.clients) ? data.clients : [];
    const services = Array.isArray(data.services) ? data.services : [];
    const invoices = Array.isArray(data.invoices) ? data.invoices : [];
    const biz = data.biz && typeof data.biz === 'object' ? data.biz : {};
    const hasAssets = Boolean(
      (biz.logo && biz.logo.startsWith('data:')) ||
        (biz.qr && biz.qr.startsWith('data:')) ||
        (biz.sign && biz.sign.startsWith('data:'))
    );
    return {
      data,
      clientCount: clients.length,
      serviceCount: services.length,
      invoiceCount: invoices.length,
      hasAssets,
    };
  } catch {
    return null;
  }
}

export function isMigrationDismissedOrDone(userId) {
  try {
    return Boolean(localStorage.getItem(MIGRATED_PREFIX + userId));
  } catch {
    return false;
  }
}

export function markMigrationDone(userId) {
  try {
    localStorage.setItem(MIGRATED_PREFIX + userId, new Date().toISOString());
  } catch {
    // ignore storage quota issues for marker
  }
}

/**
 * Explicit, retry-safe, non-destructive migration from localStorage / JSON backup
 * to Supabase. Does not delete localStorage and does not overwrite existing cloud
 * invoices or non-empty cloud business fields unless requested.
 */
export async function importBackupToSupabase(
  businessId,
  backupData,
  currentCloudState,
  apiImpl = api
) {
  const report = {
    clientsAdded: 0,
    clientsSkipped: 0,
    servicesAdded: 0,
    servicesSkipped: 0,
    invoicesAdded: 0,
    invoicesSkipped: 0,
    assetsUploaded: 0,
  };

  // 1. Business profile (only fill blank cloud fields or update if cloud profile is still untouched default)
  const localBiz = backupData.biz || {};
  const cloudBiz = currentCloudState.biz || {};
  const updatedBiz = {
    name: cloudBiz.addr ? cloudBiz.name : localBiz.name || cloudBiz.name || 'JKR ASSOCIATES',
    tag: cloudBiz.tag || localBiz.tag || '',
    addr: cloudBiz.addr || localBiz.addr || '',
    phone: cloudBiz.phone || localBiz.phone || '',
    email: cloudBiz.email || localBiz.email || '',
    prefix: cloudBiz.prefix || localBiz.prefix || 'JKR',
    showSvc:
      cloudBiz.addr || cloudBiz.phone || cloudBiz.email
        ? cloudBiz.showSvc
        : localBiz.showSvc !== false,
  };
  await apiImpl.saveBusinessProfile(businessId, updatedBiz);

  // Upload base64 assets if cloud doesn't already have them
  for (const type of ['logo', 'qr', 'sign']) {
    const pathKey = `${type}Path`;
    const localVal = localBiz[type];
    if (!cloudBiz[pathKey] && typeof localVal === 'string' && localVal.startsWith('data:image/')) {
      const blob = dataUrlToBlob(localVal);
      await apiImpl.uploadBusinessAsset(businessId, type, blob);
      report.assetsUploaded++;
    }
  }

  // 2. Services (idempotent by legacy_id or case-insensitive name)
  const existingServices = [...(currentCloudState.services || [])];
  const existingSvcByLegacy = new Map(
    existingServices.filter((s) => s.legacyId).map((s) => [s.legacyId, s])
  );
  const existingSvcByName = new Map(
    existingServices.map((s) => [s.name.trim().toLowerCase(), s])
  );

  for (let idx = 0; idx < (backupData.services || []).length; idx++) {
    const s = backupData.services[idx];
    const name = String(s?.name || '').trim();
    if (!name) continue;
    const legacyId = s.id ? String(s.id) : null;
    if (
      (legacyId && existingSvcByLegacy.has(legacyId)) ||
      existingSvcByName.has(name.toLowerCase())
    ) {
      report.servicesSkipped++;
      continue;
    }
    const created = await apiImpl.createService(businessId, name, Number(s.price) || 0, idx);
    existingSvcByName.set(name.toLowerCase(), created);
    report.servicesAdded++;
  }

  // 3. Clients (idempotent by legacy_id or case-insensitive name)
  const existingClients = [...(currentCloudState.clients || [])];
  const clientIdMap = new Map();
  const existingClientByLegacy = new Map(
    existingClients.filter((c) => c.legacyId).map((c) => [c.legacyId, c])
  );
  const existingClientByName = new Map(
    existingClients.map((c) => [c.name.trim().toLowerCase(), c])
  );

  for (const c of backupData.clients || []) {
    const name = String(c?.name || '').trim();
    if (!name) continue;
    const legacyId = c.id ? String(c.id) : null;

    if (legacyId && existingClientByLegacy.has(legacyId)) {
      clientIdMap.set(legacyId, existingClientByLegacy.get(legacyId).id);
      report.clientsSkipped++;
      continue;
    }
    if (existingClientByName.has(name.toLowerCase())) {
      const match = existingClientByName.get(name.toLowerCase());
      if (legacyId) clientIdMap.set(legacyId, match.id);
      report.clientsSkipped++;
      continue;
    }

    const created = await apiImpl.upsertClient(businessId, {
      legacyId,
      name,
      prop: c.prop || '',
      addr: c.addr || '',
      city: c.city || '',
      gstin: c.gstin || '',
      fee: Number(c.fee) || 0,
    });
    if (legacyId) clientIdMap.set(legacyId, created.id);
    existingClientByName.set(name.toLowerCase(), created);
    report.clientsAdded++;
  }

  // 4. Invoices (non-destructive: skip if invoice_no already exists in cloud)
  const existingInvoiceNos = new Set(
    (currentCloudState.invoices || []).map((inv) => inv.no)
  );

  for (const inv of backupData.invoices || []) {
    const no = String(inv?.no || '').trim();
    const items = Array.isArray(inv?.items) ? inv.items : [];
    if (!no || !items.length) continue;
    if (existingInvoiceNos.has(no)) {
      report.invoicesSkipped++;
      continue;
    }

    const mappedCid = inv.cid ? clientIdMap.get(String(inv.cid)) || null : null;
    await apiImpl.saveInvoice({
      id: null,
      no,
      autoNo: false,
      date: inv.date,
      cid: mappedCid,
      client: inv.client || {},
      bizSnapshot: {
        name: updatedBiz.name,
        addr: updatedBiz.addr,
        phone: updatedBiz.phone,
        email: updatedBiz.email,
        tag: updatedBiz.tag,
        prefix: updatedBiz.prefix,
        showSvc: updatedBiz.showSvc,
      },
      disc: Number(inv.disc) || 0,
      note: inv.note || '',
      items: items.map((it) => ({ d: it.d || '', a: Number(it.a) || 0 })),
    });
    existingInvoiceNos.add(no);
    report.invoicesAdded++;
  }

  return report;
}

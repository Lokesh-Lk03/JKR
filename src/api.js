import { supabase } from './supabaseClient.js';

const BUCKET = 'business-assets';

function requireClient() {
  if (!supabase) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

export async function getSession() {
  const sb = requireClient();
  const { data, error } = await sb.auth.getSession();
  if (error) throw error;
  return data.session;
}

export function onAuthStateChange(cb) {
  const sb = requireClient();
  return sb.auth.onAuthStateChange((event, session) => cb(session, event));
}

export async function signInWithPassword(email, password) {
  const sb = requireClient();
  const { data, error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function updatePassword(newPassword) {
  const sb = requireClient();
  const { data, error } = await sb.auth.updateUser({ password: newPassword });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const sb = requireClient();
  const { error } = await sb.auth.signOut();
  if (error) throw error;
}

export async function getBusinessContext() {
  const sb = requireClient();
  const { data, error } = await sb.rpc('get_my_business_context');
  if (error) throw error;
  return data; // { business_id, role }
}

export async function seedDefaultServices() {
  const sb = requireClient();
  const { data, error } = await sb.rpc('seed_business_default_services');
  if (error) throw error;
  return data;
}

export async function getSignedAssetUrls(paths) {
  const sb = requireClient();
  const uniquePaths = [...new Set((paths || []).filter(Boolean))];
  if (!uniquePaths.length) return {};

  const { data, error } = await sb.storage
    .from(BUCKET)
    .createSignedUrls(uniquePaths, 3600);
  if (error) throw error;

  const map = {};
  for (const entry of data || []) {
    if (entry.path && entry.signedUrl) {
      map[entry.path] = entry.signedUrl;
    }
  }
  return map;
}

export async function loadAllData() {
  const sb = requireClient();

  const ctx = await getBusinessContext();
  const businessId = ctx.business_id;
  const role = ctx.role;

  const [profileRes, clientsRes, servicesRes, invoicesRes] = await Promise.all([
    sb
      .from('business_profiles')
      .select('id, name, tag, addr, phone, email, prefix, show_svc, logo_path, qr_path, sign_path, settings')
      .eq('id', businessId)
      .single(),
    sb
      .from('clients')
      .select('id, legacy_id, name, prop, addr, city, gstin, fee')
      .eq('business_id', businessId)
      .order('created_at', { ascending: true }),
    sb
      .from('services')
      .select('id, legacy_id, name, price, sort_order')
      .eq('business_id', businessId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true }),
    sb
      .from('invoices')
      .select(
        'id, client_id, invoice_no, financial_year, invoice_date, client_snapshot, biz_snapshot, disc, note, subtotal, total, created_at, invoice_items(id, position, description, amount)'
      )
      .eq('business_id', businessId)
      .order('invoice_date', { ascending: false })
      .order('created_at', { ascending: false }),
  ]);

  if (profileRes.error) throw profileRes.error;
  if (clientsRes.error) throw clientsRes.error;
  if (servicesRes.error) throw servicesRes.error;
  if (invoicesRes.error) throw invoicesRes.error;

  const profile = profileRes.data;
  const assetPaths = [profile?.logo_path, profile?.qr_path, profile?.sign_path];
  for (const inv of invoicesRes.data || []) {
    if (inv.biz_snapshot?.logo_path) assetPaths.push(inv.biz_snapshot.logo_path);
    if (inv.biz_snapshot?.qr_path) assetPaths.push(inv.biz_snapshot.qr_path);
    if (inv.biz_snapshot?.sign_path) assetPaths.push(inv.biz_snapshot.sign_path);
  }
  const signedUrls = await getSignedAssetUrls(assetPaths);

  const biz = {
    name: profile.name || 'JKR ASSOCIATES',
    tag: profile.tag || '',
    addr: profile.addr || '',
    phone: profile.phone || '',
    email: profile.email || '',
    prefix: profile.prefix || 'JKR',
    showSvc: profile.show_svc !== false,
    settings: profile.settings || {},
    logoPath: profile.logo_path || '',
    qrPath: profile.qr_path || '',
    signPath: profile.sign_path || '',
    logo: profile.logo_path ? signedUrls[profile.logo_path] || '' : '',
    qr: profile.qr_path ? signedUrls[profile.qr_path] || '' : '',
    sign: profile.sign_path ? signedUrls[profile.sign_path] || '' : '',
  };

  const clients = (clientsRes.data || []).map((c) => ({
    id: c.id,
    legacyId: c.legacy_id || null,
    name: c.name,
    prop: c.prop || '',
    addr: c.addr || '',
    city: c.city || '',
    gstin: c.gstin || '',
    fee: Number(c.fee) || 0,
  }));

  const services = (servicesRes.data || []).map((s) => ({
    id: s.id,
    legacyId: s.legacy_id || null,
    name: s.name,
    price: Number(s.price) || 0,
    sortOrder: s.sort_order ?? 0,
  }));

  const invoices = (invoicesRes.data || []).map((inv) => {
    const sortedItems = [...(inv.invoice_items || [])].sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0)
    );
    const bizSnap = inv.biz_snapshot || {};
    return {
      id: inv.id,
      no: inv.invoice_no,
      date: inv.invoice_date,
      cid: inv.client_id || '',
      client: inv.client_snapshot || {},
      biz: Object.keys(bizSnap).length
        ? {
            ...bizSnap,
            logo: bizSnap.logo_path ? signedUrls[bizSnap.logo_path] || '' : bizSnap.logo || '',
            qr: bizSnap.qr_path ? signedUrls[bizSnap.qr_path] || '' : bizSnap.qr || '',
            sign: bizSnap.sign_path ? signedUrls[bizSnap.sign_path] || '' : bizSnap.sign || '',
          }
        : null,
      items: sortedItems.map((it) => ({
        d: it.description,
        a: Number(it.amount) || 0,
      })),
      disc: Number(inv.disc) || 0,
      note: inv.note || '',
    };
  });

  return { businessId, role, biz, clients, services, invoices, signedUrls };
}

export async function saveBusinessProfile(businessId, biz) {
  const sb = requireClient();
  const { error } = await sb
    .from('business_profiles')
    .update({
      name: biz.name,
      tag: biz.tag,
      addr: biz.addr,
      phone: biz.phone,
      email: biz.email,
      prefix: biz.prefix || 'JKR',
      show_svc: biz.showSvc !== false,
      settings: biz.settings || {},
    })
    .eq('id', businessId);
  if (error) throw error;
}

export async function uploadBusinessAsset(businessId, assetType, blob) {
  const sb = requireClient();
  const path = `${businessId}/${assetType}.jpg`;

  const { error: uploadErr } = await sb.storage.from(BUCKET).upload(path, blob, {
    contentType: blob.type || 'image/jpeg',
    upsert: true,
  });
  if (uploadErr) throw uploadErr;

  const { error: metaErr } = await sb.from('business_assets').upsert(
    {
      business_id: businessId,
      asset_type: assetType,
      storage_path: path,
      mime_type: blob.type || 'image/jpeg',
      size_bytes: blob.size,
    },
    { onConflict: 'business_id,asset_type' }
  );
  if (metaErr) throw metaErr;

  const colMap = { logo: 'logo_path', qr: 'qr_path', sign: 'sign_path' };
  const { error: profErr } = await sb
    .from('business_profiles')
    .update({ [colMap[assetType]]: path })
    .eq('id', businessId);
  if (profErr) throw profErr;

  const urls = await getSignedAssetUrls([path]);
  return { path, signedUrl: urls[path] || '' };
}

export async function removeBusinessAsset(businessId, assetType, currentPath) {
  const sb = requireClient();
  const colMap = { logo: 'logo_path', qr: 'qr_path', sign: 'sign_path' };

  const { error: profErr } = await sb
    .from('business_profiles')
    .update({ [colMap[assetType]]: null })
    .eq('id', businessId);
  if (profErr) throw profErr;

  await sb
    .from('business_assets')
    .delete()
    .eq('business_id', businessId)
    .eq('asset_type', assetType);

  if (currentPath) {
    await sb.storage.from(BUCKET).remove([currentPath]);
  }
}

export async function upsertClient(businessId, client) {
  const sb = requireClient();
  const payload = {
    business_id: businessId,
    name: client.name,
    prop: client.prop || '',
    addr: client.addr || '',
    city: client.city || '',
    gstin: (client.gstin || '').toUpperCase(),
    fee: Number(client.fee) || 0,
  };

  if (client.id) {
    const { data, error } = await sb
      .from('clients')
      .update(payload)
      .eq('id', client.id)
      .eq('business_id', businessId)
      .select('id, legacy_id, name, prop, addr, city, gstin, fee')
      .single();
    if (error) throw error;
    return data;
  }

  if (client.legacyId) payload.legacy_id = client.legacyId;
  const { data, error } = await sb
    .from('clients')
    .insert(payload)
    .select('id, legacy_id, name, prop, addr, city, gstin, fee')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteClient(businessId, clientId) {
  const sb = requireClient();
  const { error } = await sb
    .from('clients')
    .delete()
    .eq('id', clientId)
    .eq('business_id', businessId);
  if (error) throw error;
}

export async function createService(businessId, name, price, sortOrder = 0) {
  const sb = requireClient();
  const { data, error } = await sb
    .from('services')
    .insert({
      business_id: businessId,
      name,
      price: Number(price) || 0,
      sort_order: sortOrder,
    })
    .select('id, legacy_id, name, price, sort_order')
    .single();
  if (error) throw error;
  return data;
}

export async function updateService(businessId, serviceId, patch) {
  const sb = requireClient();
  const { data, error } = await sb
    .from('services')
    .update(patch)
    .eq('id', serviceId)
    .eq('business_id', businessId)
    .select('id, legacy_id, name, price, sort_order')
    .single();
  if (error) throw error;
  return data;
}

export async function deleteService(businessId, serviceId) {
  const sb = requireClient();
  const { error } = await sb
    .from('services')
    .delete()
    .eq('id', serviceId)
    .eq('business_id', businessId);
  if (error) throw error;
}

export async function previewNextInvoiceNo(date) {
  const sb = requireClient();
  const { data, error } = await sb.rpc('preview_next_invoice_no', {
    p_date: date || null,
  });
  if (error) throw error;
  return data;
}

export async function saveInvoice(payload) {
  const sb = requireClient();
  const { data, error } = await sb.rpc('save_invoice_with_items', {
    p_invoice_id: payload.id || null,
    p_invoice_no: payload.no || null,
    p_auto_no: Boolean(payload.autoNo),
    p_date: payload.date,
    p_client_id: payload.cid || null,
    p_client_snapshot: payload.client || {},
    p_biz_snapshot: payload.bizSnapshot || {},
    p_disc: Number(payload.disc) || 0,
    p_note: payload.note || '',
    p_items: payload.items || [],
  });
  if (error) throw error;
  return data;
}

export async function deleteInvoice(businessId, invoiceId) {
  const sb = requireClient();
  const { error } = await sb
    .from('invoices')
    .delete()
    .eq('id', invoiceId)
    .eq('business_id', businessId);
  if (error) throw error;
}

export async function manageTeam(action, payload = {}) {
  const sb = requireClient();
  const { data, error } = await sb.functions.invoke('manage-team', {
    body: { action, ...payload },
  });
  if (error) {
    // Extract JSON error body from Edge Function response when available
    let msg = error.message || 'Team request failed';
    try {
      const ctx = error.context;
      if (ctx && typeof ctx.json === 'function') {
        const body = await ctx.json();
        if (body?.error) msg = body.error;
      }
    } catch {
      // ignore parse fallback
    }
    throw new Error(msg);
  }
  if (data?.error) throw new Error(data.error);
  return data;
}

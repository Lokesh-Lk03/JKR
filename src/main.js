import { isSupabaseConfigured } from './supabaseClient.js';
import * as api from './api.js';
import {
  ESC,
  inr,
  words,
  today,
  fd,
  mon,
  nextNoLocal,
  total,
  resizeImageToBlob,
} from './utils.js';
import {
  readLocalBackup,
  isMigrationDismissedOrDone,
  markMigrationDone,
  importBackupToSupabase,
} from './migration.js';

const $ = (s) => document.querySelector(s);

let user = null;
let S = {
  businessId: null,
  role: 'employee',
  biz: {
    name: 'JKR ASSOCIATES',
    tag: 'GST Filing • Accounting • Notice Management',
    addr: '',
    phone: '',
    email: '',
    prefix: 'JKR',
    showSvc: true,
    settings: {
      termsOfPayment: '15 days',
      serviceMonth: '',
      serviceYear: '',
      deliveryExtra1: '',
      deliveryExtra2: '',
      deliveryExtra3: '',
    },
    logo: '',
    qr: '',
    sign: '',
    logoPath: '',
    qrPath: '',
    signPath: '',
  },
  clients: [],
  services: [],
  invoices: [],
};

let items = [{ d: '', a: '' }];
let auto = true;
let editingInvoiceId = null;
let editingBizSnapshot = null;
let bannerTimer = null;

function showBanner(msg, type = 'err') {
  const el = $('#banner');
  if (!msg) {
    el.classList.add('hide');
    el.innerHTML = '';
    return;
  }
  el.classList.remove('hide');
  el.innerHTML = `<div class="${type === 'ok' ? 'banner-ok' : 'banner-err'}">${ESC(msg)}</div>`;
  if (bannerTimer) clearTimeout(bannerTimer);
  if (type === 'ok') {
    bannerTimer = setTimeout(() => showBanner(''), 4500);
  }
}

function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) {
    btn.dataset.origText = btn.textContent;
    btn.disabled = true;
    if (label) btn.textContent = label;
  } else {
    btn.disabled = false;
    if (btn.dataset.origText) btn.textContent = btn.dataset.origText;
  }
}

function showView(view) {
  $('#loading-view').classList.toggle('hide', view !== 'loading');
  $('#auth-view').classList.toggle('hide', view !== 'auth');
  $('#set-password-view').classList.toggle('hide', view !== 'set-password');
  $('#app-shell').classList.toggle('hide', view !== 'app');
  $('#auth-bar').classList.toggle('hide', view !== 'app');
}

function tab(t) {
  if (['svc', 'cli', 'me', 'team'].includes(t) && S.role !== 'admin') t = 'new';
  document.querySelectorAll('main>section').forEach((s) => s.classList.toggle('hide', s.id !== t));
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.t === t));
  if (t === 'hist') hist();
  if (t === 'svc') svcs();
  if (t === 'cli') clients();
  if (t === 'me') me();
  if (t === 'team') team();
}

document.querySelectorAll('nav button').forEach((b) => {
  b.onclick = () => tab(b.dataset.t);
});

function selClients() {
  if (!S.clients.length) {
    $('#cl').innerHTML = '<option value="">No clients yet — add one in Clients</option>';
    return;
  }
  $('#cl').innerHTML = S.clients.map((c) => `<option value="${ESC(c.id)}">${ESC(c.name)}</option>`).join('');
}

function drawItems() {
  $('#items').innerHTML = items
    .map(
      (it, i) =>
        `<div class="item"><input placeholder="Service description" value="${ESC(it.d)}" data-i="${i}" data-k="d"><input type="number" placeholder="Amount" value="${ESC(it.a)}" data-i="${i}" data-k="a"><button class="btn d" data-x="${i}">✕</button></div>`
    )
    .join('');
  $('#items')
    .querySelectorAll('input')
    .forEach((e) => {
      e.oninput = () => {
        items[e.dataset.i][e.dataset.k] = e.value;
        preview();
      };
    });
  $('#items')
    .querySelectorAll('[data-x]')
    .forEach((b) => {
      b.onclick = () => {
        items.splice(b.dataset.x, 1);
        if (!items.length) items = [{ d: '', a: '' }];
        drawItems();
        preview();
      };
    });
}

function cur() {
  const c = S.clients.find((x) => x.id === $('#cl').value) || {};
  const its = items.filter((i) => i.d || +i.a).map((i) => ({ d: i.d, a: +i.a || 0 }));
  return {
    id: editingInvoiceId,
    no: $('#no').value,
    date: $('#dt').value || today(),
    cid: c.id || '',
    client: {
      name: c.name || '',
      prop: c.prop || '',
      addr: c.addr || '',
      city: c.city || '',
      gstin: c.gstin || '',
    },
    items: its,
    disc: +$('#disc').value || 0,
    note: $('#note').value,
  };
}

function paper(b) {
  const tot = total(b);
  const m = b.biz || editingBizSnapshot || S.biz;
  const cl = b.client || {};
  const cfg = m.settings || {};
  const periodParts = [cfg.serviceMonth, cfg.serviceYear].filter(Boolean).join(' ');
  const extras = [cfg.deliveryExtra1, cfg.deliveryExtra2, cfg.deliveryExtra3];
  const mid = Math.ceil(S.services.length / 2);
  const svcCols = [S.services.slice(0, mid), S.services.slice(mid)].filter((c) => c.length);
  return `<div style="text-align:center;font-weight:700;font-size:17px;letter-spacing:1px;margin-bottom:4px">INVOICE</div>
 <div class="tx">
 <div class="g bb">
  <div class="br" style="flex:0 0 60%;width:60%;display:flex;gap:10px;align-items:center">${m.logo ? `<img src="${m.logo}" style="height:84px;max-width:110px;object-fit:contain">` : ''}<div><b style="font-size:15px">${ESC(m.name)}</b><br>${ESC(m.addr)}<br>Ph: ${ESC(m.phone)}<br>E-Mail: ${ESC(m.email)}</div></div>
  <div style="flex:0 0 40%;width:40%;padding:0;display:flex;flex-direction:column">
   <div class="g bb" style="flex:1"><div class="br" style="flex:0 0 50%;width:50%">Invoice No.<br><b>${ESC(b.no)}</b></div><div style="flex:0 0 50%;width:50%">Dated<br><b>${fd(b.date)}</b></div></div>
   <div style="padding:6px 8px">TERMS OF PAYMENT<br><b>${ESC(cfg.termsOfPayment || '—')}</b></div>
  </div>
 </div>
 <div class="g bb">
  <div class="br" style="flex:0 0 60%;width:60%">Buyer (Bill to)<br><b style="font-size:14px">${ESC(cl.name || '—')}</b>${cl.prop ? `<br>Prop: ${ESC(cl.prop)}` : ''}${cl.addr ? `<br>${ESC(cl.addr).replace(/\n/g, '<br>')}` : ''}${cl.city && !(cl.addr || '').toLowerCase().includes(cl.city.split(',')[0].trim().toLowerCase()) ? `<br>${ESC(cl.city)}` : ''}${cl.gstin ? `<br>GSTIN/UIN : ${ESC(cl.gstin)}` : ''}</div>
  <div style="flex:0 0 40%;width:40%;padding:6px 8px">
   TERMS OF DELIVERY<br>Period of Service - ${periodParts ? `<b>${ESC(periodParts)}</b>` : '—'}
   ${extras.map((v) => `<div style="margin-top:2px;min-height:17px">${ESC(v || '')}</div>`).join('')}
  </div>
 </div>
 <table class="it"><tr><th style="width:50px">Sl No.</th><th>Description of Services</th><th style="width:120px">Amount</th></tr>
 ${b.items.map((i, n) => `<tr><td style="text-align:center">${n + 1}</td><td><b>${ESC(i.d)}</b></td><td class="r">${inr(i.a)}</td></tr>`).join('')}
 <tr style="height:${Math.max(30, 110 - b.items.length * 22)}px"><td></td><td></td><td></td></tr>
 ${b.disc ? `<tr><td></td><td class="r"><i>Less: Discount</i></td><td class="r">(-) ${inr(b.disc)}</td></tr>` : ''}
 <tr class="tot"><td></td><td class="r">Total</td><td class="r">₹ ${Number(tot).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr></table>
 <div class="bb" style="border-top:1px solid #000;padding:6px 8px;display:flex;justify-content:space-between;gap:10px"><div>Amount Chargeable (in words)<br><b>INR ${words(tot)} Only</b></div><i style="white-space:nowrap">E. &amp; O.E</i></div>
 <div class="g">
  <div class="br" style="flex:0 0 60%;width:60%;display:flex;flex-direction:column;gap:8px;align-items:flex-start">${m.qr ? `<div style="text-align:center"><img src="${m.qr}" style="width:100px;height:100px;object-fit:contain;display:block"><b style="font-size:11px">Scan to pay</b></div>` : ''}<div><u>Declaration</u><br>We declare that this invoice shows the actual price of the services described and that all particulars are true and correct.<br><small>${ESC(m.name)} is not registered under GST.</small>${b.note ? `<br><b>${ESC(b.note)}</b>` : ''}</div></div>
  <div style="flex:0 0 40%;width:40%;text-align:right;display:flex;flex-direction:column;justify-content:space-between;align-items:flex-end;min-height:135px"><span>for <b>${ESC(m.name)}</b></span>${m.sign ? `<img src="${m.sign}" style="height:105px;width:auto;max-width:100%;object-fit:contain;object-position:right center;align-self:flex-end;margin-bottom:-4px">` : ''}<span>Authorised Signatory</span></div>
 </div></div>
 <div style="text-align:center;font-size:11px;margin-top:4px">This is a Computer Generated Invoice</div>
 ${m.showSvc !== false && S.services.length ? `<div style="margin-top:14px;border:1px solid #000;padding:8px 10px"><div style="text-align:center;font-weight:700;letter-spacing:2px;margin-bottom:5px">OUR SERVICES</div><div style="display:flex;gap:24px;font-size:12px">${svcCols.map((col) => `<div style="flex:1">${col.map((v) => `<div style="break-inside:avoid;padding:2px 0">◆ ${ESC(v.name)}</div>`).join('')}</div>`).join('')}</div></div>` : ''}`;
}

function preview() {
  $('#paper').innerHTML = paper(cur());
}

async function refreshNextNo(dateStr) {
  const localEstimate = nextNoLocal(S.invoices, dateStr, S.biz.prefix || 'JKR');
  $('#no').value = localEstimate;
  preview();
  try {
    const serverNo = await api.previewNextInvoiceNo(dateStr);
    if (auto && !editingInvoiceId && serverNo) {
      $('#no').value = serverNo;
      preview();
    }
  } catch {
    // Keep localEstimate if preview RPC is temporarily unreachable
  }
}

async function reset() {
  auto = true;
  editingInvoiceId = null;
  editingBizSnapshot = null;
  items = [{ d: '', a: '' }];
  $('#disc').value = '';
  $('#note').value = '';
  $('#dt').value = today();
  drawItems();
  await refreshNextNo($('#dt').value);
}

function currentBizSnapshot() {
  return {
    name: S.biz.name,
    addr: S.biz.addr,
    phone: S.biz.phone,
    email: S.biz.email,
    tag: S.biz.tag,
    prefix: S.biz.prefix,
    showSvc: S.biz.showSvc !== false,
    settings: { ...(S.biz.settings || {}) },
    logo_path: S.biz.logoPath || null,
    qr_path: S.biz.qrPath || null,
    sign_path: S.biz.signPath || null,
  };
}

async function saveBill() {
  const b = cur();
  if (!b.cid) {
    alert('Select a client first');
    return null;
  }
  if (!b.items.length) {
    alert('Add at least one service line');
    return null;
  }

  const saved = await api.saveInvoice({
    id: editingInvoiceId,
    no: b.no,
    autoNo: auto && !editingInvoiceId,
    date: b.date,
    cid: b.cid,
    client: b.client,
    bizSnapshot: editingBizSnapshot ? { ...currentBizSnapshot(), ...editingBizSnapshot } : currentBizSnapshot(),
    disc: b.disc,
    note: b.note,
    items: b.items,
  });

  // Update local state only AFTER backend confirms save
  const confirmedBill = {
    id: saved.id,
    no: saved.invoice_no,
    date: saved.invoice_date,
    cid: b.cid,
    client: b.client,
    biz: {
      ...currentBizSnapshot(),
      logo: S.biz.logo,
      qr: S.biz.qr,
      sign: S.biz.sign,
    },
    items: b.items,
    disc: b.disc,
    note: b.note,
  };

  const idx = S.invoices.findIndex((x) => x.id === confirmedBill.id || x.no === confirmedBill.no);
  if (idx >= 0) S.invoices[idx] = confirmedBill;
  else S.invoices.unshift(confirmedBill);

  $('#no').value = confirmedBill.no;
  preview();
  return confirmedBill;
}

function selSvc() {
  $('#sp').innerHTML =
    '<option value="">+ Add a service from your list…</option>' +
    S.services
      .map((v) => `<option value="${ESC(v.id)}">${ESC(v.name)}${v.price ? ' – ' + inr(v.price) : ''}</option>`)
      .join('');
}

$('#sp').onchange = () => {
  const v = S.services.find((x) => x.id === $('#sp').value);
  $('#sp').value = '';
  if (!v) return;
  if (items.length === 1 && !items[0].d && !items[0].a) items = [];
  items.push({ d: v.name, a: v.price || '' });
  drawItems();
  preview();
};

function svcs() {
  $('#sseed').classList.toggle('hide', S.services.length > 0);
  $('#sl').innerHTML =
    S.services
      .map(
        (v) =>
          `<div class="item"><input data-sn="${ESC(v.id)}" value="${ESC(v.name)}"><input type="number" data-sa="${ESC(v.id)}" value="${v.price || ''}" placeholder="₹"><button class="btn d" data-sd="${ESC(v.id)}">✕</button></div>`
      )
      .join('') || '<p class="mu">No services yet.</p>';

  $('#sl')
    .querySelectorAll('[data-sn]')
    .forEach((e) => {
      e.onchange = async () => {
        const svc = S.services.find((x) => x.id === e.dataset.sn);
        const prev = svc.name;
        try {
          await api.updateService(S.businessId, svc.id, { name: e.value });
          svc.name = e.value;
          selSvc();
          preview();
          showBanner('Service updated', 'ok');
        } catch (err) {
          e.value = prev;
          showBanner(err.message || 'Could not update service');
        }
      };
    });

  $('#sl')
    .querySelectorAll('[data-sa]')
    .forEach((e) => {
      e.onchange = async () => {
        const svc = S.services.find((x) => x.id === e.dataset.sa);
        const prev = svc.price;
        const nextPrice = +e.value || 0;
        try {
          await api.updateService(S.businessId, svc.id, { price: nextPrice });
          svc.price = nextPrice;
          selSvc();
          showBanner('Service price updated', 'ok');
        } catch (err) {
          e.value = prev || '';
          showBanner(err.message || 'Could not update service price');
        }
      };
    });

  $('#sl')
    .querySelectorAll('[data-sd]')
    .forEach((e) => {
      e.onclick = async () => {
        if (!confirm('Remove this service?')) return;
        try {
          await api.deleteService(S.businessId, e.dataset.sd);
          S.services = S.services.filter((x) => x.id !== e.dataset.sd);
          selSvc();
          svcs();
          preview();
        } catch (err) {
          showBanner(err.message || 'Could not remove service');
        }
      };
    });
}

$('#sadd').onclick = async () => {
  const n = $('#sn').value.trim();
  if (!n) return alert('Enter the service name');
  const btn = $('#sadd');
  setBusy(btn, true, 'Adding…');
  try {
    const created = await api.createService(
      S.businessId,
      n,
      +$('#sa').value || 0,
      S.services.length
    );
    S.services.push({
      id: created.id,
      legacyId: created.legacy_id,
      name: created.name,
      price: Number(created.price) || 0,
      sortOrder: created.sort_order ?? 0,
    });
    $('#sn').value = '';
    $('#sa').value = '';
    selSvc();
    svcs();
    preview();
    showBanner('Service added', 'ok');
  } catch (err) {
    showBanner(err.message || 'Could not add service');
  } finally {
    setBusy(btn, false);
  }
};

$('#sseed').onclick = async () => {
  const btn = $('#sseed');
  setBusy(btn, true, 'Loading…');
  try {
    await api.seedDefaultServices();
    S = await api.loadAllData();
    selSvc();
    svcs();
    preview();
    showBanner('Standard services loaded', 'ok');
  } catch (err) {
    showBanner(err.message || 'Could not load standard services');
  } finally {
    setBusy(btn, false);
  }
};

$('#addi').onclick = () => {
  items.push({ d: '', a: '' });
  drawItems();
};

$('#fee').onclick = () => {
  const c = S.clients.find((x) => x.id === $('#cl').value);
  if (!c) return;
  const d = `Monthly GST filing – ${mon($('#dt').value || today())}`;
  if (items.length === 1 && !items[0].d && !items[0].a) items = [];
  items.push({ d, a: c.fee || '' });
  drawItems();
  preview();
};

['#cl', '#no', '#dt', '#disc', '#note'].forEach((s) => {
  $(s).oninput = preview;
});

$('#dt').addEventListener('input', () => {
  if (auto && !editingInvoiceId) {
    refreshNextNo($('#dt').value);
  }
});

$('#no').addEventListener('input', () => {
  auto = false;
});

function waitForImages(container) {
  const imgs = [...container.querySelectorAll('img')];
  return Promise.all(
    imgs.map((img) =>
      img.complete
        ? Promise.resolve()
        : new Promise((res) => {
            img.onload = res;
            img.onerror = res;
          })
    )
  );
}

$('#pr').onclick = async () => {
  const btn = $('#pr');
  setBusy(btn, true, 'Saving…');
  try {
    const saved = await saveBill();
    if (!saved) return;
    await waitForImages($('#paper'));
    if (window.Android) {
      window.Android.print();
    } else {
      window.print();
      setTimeout(() => {
        reset();
      }, 500);
    }
  } catch (err) {
    showBanner(err.message || 'Could not save invoice');
  } finally {
    setBusy(btn, false);
  }
};

$('#nw').onclick = () => reset();

$('#sv').onclick = async () => {
  const btn = $('#sv');
  setBusy(btn, true, 'Saving…');
  try {
    const saved = await saveBill();
    if (saved) {
      showBanner(`Saved ${saved.no} to History`, 'ok');
      await reset();
    }
  } catch (err) {
    showBanner(err.message || 'Could not save invoice');
  } finally {
    setBusy(btn, false);
  }
};

$('#wa').onclick = () => {
  const b = cur();
  if (!b.items.length) return alert('Add a service line first');
  const t =
    `*${S.biz.name}*\nInvoice ${b.no} | ${fd(b.date)}\nTo: ${b.client.name}\n` +
    b.items.map((i) => `• ${i.d}: ${inr(i.a)}`).join('\n') +
    (b.disc ? `\nDiscount: ${inr(b.disc)}` : '') +
    `\n*Total: ${inr(total(b))}*\n\nThank you.`;
  window.open('https://wa.me/?text=' + encodeURIComponent(t), '_blank');
};

function hist() {
  const q = ($('#q').value || '').toLowerCase();
  const l = S.invoices.filter((b) => (b.no + (b.client?.name || '')).toLowerCase().includes(q));
  $('#hl').innerHTML =
    l
      .map(
        (b) =>
          `<div class="li"><div><b>${ESC(b.client?.name || '—')}</b><div class="mu">${ESC(b.no)} • ${fd(b.date)}</div></div><div><b>${inr(total(b))}</b><div class="btns" style="margin-top:4px"><button class="btn s" data-o="${ESC(b.id)}">Open</button><button class="btn d" data-r="${ESC(b.id)}">Delete</button></div></div></div>`
      )
      .join('') || '<p class="mu">No bills yet.</p>';

  $('#hl')
    .querySelectorAll('[data-o]')
    .forEach((e) => {
      e.onclick = () => {
        const b = S.invoices.find((x) => x.id === e.dataset.o);
        if (!b) return;
        auto = false;
        editingInvoiceId = b.id;
        editingBizSnapshot = b.biz || null;
        $('#cl').value = b.cid || '';
        $('#no').value = b.no;
        $('#dt').value = b.date;
        $('#disc').value = b.disc || '';
        $('#note').value = b.note || '';
        items = b.items.map((i) => ({ d: i.d, a: i.a }));
        if (!items.length) items = [{ d: '', a: '' }];
        drawItems();
        tab('new');
        preview();
      };
    });

  $('#hl')
    .querySelectorAll('[data-r]')
    .forEach((e) => {
      e.onclick = async () => {
        const b = S.invoices.find((x) => x.id === e.dataset.r);
        if (!b || !confirm('Delete bill ' + b.no + '?')) return;
        try {
          await api.deleteInvoice(S.businessId, b.id);
          S.invoices = S.invoices.filter((x) => x.id !== b.id);
          hist();
          showBanner(`Deleted ${b.no}`, 'ok');
        } catch (err) {
          showBanner(err.message || 'Could not delete bill');
        }
      };
    });
}
$('#q').oninput = hist;

function clients() {
  const localBackup = readLocalBackup();
  $('#im-local').classList.toggle('hide', !localBackup);

  $('#cll').innerHTML =
    S.clients
      .map(
        (c) =>
          `<div class="li"><div><b>${ESC(c.name)}</b><div class="mu">${ESC(c.addr || c.city)} • ${ESC(c.gstin)} • fee ${inr(c.fee)}</div></div><div class="btns" style="margin:0"><button class="btn s" data-e="${ESC(c.id)}">Edit</button><button class="btn d" data-d="${ESC(c.id)}">✕</button></div></div>`
      )
      .join('') || '<p class="mu">No clients yet.</p>';

  $('#cll')
    .querySelectorAll('[data-e]')
    .forEach((e) => {
      e.onclick = () => {
        const c = S.clients.find((x) => x.id === e.dataset.e);
        if (!c) return;
        $('#ci').value = c.id;
        $('#cn').value = c.name;
        $('#cp').value = c.prop || '';
        $('#cc').value = c.city || '';
        $('#cf').value = c.fee || '';
        $('#cg').value = c.gstin || '';
        $('#ca').value = c.addr || '';
        scrollTo(0, 0);
      };
    });

  $('#cll')
    .querySelectorAll('[data-d]')
    .forEach((e) => {
      e.onclick = async () => {
        if (!confirm('Remove this client? Old bills stay in History.')) return;
        try {
          await api.deleteClient(S.businessId, e.dataset.d);
          S.clients = S.clients.filter((x) => x.id !== e.dataset.d);
          selClients();
          clients();
          preview();
        } catch (err) {
          showBanner(err.message || 'Could not remove client');
        }
      };
    });
}

function clrC() {
  ['ci', 'cn', 'cp', 'cc', 'cf', 'cg', 'ca'].forEach((i) => ($('#' + i).value = ''));
}
$('#cx').onclick = clrC;

$('#cs').onclick = async () => {
  const n = $('#cn').value.trim();
  if (!n) return alert('Enter the client name');
  const btn = $('#cs');
  setBusy(btn, true, 'Saving…');
  try {
    const saved = await api.upsertClient(S.businessId, {
      id: $('#ci').value || null,
      name: n,
      prop: $('#cp').value.trim(),
      addr: $('#ca').value.trim(),
      city: $('#cc').value.trim(),
      gstin: $('#cg').value.trim().toUpperCase(),
      fee: +$('#cf').value || 0,
    });
    const clientObj = {
      id: saved.id,
      legacyId: saved.legacy_id,
      name: saved.name,
      prop: saved.prop || '',
      addr: saved.addr || '',
      city: saved.city || '',
      gstin: saved.gstin || '',
      fee: Number(saved.fee) || 0,
    };
    const idx = S.clients.findIndex((x) => x.id === clientObj.id);
    if (idx >= 0) S.clients[idx] = clientObj;
    else S.clients.push(clientObj);
    clrC();
    selClients();
    clients();
    preview();
    showBanner('Client saved', 'ok');
  } catch (err) {
    showBanner(err.message || 'Could not save client');
  } finally {
    setBusy(btn, false);
  }
};

const MF = [
  ['name', 'Business name'],
  ['tag', 'Tagline'],
  ['addr', 'Address'],
  ['phone', 'Phone'],
  ['email', 'Email'],
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const PAY_TERMS = ['15 days', '30 days', '60 days', '120 days'];

function me() {
  const cfg = S.biz.settings || {};
  const years = [];
  for (let y = 2024; y <= 2040; y++) years.push(String(y));

  $('#mef').innerHTML =
    MF.map(([k, l]) => `<label>${l}</label><input data-m="${k}" value="${ESC(S.biz[k])}">`).join('') +
    `<label>Terms of Payment</label><select data-ms="termsOfPayment">${PAY_TERMS.map((t) => `<option value="${t}" ${cfg.termsOfPayment === t ? 'selected' : ''}>${t}</option>`).join('')}</select>` +
    `<div class="row"><div><label>Period of Service — Month</label><select data-ms="serviceMonth"><option value="">—</option>${MONTHS.map((m) => `<option value="${m}" ${cfg.serviceMonth === m ? 'selected' : ''}>${m}</option>`).join('')}</select></div><div><label>Period of Service — Year</label><select data-ms="serviceYear"><option value="">—</option>${years.map((y) => `<option value="${y}" ${cfg.serviceYear === y ? 'selected' : ''}>${y}</option>`).join('')}</select></div></div>` +
    `<div class="row"><div><label>Terms of Delivery — Col 1</label><input data-ms="deliveryExtra1" value="${ESC(cfg.deliveryExtra1 || '')}" placeholder="Optional"></div><div><label>Col 2</label><input data-ms="deliveryExtra2" value="${ESC(cfg.deliveryExtra2 || '')}" placeholder="Optional"></div><div><label>Col 3</label><input data-ms="deliveryExtra3" value="${ESC(cfg.deliveryExtra3 || '')}" placeholder="Optional"></div></div>` +
    `<label style="display:flex;gap:8px;align-items:center;color:var(--tx);font-size:14px;margin-top:12px"><input type="checkbox" id="ss" style="width:auto" ${S.biz.showSvc !== false ? 'checked' : ''}> Show our services list at the bottom of every bill</label><label>Logo</label>${S.biz.logo ? `<img src="${S.biz.logo}" style="height:60px;display:block;margin-bottom:6px">` : ''}<input type="file" id="lg" accept="image/*"><label>Payment QR code (screenshot from GPay / PhonePe / bank app)</label>${S.biz.qr ? `<img src="${S.biz.qr}" style="height:110px;display:block;margin-bottom:6px;background:#fff">` : ''}<input type="file" id="qf" accept="image/*"><label>Signature (photo of your signature on white paper, or your seal)</label>${S.biz.sign ? `<img src="${S.biz.sign}" style="height:60px;display:block;margin-bottom:6px;background:#fff">` : ''}<input type="file" id="sgf" accept="image/*"><div class="btns"><button class="btn d" id="lgx">Remove logo</button><button class="btn d" id="qfx">Remove QR</button><button class="btn d" id="sgx">Remove signature</button></div><p class="mu">Bill numbers are automatic, like JKR/2026-27/001, and restart each financial year (April–March).</p>`;

  $('#ss').onchange = async (e) => {
    const prev = S.biz.showSvc;
    S.biz.showSvc = e.target.checked;
    try {
      await api.saveBusinessProfile(S.businessId, S.biz);
      preview();
    } catch (err) {
      S.biz.showSvc = prev;
      e.target.checked = prev;
      showBanner(err.message || 'Could not update setting');
    }
  };

  async function handleAssetUpload(file, maxDim, assetType) {
    if (!file) return;
    try {
      showBanner('Uploading image…', 'ok');
      const blob = await resizeImageToBlob(file, maxDim);
      const { path, signedUrl } = await api.uploadBusinessAsset(S.businessId, assetType, blob);
      S.biz[assetType] = signedUrl;
      S.biz[`${assetType}Path`] = path;
      me();
      preview();
      showBanner('Image uploaded', 'ok');
    } catch (err) {
      showBanner(err.message || 'Could not upload image');
    }
  }

  async function handleAssetRemove(assetType) {
    try {
      await api.removeBusinessAsset(S.businessId, assetType, S.biz[`${assetType}Path`]);
      S.biz[assetType] = '';
      S.biz[`${assetType}Path`] = '';
      me();
      preview();
      showBanner('Image removed', 'ok');
    } catch (err) {
      showBanner(err.message || 'Could not remove image');
    }
  }

  $('#lg').onchange = (e) => handleAssetUpload(e.target.files[0], 300, 'logo');
  $('#qf').onchange = (e) => handleAssetUpload(e.target.files[0], 500, 'qr');
  $('#sgf').onchange = (e) => handleAssetUpload(e.target.files[0], 400, 'sign');
  $('#lgx').onclick = () => handleAssetRemove('logo');
  $('#qfx').onclick = () => handleAssetRemove('qr');
  $('#sgx').onclick = () => handleAssetRemove('sign');
}

$('#mes').onclick = async () => {
  const btn = $('#mes');
  setBusy(btn, true, 'Saving…');
  try {
    document.querySelectorAll('[data-m]').forEach((e) => {
      S.biz[e.dataset.m] = e.value;
    });
    S.biz.settings = S.biz.settings || {};
    document.querySelectorAll('[data-ms]').forEach((e) => {
      S.biz.settings[e.dataset.ms] = e.value;
    });
    await api.saveBusinessProfile(S.businessId, S.biz);
    await reset();
    showBanner('Business details saved', 'ok');
  } catch (err) {
    showBanner(err.message || 'Could not save business details');
  } finally {
    setBusy(btn, false);
  }
};

$('#ex').onclick = () => {
  const payload = {
    biz: {
      name: S.biz.name,
      tag: S.biz.tag,
      addr: S.biz.addr,
      phone: S.biz.phone,
      email: S.biz.email,
      prefix: S.biz.prefix,
      showSvc: S.biz.showSvc,
    },
    clients: S.clients,
    services: S.services,
    invoices: S.invoices.map((inv) => ({
      no: inv.no,
      date: inv.date,
      cid: inv.cid,
      client: inv.client,
      items: inv.items,
      disc: inv.disc,
      note: inv.note,
    })),
  };
  const t = JSON.stringify(payload);
  const n = 'jkr-billing-backup-' + today() + '.json';
  if (window.Android) {
    window.Android.saveFile(n, btoa(unescape(encodeURIComponent(t))));
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([t], { type: 'application/json' }));
  a.download = n;
  a.click();
};

$('#im').onclick = () => $('#imf').click();
$('#imf').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const r = new FileReader();
  r.onload = async () => {
    try {
      const d = JSON.parse(r.result);
      if (!d.clients || !d.invoices) throw new Error('Invalid backup');
      showBanner('Importing backup to cloud…', 'ok');
      const report = await importBackupToSupabase(S.businessId, d, S);
      S = await api.loadAllData();
      selClients();
      selSvc();
      clients();
      await reset();
      showBanner(
        `Backup imported: ${report.clientsAdded} clients, ${report.servicesAdded} services, ${report.invoicesAdded} invoices added (${report.invoicesSkipped} existing invoices kept).`,
        'ok'
      );
    } catch (err) {
      showBanner(err.message || 'That file is not a valid backup');
    }
  };
  r.readAsText(f);
};

async function runLocalMigration(btn) {
  const backup = readLocalBackup();
  if (!backup) return;
  setBusy(btn, true, 'Importing…');
  try {
    const report = await importBackupToSupabase(S.businessId, backup.data, S);
    markMigrationDone(user.id);
    S = await api.loadAllData();
    selClients();
    selSvc();
    clients();
    await reset();
    $('#migrate-banner').classList.add('hide');
    showBanner(
      `Imported local data: ${report.clientsAdded} clients, ${report.servicesAdded} services, ${report.invoicesAdded} invoices, ${report.assetsUploaded} images. Local browser copy was kept intact.`,
      'ok'
    );
  } catch (err) {
    showBanner(err.message || 'Migration failed; your local data is untouched. You can retry.');
  } finally {
    setBusy(btn, false);
  }
}

$('#migrate-run').onclick = () => runLocalMigration($('#migrate-run'));
$('#im-local').onclick = () => runLocalMigration($('#im-local'));
$('#migrate-dismiss').onclick = () => {
  if (user) markMigrationDone(user.id);
  $('#migrate-banner').classList.add('hide');
};

function setAdminNavVisibility(isAdmin) {
  ['#nav-svc', '#nav-cli', '#nav-me', '#nav-team'].forEach((sel) => {
    $(sel).classList.toggle('hide', !isAdmin);
  });
}

function checkLocalMigrationBanner() {
  if (!user || S.role !== 'admin' || isMigrationDismissedOrDone(user.id)) {
    $('#migrate-banner').classList.add('hide');
    return;
  }
  const backup = readLocalBackup();
  if (!backup || (!backup.clientCount && !backup.serviceCount && !backup.invoiceCount && !backup.hasAssets)) {
    $('#migrate-banner').classList.add('hide');
    return;
  }
  $('#migrate-summary').textContent =
    `Found ${backup.clientCount} clients, ${backup.serviceCount} services, and ${backup.invoiceCount} invoices saved in this browser. Import them into your cloud account? Your local browser backup will not be deleted.`;
  $('#migrate-banner').classList.remove('hide');
}

// Admin-only Team management
let teamMembers = [];

function renderTeam() {
  if (S.role !== 'admin') return;
  const el = $('#team-list');
  el.innerHTML =
    teamMembers
      .map((m) => {
        const isSelf = m.user_id === user?.id;
        return `<div class="li"><div><b>${ESC(m.email || '—')}</b><div class="mu">${ESC(m.role)}${isSelf ? ' (you)' : ''}</div></div>${isSelf ? '' : `<button class="btn d" data-revoke="${ESC(m.id)}">Remove access</button>`}</div>`;
      })
      .join('') || '<p class="mu">No team members yet.</p>';

  el.querySelectorAll('[data-revoke]').forEach((btn) => {
    btn.onclick = async () => {
      const member = teamMembers.find((x) => x.id === btn.dataset.revoke);
      if (!member) return;
      if (
        !confirm(
          `Remove ${member.email || 'this employee'} from this business? They will lose access to JKR Billing data immediately.`
        )
      ) {
        return;
      }
      setBusy(btn, true, 'Removing…');
      try {
        const res = await api.manageTeam('revoke', { memberId: member.id });
        teamMembers = teamMembers.filter((x) => x.id !== member.id);
        renderTeam();
        showBanner(res.message || 'Access removed', 'ok');
      } catch (err) {
        showBanner(err.message || 'Could not remove access');
        setBusy(btn, false);
      }
    };
  });
}

async function team() {
  if (S.role !== 'admin') return;
  $('#team-list').innerHTML = '<p class="mu">Loading team members…</p>';
  try {
    const res = await api.manageTeam('list');
    teamMembers = res.members || [];
    renderTeam();
  } catch (err) {
    $('#team-list').innerHTML = `<p class="mu" style="color:#b42318">${ESC(err.message || 'Could not load team members')}</p>`;
  }
}

$('#team-invite-form').onsubmit = async (e) => {
  e.preventDefault();
  if (S.role !== 'admin') return;
  const email = $('#team-email').value.trim();
  const role = $('#team-role').value;
  const btn = $('#team-invite-btn');
  setBusy(btn, true, 'Sending…');
  try {
    const res = await api.manageTeam('invite', {
      email,
      role,
      redirectTo: window.location.origin,
    });
    $('#team-email').value = '';
    $('#team-role').value = 'employee';
    if (res.member) teamMembers.push(res.member);
    renderTeam();
    showBanner(res.message || `Invitation sent to ${email}`, 'ok');
  } catch (err) {
    showBanner(err.message || 'Could not invite employee');
  } finally {
    setBusy(btn, false);
  }
};

// Auth UI (sign-in only; accounts are provisioned by admin)
$('#auth-form').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('#auth-in-email').value.trim();
  const password = $('#auth-in-pass').value;
  $('#auth-err').classList.add('hide');
  setBusy($('#auth-submit'), true, 'Signing in…');
  try {
    await api.signInWithPassword(email, password);
  } catch (err) {
    $('#auth-err').textContent = err.message || 'Authentication failed';
    $('#auth-err').classList.remove('hide');
  } finally {
    setBusy($('#auth-submit'), false);
  }
};

let needsPasswordSetup =
  window.location.hash.includes('type=invite') ||
  window.location.hash.includes('type=recovery');

$('#set-pass-form').onsubmit = async (e) => {
  e.preventDefault();
  const p1 = $('#set-pass-1').value;
  const p2 = $('#set-pass-2').value;
  $('#set-pass-err').classList.add('hide');
  if (p1 !== p2) {
    $('#set-pass-err').textContent = 'Passwords do not match';
    $('#set-pass-err').classList.remove('hide');
    return;
  }
  const btn = $('#set-pass-submit');
  setBusy(btn, true, 'Saving…');
  try {
    await api.updatePassword(p1);
    needsPasswordSetup = false;
    if (window.location.hash) {
      history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    const session = await api.getSession();
    await handleSession(session, 'SIGNED_IN');
  } catch (err) {
    $('#set-pass-err').textContent = err.message || 'Could not save password';
    $('#set-pass-err').classList.remove('hide');
  } finally {
    setBusy(btn, false);
  }
};

$('#signout-btn').onclick = async () => {
  try {
    await api.signOut();
  } catch (err) {
    showBanner(err.message || 'Could not sign out');
  }
};

async function handleSession(session, event) {
  if (!session?.user) {
    user = null;
    setAdminNavVisibility(false);
    showView('auth');
    return;
  }
  if (event === 'PASSWORD_RECOVERY' || needsPasswordSetup) {
    user = session.user;
    showView('set-password');
    return;
  }
  if (user?.id === session.user.id && !$('#app-shell').classList.contains('hide')) {
    return;
  }
  user = session.user;
  showView('loading');
  $('#loading-msg').textContent = 'Loading your business data…';
  try {
    S = await api.loadAllData();
    $('#auth-email').textContent = `${user.email || ''} (${S.role})`;
    setAdminNavVisibility(S.role === 'admin');
    selClients();
    selSvc();
    await reset();
    checkLocalMigrationBanner();
    showView('app');
    showBanner('');
  } catch (err) {
    setAdminNavVisibility(false);
    await api.signOut().catch(() => {});
    user = null;
    showView('auth');
    showBanner(err.message || 'Could not load your workspace');
  }
}

async function boot() {
  if (!isSupabaseConfigured) {
    showView('loading');
    $('#loading-msg').textContent =
      'Supabase is not configured. Copy .env.example to .env.local and set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';
    return;
  }
  try {
    const session = await api.getSession();
    await handleSession(session);
    api.onAuthStateChange((nextSession, event) => {
      handleSession(nextSession, event);
    });
  } catch (err) {
    showView('auth');
    showBanner(err.message || 'Could not initialize authentication');
  }
}

boot();

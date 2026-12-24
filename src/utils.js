export const ESC = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  }[c]));

export const inr = (n) =>
  '₹' +
  Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  });

export function words(n) {
  n = Math.round(n);
  if (!n) return 'Zero';
  const a = [
    '',
    'One',
    'Two',
    'Three',
    'Four',
    'Five',
    'Six',
    'Seven',
    'Eight',
    'Nine',
    'Ten',
    'Eleven',
    'Twelve',
    'Thirteen',
    'Fourteen',
    'Fifteen',
    'Sixteen',
    'Seventeen',
    'Eighteen',
    'Nineteen',
  ];
  const b = [
    '',
    '',
    'Twenty',
    'Thirty',
    'Forty',
    'Fifty',
    'Sixty',
    'Seventy',
    'Eighty',
    'Ninety',
  ];
  const t = (x) => (x < 20 ? a[x] : b[Math.floor(x / 10)] + (x % 10 ? ' ' + a[x % 10] : ''));
  const h = (x) =>
    (x >= 100 ? a[Math.floor(x / 100)] + ' Hundred' + (x % 100 ? ' ' : '') : '') +
    (x % 100 ? t(x % 100) : '');
  const r = [];
  const u = [
    [1e7, 'Crore'],
    [1e5, 'Lakh'],
    [1e3, 'Thousand'],
  ];
  for (const [v, l] of u) {
    if (n >= v) {
      r.push(h(Math.floor(n / v)) + ' ' + l);
      n %= v;
    }
  }
  if (n) r.push(h(n));
  return r.join(' ');
}

export const today = () => new Date().toISOString().slice(0, 10);

export const fd = (d) => {
  const x = new Date(d + 'T00:00:00');
  return x.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

export const mon = (d) =>
  new Date(d + 'T00:00:00').toLocaleDateString('en-GB', {
    month: 'long',
    year: 'numeric',
  });

export function fy(d) {
  const x = new Date((d || today()) + 'T00:00:00');
  const y = x.getFullYear();
  const a = x.getMonth() >= 3 ? y : y - 1;
  return a + '-' + String(a + 1).slice(2);
}

export function nextNoLocal(invoices, d, prefix = 'JKR') {
  const pre = (prefix || 'JKR') + '/' + fy(d) + '/';
  let m = 0;
  for (const b of invoices || []) {
    if (b.no && b.no.startsWith(pre)) {
      const n = parseInt(b.no.slice(pre.length), 10);
      if (n > m) m = n;
    }
  }
  return pre + String(m + 1).padStart(3, '0');
}

export function total(b) {
  return Math.max(0, (b.items || []).reduce((s, i) => s + (+i.a || 0), 0) - (+b.disc || 0));
}

export function resizeImageToBlob(file, maxDim) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file selected'));
    const r = new FileReader();
    r.onerror = () => reject(new Error('Failed to read image file'));
    r.onload = () => {
      const i = new Image();
      i.onerror = () => reject(new Error('Invalid image file'));
      i.onload = () => {
        const k = Math.min(1, maxDim / Math.max(i.width, i.height));
        const c = document.createElement('canvas');
        c.width = Math.round(i.width * k);
        c.height = Math.round(i.height * k);
        const g = c.getContext('2d');
        g.fillStyle = '#fff';
        g.fillRect(0, 0, c.width, c.height);
        g.drawImage(i, 0, 0, c.width, c.height);
        c.toBlob(
          (blob) => {
            if (!blob) return reject(new Error('Could not encode image'));
            resolve(blob);
          },
          'image/jpeg',
          0.92
        );
      };
      i.src = r.result;
    };
    r.readAsDataURL(file);
  });
}

export function dataUrlToBlob(dataUrl) {
  const [header, base64] = String(dataUrl).split(',');
  const match = header.match(/data:([^;]+);/);
  const mime = match ? match[1] : 'image/jpeg';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

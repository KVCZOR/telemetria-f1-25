// Prosty filtr adresów IP: pojedyncze IPv4, zakresy CIDR (IPv4) oraz dokładne adresy IPv6.

export const PRIVATE_DEFAULT = [
  '127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '::1',
];

export function normalizeIp(ip) {
  if (!ip) return '';
  ip = String(ip).trim().toLowerCase();
  if (ip.startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7);
  const pct = ip.indexOf('%');
  if (pct > 0) ip = ip.slice(0, pct);
  return ip;
}

function v4ToInt(ip) {
  const p = ip.split('.');
  if (p.length !== 4) return null;
  let n = 0;
  for (const part of p) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const x = Number(part);
    if (x > 255) return null;
    n = (n * 256) + x;
  }
  return n;
}

export function parseList(str) {
  return String(str || '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function makeMatcher(entries) {
  const rules = [];
  for (const raw of entries) {
    const e = normalizeIp(raw);
    if (e.includes('/')) {
      const [base, bitsStr] = e.split('/');
      const bits = Number(bitsStr);
      const n = v4ToInt(base);
      if (n == null || !(bits >= 0 && bits <= 32)) throw new Error(`Nieprawidłowy zakres CIDR: ${raw}`);
      const size = 2 ** (32 - bits);
      const start = Math.floor(n / size) * size;
      rules.push({ kind: 'v4', start, end: start + size - 1 });
    } else if (v4ToInt(e) != null) {
      const n = v4ToInt(e);
      rules.push({ kind: 'v4', start: n, end: n });
    } else if (e.includes(':')) {
      rules.push({ kind: 'v6', addr: e });
    } else {
      throw new Error(`Nieprawidłowy adres IP: ${raw}`);
    }
  }
  return (ip) => {
    const a = normalizeIp(ip);
    const n = v4ToInt(a);
    for (const r of rules) {
      if (r.kind === 'v4' && n != null && n >= r.start && n <= r.end) return true;
      if (r.kind === 'v6' && a === r.addr) return true;
    }
    return false;
  };
}

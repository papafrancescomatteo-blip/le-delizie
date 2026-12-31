class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const render = (v) => {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(render).join('');
  return String(v).replace(/[&<>"']/g, (c) => ESC[c]);
};
/** Template HTML: ogni valore inserito viene sempre reso innocuo (escape). */
export const html = (parts, ...vals) =>
  new Raw(parts.reduce((out, p, i) => out + p + (i < vals.length ? render(vals[i]) : ''), ''));

export const money = (cents) => (cents === null || cents === undefined ? 'Prezzo da definire' : `${(cents / 100).toFixed(2).replace('.', ',')}\u00a0€`);
export const moneyInput = (cents) => (cents === null || cents === undefined ? '' : (cents / 100).toFixed(2).replace('.', ','));

/** "12,50" → 1250; vuoto → null; non valido → undefined */
export function parseMoney(s) {
  const t = String(s ?? '').trim().replace('€', '').trim().replace(',', '.');
  if (!t) return null;
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return undefined;
  return Math.round(Number(t) * 100);
}

export const slugify = (s) =>
  String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'voce';

export const text = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
export const toInt = (v) => (/^\d{1,9}$/.test(String(v ?? '')) ? Number(v) : null);
export const list = (v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
export const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s);
export const effective = (p) => p.sale_cents ?? p.price_cents;
export const canBuy = (p) => effective(p) !== null && p.stock !== 0 && p.published;

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

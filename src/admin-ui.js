import { html } from './util.js';
import { STATUS } from './orders.js';

const ICON = {
  oggi: 'M4 10.500 12 4l8 6.500V20h-5.500v-5.500h-5V20H4z',
  ordini: 'M5.500 8h13l1 12h-15zM9 10V7a3 3 0 0 1 6 0v3',
  clienti: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20c.8-3.600 3.800-5 7.500-5s6.700 1.400 7.500 5',
  messaggi: 'M4 6h16v12H4zM4.500 6.500 12 13l7.500-6.500',
  carrelli: 'M3 5h2.500l2.300 10h9.700L20 8H6.300M9 19.500h.01M16.500 19.500h.01',
  prodotti: 'M8 4h8v3l1.500 2.500V20h-11V9.500L8 7zM6.500 13h11',
  categorie: 'M4 5h7v6H4zM13 5h7v6h-7zM4 13h7v6H4zM13 13h7v6h-7z',
  spedizioni: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3zM17.500 19a1.500 1.500 0 1 0 0-3 1.500 1.500 0 0 0 0 3z',
  pagamenti: 'M3 6h18v12H3zM3 10h18M6.500 14.500h4',
  sito: 'M13 5h6v6M19 5l-8 8M10 6H5v13h13v-5',
  password: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3',
  esci: 'M10 5H5v14h5M10 12h10M16.500 8.500 20 12l-3.500 3.500',
};
export const icon = (n) => html`<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;

export const badge = (label, tone = '') => html`<span class="badge ${tone}">${label}</span>`;
export const statusBadge = (o) => badge(STATUS[o.status], `st-${o.status}`);
export const paidBadge = (o) => (o.status === 'annullato' ? '' : o.paid_at ? badge('Pagato', 'good') : badge('Da pagare', 'bad'));

/** Interruttore acceso/spento con spiegazione */
export const toggle = (name, label, on, hint) => html`<label class="switch"><input type="checkbox" name="${name}" value="1" ${on ? html`checked` : ''}><span>${label}${hint ? html`<small>${hint}</small>` : ''}</span></label>`;

export const panel = (title, body, hint) => html`<section class="card"><header><h2>${title}</h2>${hint ? html`<p class="muted">${hint}</p>` : ''}</header>${body}</section>`;

/** Filtri rapidi: [indirizzo, nome, quantità, attivo] */
export const chips = (label, items) => html`<nav class="chips" aria-label="${label}">${items.map(([href, l, n, on]) => html`<a href="${href}" ${on ? html`aria-current="true"` : ''}>${l} <b>${n}</b></a>`)}</nav>`;

export const empty = (title, body) => html`<div class="empty"><h2>${title}</h2><p>${body}</p></div>`;

/** Barra di salvataggio sempre visibile in fondo al modulo */
export const saveBar = (label, extra = '') => html`<div class="savebar"><button>${label}</button>${extra}<span data-dirty hidden>Modifiche non salvate</span></div>`;

export const PRODUCT_TABS = [['/admin/prodotti', 'Elenco'], ['/admin/prezzi', 'Prezzi e IVA'], ['/admin/catalogazione', 'Catalogazione']];

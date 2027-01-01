import { html, money, effective } from './util.js';
import { icon as adminIcon } from './admin-ui.js';

export const categoryUrl = (c, parent) => `/shop/categoria-prodotto/${parent ? `${parent.slug}/` : ''}${c.slug}/`;
export const productUrl = (p) => `/shop/shop/${p.slug}/`;

export const photo = (p, { eager = false } = {}) => (p.image
  ? html`<img src="${p.image}" alt="${p.name}" ${eager ? '' : html`loading="lazy"`}>`
  : html`<span class="nofoto">Foto in arrivo</span>`);

export const priceTag = (p) => (p.sale_cents !== null && p.price_cents !== null
  ? html`<span class="price"><del>${money(p.price_cents)}</del> <ins>${money(p.sale_cents)}</ins></span>`
  : html`<span class="price">${money(effective(p))}</span>`);

const ICON = {
  search: 'M10.5 4a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM15.500 15.500 20 20',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4.500 20c.8-3.600 3.800-5 7.500-5s6.700 1.400 7.500 5',
  bag: 'M5.500 8h13l1 12h-15zM9 10V7a3 3 0 0 1 6 0v3',
};
const icon = (n) => html`<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICON[n]}"/></svg>`;

/** Pagina del negozio. ctx: tree, cart, customerId, path */
export function shopPage(ctx, { title, body, notice, full = false }) {
  const special = ['idee-regalo', 'offerte'];
  const link = (href, label) => html`<a href="${href}" ${ctx.path === href ? html`aria-current="page"` : ''}>${label}</a>`;
  const { count, total } = ctx.cart;
  return html`<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} | Delizie, Roma</title>
<meta name="description" content="Delizie: specialità alimentari italiane nel cuore di Roma, in Via dei Banchi Vecchi 33/34.">
<meta name="theme-color" content="#fffdf9">
<link rel="icon" href="/static/img/icona.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/style.css">
<script src="/static/site.js" defer></script>
</head>
<body>
<a class="skip" href="#contenuto">Vai al contenuto</a>
<header class="top"><div class="wrap top-in">
  <a class="logo" href="/shop/"><img src="/static/img/logo.svg" alt="Delizie, pagina iniziale" width="150" height="44"></a>
  <button class="burger" type="button" aria-expanded="false" aria-controls="menu">Menu</button>
  <nav id="menu" aria-label="Principale"><ul class="menu">
    <li class="has-sub">${link('/shop/prodotti/', 'Prodotti')}
      <div class="mega"><ul class="wrap">${ctx.tree.filter((c) => !special.includes(c.slug)).map((c) => html`
        <li><a href="${categoryUrl(c)}">${c.name}</a>${c.children.length ? html`<ul>${c.children.map((k) => html`<li><a href="${categoryUrl(k, c)}">${k.name}</a></li>`)}</ul>` : ''}</li>`)}</ul></div></li>
    ${ctx.tree.filter((c) => special.includes(c.slug)).map((c) => html`<li>${link(categoryUrl(c), c.name)}</li>`)}
    <li>${link('/shop/chi-siamo/', 'Chi siamo')}</li>
    <li>${link('/shop/contatti-2/', 'Contatti')}</li></ul></nav>
  <form class="find" action="/shop/prodotti/" role="search"><input type="search" name="s" placeholder="Cerca un prodotto" aria-label="Cerca un prodotto"><button aria-label="Cerca">${icon('search')}</button></form>
  <a class="tool" href="/shop/my-account/">${icon('user')}<span>${ctx.customerId ? 'Mio account' : 'Accedi'}</span></a>
  <a class="tool bag" href="/shop/cart/" aria-label="Carrello: ${count} ${count === 1 ? 'articolo' : 'articoli'}, ${money(total)}">${icon('bag')}<span>${count ? money(total) : 'Carrello'}</span>${count ? html`<b>${count}</b>` : ''}</a>
</div></header>
<main id="contenuto" class="${full ? '' : 'wrap page'}">
  ${notice ? html`<p class="notice" role="status">${notice}</p>` : ''}
  ${body}
</main>
<footer><div class="wrap foot">
  <div><img src="/static/img/logo-chiaro.svg" alt="Delizie" width="170" height="50"><p>Specialità alimentari italiane</p></div>
  <address>Via dei Banchi Vecchi 33/34, Roma<br><a href="tel:+390664003490">06.64003490</a><br><a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a></address>
  <ul><li><a href="/shop/prodotti/">Prodotti</a></li><li><a href="/shop/checkout/">Cassa</a></li><li><a href="https://www.facebook.com/deliziesnc" rel="noopener">Facebook</a></li><li><a href="/shop/condizioni/">Condizioni di vendita</a></li><li><a href="/shop/privacy/">Privacy e cookie</a></li></ul>
  <p class="legal">Delizie snc di Federico Gasbarra e Mauro Massimi, C.F./P.IVA 12486571008</p>
</div></footer>
</body></html>`;
}

const ADMIN_NAV = [
  ['', [['/admin', 'Oggi', 'oggi']]],
  ['Vendite', [['/admin/ordini', 'Ordini', 'ordini', 'orders'], ['/admin/messaggi', 'Messaggi', 'messaggi', 'messages'], ['/admin/clienti', 'Clienti', 'clienti'], ['/admin/cassa', 'Carrelli lasciati', 'carrelli']]],
  ['Catalogo', [['/admin/prodotti', 'Prodotti', 'prodotti'], ['/admin/categorie', 'Categorie', 'categorie']]],
  ['Negozio', [['/admin/spedizioni', 'Spedizioni', 'spedizioni'], ['/admin/pagamenti', 'Pagamenti', 'pagamenti']]],
];

export function adminPage({ title, lead, action, crumb, tabs, body, path, ok, error, counts = {}, bare = false }) {
  const inside = (h) => path === h || (h !== '/admin' && path.startsWith(`${h}/`));
  // Prezzi e Catalogazione sono schede di Prodotti
  const active = (h) => inside(h) || (h === '/admin/prodotti' && (inside('/admin/prezzi') || inside('/admin/catalogazione')));
  const item = ([h, l, i, count]) => html`<a href="${h}" ${active(h) ? html`aria-current="page"` : ''}>${adminIcon(i)}<span>${l}</span>${counts[count] ? html`<b>${counts[count]}</b>` : ''}</a>`;
  return html`<!doctype html>
<html lang="it">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} - Amministrazione Delizie</title>
<link rel="icon" href="/static/img/icona.svg" type="image/svg+xml">
<link rel="stylesheet" href="/static/admin.css">
<script src="/static/site.js" defer></script>
</head>
<body class="${bare ? 'bare' : ''}">
${bare ? '' : html`<header class="bar"><a class="logo" href="/admin"><img src="/static/img/logo.svg" alt="Delizie, amministrazione" width="130" height="38"></a>
  <button class="burger" type="button" aria-expanded="false" aria-controls="menu">Menu</button>
  <div class="menu" id="menu"><nav aria-label="Amministrazione">${ADMIN_NAV.map(([group, items]) => html`<div>${group ? html`<h2>${group}</h2>` : ''}${items.map(item)}</div>`)}</nav>
  <div class="out"><a href="/shop/" target="_blank" rel="noopener">${adminIcon('sito')}<span>Vedi il sito</span></a>${item(['/admin/account', 'Password', 'password'])}
  <form method="post" action="/admin/logout"><button class="plain">${adminIcon('esci')}<span>Esci</span></button></form></div></div></header>`}
<main>
  ${bare ? html`<img class="mark" src="/static/img/logo.svg" alt="Delizie" width="170" height="50">` : ''}
  ${crumb ? html`<p class="crumb"><a href="${crumb[0]}">${crumb[1]}</a></p>` : ''}
  <div class="head"><div><h1>${title}</h1>${lead ? html`<p class="lead">${lead}</p>` : ''}</div>${action ?? ''}</div>
  ${tabs ? html`<nav class="tabs" aria-label="Sezioni">${tabs.map(([h, l]) => html`<a href="${h}" ${inside(h) ? html`aria-current="page"` : ''}>${l}</a>`)}</nav>` : ''}
  ${ok ? html`<p class="ok" role="status">${ok}</p>` : ''}
  ${error ? html`<p class="err" role="alert">${error}</p>` : ''}
  ${body}
</main>
</body></html>`;
}

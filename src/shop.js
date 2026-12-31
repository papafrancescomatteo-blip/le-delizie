import { Router } from 'express';
import { html, money, text, toInt, isEmail, effective, canBuy, HttpError } from './util.js';
import { shopPage, categoryUrl, productUrl, photo, priceTag } from './layout.js';
import { hashPassword, checkPassword, startSession, sessionUserId, endSession, limiter, newToken, hashToken,
  readCookies, cookieOptions } from './auth.js';
import { FIELDS, readProfile, profileForm } from './profile.js';

const PER_PAGE = 12;
const CART = 'dlz_carrello';
const SHOP_PHOTOS = [3116, 3108, 3110, 3112, 3114, 3118, 3120, 3122, 3124, 3121, 3119, 3113];

export async function categoryTree(db) {
  const rows = await db.query('SELECT * FROM categories ORDER BY position, id');
  const top = rows.filter((c) => !c.parent_id).map((c) => ({ ...c, children: [] }));
  const byId = new Map(top.map((c) => [c.id, c]));
  for (const c of rows) if (c.parent_id) byId.get(c.parent_id)?.children.push(c);
  return top;
}
export async function getSettings(db) {
  return Object.fromEntries((await db.query('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
}

export function shopRouter(db) {
  const r = Router();
  const loginLimit = limiter(8, 15 * 60_000);
  const signupLimit = limiter(10, 60 * 60_000);
  const contactLimit = limiter(5, 60 * 60_000);

  // ---- carrello ----
  const findCart = async (req) => {
    if (req.customerId) return (await db.query('SELECT id FROM carts WHERE customer_id = $1', [req.customerId]))[0]?.id;
    const token = readCookies(req)[CART];
    return token ? (await db.query('SELECT id FROM carts WHERE token_hash = $1 AND customer_id IS NULL', [hashToken(token)]))[0]?.id : undefined;
  };
  const customerCart = async (customerId) => (await db.query(
    `INSERT INTO carts (customer_id) VALUES ($1)
     ON CONFLICT (customer_id) DO UPDATE SET updated_at = now() RETURNING id`, [customerId]))[0].id;
  const ensureCart = async (req, res) => {
    const found = await findCart(req);
    if (found) return found;
    if (req.customerId) return customerCart(req.customerId);
    await db.query("DELETE FROM carts WHERE customer_id IS NULL AND updated_at < now() - interval '60 days'");
    const token = newToken();
    const [c] = await db.query('INSERT INTO carts (token_hash) VALUES ($1) RETURNING id', [hashToken(token)]);
    res.cookie(CART, token, cookieOptions(60));
    return c.id;
  };
  const loadCart = async (req) => {
    const id = await findCart(req);
    const items = id ? await db.query(
      `SELECT p.*, i.quantity FROM cart_items i JOIN products p ON p.id = i.product_id
       WHERE i.cart_id = $1 ORDER BY p.name`, [id]) : [];
    for (const i of items) i.ok = canBuy(i) && (i.stock === null || i.stock >= i.quantity);
    const priced = items.filter((i) => canBuy(i));
    return { id, items, count: items.reduce((s, i) => s + i.quantity, 0),
      total: priced.reduce((s, i) => s + effective(i) * i.quantity, 0) };
  };
  /** All'accesso il carrello da ospite confluisce in quello del cliente. */
  const adoptCart = async (req, res, customerId) => {
    const token = readCookies(req)[CART];
    if (!token) return;
    const [guest] = await db.query('SELECT id FROM carts WHERE token_hash = $1 AND customer_id IS NULL', [hashToken(token)]);
    if (guest) {
      const target = await customerCart(customerId);
      await db.tx(async (q) => {
        await q(`INSERT INTO cart_items (cart_id, product_id, quantity)
          SELECT $1, i.product_id, LEAST(i.quantity, COALESCE(p.stock, 99))
          FROM cart_items i JOIN products p ON p.id = i.product_id
          WHERE i.cart_id = $2 AND COALESCE(p.stock, 99) > 0
          ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = GREATEST(cart_items.quantity, EXCLUDED.quantity)`,
        [target, guest.id]);
        await q('DELETE FROM carts WHERE id = $1', [guest.id]);
      });
    }
    res.clearCookie(CART, { path: '/' });
  };

  r.use(async (req, res, next) => {
    req.customerId = await sessionUserId(db, req, 'customer');
    next();
  });

  const FEATURED = 'SELECT * FROM products WHERE published AND featured ORDER BY updated_at DESC, name LIMIT 6';
  // foto senza sfondo bianco: nei riquadri delle categorie riempiono la larghezza
  const SCENE = ['cannellini-al-ciuff', 'capsule-maresca', 'composta-albicocche', 'miele-acacia', 'mostarda-di-frutta', 'zafferano', 'modica-cannella', 'farro-lessato'].map((n) => `/static/img/prodotti/${n}.jpg`);
  const send = async (req, res, page) => {
    const [tree, cart] = await Promise.all([categoryTree(db), loadCart(req)]);
    const path = decodeURI(req.originalUrl.split('?')[0]);
    res.send(String(shopPage({ tree, cart, customerId: req.customerId, path }, page)));
  };

  const stand = (p, opts) => html`<div class="stand">${photo(p, opts)}${p.sale_cents !== null ? html`<b class="badge">Offerta</b>` : ''}</div>`;
  const card = (p) => html`<li>${stand(p)}<div class="label"><h3><a href="${productUrl(p)}">${p.name}</a></h3>
    <div class="buyline">${priceTag(p)}${canBuy(p) ? html`<form method="post" action="/shop/cart/add"><input type="hidden" name="product" value="${p.id}"><button aria-label="Aggiungi al carrello: ${p.name}">Aggiungi</button></form>` : html`<span class="out">${p.stock === 0 ? 'Esaurito' : 'Solo in negozio'}</span>`}</div></div></li>`;
  const gallery = (ids) => html`<ul class="gallery">${ids.map((n, i) => html`<li><a href="/static/img/negozio/${n}.jpg"><img src="/static/img/negozio/${n}.jpg" alt="Il negozio Delizie, foto ${i + 1}" loading="lazy"></a></li>`)}</ul>`;

  // ---- pagine ----
  r.get('/', async (req, res) => {
    const [featured, cats] = await Promise.all([db.query(FEATURED), db.query(`
      SELECT c.id, c.name, c.slug, (SELECT p.image FROM products p JOIN product_categories pc ON pc.product_id = p.id JOIN categories k ON k.id = pc.category_id
        WHERE (k.id = c.id OR k.parent_id = c.id) AND p.published AND p.image <> '' ORDER BY p.featured DESC, p.image = ANY($1::text[]), p.id LIMIT 1) AS image
      FROM categories c WHERE c.parent_id IS NULL ORDER BY c.position, c.id`, [SCENE])]);
    const gifts = cats.find((c) => c.slug === 'idee-regalo');
    await send(req, res, { title: 'Specialità alimentari italiane', full: true, body: html`
    <section class="hero"><div class="hero-photos"><img src="/static/img/negozio/3118.jpg" width="1024" height="678" alt="La bottega Delizie: arco in mattoni, scaffali di vini e banco di specialità"><img src="/static/img/negozio/3114.jpg" width="678" height="1024" alt="La parete dei vini"></div>
      <div class="sign"><div class="wrap"><h1>Specialità italiane nel centro di Roma</h1><p>Vini, pasta, conserve, dolci e idee regalo da tutta Italia. Ci trovi in Via dei Banchi Vecchi 33/34.</p><a class="btn" href="/shop/prodotti/">Vedi i prodotti</a></div></div></section>
    <section class="wrap sec"><div class="sec-head"><h2>Categorie</h2><a href="/shop/prodotti/">Tutti i prodotti</a></div>
      <ul class="tiles">${cats.filter((c) => c !== gifts && c.image).map((c) => html`<li><a href="${categoryUrl(c)}"><span>${c.name}</span><img class="${SCENE.includes(c.image) ? 'scene' : ''}" src="${c.image}" alt="" loading="lazy"></a></li>`)}</ul></section>
    ${featured.length ? html`<section class="wrap sec"><div class="sec-head"><h2>Prodotti in evidenza</h2></div><ul class="products">${featured.map(card)}</ul></section>` : ''}
    ${gifts ? html`<section class="wrap sec"><div class="gifts"><img src="/static/img/negozio/3116.jpg" width="1024" height="678" alt="Confezioni regalo e cassette di vino sul banco" loading="lazy"><div><h2>Idee regalo</h2><p>Dolci, vini e specialità da regalare. Se cerchi una confezione particolare, chiamaci o passa in negozio.</p><a class="btn" href="${categoryUrl(gifts)}">Vedi le idee regalo</a></div></div></section>` : ''}
    <section class="wrap sec visit"><div><h2>Il negozio</h2><address>Via dei Banchi Vecchi 33/34, Roma<br>Rione Ponte, a due passi da San Pietro<br>Tel. <a href="tel:+390664003490">06.64003490</a><br><a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a></address>
      <a class="btn ghost" href="https://www.google.com/maps/search/?api=1&amp;query=Via+dei+Banchi+Vecchi+33+Roma" rel="noopener">Apri la mappa</a></div>
      <img src="/static/img/negozio/3110.jpg" alt="Il banco con pasta, dolci e confezioni" loading="lazy"><img src="/static/img/negozio/3119.jpg" alt="Gli scaffali sotto l’arco" loading="lazy"></section>` });
  });

  const listing = async (req, res, { title, categoryIds, intro }) => {
    const search = text(req.query.s, 80);
    const tree = await categoryTree(db);
    const page = Math.max(1, toInt(req.query.pagina) ?? 1);
    const where = ['p.published'];
    const params = [];
    if (categoryIds) {
      params.push(categoryIds);
      where.push(`EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id AND pc.category_id = ANY($${params.length}::int[]))`);
    }
    if (search) {
      params.push(`%${search.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(p.name ILIKE $${params.length} OR p.brand ILIKE $${params.length})`);
    }
    const cond = where.join(' AND ');
    const [{ n }] = await db.query(`SELECT count(*)::int AS n FROM products p WHERE ${cond}`, params);
    const pages = Math.max(1, Math.ceil(n / PER_PAGE));
    const items = await db.query(`SELECT p.* FROM products p WHERE ${cond} ORDER BY p.name, p.id LIMIT ${PER_PAGE} OFFSET ${(Math.min(page, pages) - 1) * PER_PAGE}`, params);
    const href = (i) => `?${new URLSearchParams({ ...(search ? { s: search } : {}), pagina: i })}`;
    await send(req, res, { title: search ? `Ricerca: ${search}` : title, body: html`
      <div class="catalog"><details class="side" open><summary>Categorie</summary><ul><li><a href="/shop/prodotti/" ${!categoryIds && !search ? html`aria-current="page"` : ''}>Tutti i prodotti</a></li>${tree.map((c) => {
        const inside = categoryIds && (c.id === categoryIds[0] || c.children.some((k) => k.id === categoryIds[0]));
        const cur = (x) => (categoryIds?.[0] === x.id ? html`aria-current="page"` : '');
        return html`<li><a href="${categoryUrl(c)}" ${cur(c)}>${c.name}</a>${inside && c.children.length ? html`<ul>${c.children.map((k) => html`<li><a href="${categoryUrl(k, c)}" ${cur(k)}>${k.name}</a></li>`)}</ul>` : ''}</li>`;
      })}</ul></details><div>
      <h1>${search ? `Risultati per “${search}”` : title}</h1>${intro ?? ''}<p class="count">${n} ${n === 1 ? 'prodotto' : 'prodotti'}</p>
      ${items.length ? html`<ul class="products">${items.map(card)}</ul>` : html`<p>Nessun prodotto trovato. <a href="/shop/prodotti/">Vedi tutti i prodotti</a></p>`}
      ${pages > 1 ? html`<nav class="pages" aria-label="Pagine">${Array.from({ length: pages }, (_, i) => i + 1).map((i) => (i === Math.min(page, pages)
        ? html`<span aria-current="page">${i}</span>` : html`<a href="${href(i)}">${i}</a>`))}</nav>` : ''}</div></div>` });
  };
  r.get('/prodotti', (req, res) => listing(req, res, { title: 'Prodotti' }));

  r.get(['/categoria-prodotto/:slug', '/categoria-prodotto/:parent/:slug'], async (req, res) => {
    const tree = await categoryTree(db);
    const all = tree.flatMap((c) => [[c, null], ...c.children.map((k) => [k, c])]);
    const hit = all.find(([c]) => c.slug === req.params.slug);
    if (!hit) throw new HttpError(404, 'Categoria non trovata');
    const [c, parent] = hit;
    if ((parent?.slug ?? undefined) !== req.params.parent) return res.redirect(301, categoryUrl(c, parent));
    await listing(req, res, { title: c.name, categoryIds: [c.id, ...(c.children ?? []).map((k) => k.id)],
      intro: c.description ? html`<p>${c.description}</p>` : '' });
  });

  r.get('/shop/:slug', async (req, res) => {
    const [p] = await db.query('SELECT * FROM products WHERE slug = $1 AND published', [req.params.slug]);
    if (!p) throw new HttpError(404, 'Prodotto non trovato');
    const cats = await db.query(`SELECT c.*, k.slug AS parent_slug FROM product_categories pc JOIN categories c ON c.id = pc.category_id
      LEFT JOIN categories k ON k.id = c.parent_id WHERE pc.product_id = $1 ORDER BY c.position`, [p.id]);
    // Correlati: stessa categoria o categorie "sorelle"
    const related = await db.query(`SELECT * FROM products WHERE published AND id <> $1 AND id IN (
        SELECT pc.product_id FROM product_categories pc JOIN categories c ON c.id = pc.category_id
        WHERE COALESCE(c.parent_id, c.id) IN (SELECT COALESCE(c2.parent_id, c2.id) FROM product_categories pc2
          JOIN categories c2 ON c2.id = pc2.category_id WHERE pc2.product_id = $1))
      ORDER BY random() LIMIT 4`, [p.id]);
    await send(req, res, { title: p.name, notice: req.query.aggiunto === '1' ? html`Aggiunto al carrello. <a href="/shop/cart/">Vai al carrello</a>` : '', body: html`
      <article class="product">${stand(p, { eager: true })}
        <div>${cats.length ? html`<p class="crumb"><a href="${categoryUrl(cats[0], cats[0].parent_slug && { slug: cats[0].parent_slug })}">${cats[0].name}</a></p>` : ''}<h1>${p.name}</h1><p class="bigprice">${priceTag(p)}</p>
        ${canBuy(p) ? html`<form method="post" action="/shop/cart/add" class="buy"><input type="hidden" name="product" value="${p.id}"><input type="hidden" name="from" value="product">
          <label>Quantità <input type="number" name="quantity" value="1" min="1" max="${p.stock ?? 99}" required></label><button>Aggiungi al carrello</button></form>`
        : html`<p class="out">${p.stock === 0 ? 'Esaurito' : 'Disponibile solo in negozio'}</p>`}
        <dl class="facts">${p.brand ? html`<dt>Marca</dt><dd>${p.brand}</dd>` : ''}${p.format ? html`<dt>Formato</dt><dd>${p.format}</dd>` : ''}<dt>Codice</dt><dd>${p.sku}</dd>
        ${cats.length ? html`<dt>Categorie</dt><dd>${cats.map((c, i) => html`${i ? ', ' : ''}<a href="${categoryUrl(c, c.parent_slug && { slug: c.parent_slug })}">${c.name}</a>`)}</dd>` : ''}</dl></div></article>
      ${p.description ? html`<section class="sec"><h2>Descrizione</h2><p class="pre">${p.description}</p></section>` : ''}
      ${related.length ? html`<section class="sec"><h2>Prodotti correlati</h2><ul class="products">${related.map(card)}</ul></section>` : ''}` });
  });

  // ---- carrello ----
  r.post('/cart/add', async (req, res) => {
    const id = toInt(req.body.product);
    const qty = Math.min(99, Math.max(1, toInt(req.body.quantity) ?? 1));
    const [p] = id ? await db.query('SELECT * FROM products WHERE id = $1 AND published', [id]) : [];
    if (!p || !canBuy(p)) throw new HttpError(400, 'Questo prodotto non è al momento acquistabile.');
    const cart = await ensureCart(req, res);
    const max = Math.min(99, p.stock ?? 99);
    await db.query(`INSERT INTO cart_items (cart_id, product_id, quantity) VALUES ($1, $2, LEAST($3::int, $4::int))
      ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = LEAST(cart_items.quantity + $3::int, $4::int)`, [cart, p.id, qty, max]);
    await db.query('UPDATE carts SET updated_at = now() WHERE id = $1', [cart]);
    res.redirect(303, req.body.from === 'product' ? `${productUrl(p)}?aggiunto=1` : '/shop/cart/');
  });
  r.post('/cart/update', async (req, res) => {
    const cart = await findCart(req);
    if (cart) {
      const remove = toInt(req.body.remove);
      for (const [key, value] of Object.entries(req.body)) {
        const id = key.startsWith('q_') ? toInt(key.slice(2)) : null;
        const qty = toInt(value);
        if (id === null || qty === null) continue;
        if (id === remove || qty === 0) await db.query('DELETE FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cart, id]);
        else await db.query(`UPDATE cart_items i SET quantity = GREATEST(1, LEAST($3::int, 99, COALESCE(p.stock, 99)))
          FROM products p WHERE p.id = i.product_id AND i.cart_id = $1 AND i.product_id = $2`, [cart, id, qty]);
      }
      await db.query('UPDATE carts SET updated_at = now() WHERE id = $1', [cart]);
    }
    res.redirect(303, '/shop/cart/');
  });
  r.get('/cart', async (req, res) => {
    const cart = await loadCart(req);
    await send(req, res, { title: 'Carrello', body: html`<h1>Carrello</h1>
      ${!cart.items.length ? html`<p>Il tuo carrello è vuoto.</p><p><a class="btn" href="/shop/prodotti/">Vedi i prodotti</a></p>` : html`
      <form method="post" action="/shop/cart/update">
        <button class="sr" tabindex="-1" aria-hidden="true">Aggiorna</button>
        <div class="scroll"><table class="cart"><thead><tr><th>Prodotto</th><th>Prezzo</th><th>Quantità</th><th>Totale</th><th><span class="sr">Rimuovi</span></th></tr></thead><tbody>
        ${cart.items.map((i) => html`<tr><td><a class="cartprod" href="${productUrl(i)}"><span class="thumb">${photo(i)}</span><span>${i.name}${i.ok ? '' : html`<br><b class="out">${canBuy(i) ? `Disponibili solo ${i.stock}` : 'Non più disponibile'}</b>`}</span></a></td>
          <td>${money(effective(i))}</td><td><input type="number" name="q_${i.id}" value="${i.quantity}" min="0" max="${i.stock ?? 99}" aria-label="Quantità di ${i.name}"></td>
          <td>${canBuy(i) ? money(effective(i) * i.quantity) : '–'}</td><td><button class="link" name="remove" value="${i.id}" aria-label="Rimuovi ${i.name}">Rimuovi</button></td></tr>`)}
        </tbody></table></div>
        <div class="cartend"><button class="ghost">Aggiorna carrello</button>
        <p>Totale articoli <strong>${money(cart.total)}</strong></p><a class="btn" href="/shop/checkout/">Vai alla cassa</a></div></form>`}` });
  });

  // ---- cassa (pagamento online non ancora attivo) ----
  r.get('/checkout', async (req, res) => {
    const cart = await loadCart(req);
    if (!cart.items.length) return res.redirect(303, '/shop/cart/');
    const s = await getSettings(db);
    const [c] = req.customerId ? await db.query('SELECT * FROM customers WHERE id = $1', [req.customerId]) : [];
    const ship = toInt(s.shipping_cents);
    const freeOver = toInt(s.free_over_cents);
    const cost = ship === null ? null : freeOver !== null && cart.total >= freeOver ? 0 : ship;
    const blocked = cart.items.some((i) => !i.ok);
    await send(req, res, { title: 'Cassa', body: html`<h1>Cassa</h1><div class="checkout">
      <section><h2>I tuoi dati</h2>${c ? html`<p>${c.first_name} ${c.last_name}${c.company ? html`<br>${c.company}` : ''}<br>${c.address} ${c.street_no}${c.address_extra ? html`, ${c.address_extra}` : ''}<br>${c.zip} ${c.city} (${c.province}), ${c.country}<br>Tel. ${c.phone}<br>${c.email}</p><p><a href="/shop/my-account/">Modifica i dati</a></p>`
        : html`<p>Accedi o registrati: i tuoi dati di consegna e fatturazione verranno compilati da soli.</p><p><a class="btn" href="/shop/my-account/">Accedi o registrati</a></p>`}
      ${s.checkout_note ? html`<h2>Informazioni</h2><p class="pre">${s.checkout_note}</p>` : ''}</section>
      <section class="summary"><h2>Il tuo ordine</h2><ul>${cart.items.map((i) => html`<li><span>${i.quantity} × ${i.name}</span><span>${canBuy(i) ? money(effective(i) * i.quantity) : 'Non disponibile'}</span></li>`)}
        <li><span>Spedizione</span><span>${cost === null ? 'Da definire' : cost === 0 ? 'Gratuita' : money(cost)}</span></li>
        <li class="tot"><span>Totale${cost === null ? ' articoli' : ''}</span><span>${money(cart.total + (cost ?? 0))}</span></li></ul>
        ${blocked ? html`<p class="out">Alcuni articoli non sono più disponibili nella quantità scelta. <a href="/shop/cart/">Correggi il carrello</a></p>` : ''}
        <button disabled>Paga online</button>
        <p>Il pagamento online sarà attivo prossimamente. Per ordinare adesso chiamaci allo <a href="tel:+390664003490">06.64003490</a> o scrivici dalla pagina <a href="/shop/contatti-2/">Contatti</a>.</p></section></div>` });
  });

  // ---- account ----
  const accountPage = (req, res, { login = {}, reg = {}, errors = [], loginError, status = 200 } = {}) => {
    res.status(status);
    return send(req, res, { title: 'Mio account', body: html`<h1>Mio account</h1><div class="account">
      <section class="box"><h2>Accedi</h2>${loginError ? html`<p class="error" role="alert">${loginError}</p>` : ''}
      <form method="post" action="/shop/my-account/login" class="login">
        <label>Indirizzo email * <input type="email" name="email" value="${login.email ?? ''}" autocomplete="email" required></label>
        <label>Password * <input type="password" name="password" autocomplete="current-password" required></label>
        <button>Accedi</button></form><p>Hai perso la password? <a href="/shop/contatti-2/">Scrivici</a> e ti aiutiamo noi.</p></section>
      <section class="box" id="registrazione"><h2>Registrazione</h2><p>I campi con * sono obbligatori.</p>
      ${errors.length ? html`<div class="error" role="alert"><p>Controlla questi dati:</p><ul>${errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : ''}
      <form method="post" action="/shop/my-account/register" data-profile>${profileForm(reg, true)}<button>Registrati</button></form></section></div>` });
  };
  r.get('/my-account', async (req, res) => {
    if (!req.customerId) return accountPage(req, res);
    return profilePage(req, res);
  });
  const profilePage = async (req, res, { data, errors = [] } = {}) => {
    const [c] = await db.query(`SELECT *, to_char(birth_date, 'YYYY-MM-DD') AS birth_date FROM customers WHERE id = $1`, [req.customerId]);
    if (errors.length) res.status(422);
    await send(req, res, { title: 'Mio account', notice: req.query.ok === '1' ? 'Dati aggiornati.' : req.query.ok === 'benvenuto' ? 'Registrazione completata, benvenuto!' : '', body: html`
      <h1>Mio account</h1><div class="hello"><p>Ciao ${c.first_name}, sei collegato come ${c.email}.</p><form method="post" action="/shop/my-account/logout"><button class="ghost">Esci</button></form></div>
      <section class="box"><h2>I tuoi dati</h2>${errors.length ? html`<div class="error" role="alert"><ul>${errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : ''}
      <form method="post" action="/shop/my-account/profile" data-profile>${profileForm(data ?? { ...c, marketing: c.marketing_at ? '1' : '' }, false)}<button>Salva i dati</button></form></section>` });
  };
  r.post('/my-account/login', async (req, res) => {
    const email = text(req.body.email).toLowerCase();
    const keys = [`ip:${req.ip}`, `em:${email}`];
    if (keys.some((k) => loginLimit.blocked(k))) return accountPage(req, res, { login: { email }, loginError: 'Troppi tentativi. Riprova tra 15 minuti.', status: 429 });
    const [c] = await db.query('SELECT id, password_hash FROM customers WHERE email = $1', [email]);
    if (!(await checkPassword(String(req.body.password ?? '').slice(0, 200), c?.password_hash))) {
      keys.forEach((k) => loginLimit.hit(k));
      return accountPage(req, res, { login: { email }, loginError: 'Email o password non corretti.', status: 401 });
    }
    loginLimit.reset(keys[1]);
    await startSession(db, res, 'customer', c.id);
    await adoptCart(req, res, c.id);
    res.redirect(303, '/shop/my-account/');
  });
  r.post('/my-account/register', async (req, res) => {
    if (text(req.body.website)) return res.redirect(303, '/shop/my-account/'); // campo trappola anti-spam
    if (signupLimit.blocked(req.ip)) return accountPage(req, res, { reg: req.body, errors: ['Troppe registrazioni da questa connessione. Riprova tra un’ora.'], status: 429 });
    const { data, errors } = readProfile(req.body);
    const email = text(req.body.email).toLowerCase();
    const password = String(req.body.password ?? '');
    if (!isEmail(email)) errors.unshift('Indirizzo email non valido');
    if (password.length < 10 || password.length > 200) errors.push('La password deve avere almeno 10 caratteri');
    if (password !== req.body.password2) errors.push('Le due password non coincidono');
    if (req.body.privacy !== '1') errors.push('È necessario accettare l’informativa sulla privacy');
    if (!errors.length) {
      signupLimit.hit(req.ip);
      const cols = ['email', 'password_hash', ...FIELDS];
      const vals = [email, await hashPassword(password), ...FIELDS.map((f) => data[f])];
      const [c] = await db.query(`INSERT INTO customers (${cols.join(', ')}, marketing_at) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')},
        ${req.body.marketing === '1' ? 'now()' : 'NULL'}) ON CONFLICT (email) DO NOTHING RETURNING id`, vals);
      if (c) {
        await startSession(db, res, 'customer', c.id);
        await adoptCart(req, res, c.id);
        return res.redirect(303, '/shop/my-account/?ok=benvenuto');
      }
      errors.push('Esiste già un account con questa email: accedi qui sopra');
    }
    return accountPage(req, res, { reg: { ...req.body, ...data, email }, errors, status: 422 });
  });
  r.post('/my-account/profile', async (req, res) => {
    if (!req.customerId) return res.redirect(303, '/shop/my-account/');
    const { data, errors } = readProfile(req.body);
    if (errors.length) return profilePage(req, res, { data: { ...req.body, ...data }, errors });
    await db.query(`UPDATE customers SET ${FIELDS.map((f, i) => `${f} = $${i + 2}`).join(', ')},
      marketing_at = ${req.body.marketing === '1' ? 'COALESCE(marketing_at, now())' : 'NULL'} WHERE id = $1`, [req.customerId, ...FIELDS.map((f) => data[f])]);
    res.redirect(303, '/shop/my-account/?ok=1');
  });
  r.post('/my-account/logout', async (req, res) => {
    await endSession(db, req, res, 'customer');
    res.redirect(303, '/shop/');
  });

  // ---- informazioni ----
  r.get('/chi-siamo', (req, res) => send(req, res, { title: 'Chi siamo', body: html`<div class="about"><div><h1>Chi siamo</h1>
    <p>Siamo nel mondo del commercio già da molto tempo, ma il sogno è sempre stato quello di avere un’attività che potesse esprimere al meglio l’amore per il nostro Bel Paese, per la buona tavola e la buona compagnia.</p>
    <p>Da qui nasce Delizie: un piccolo tour enogastronomico in giro per la nostra meravigliosa penisola, racchiuso nel cuore di Roma. Dal pistacchio di Bronte al lambrusco emiliano, dal cioccolato di Modica alla pasta artigianale sarda, dal cioccolato del Piemonte ai confetti di Sulmona.</p>
    <p><a class="btn" href="/shop/contatti-2/">Vieni a trovarci</a></p></div><img src="/static/img/negozio/3120.jpg" alt="Il banco della bottega sotto l’arco in mattoni"></div>
    ${gallery(SHOP_PHOTOS.filter((n) => n !== 3120).slice(0, 8))}` }));

  const contact = (req, res, { data = {}, error, status = 200 } = {}) => {
    res.status(status);
    return send(req, res, { title: 'Contatti', notice: req.query.inviato === '1' ? 'Messaggio inviato, grazie! Ti risponderemo al più presto.' : '', body: html`<div class="about contact"><div><h1>Contatti</h1>
      <address>Via dei Banchi Vecchi 33/34, Roma<br>Tel: <a href="tel:+390664003490">06.64003490</a><br>cell. <a href="tel:+393287655185">3287655185</a> - <a href="tel:+393473652095">3473652095</a><br>Email: <a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a></address></div><div>
      ${error ? html`<p class="error" role="alert">${error}</p>` : ''}
      <form method="post" action="/shop/contatti-2/" class="stack"><label>Nome * <input name="name" value="${data.name ?? ''}" maxlength="100" autocomplete="name" required></label>
        <label>Email * <input type="email" name="email" value="${data.email ?? ''}" autocomplete="email" required></label>
        <label>Messaggio * <textarea name="body" rows="7" maxlength="4000" required>${data.body ?? ''}</textarea></label>
        <label class="trap" aria-hidden="true">Non compilare <input name="website" tabindex="-1" autocomplete="off"></label>
        <p class="small">Usiamo questi dati solo per risponderti: <a href="/shop/privacy/">informativa privacy</a>.</p><button>Invia messaggio</button></form></div></div>` });
  };
  r.get('/contatti-2', (req, res) => contact(req, res));
  r.post('/contatti-2', async (req, res) => {
    if (text(req.body.website)) return res.redirect(303, '/shop/contatti-2/?inviato=1');
    const data = { name: text(req.body.name, 100), email: text(req.body.email), body: text(req.body.body, 4000) };
    if (!data.name || !data.body || !isEmail(data.email)) return contact(req, res, { data, error: 'Compila nome, email valida e messaggio.', status: 422 });
    if (contactLimit.blocked(req.ip)) return contact(req, res, { data, error: 'Hai già inviato diversi messaggi. Riprova tra un’ora.', status: 429 });
    contactLimit.hit(req.ip);
    await db.query('INSERT INTO messages (name, email, body) VALUES ($1, $2, $3)', [data.name, data.email, data.body]);
    res.redirect(303, '/shop/contatti-2/?inviato=1');
  });

  r.get('/privacy', (req, res) => send(req, res, { title: 'Privacy e cookie', body: html`<div class="prose"><h1>Privacy e cookie</h1>
    <p><strong>Titolare del trattamento:</strong> Delizie snc di Federico Gasbarra e Mauro Massimi, Via dei Banchi Vecchi 33/34, Roma, <a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a>.</p>
    <h2>Quali dati raccogliamo</h2><p>Con la registrazione: dati anagrafici, contatti, indirizzi e dati di fatturazione, per gestire l’account, la consegna e i documenti fiscali. La data di nascita serve a verificare la maggiore età, richiesta per gli alcolici. Dal modulo contatti: nome, email e messaggio, per risponderti.</p>
    <p>Le comunicazioni promozionali richiedono un consenso separato e facoltativo, che puoi togliere in ogni momento dal tuo account.</p>
    <h2>I tuoi diritti</h2><p>Puoi chiedere accesso, correzione, cancellazione, limitazione e copia dei tuoi dati, oppure opporti al trattamento, scrivendo al titolare. Puoi inoltre rivolgerti al Garante per la protezione dei dati personali.</p>
    <h2>Cookie</h2><p>Il sito usa solo cookie tecnici necessari: uno per il carrello e uno per l’accesso. Nessun cookie di profilazione.</p></div>` }));

  /** Pagina d'errore nello stile del negozio */
  r.renderError = async (req, res, status, message) => {
    res.status(status);
    await send(req, res, { title: status === 404 ? 'Pagina non trovata' : 'Attenzione', body: html`<h1>${status === 404 ? 'Pagina non trovata' : 'Attenzione'}</h1><p>${message}</p><p><a class="btn" href="/shop/prodotti/">Torna al negozio</a></p>` });
  };
  return r;
}

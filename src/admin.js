import { Router } from 'express';
import multer from 'multer';
import { html, money, moneyInput, parseMoney, slugify, text, toInt, list, effective, HttpError } from './util.js';
import { adminPage, categoryUrl, productUrl } from './layout.js';
import { hashPassword, checkPassword, startSession, sessionUserId, endSession, limiter } from './auth.js';
import { categoryTree, getSettings } from './shop.js';

const VAT = [4, 5, 10, 22, 0];
const PER_PAGE = 50;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 4 * 1024 * 1024, files: 1 } });

/** Riconosce l'immagine dal contenuto, non dal nome del file */
export function imageType(b) {
  if (b.length > 12) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  }
  return null;
}
const OK = { salvato: 'Modifiche salvate.', creato: 'Creato.', eliminato: 'Eliminato.', password: 'Password aggiornata.' };
const isDuplicate = (e) => e?.code === '23505';

export function adminRouter(db) {
  const r = Router();
  const loginLimit = limiter(6, 15 * 60_000);
  const send = (req, res, page) => res.send(String(adminPage({ path: req.originalUrl.split('?')[0].replace(/\/$/, ''), ok: OK[req.query.ok], ...page })));

  // ---- accesso ----
  const loginPage = (req, res, { email = '', error, status = 200 } = {}) => {
    res.status(status);
    send(req, res, { title: 'Accesso amministrativo', bare: true, error, body: html`<form method="post" action="/admin/login" class="card login">
      <label>Email <input type="email" name="email" value="${email}" autocomplete="username" required autofocus></label>
      <label>Password <input type="password" name="password" autocomplete="current-password" required></label>
      <button>Entra</button></form><p><a href="/shop/">Torna al sito</a></p>` });
  };
  r.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  r.get('/login', (req, res) => loginPage(req, res));
  r.post('/login', async (req, res) => {
    const email = text(req.body.email).toLowerCase();
    const keys = [`ip:${req.ip}`, `em:${email}`];
    if (keys.some((k) => loginLimit.blocked(k))) return loginPage(req, res, { email, error: 'Troppi tentativi. Riprova tra 15 minuti.', status: 429 });
    const [a] = await db.query('SELECT id, password_hash FROM admins WHERE email = $1', [email]);
    if (!(await checkPassword(String(req.body.password ?? '').slice(0, 200), a?.password_hash))) {
      keys.forEach((k) => loginLimit.hit(k));
      return loginPage(req, res, { email, error: 'Email o password non corretti.', status: 401 });
    }
    keys.forEach((k) => loginLimit.reset(k));
    await startSession(db, res, 'admin', a.id);
    res.redirect(303, '/admin');
  });

  // Da qui in poi serve l'accesso
  r.use(async (req, res, next) => {
    req.adminId = await sessionUserId(db, req, 'admin');
    if (!req.adminId) return res.redirect(303, '/admin/login');
    next();
  });
  r.post('/logout', async (req, res) => { await endSession(db, req, res, 'admin'); res.redirect(303, '/admin/login'); });

  const one = async (sql, params) => (await db.query(sql, params))[0];
  const need = async (sql, id) => {
    const row = toInt(id) === null ? null : await one(sql, [toInt(id)]);
    if (!row) throw new HttpError(404, 'Elemento non trovato');
    return row;
  };
  const options = (tree, selected, first) => html`${first ? html`<option value="">${first}</option>` : ''}${tree.map((c) => html`
    <option value="${c.id}" ${selected === c.id ? html`selected` : ''}>${c.name}</option>${c.children.map((k) => html`<option value="${k.id}" ${selected === k.id ? html`selected` : ''}>— ${k.name}</option>`)}`)}`;

  r.get('/', async (req, res) => {
    const s = await one(`SELECT
      (SELECT count(*)::int FROM products) AS products, (SELECT count(*)::int FROM products WHERE NOT published) AS hidden,
      (SELECT count(*)::int FROM products WHERE stock = 0) AS soldout, (SELECT count(*)::int FROM products WHERE price_cents IS NULL) AS noprice,
      (SELECT count(*)::int FROM products p WHERE NOT EXISTS (SELECT 1 FROM product_categories pc WHERE pc.product_id = p.id)) AS nocat,
      (SELECT count(*)::int FROM categories) AS categories, (SELECT count(*)::int FROM customers) AS customers,
      (SELECT count(DISTINCT cart_id)::int FROM cart_items) AS carts, (SELECT count(*)::int FROM messages WHERE NOT read) AS unread`);
    const tile = (n, label, href) => html`<a class="tile" href="${href}"><b>${n}</b>${label}</a>`;
    send(req, res, { title: 'Riepilogo', body: html`<div class="tiles">
      ${tile(s.products, 'prodotti', '/admin/prodotti')}${tile(s.categories, 'categorie', '/admin/categorie')}${tile(s.customers, 'clienti registrati', '/admin/clienti')}
      ${tile(s.carts, 'carrelli aperti', '/admin/cassa')}${tile(s.unread, 'messaggi da leggere', '/admin/messaggi')}</div>
      <h2>Da sistemare</h2><div class="tiles">${tile(s.noprice, 'senza prezzo', '/admin/prezzi?stato=senza-prezzo')}${tile(s.soldout, 'esauriti', '/admin/catalogazione?stato=esauriti')}
      ${tile(s.hidden, 'nascosti dal sito', '/admin/catalogazione?stato=nascosti')}${tile(s.nocat, 'senza categoria', '/admin/catalogazione?stato=senza-categoria')}</div>` });
  });

  // ---- elenco prodotti con filtri, condiviso da Prodotti, Prezzi e Catalogazione ----
  const STATES = { 'senza-prezzo': ['Senza prezzo', 'p.price_cents IS NULL'], esauriti: ['Esauriti', 'p.stock = 0'],
    nascosti: ['Nascosti', 'NOT p.published'], offerta: ['In offerta', 'p.sale_cents IS NOT NULL'],
    'senza-categoria': ['Senza categoria', 'NOT EXISTS (SELECT 1 FROM product_categories x WHERE x.product_id = p.id)'] };
  const findProducts = async (req) => {
    const tree = await categoryTree(db);
    const q = text(req.query.q, 80);
    const cat = toInt(req.query.categoria);
    const state = Object.hasOwn(STATES, req.query.stato ?? '') ? req.query.stato : '';
    const where = ['TRUE'];
    const params = [];
    if (q) {
      params.push(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(p.name ILIKE $1 OR p.sku ILIKE $1 OR p.brand ILIKE $1 OR p.barcode ILIKE $1)`);
    }
    if (cat !== null) {
      params.push([cat, ...(tree.find((c) => c.id === cat)?.children ?? []).map((c) => c.id)]);
      where.push(`EXISTS (SELECT 1 FROM product_categories y WHERE y.product_id = p.id AND y.category_id = ANY($${params.length}::int[]))`);
    }
    if (state) where.push(STATES[state][1]);
    const cond = where.join(' AND ');
    const { n } = await one(`SELECT count(*)::int AS n FROM products p WHERE ${cond}`, params);
    const pages = Math.max(1, Math.ceil(n / PER_PAGE));
    const page = Math.min(pages, Math.max(1, toInt(req.query.pagina) ?? 1));
    const items = await db.query(`SELECT p.*, COALESCE((SELECT string_agg(c.name, ', ' ORDER BY c.position) FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = p.id), '') AS cats
      FROM products p WHERE ${cond} ORDER BY p.name, p.id LIMIT ${PER_PAGE} OFFSET ${(page - 1) * PER_PAGE}`, params);
    const qs = (i) => new URLSearchParams({ ...(q && { q }), ...(cat !== null && { categoria: cat }), ...(state && { stato: state }), pagina: i }).toString();
    return { items, tree, back: qs(page),
      filter: html`<form class="filter"><label>Cerca <input type="search" name="q" value="${q}" placeholder="nome, codice, marca"></label>
        <label>Categoria <select name="categoria">${options(tree, cat, 'Tutte')}</select></label>
        <label>Stato <select name="stato"><option value="">Tutti</option>${Object.entries(STATES).map(([k, [l]]) => html`<option value="${k}" ${state === k ? html`selected` : ''}>${l}</option>`)}</select></label>
        <button class="ghost">Filtra</button><span>${n} ${n === 1 ? 'prodotto' : 'prodotti'}</span></form>`,
      pager: pages > 1 ? html`<nav class="pages" aria-label="Pagine">${Array.from({ length: pages }, (_, i) => i + 1).map((i) => (i === page ? html`<b>${i}</b>` : html`<a href="?${qs(i)}">${i}</a>`))}</nav>` : '' };
  };
  const thumb = (p) => (p.image ? html`<img src="${p.image}" alt="" loading="lazy">` : html`<i class="noimg"></i>`);
  const stockLabel = (p) => (p.stock === null ? 'Disponibile' : p.stock === 0 ? 'Esaurito' : p.stock);
  /** Ritorna all'elenco mantenendo i filtri, senza accettare indirizzi arbitrari */
  const backTo = (base, req) => { const p = new URLSearchParams(text(req.body.back, 500)); p.set('ok', 'salvato'); return `${base}?${p}`; };

  // ---- prodotti ----
  r.get('/prodotti', async (req, res) => {
    const { items, filter, pager } = await findProducts(req);
    send(req, res, { title: 'Prodotti', body: html`<p><a class="btn" href="/admin/prodotti/nuovo">Nuovo prodotto</a></p>${filter}
      <div class="scroll"><table><thead><tr><th></th><th>Prodotto</th><th>Codice</th><th>Prezzo</th><th>Giacenza</th><th>Sul sito</th></tr></thead><tbody>
      ${items.map((p) => html`<tr><td>${thumb(p)}</td><td><a href="/admin/prodotti/${p.id}">${p.name}</a></td><td class="sku">${p.sku}</td><td>${money(effective(p))}</td><td>${stockLabel(p)}</td><td>${p.published ? 'Sì' : 'No'}</td></tr>`)}
      </tbody></table></div>${pager}` });
  });

  const productForm = async (req, res, p, { selected = [], errors = [] } = {}) => {
    const tree = await categoryTree(db);
    const box = (c) => html`<label class="check"><input type="checkbox" name="categories" value="${c.id}" ${selected.includes(c.id) ? html`checked` : ''}> ${c.name}</label>`;
    if (errors.length) res.status(422);
    send(req, res, { title: p.id ? p.name || 'Prodotto' : 'Nuovo prodotto', error: errors.join('. '), body: html`
      <form method="post" enctype="multipart/form-data" action="/admin/prodotti/${p.id ?? 'nuovo'}" class="cols"><div class="card">
        <label>Nome * <input name="name" value="${p.name}" maxlength="200" required></label>
        <div class="row"><label>Codice articolo <input name="sku" value="${p.sku}" maxlength="40" placeholder="automatico"></label><label>Codice a barre (EAN) <input name="barcode" value="${p.barcode}" maxlength="20" inputmode="numeric"></label></div>
        <div class="row"><label>Marca <input name="brand" value="${p.brand}" maxlength="100"></label><label>Formato <input name="format" value="${p.format}" maxlength="60" placeholder="es. 250 g"></label></div>
        <label>Descrizione <textarea name="description" rows="6" maxlength="5000">${p.description}</textarea></label>
        <div class="row"><label>Prezzo € <input name="price" value="${p.price ?? moneyInput(p.price_cents)}" inputmode="decimal"></label><label>Prezzo in offerta € <input name="sale" value="${p.sale ?? moneyInput(p.sale_cents)}" inputmode="decimal"></label>
          <label>IVA <select name="vat_rate"><option value="">Non indicata</option>${VAT.map((v) => html`<option value="${v}" ${p.vat_rate === v ? html`selected` : ''}>${v}%</option>`)}</select></label></div>
        <label>Giacenza <input name="stock" type="number" min="0" max="999999" value="${p.stock}"><small>Vuoto = sempre disponibile, 0 = esaurito</small></label>
        <label>Foto (JPG, PNG o WebP, massimo 4 MB) <input type="file" name="photo" accept="image/jpeg,image/png,image/webp"></label>
        ${p.image ? html`<div class="current"><img src="${p.image}" alt="Foto attuale"><label class="check"><input type="checkbox" name="remove_photo" value="1"> Rimuovi la foto</label></div>` : ''}
        <label class="check"><input type="checkbox" name="published" value="1" ${p.published ? html`checked` : ''}> Visibile sul sito</label>
        <label class="check"><input type="checkbox" name="featured" value="1" ${p.featured ? html`checked` : ''}> Prodotto in evidenza (in home i 6 modificati più di recente)</label>
        <button>Salva prodotto</button> ${p.id && p.published ? html`<a href="${productUrl(p)}" target="_blank" rel="noopener">Vedi sul sito</a>` : ''}</div>
      <fieldset class="card cats"><legend>Categorie</legend>${tree.map((c) => html`${box(c)}${c.children.length ? html`<div class="kids">${c.children.map(box)}</div>` : ''}`)}</fieldset></form>
      ${p.id ? html`<form method="post" action="/admin/prodotti/${p.id}/elimina" data-confirm="Eliminare definitivamente questo prodotto?"><button class="danger">Elimina prodotto</button></form>` : ''}` });
  };
  r.get('/prodotti/nuovo', (req, res) => productForm(req, res, { name: '', sku: '', barcode: '', brand: '', format: '', description: '', price_cents: null, sale_cents: null, vat_rate: null, stock: null, image: '', published: true, featured: false }));
  r.get('/prodotti/:id', async (req, res) => {
    const p = await need('SELECT * FROM products WHERE id = $1', req.params.id);
    const cats = await db.query('SELECT category_id FROM product_categories WHERE product_id = $1', [p.id]);
    await productForm(req, res, p, { selected: cats.map((c) => c.category_id) });
  });

  const uniqueSlug = async (q, table, base, id) => {
    for (let i = 1; ; i++) {
      const slug = i === 1 ? base : `${base}-${i}`;
      if (!(await q(`SELECT 1 FROM ${table} WHERE slug = $1 AND id <> $2`, [slug, id ?? 0])).length) return slug;
    }
  };
  const dropImage = async (q, path) => {
    const m = /^\/media\/(\d+)$/.exec(path ?? '');
    if (m) await q('DELETE FROM images WHERE id = $1', [Number(m[1])]);
  };
  const photoField = (req, res, next) => upload.single('photo')(req, res, (e) => {
    if (!e) return next();
    if (e.code === 'LIMIT_FILE_SIZE') { req.photoError = 'La foto supera i 4 MB'; return next(); }
    next(e);
  });
  r.post('/prodotti/:id', photoField, async (req, res) => {
    const isNew = req.params.id === 'nuovo';
    const old = isNew ? null : await need('SELECT * FROM products WHERE id = $1', req.params.id);
    const b = req.body ?? {};
    const price = parseMoney(b.price);
    const sale = parseMoney(b.sale);
    const stock = text(b.stock) === '' ? null : toInt(b.stock);
    const vat = b.vat_rate === '' || b.vat_rate === undefined ? null : toInt(b.vat_rate);
    const selected = list(b.categories).map(toInt).filter((n) => n !== null);
    const p = { id: old?.id, slug: old?.slug, image: old?.image ?? '', name: text(b.name), sku: text(b.sku, 40), barcode: text(b.barcode, 20), brand: text(b.brand, 100), format: text(b.format, 60),
      description: text(b.description, 5000), price: text(b.price), sale: text(b.sale), vat_rate: vat, stock, published: b.published === '1', featured: b.featured === '1' };
    const errors = [];
    if (req.photoError) errors.push(req.photoError);
    if (!p.name) errors.push('Il nome è obbligatorio');
    if (price === undefined || sale === undefined) errors.push('Prezzo non valido: usa per esempio 12,50');
    else if (sale !== null && (price === null || sale >= price)) errors.push('Il prezzo in offerta deve essere più basso del prezzo normale');
    if (text(b.stock) !== '' && stock === null) errors.push('Giacenza non valida');
    if (vat !== null && !VAT.includes(vat)) errors.push('IVA non valida');
    const mime = req.file && imageType(req.file.buffer);
    if (req.file && !mime) errors.push('La foto deve essere JPG, PNG o WebP');
    if (errors.length) return productForm(req, res, p, { selected, errors });
    try {
      await db.tx(async (q) => {
        const slug = old?.slug ?? await uniqueSlug(q, 'products', slugify(p.name));
        let { image } = p;
        if (req.file) {
          const [img] = await q('INSERT INTO images (mime, data) VALUES ($1, $2) RETURNING id', [mime, req.file.buffer]);
          image = `/media/${img.id}`;
        } else if (b.remove_photo === '1') image = '';
        if (image !== p.image) await dropImage(q, p.image);
        const sku = p.sku || old?.sku || `DEL-${String((await q(`SELECT COALESCE(max(substring(sku from '^DEL-([0-9]{1,8})$')::int), 0) + 1 AS n FROM products`))[0].n).padStart(4, '0')}`;
        const vals = [sku, p.name, slug, p.brand, p.format, p.barcode, p.description, image, price, sale, vat, stock, p.published, p.featured];
        const [saved] = old
          ? await q(`UPDATE products SET sku=$1, name=$2, slug=$3, brand=$4, format=$5, barcode=$6, description=$7, image=$8, price_cents=$9, sale_cents=$10, vat_rate=$11, stock=$12, published=$13, featured=$14, updated_at=now() WHERE id=$15 RETURNING id`, [...vals, old.id])
          : await q(`INSERT INTO products (sku, name, slug, brand, format, barcode, description, image, price_cents, sale_cents, vat_rate, stock, published, featured) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id`, vals);
        await q('DELETE FROM product_categories WHERE product_id = $1', [saved.id]);
        await q('INSERT INTO product_categories (product_id, category_id) SELECT $1, id FROM categories WHERE id = ANY($2::int[])', [saved.id, selected]);
        p.savedId = saved.id;
      });
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      return productForm(req, res, p, { selected, errors: ['Questo codice articolo è già usato da un altro prodotto'] });
    }
    res.redirect(303, `/admin/prodotti/${p.savedId}?ok=${isNew ? 'creato' : 'salvato'}`);
  });
  r.post('/prodotti/:id/elimina', async (req, res) => {
    const p = await need('SELECT id, image FROM products WHERE id = $1', req.params.id);
    await db.tx(async (q) => { await q('DELETE FROM products WHERE id = $1', [p.id]); await dropImage(q, p.image); });
    res.redirect(303, '/admin/prodotti?ok=eliminato');
  });

  // ---- prezzi ----
  const pricesPage = async (req, res, { error, typed = {} } = {}) => {
    const { items, filter, pager, back } = await findProducts(req);
    if (error) res.status(422);
    const v = (k, d) => typed[k] ?? d;
    send(req, res, { title: 'Prezzi', error, body: html`${filter}<form method="post" action="/admin/prezzi?${back}"><input type="hidden" name="back" value="${back}">
      <div class="scroll"><table><thead><tr><th>Prodotto</th><th>Codice</th><th>Prezzo €</th><th>Offerta €</th><th>IVA</th></tr></thead><tbody>
      ${items.map((p) => html`<tr><td><a href="/admin/prodotti/${p.id}">${p.name}</a></td><td class="sku">${p.sku}</td>
        <td><input class="num" name="price_${p.id}" value="${v(`price_${p.id}`, moneyInput(p.price_cents))}" inputmode="decimal" aria-label="Prezzo di ${p.name}"></td>
        <td><input class="num" name="sale_${p.id}" value="${v(`sale_${p.id}`, moneyInput(p.sale_cents))}" inputmode="decimal" aria-label="Offerta di ${p.name}"></td>
        <td><select name="vat_${p.id}" aria-label="IVA di ${p.name}"><option value="">–</option>${VAT.map((x) => html`<option value="${x}" ${v(`vat_${p.id}`, String(p.vat_rate ?? '')) === String(x) ? html`selected` : ''}>${x}%</option>`)}</select></td></tr>`)}
      </tbody></table></div><p class="sticky"><button>Salva i prezzi</button></p></form>${pager}` });
  };
  r.get('/prezzi', (req, res) => pricesPage(req, res));
  r.post('/prezzi', async (req, res) => {
    const rows = [];
    for (const key of Object.keys(req.body)) {
      const id = key.startsWith('price_') ? toInt(key.slice(6)) : null;
      if (id === null) continue;
      const price = parseMoney(req.body[key]);
      const sale = parseMoney(req.body[`sale_${id}`]);
      const vat = text(req.body[`vat_${id}`]) === '' ? null : toInt(req.body[`vat_${id}`]);
      if (price === undefined || sale === undefined || (vat !== null && !VAT.includes(vat)) || (sale !== null && (price === null || sale >= price))) {
        const p = await one('SELECT name FROM products WHERE id = $1', [id]);
        return pricesPage(req, res, { typed: req.body, error: `Nessun prezzo salvato. Controlla “${p?.name ?? id}”: usa per esempio 12,50 e un’offerta più bassa del prezzo.` });
      }
      rows.push([id, price, sale, vat]);
    }
    await db.tx(async (q) => {
      for (const row of rows) await q(`UPDATE products SET price_cents = $2::int, sale_cents = $3::int, vat_rate = $4::int, updated_at = now()
        WHERE id = $1 AND (price_cents, sale_cents, vat_rate) IS DISTINCT FROM ($2::int, $3::int, $4::int)`, row);
    });
    res.redirect(303, backTo('/admin/prezzi', req));
  });

  // ---- catalogazione ----
  r.get('/catalogazione', async (req, res) => {
    const { items, tree, filter, pager, back } = await findProducts(req);
    send(req, res, { title: 'Catalogazione', error: req.query.err === '1' ? 'Seleziona almeno un prodotto e, per aggiungere o togliere, una categoria.' : '', body: html`<p>Seleziona i prodotti e scegli cosa fare: assegnare o togliere una categoria, mostrarli o nasconderli, metterli in evidenza.</p>${filter}
      <form method="post" action="/admin/catalogazione"><input type="hidden" name="back" value="${back}">
      <div class="filter actions"><label>Azione <select name="action"><option value="add">Aggiungi alla categoria</option><option value="remove">Togli dalla categoria</option><option value="show">Mostra sul sito</option><option value="hide">Nascondi dal sito</option><option value="feature">Metti in evidenza</option><option value="unfeature">Togli dall’evidenza</option></select></label>
        <label>Categoria <select name="category">${options(tree, null, 'Scegli…')}</select></label><button>Applica ai selezionati</button></div>
      <div class="scroll"><table><thead><tr><th><input type="checkbox" data-all aria-label="Seleziona tutti"></th><th></th><th>Prodotto</th><th>Codice</th><th>Marca</th><th>Formato</th><th>Categorie</th><th>Giacenza</th><th>Stato</th></tr></thead><tbody>
      ${items.map((p) => html`<tr><td><input type="checkbox" name="ids" value="${p.id}" aria-label="Seleziona ${p.name}"></td><td>${thumb(p)}</td><td><a href="/admin/prodotti/${p.id}">${p.name}</a></td><td class="sku">${p.sku}</td><td>${p.brand}</td><td>${p.format}</td><td>${p.cats || html`<b class="warn">Nessuna</b>`}</td><td>${stockLabel(p)}</td><td>${p.published ? 'Visibile' : 'Nascosto'}${p.featured ? ', in evidenza' : ''}</td></tr>`)}
      </tbody></table></div></form>${pager}` });
  });
  r.post('/catalogazione', async (req, res) => {
    const ids = list(req.body.ids).map(toInt).filter((n) => n !== null);
    const cat = toInt(req.body.category);
    const SQL = {
      add: 'INSERT INTO product_categories (product_id, category_id) SELECT p.id, c.id FROM products p, categories c WHERE p.id = ANY($1::int[]) AND c.id = $2 ON CONFLICT DO NOTHING',
      remove: 'DELETE FROM product_categories WHERE product_id = ANY($1::int[]) AND category_id = $2',
      show: 'UPDATE products SET published = TRUE WHERE id = ANY($1::int[])', hide: 'UPDATE products SET published = FALSE WHERE id = ANY($1::int[])',
      feature: 'UPDATE products SET featured = TRUE WHERE id = ANY($1::int[])', unfeature: 'UPDATE products SET featured = FALSE WHERE id = ANY($1::int[])',
    };
    const { action } = req.body;
    const withCat = action === 'add' || action === 'remove';
    if (!Object.hasOwn(SQL, action ?? '') || !ids.length || (withCat && cat === null)) {
      const p = new URLSearchParams(text(req.body.back, 500)); p.set('err', '1');
      return res.redirect(303, `/admin/catalogazione?${p}`);
    }
    await db.query(SQL[action], withCat ? [ids, cat] : [ids]);
    res.redirect(303, backTo('/admin/catalogazione', req));
  });

  // ---- categorie ----
  const categoryForm = (tree, c = {}) => html`<form method="post" action="/admin/categorie/${c.id ?? 'nuova'}" class="card">
    <label>Nome * <input name="name" value="${c.name}" maxlength="100" required></label>
    <label>Dentro a <select name="parent"><option value="">Categoria principale</option>${tree.filter((t) => t.id !== c.id).map((t) => html`<option value="${t.id}" ${c.parent_id === t.id ? html`selected` : ''}>${t.name}</option>`)}</select></label>
    <label>Descrizione <textarea name="description" rows="3" maxlength="1000">${c.description}</textarea></label>
    <label>Ordine nel menu <input type="number" name="position" min="0" max="99999" value="${c.position ?? ''}"><small>Numeri più bassi compaiono prima</small></label>
    <button>${c.id ? 'Salva categoria' : 'Crea categoria'}</button></form>`;
  const categoriesPage = async (req, res, { error, draft } = {}) => {
    const tree = await categoryTree(db);
    const counts = new Map((await db.query('SELECT category_id, count(*)::int AS n FROM product_categories GROUP BY category_id')).map((x) => [x.category_id, x.n]));
    const row = (c, parent) => html`<tr class="${parent ? 'kid' : ''}"><td><a href="/admin/categorie/${c.id}">${c.name}</a></td><td>${counts.get(c.id) ?? 0}</td><td>${c.position}</td><td><a href="${categoryUrl(c, parent)}" target="_blank" rel="noopener">Vedi</a></td></tr>`;
    if (error) res.status(422);
    send(req, res, { title: 'Categorie', error, body: html`<div class="cols"><div class="scroll"><table><thead><tr><th>Categoria</th><th>Prodotti</th><th>Ordine</th><th></th></tr></thead><tbody>
      ${tree.map((c) => html`${row(c)}${c.children.map((k) => row(k, c))}`)}</tbody></table></div><div><h2>Nuova categoria</h2>${categoryForm(tree, draft)}</div></div>` });
  };
  const categoryPage = async (req, res, c, error) => {
    if (error) res.status(422);
    send(req, res, { title: c.name || 'Categoria', error, body: html`${categoryForm(await categoryTree(db), c)}
      <form method="post" action="/admin/categorie/${c.id}/elimina" data-confirm="Eliminare questa categoria? I prodotti restano in catalogo."><button class="danger">Elimina categoria</button></form>` });
  };
  r.get('/categorie', (req, res) => categoriesPage(req, res));
  r.get('/categorie/:id', async (req, res) => categoryPage(req, res, await need('SELECT * FROM categories WHERE id = $1', req.params.id)));
  r.post('/categorie/:id', async (req, res) => {
    const isNew = req.params.id === 'nuova';
    const old = isNew ? null : await need('SELECT * FROM categories WHERE id = $1', req.params.id);
    const c = { id: old?.id, name: text(req.body.name, 100), description: text(req.body.description, 1000), parent_id: toInt(req.body.parent), position: toInt(req.body.position) };
    const tree = await categoryTree(db);
    let error;
    if (!c.name) error = 'Il nome è obbligatorio';
    else if (c.parent_id !== null && !tree.some((t) => t.id === c.parent_id && t.id !== c.id)) error = 'Categoria superiore non valida';
    else if (c.parent_id !== null && tree.find((t) => t.id === c.id)?.children.length) error = 'Questa categoria contiene sottocategorie: spostale prima di inserirla in un’altra';
    if (error) return isNew ? categoriesPage(req, res, { error, draft: c }) : categoryPage(req, res, c, error);
    const position = c.position ?? old?.position ?? (await one('SELECT COALESCE(max(position), 0) + 10 AS n FROM categories')).n;
    if (old) await db.query('UPDATE categories SET name = $1, description = $2, parent_id = $3, position = $4 WHERE id = $5', [c.name, c.description, c.parent_id, position, old.id]);
    else await db.query('INSERT INTO categories (name, description, parent_id, position, slug) VALUES ($1, $2, $3, $4, $5)', [c.name, c.description, c.parent_id, position, await uniqueSlug(db.query, 'categories', slugify(c.name))]);
    res.redirect(303, `/admin/categorie?ok=${old ? 'salvato' : 'creato'}`);
  });
  r.post('/categorie/:id/elimina', async (req, res) => {
    const c = await need('SELECT * FROM categories WHERE id = $1', req.params.id);
    if ((await db.query('SELECT 1 FROM categories WHERE parent_id = $1 LIMIT 1', [c.id])).length) return categoryPage(req, res, c, 'Prima elimina o sposta le sottocategorie');
    await db.query('DELETE FROM categories WHERE id = $1', [c.id]);
    res.redirect(303, '/admin/categorie?ok=eliminato');
  });

  // ---- carrelli e cassa ----
  const checkoutPage = async (req, res, { error, typed } = {}) => {
    const s = await getSettings(db);
    const cents = (k) => moneyInput(toInt(s[k]));
    const v = typed ?? { shipping: cents('shipping_cents'), free_over: cents('free_over_cents'), checkout_note: s.checkout_note };
    const lines = await db.query(`SELECT c.id, to_char(c.updated_at AT TIME ZONE 'Europe/Rome', 'DD/MM/YYYY HH24:MI') AS updated, c.customer_id, u.first_name, u.last_name,
        i.quantity, p.name, COALESCE(p.sale_cents, p.price_cents) AS unit
      FROM (SELECT * FROM carts WHERE id IN (SELECT cart_id FROM cart_items) ORDER BY updated_at DESC LIMIT 100) c
      JOIN cart_items i ON i.cart_id = c.id JOIN products p ON p.id = i.product_id LEFT JOIN customers u ON u.id = c.customer_id
      ORDER BY c.updated_at DESC, c.id, p.name`);
    const carts = new Map();
    for (const l of lines) { if (!carts.has(l.id)) carts.set(l.id, { ...l, items: [], total: 0 }); const c = carts.get(l.id); c.items.push(l); c.total += (l.unit ?? 0) * l.quantity; }
    if (error) res.status(422);
    send(req, res, { title: 'Carrelli e cassa', error, body: html`<div class="cols"><div><h2>Carrelli aperti</h2>${carts.size ? html`<div class="scroll"><table><thead><tr><th>Cliente</th><th>Articoli</th><th>Totale</th><th>Aggiornato</th></tr></thead><tbody>
      ${[...carts.values()].map((c) => html`<tr><td>${c.customer_id ? html`<a href="/admin/clienti/${c.customer_id}">${c.first_name} ${c.last_name}</a>` : 'Ospite'}</td><td>${c.items.map((i) => html`<div>${i.quantity} × ${i.name}</div>`)}</td><td>${money(c.total)}</td><td>${c.updated}</td></tr>`)}</tbody></table></div>` : html`<p>Nessun carrello aperto al momento.</p>`}</div>
      <div><h2>Impostazioni cassa</h2><form method="post" action="/admin/cassa" class="card"><label>Costo di spedizione € <input name="shipping" value="${v.shipping}" inputmode="decimal"><small>Vuoto = “da definire”, 0 = gratuita</small></label>
      <label>Spedizione gratuita da € <input name="free_over" value="${v.free_over}" inputmode="decimal"><small>Vuoto = nessuna soglia</small></label>
      <label>Avviso mostrato in cassa <textarea name="checkout_note" rows="4" maxlength="1000">${v.checkout_note}</textarea></label><button>Salva impostazioni</button></form>
      <p class="muted">Il pagamento online non è ancora attivo: in cassa il cliente vede il riepilogo e come contattarvi per ordinare.</p></div></div>` });
  };
  r.get('/cassa', (req, res) => checkoutPage(req, res));
  r.post('/cassa', async (req, res) => {
    const ship = parseMoney(req.body.shipping);
    const free = parseMoney(req.body.free_over);
    if (ship === undefined || free === undefined) return checkoutPage(req, res, { error: 'Importo non valido: usa per esempio 7,90', typed: req.body });
    await db.tx(async (q) => {
      for (const [k, v] of [['shipping_cents', ship], ['free_over_cents', free], ['checkout_note', text(req.body.checkout_note, 1000)]]) {
        await q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, String(v ?? '')]);
      }
    });
    res.redirect(303, '/admin/cassa?ok=salvato');
  });

  // ---- clienti ----
  r.get('/clienti', async (req, res) => {
    const q = text(req.query.q, 80);
    const rows = await db.query(`SELECT id, first_name, last_name, company, email, phone, city, to_char(created_at, 'DD/MM/YYYY') AS created FROM customers
      WHERE $1 = '' OR (first_name || ' ' || last_name || ' ' || company || ' ' || email) ILIKE '%' || $2 || '%' ORDER BY id DESC LIMIT 200`, [q, q.replace(/[\\%_]/g, '\\$&')]);
    send(req, res, { title: 'Clienti', body: html`<form class="filter"><label>Cerca <input type="search" name="q" value="${q}" placeholder="nome, azienda, email"></label><button class="ghost">Cerca</button></form>
      ${rows.length ? html`<div class="scroll"><table><thead><tr><th>Cliente</th><th>Email</th><th>Telefono</th><th>Città</th><th>Registrato</th></tr></thead><tbody>${rows.map((c) => html`<tr><td><a href="/admin/clienti/${c.id}">${c.last_name} ${c.first_name}</a>${c.company ? html`<br>${c.company}` : ''}</td><td>${c.email}</td><td>${c.phone}</td><td>${c.city}</td><td>${c.created}</td></tr>`)}</tbody></table></div>` : html`<p>Nessun cliente trovato.</p>`}` });
  });
  r.get('/clienti/:id', async (req, res) => {
    const c = await need(`SELECT *, to_char(birth_date, 'DD/MM/YYYY') AS birth, to_char(created_at, 'DD/MM/YYYY') AS created, to_char(marketing_at, 'DD/MM/YYYY') AS marketing FROM customers WHERE id = $1`, req.params.id);
    const rows = [['Tipo', c.account_type === 'azienda' ? 'Azienda' : 'Privato'], ['Email', c.email], ['Telefono', [c.phone, c.phone2].filter(Boolean).join(' / ')], ['Data di nascita', c.birth], ['Codice fiscale', c.tax_code],
      ['Ragione sociale', c.company], ['Partita IVA', c.vat_number], ['Codice SDI', c.sdi_code], ['PEC', c.pec],
      ['Consegna', `${c.address} ${c.street_no}${c.address_extra ? `, ${c.address_extra}` : ''}, ${c.zip} ${c.city} (${c.province}), ${c.country}`], ['Note consegna', c.delivery_notes],
      ['Fatturazione', c.bill_address ? `${c.bill_address} ${c.bill_street_no}, ${c.bill_zip} ${c.bill_city} (${c.bill_province}), ${c.bill_country}` : 'Uguale alla consegna'],
      ['Consenso promozioni', c.marketing ? `Sì, dal ${c.marketing}` : 'No'], ['Registrato il', c.created]];
    send(req, res, { title: `${c.first_name} ${c.last_name}`, body: html`<dl class="card details">${rows.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>
      <form method="post" action="/admin/clienti/${c.id}/elimina" data-confirm="Eliminare definitivamente questo cliente e tutti i suoi dati?"><button class="danger">Elimina cliente</button></form>` });
  });
  r.post('/clienti/:id/elimina', async (req, res) => {
    const c = await need('SELECT id FROM customers WHERE id = $1', req.params.id);
    await db.query('DELETE FROM customers WHERE id = $1', [c.id]);
    res.redirect(303, '/admin/clienti?ok=eliminato');
  });

  // ---- messaggi ----
  r.get('/messaggi', async (req, res) => {
    const rows = await db.query(`SELECT *, to_char(created_at AT TIME ZONE 'Europe/Rome', 'DD/MM/YYYY HH24:MI') AS at FROM messages ORDER BY read, id DESC LIMIT 200`);
    send(req, res, { title: 'Messaggi', body: rows.length ? rows.map((m) => html`<article class="card msg ${m.read ? 'read' : ''}"><h2>${m.name}</h2><p><a href="mailto:${m.email}">${m.email}</a>, ${m.at}</p><p class="pre">${m.body}</p>
      <div class="inline">${m.read ? '' : html`<form method="post" action="/admin/messaggi/${m.id}/letto"><button class="ghost">Segna come letto</button></form>`}<form method="post" action="/admin/messaggi/${m.id}/elimina" data-confirm="Eliminare questo messaggio?"><button class="danger">Elimina</button></form></div></article>`) : html`<p>Nessun messaggio ricevuto.</p>` });
  });
  r.post('/messaggi/:id/letto', async (req, res) => { await db.query('UPDATE messages SET read = TRUE WHERE id = $1', [toInt(req.params.id)]); res.redirect(303, '/admin/messaggi'); });
  r.post('/messaggi/:id/elimina', async (req, res) => { await db.query('DELETE FROM messages WHERE id = $1', [toInt(req.params.id)]); res.redirect(303, '/admin/messaggi?ok=eliminato'); });

  // ---- password amministratore ----
  const accountPage = (req, res, error) => {
    if (error) res.status(422);
    send(req, res, { title: 'Accesso', error, body: html`<form method="post" action="/admin/account" class="card"><h2>Cambia password</h2>
      <label>Password attuale <input type="password" name="current" autocomplete="current-password" required></label>
      <label>Nuova password (almeno 12 caratteri) <input type="password" name="password" minlength="12" autocomplete="new-password" required></label>
      <label>Ripeti la nuova password <input type="password" name="password2" minlength="12" autocomplete="new-password" required></label><button>Aggiorna password</button></form>` });
  };
  r.get('/account', (req, res) => accountPage(req, res));
  r.post('/account', async (req, res) => {
    const a = await one('SELECT * FROM admins WHERE id = $1', [req.adminId]);
    const pw = String(req.body.password ?? '');
    const key = `pw:${a.id}`;
    if (loginLimit.blocked(key)) return accountPage(req, res, 'Troppi tentativi. Riprova tra 15 minuti.');
    if (!(await checkPassword(String(req.body.current ?? '').slice(0, 200), a.password_hash))) { loginLimit.hit(key); return accountPage(req, res, 'La password attuale non è corretta'); }
    if (pw.length < 12 || pw.length > 200) return accountPage(req, res, 'La nuova password deve avere almeno 12 caratteri');
    if (pw !== req.body.password2) return accountPage(req, res, 'Le due password non coincidono');
    await db.query('UPDATE admins SET password_hash = $1 WHERE id = $2', [await hashPassword(pw), a.id]);
    await db.query('DELETE FROM sessions WHERE admin_id = $1', [a.id]); // chiude gli altri dispositivi
    await startSession(db, res, 'admin', a.id);
    res.redirect(303, '/admin/account?ok=password');
  });

  r.renderError = (req, res, status, message) => { res.status(status); send(req, res, { title: 'Attenzione', error: message, body: html`<p><a href="/admin">Torna al riepilogo</a></p>` }); };
  return r;
}

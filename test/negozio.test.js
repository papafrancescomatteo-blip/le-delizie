import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { parseMoney } from '../src/util.js';
import { readProfile } from '../src/profile.js';

const ADMIN = { adminEmail: 'admin@example.test', adminPassword: 'solo-per-i-test-123' };
const db = await openDb({ url: '', dataDir: undefined });
await seed(db, ADMIN);
const server = createApp(db).listen(0);
await new Promise((ok) => server.once('listening', ok));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

/** Piccolo "browser": conserva i cookie, non segue i redirect */
function client() {
  const jar = new Map();
  const go = async (path, opts = {}) => {
    const res = await fetch(base + path, { redirect: 'manual', ...opts,
      headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; '), ...opts.headers } });
    for (const c of res.headers.getSetCookie()) {
      const [k, v] = c.split(';')[0].split('=');
      if (v) jar.set(k, v); else jar.delete(k);
    }
    return { status: res.status, location: res.headers.get('location'), body: await res.text() };
  };
  return { get: (p) => go(p), post: (p, data, headers) => go(p, { method: 'POST', headers,
    body: data instanceof FormData ? data : new URLSearchParams(data) }) };
}
const admin = async () => {
  const c = client();
  const r = await c.post('/admin/login', { email: ADMIN.adminEmail, password: ADMIN.adminPassword });
  assert.equal(r.location, '/admin');
  return c;
};
const one = async (sql, p) => (await db.query(sql, p))[0];
const PROFILE = { account_type: 'privato', first_name: 'Anna', last_name: 'Prova', birth_date: '1980-05-01', phone: '06 1234567',
  address: 'Via Prova', street_no: '1', zip: '00186', city: 'Roma', province: 'RM', country: 'Italia' };

test('prezzi scritti all’italiana', () => {
  assert.equal(parseMoney('12,50'), 1250);
  assert.equal(parseMoney('€ 3.5'), 350);
  assert.equal(parseMoney(''), null);
  for (const bad of ['abc', '-1', '1,234', '1e3']) assert.equal(parseMoney(bad), undefined);
});

test('regole della registrazione', () => {
  const now = new Date('2027-01-01');
  assert.deepEqual(readProfile(PROFILE, now).errors, []);
  assert.match(readProfile({ ...PROFILE, birth_date: '2009-01-02' }, now).errors[0], /maggiorenni/);
  assert.match(readProfile({ ...PROFILE, birth_date: '1980-02-31' }, now).errors[0], /non valida/);
  assert.equal(readProfile({ ...PROFILE, account_type: 'azienda' }, now).errors.length, 3);
  assert.equal(readProfile({ ...PROFILE, bill_different: '1' }, now).errors.length, 6);
});

test('ogni categoria mostra almeno un articolo e le foto esistono', async () => {
  const c = client();
  const cats = await db.query('SELECT c.slug, p.slug AS parent FROM categories c LEFT JOIN categories p ON p.id = c.parent_id');
  assert.equal(cats.length, 56);
  for (const k of cats) {
    const r = await c.get(`/shop/categoria-prodotto/${k.parent ? `${k.parent}/` : ''}${k.slug}/`);
    assert.equal(r.status, 200, k.slug);
    assert.match(r.body, /class="products"/, k.slug);
  }
  for (const { image } of await db.query(`SELECT image FROM products WHERE image <> ''`)) assert.equal((await c.get(image)).status, 200, image);
});

test('le pagine pubbliche rispondono', async () => {
  const c = client();
  for (const p of ['/shop/', '/shop/prodotti/', '/shop/prodotti/?pagina=99', '/shop/prodotti/?s=%25', '/shop/my-account/', '/shop/chi-siamo/', '/shop/contatti-2/', '/shop/cart/', '/shop/privacy/', '/salute', '/static/style.css', '/static/fonts/young/young-serif-latin-400-normal.woff2']) {
    assert.equal((await c.get(p)).status, 200, p);
  }
  assert.equal((await c.get('/shop/shop/inesistente/')).status, 404);
  assert.equal((await c.get('/nulla')).status, 404);
});

test('l’area amministrativa è chiusa a chi non ha accesso', async () => {
  const c = client();
  for (const p of ['/admin', '/admin/prodotti', '/admin/prezzi', '/admin/categorie', '/admin/catalogazione', '/admin/cassa', '/admin/clienti', '/admin/messaggi', '/admin/account']) {
    assert.equal((await c.get(p)).location, '/admin/login', p);
  }
  const before = await one('SELECT count(*)::int AS n FROM products');
  assert.equal((await c.post('/admin/prodotti/1/elimina', {})).location, '/admin/login');
  assert.deepEqual(await one('SELECT count(*)::int AS n FROM products'), before);
  assert.equal((await c.post('/admin/login', { email: ADMIN.adminEmail, password: 'sbagliata' })).status, 401);
});

test('i moduli inviati da altri siti sono rifiutati', async () => {
  const a = await admin();
  assert.equal((await a.post('/admin/prodotti/1/elimina', {}, { origin: 'https://altro.example' })).status, 403);
  assert.ok(await one('SELECT 1 FROM products WHERE id = 1'));
});

test('registrazione, carrello da ospite conservato, cassa', async () => {
  const c = client();
  const p = await one(`SELECT * FROM products WHERE slug LIKE 'crema-pistacchio%'`);
  assert.equal((await c.post('/shop/cart/add', { product: p.id, quantity: 2 })).status, 303);
  const reg = { ...PROFILE, email: 'Anna@Example.test', password: 'password-lunga', password2: 'password-lunga', privacy: '1' };
  assert.equal((await c.post('/shop/my-account/register', { ...reg, privacy: '' })).status, 422);
  assert.match((await c.post('/shop/my-account/register', reg)).location, /benvenuto/);
  assert.match((await c.get('/shop/cart/')).body, /15,80.€/);
  const cassa = (await c.get('/shop/checkout/')).body;
  assert.match(cassa, /Via Prova 1/);
  assert.match(cassa, /<button disabled>Paga online/);
  assert.equal((await client().post('/shop/my-account/register', reg)).status, 422, 'email già usata');
  const again = client();
  assert.equal((await again.post('/shop/my-account/login', { email: 'anna@example.test', password: 'password-lunga' })).status, 303);
  assert.match((await again.get('/shop/cart/')).body, /15,80.€/, 'stesso carrello da un altro dispositivo');
  await again.post('/shop/cart/update', { [`q_${p.id}`]: 2, remove: p.id });
  assert.match((await again.get('/shop/cart/')).body, /carrello è vuoto/);
  assert.match((await again.post('/shop/my-account/profile', { ...PROFILE, city: 'Ostia' })).location, /ok=1/);
  assert.equal((await one(`SELECT city FROM customers WHERE email = 'anna@example.test'`)).city, 'Ostia');
});

test('articoli senza prezzo o esauriti non si possono comprare', async () => {
  const p = await one('SELECT id FROM products WHERE price_cents IS NULL LIMIT 1');
  assert.equal((await client().post('/shop/cart/add', { product: p.id })).status, 400);
});

test('admin: prodotto con foto, prezzo, giacenza, eliminazione', async () => {
  const a = await admin();
  const cat = await one(`SELECT id FROM categories WHERE slug = 'birre'`);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const form = (extra) => {
    const f = new FormData();
    for (const [k, v] of Object.entries({ name: 'Birra <b>artigianale</b>', price: '5,50', stock: '3', published: '1', categories: String(cat.id), ...extra })) f.append(k, v);
    return f;
  };
  assert.equal((await a.post('/admin/prodotti/nuovo', form({ sale: '9' }))).status, 422);
  const bad = form(); bad.append('photo', new Blob(['<svg/>']), 'x.png');
  assert.equal((await a.post('/admin/prodotti/nuovo', bad)).status, 422);
  const good = form(); good.append('photo', new Blob([png]), 'x.png');
  assert.match((await a.post('/admin/prodotti/nuovo', good)).location, /ok=creato/);
  const p = await one(`SELECT * FROM products WHERE slug LIKE 'b%artigianale%'`);
  assert.equal(p.price_cents, 550);
  assert.equal((await a.get(p.image)).status, 200);
  const page = (await client().get(`/shop/shop/${p.slug}/`)).body;
  assert.ok(page.includes('Birra &lt;b&gt;') && !page.includes('Birra <b>'));
  const c = client();
  await c.post('/shop/cart/add', { product: p.id, quantity: 50 });
  assert.match((await c.get('/shop/cart/')).body, /value="3"/, 'quantità limitata alla giacenza');
  await a.post('/admin/prezzi', { [`price_${p.id}`]: '6,00', [`sale_${p.id}`]: '4,00', [`vat_${p.id}`]: '22', back: '' });
  assert.match((await c.get('/shop/cart/')).body, /12,00.€/);
  assert.equal((await a.post('/admin/prezzi', { [`price_${p.id}`]: 'x', [`sale_${p.id}`]: '' })).status, 422);
  await a.post('/admin/catalogazione', { action: 'hide', ids: p.id });
  assert.equal((await c.get(`/shop/shop/${p.slug}/`)).status, 404);
  await a.post(`/admin/prodotti/${p.id}/elimina`, {});
  assert.equal((await a.get(p.image)).status, 404, 'foto eliminata col prodotto');
});

test('admin: categorie e cassa', async () => {
  const a = await admin();
  const parent = await one(`SELECT id FROM categories WHERE slug = 'pasta'`);
  assert.equal((await a.post(`/admin/categorie/${parent.id}/elimina`, {})).status, 422);
  assert.match((await a.post('/admin/categorie/nuova', { name: 'Pasta Fresca', parent: parent.id })).location, /creato/);
  const c = await one(`SELECT * FROM categories WHERE slug = 'pasta-fresca'`);
  assert.equal(c.parent_id, parent.id);
  await a.post('/admin/catalogazione', { action: 'add', category: c.id, ids: 1 });
  assert.match((await client().get('/shop/categoria-prodotto/pasta/pasta-fresca/')).body, /class="products"/);
  await a.post(`/admin/categorie/${c.id}/elimina`, {});
  assert.ok(await one('SELECT 1 FROM products WHERE id = 1'), 'il prodotto resta');
  await a.post('/admin/cassa', { shipping: '7,90', free_over: '50', checkout_note: '' });
  const s = client();
  const p = await one(`SELECT id FROM products WHERE price_cents = 200`);
  await s.post('/shop/cart/add', { product: p.id });
  assert.match((await s.get('/shop/checkout/')).body, /9,90.€/);
  await s.post('/shop/cart/update', { [`q_${p.id}`]: 30 });
  assert.match((await s.get('/shop/checkout/')).body, /Gratuita/);
});

test('tutte le pagine admin si aprono e il modulo contatti arriva', async () => {
  assert.match((await client().post('/shop/contatti-2/', { name: 'Luca', email: 'luca@example.test', body: 'Ciao' })).location, /inviato=1/);
  const a = await admin();
  assert.match((await a.get('/admin/messaggi')).body, /luca@example\.test/);
  for (const p of ['/admin', '/admin/prodotti', '/admin/prodotti/nuovo', '/admin/prodotti/1', '/admin/prezzi', '/admin/prezzi?stato=senza-prezzo', '/admin/categorie', '/admin/categorie/1', '/admin/catalogazione?categoria=2&q=caff', '/admin/cassa', '/admin/clienti', '/admin/clienti?q=anna', '/admin/clienti/1', '/admin/account']) {
    assert.equal((await a.get(p)).status, 200, p);
  }
});

test('riavvio: il catalogo non viene ricreato', async () => {
  await db.query('DELETE FROM products WHERE id = 2');
  await seed(db, ADMIN);
  assert.equal(await one('SELECT 1 FROM products WHERE id = 2'), undefined);
});

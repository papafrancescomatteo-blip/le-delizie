import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/app.js';
import { validIban, provinceCode, readCheckout, serves } from '../src/orders.js';

const ADMIN = { adminEmail: 'admin@example.test', adminPassword: 'solo-per-i-test-123' };
const db = await openDb({ url: '', dataDir: undefined });
await seed(db, ADMIN);
const server = createApp(db).listen(0);
await new Promise((ok) => server.once('listening', ok));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

function client() {
  const jar = new Map();
  const go = async (path, opts = {}) => {
    const res = await fetch(base + path, { redirect: 'manual', ...opts, headers: { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of res.headers.getSetCookie()) { const [k, v] = c.split(';')[0].split('='); if (v) jar.set(k, v); else jar.delete(k); }
    return { status: res.status, location: res.headers.get('location'), body: await res.text() };
  };
  return { get: (p) => go(p), post: (p, data) => go(p, { method: 'POST', body: new URLSearchParams(data) }) };
}
const one = async (sql, p) => (await db.query(sql, p))[0];
const a = client();
await a.post('/admin/login', { email: ADMIN.adminEmail, password: ADMIN.adminPassword });
const IBAN = 'IT60 X054 2811 1010 0000 0123 456'; // IBAN d'esempio pubblico
const PAY = { pay_bonifico: '1', bank_holder: 'Prova snc', bank_iban: IBAN, pay_contrassegno: '1', cod_fee: '3,00', pay_negozio: '1', orders_open: '1' };
const courier = () => one(`SELECT * FROM shipping_methods WHERE name = 'Corriere espresso'`);
const pickup = () => one('SELECT * FROM shipping_methods WHERE pickup');
const product = (like) => one('SELECT * FROM products WHERE slug LIKE $1', [like]);
const buyer = async (over = {}) => ({ first_name: 'Anna', last_name: 'Prova', email: 'anna@example.test', phone: '06 1234567', shipping: String((await courier()).id), address: 'Via Prova', street_no: '1', zip: '00186', city: 'Roma', province: 'RM', notes: 'Citofono <b>rotto</b>', payment: 'bonifico', ...over });

test('IBAN, province e zone', () => {
  assert.ok(validIban(IBAN.replace(/ /g, '')));
  assert.ok(!validIban('IT60X0542811101000000123457'));
  assert.ok(!validIban(''));
  assert.equal(provinceCode('roma'), 'RM');
  assert.equal(provinceCode("L'Aquila"), 'AQ');
  assert.equal(provinceCode('Atlantide'), '');
  assert.ok(serves({ only_in: 'RM LT', not_in: '' }, 'RM') && !serves({ only_in: 'RM LT', not_in: '' }, 'MI'));
  assert.ok(!serves({ only_in: '', not_in: 'CA' }, 'CA'));
  assert.ok(readCheckout({}, { methods: [], payments: [] }).errors.length >= 5);
});

test('ordini chiusi: la cassa non accetta conferme', async () => {
  const c = client();
  await c.post('/shop/cart/add', { product: (await product('crema-pistacchio%')).id });
  assert.match((await c.get('/shop/checkout/')).body, /non ancora aperti/);
  await c.post('/shop/checkout/conferma', { ...await buyer(), terms: '1', total: '790' });
  assert.equal((await one('SELECT count(*)::int AS n FROM orders')).n, 0);
});

test('admin: spedizioni e pagamenti con controlli', async () => {
  const k = await courier();
  const form = { name: k.name, price: '8,50', free_over: '60', not_in: 'CA, ss', active: '1', position: '20' };
  assert.equal((await a.post(`/admin/spedizioni/${k.id}`, { ...form, price: '' })).status, 422);
  assert.equal((await a.post(`/admin/spedizioni/${k.id}`, { ...form, not_in: 'XX' })).status, 422);
  assert.match((await a.post(`/admin/spedizioni/${k.id}`, form)).location, /ok=salvato/);
  assert.equal((await courier()).not_in, 'CA SS');
  assert.equal((await a.post('/admin/pagamenti', { ...PAY, bank_iban: 'IT60X0542811101000000123457' })).status, 422);
  assert.equal((await a.post('/admin/pagamenti', { orders_open: '1', pay_negozio: '1' })).status, 422, 'il corriere resterebbe senza pagamento');
  assert.match((await a.post('/admin/pagamenti', PAY)).location, /ok=salvato/);
});

test('acquisto da ospite con bonifico, giacenza, gestione e annullamento', async () => {
  const p = await product('crema-pistacchio%');
  await db.query('UPDATE products SET stock = 5 WHERE id = $1', [p.id]);
  const c = client();
  await c.post('/shop/cart/add', { product: p.id, quantity: 2 });
  const data = await buyer();
  assert.match((await c.post('/shop/checkout/riepilogo', { ...data, zip: '1' })).body, /CAP ha 5 cifre/);
  assert.match((await c.post('/shop/checkout/riepilogo', { ...data, province: 'CA' })).body, /non è disponibile per la provincia di Cagliari/);
  assert.match((await c.post('/shop/checkout/riepilogo', { ...data, payment: 'negozio' })).body, /non è disponibile con/);
  const review = (await c.post('/shop/checkout/riepilogo', data)).body;
  assert.match(review, /name="total" value="2430"/); // 2 × 7,90 + 8,50
  assert.ok(!review.includes('IT60'), 'IBAN solo dopo l’ordine');
  assert.equal((await c.post('/shop/checkout/conferma', { ...data, total: '2430' })).status, 422, 'condizioni da accettare');
  assert.equal((await c.post('/shop/checkout/conferma', { ...data, terms: '1', total: '100' })).status, 409, 'totale diverso da quello visto');
  const sure = { ...data, terms: '1', total: '2430' };
  const both = await Promise.all([c.post('/shop/checkout/conferma', sure), c.post('/shop/checkout/conferma', sure)]);
  const done = both.find((r) => r.location?.startsWith('/shop/ordine/'));
  assert.equal((await one('SELECT count(*)::int AS n FROM orders')).n, 1, 'il doppio clic crea un solo ordine');
  assert.equal((await product('crema-pistacchio%')).stock, 3);
  assert.match((await c.get('/shop/cart/')).body, /carrello è vuoto/);

  const page = (await client().get(done.location)).body;
  assert.match(page, /IT60 X054 2811 1010 0000 0123 456/);
  assert.match(page, /24,30.€/);
  assert.ok(page.includes('&lt;b&gt;rotto') && !page.includes('<b>rotto'));
  assert.equal((await client().get('/shop/ordine/inventato/')).status, 404);

  const o = await one('SELECT * FROM orders');
  assert.match((await a.get(`/admin/ordini/${o.id}`)).body, /Via Prova 1/);
  await a.post(`/admin/ordini/${o.id}`, { status: 'spedito', paid: '1', tracking: 'BRT 123' });
  const after = (await client().get(done.location)).body;
  assert.match(after, /Spedito/); assert.match(after, /BRT 123/); assert.ok(!after.includes('IT60'), 'pagato: IBAN non più mostrato');
  await a.post('/admin/prezzi', { [`price_${p.id}`]: '99,00', [`sale_${p.id}`]: '' });
  assert.match((await client().get(done.location)).body, /24,30.€/, 'i prezzi dell’ordine non cambiano');
  await a.post(`/admin/ordini/${o.id}/annulla`, {});
  await a.post(`/admin/ordini/${o.id}/annulla`, {});
  assert.equal((await product('crema-pistacchio%')).stock, 5, 'rimesso in giacenza una volta sola');
  await a.post(`/admin/ordini/${o.id}`, { status: 'ricevuto' });
  assert.equal((await one('SELECT status FROM orders WHERE id = $1', [o.id])).status, 'annullato');
});

test('contrassegno con supplemento, spedizione gratuita, alcolici e fattura', async () => {
  const wine = await product('barolo%');
  const c = client();
  await c.post('/shop/cart/add', { product: wine.id, quantity: 2 }); // 78,00 € supera la soglia di 60
  const data = await buyer({ payment: 'contrassegno', invoice: '1', vat_number: '12345678901' });
  assert.match((await c.post('/shop/checkout/riepilogo', data)).body, /Ragione sociale: campo obbligatorio/);
  const ok = { ...data, company: 'Prova srl', sdi_code: 'ABC1234' };
  const review = (await c.post('/shop/checkout/riepilogo', ok)).body;
  assert.match(review, /name="total" value="8100"/);
  assert.match(review, /name="adult"/);
  assert.equal((await c.post('/shop/checkout/conferma', { ...ok, terms: '1', total: '8100' })).status, 422, 'serve la maggiore età');
  assert.match((await c.post('/shop/checkout/conferma', { ...ok, terms: '1', adult: '1', total: '8100' })).location, /nuovo=1/);
});

test('ritiro in negozio da cliente registrato, ordine nel suo account', async () => {
  const c = client();
  await c.post('/shop/my-account/register', { account_type: 'privato', first_name: 'Ugo', last_name: 'Prova', birth_date: '1980-05-01', phone: '06 1234567', address: 'Via Vera', street_no: '9', zip: '00186', city: 'Roma', province: 'Roma', country: 'Italia', email: 'ugo@example.test', password: 'password-lunga', password2: 'password-lunga', privacy: '1' });
  const p = await one('SELECT id FROM products WHERE price_cents = 200');
  await c.post('/shop/cart/add', { product: p.id });
  const form = (await c.get('/shop/checkout/')).body;
  assert.match(form, /value="Via Vera"/); assert.match(form, /value="RM" selected/);
  const data = await buyer({ shipping: String((await pickup()).id), address: '', zip: '', city: '', province: '', payment: 'negozio' });
  await c.post('/shop/checkout/riepilogo', data);
  const r = await c.post('/shop/checkout/conferma', { ...data, terms: '1', total: '200' });
  assert.match(r.location, /nuovo=1/);
  assert.match((await c.get('/shop/my-account/')).body, /I tuoi ordini/);
  const u = await one(`SELECT id FROM customers WHERE email = 'ugo@example.test'`);
  await a.post(`/admin/clienti/${u.id}/elimina`, {});
  assert.equal((await one('SELECT count(*)::int AS n FROM orders WHERE pickup')).n, 1, 'l’ordine resta se il cliente viene eliminato');
});

test('articolo esaurito nel frattempo: nessun ordine', async () => {
  const p = await product('riso-acquerello%');
  const c = client();
  await c.post('/shop/cart/add', { product: p.id });
  const before = (await one('SELECT count(*)::int AS n FROM orders')).n;
  await db.query('UPDATE products SET stock = 0 WHERE id = $1', [p.id]);
  await c.post('/shop/checkout/conferma', { ...await buyer(), terms: '1', total: '2130' });
  assert.equal((await one('SELECT count(*)::int AS n FROM orders')).n, before);
});

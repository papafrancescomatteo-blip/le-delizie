import { text, toInt, isEmail, effective, canBuy, HttpError } from './util.js';
import { newToken } from './auth.js';

export const STATUS = { ricevuto: 'Ricevuto', preparazione: 'In preparazione', pronto: 'Pronto per il ritiro',
  spedito: 'Spedito', completato: 'Completato', annullato: 'Annullato' };

/** Metodi di pagamento: dove valgono e come si chiamano */
export const PAYMENTS = {
  bonifico: { label: 'Bonifico bancario', hint: 'Dopo l’ordine ti mostriamo i dati per il bonifico.', ship: true, pickup: true },
  contrassegno: { label: 'Contrassegno', hint: 'Paghi in contanti al corriere.', ship: true, pickup: false },
  negozio: { label: 'Pagamento in negozio', hint: 'Paghi quando ritiri l’ordine.', ship: false, pickup: true },
};
export const fits = (paymentId, method) => PAYMENTS[paymentId][method.pickup ? 'pickup' : 'ship'];

const LIST = 'AG Agrigento,AL Alessandria,AN Ancona,AO Aosta,AR Arezzo,AP Ascoli Piceno,AT Asti,AV Avellino,BA Bari,BT Barletta-Andria-Trani,BL Belluno,BN Benevento,BG Bergamo,BI Biella,BO Bologna,BZ Bolzano,BS Brescia,BR Brindisi,CA Cagliari,CL Caltanissetta,CB Campobasso,CE Caserta,CT Catania,CZ Catanzaro,CH Chieti,CO Como,CS Cosenza,CR Cremona,KR Crotone,CN Cuneo,EN Enna,FM Fermo,FE Ferrara,FI Firenze,FG Foggia,FC Forlì-Cesena,FR Frosinone,GE Genova,GO Gorizia,GR Grosseto,IM Imperia,IS Isernia,AQ L’Aquila,SP La Spezia,LT Latina,LE Lecce,LC Lecco,LI Livorno,LO Lodi,LU Lucca,MC Macerata,MN Mantova,MS Massa-Carrara,MT Matera,ME Messina,MI Milano,MO Modena,MB Monza e Brianza,NA Napoli,NO Novara,NU Nuoro,OR Oristano,PD Padova,PA Palermo,PR Parma,PV Pavia,PG Perugia,PU Pesaro e Urbino,PE Pescara,PC Piacenza,PI Pisa,PT Pistoia,PN Pordenone,PZ Potenza,PO Prato,RG Ragusa,RA Ravenna,RC Reggio Calabria,RE Reggio Emilia,RI Rieti,RN Rimini,RM Roma,RO Rovigo,SA Salerno,SS Sassari,SV Savona,SI Siena,SR Siracusa,SO Sondrio,SU Sud Sardegna,TA Taranto,TE Teramo,TR Terni,TO Torino,TP Trapani,TN Trento,TV Treviso,TS Trieste,UD Udine,VA Varese,VE Venezia,VB Verbano-Cusio-Ossola,VC Vercelli,VR Verona,VV Vibo Valentia,VI Vicenza,VT Viterbo';
export const PROVINCES = new Map(LIST.split(',').map((p) => [p.slice(0, 2), p.slice(3)]));
/** "rm", "Roma" → "RM"; sconosciuta → "" */
export const provinceCode = (v) => {
  const s = String(v ?? '').trim().toLowerCase().replace(/'/g, '’');
  for (const [code, name] of PROVINCES) if (s === code.toLowerCase() || s === name.toLowerCase()) return code;
  return '';
};
/** "rm, ca" → { codes: ['RM','CA'], bad: [] } */
export const provinceList = (v) => {
  const parts = text(v, 600).split(/[\s,;]+/).filter(Boolean).map((p) => p.toUpperCase());
  return { codes: [...new Set(parts.filter((p) => PROVINCES.has(p)))], bad: parts.filter((p) => !PROVINCES.has(p)) };
};
const codes = (s) => (s ? s.split(' ') : []);
export const serves = (m, province) => m.pickup || ((!m.only_in || codes(m.only_in).includes(province)) && !codes(m.not_in).includes(province));
export const areaLabel = (m) => (m.pickup ? 'Ritiro in negozio' : m.only_in ? `Solo ${codes(m.only_in).join(', ')}` : m.not_in ? `Italia, tranne ${codes(m.not_in).join(', ')}` : 'Tutta Italia');

export async function getSettings(db) {
  return Object.fromEntries((await db.query('SELECT key, value FROM settings')).map((r) => [r.key, r.value]));
}
export const saveSettings = (db, values) => db.tx(async (q) => {
  for (const [k, v] of Object.entries(values)) {
    await q('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value', [k, String(v ?? '')]);
  }
});

export function validIban(v) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(v) || (v.startsWith('IT') && v.length !== 27)) return false;
  let rest = 0;
  for (const c of v.slice(4) + v.slice(0, 4)) for (const d of String(parseInt(c, 36))) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

/** Cosa si può scegliere in cassa adesso */
export async function checkoutOptions(db) {
  const settings = await getSettings(db);
  const payments = Object.keys(PAYMENTS).filter((p) => settings[`pay_${p}`] === '1' && (p !== 'bonifico' || settings.bank_iban));
  const methods = (await db.query('SELECT * FROM shipping_methods WHERE active ORDER BY position, id'))
    .filter((m) => payments.some((p) => fits(p, m)));
  return { settings, payments, methods, open: settings.orders_open === '1' && methods.length > 0 };
}

export const shippingCost = (m, goods) => (m.free_over_cents !== null && goods >= m.free_over_cents ? 0 : m.price_cents);
export function quote(goods, method, payment, settings) {
  const shipping = shippingCost(method, goods);
  const fee = payment === 'contrassegno' ? toInt(settings.cod_fee_cents) ?? 0 : 0;
  return { goods, shipping, fee, total: goods + shipping + fee };
}

const SIZES = { notes: 500, bill_address: 250, zip: 10, street_no: 12 };
export const CHECKOUT_FIELDS = ['first_name', 'last_name', 'email', 'phone', 'shipping', 'address', 'street_no', 'address_extra', 'zip', 'city',
  'province', 'notes', 'invoice', 'company', 'vat_number', 'tax_code', 'sdi_code', 'pec', 'bill_address', 'payment'];

export function readCheckout(body, { methods, payments }) {
  const d = Object.fromEntries(CHECKOUT_FIELDS.map((f) => [f, text(body[f], SIZES[f] ?? 120)]));
  const errors = [];
  const need = (f, label) => { if (!d[f]) errors.push(`${label}: campo obbligatorio`); };
  need('first_name', 'Nome'); need('last_name', 'Cognome');
  d.email = d.email.toLowerCase();
  if (!isEmail(d.email)) errors.push('Indirizzo email non valido');
  if (!/^\+?[\d\s./-]{6,20}$/.test(d.phone)) errors.push('Numero di telefono non valido');

  const method = methods.find((m) => String(m.id) === d.shipping);
  if (!method) errors.push('Scegli come ricevere l’ordine');
  else if (method.pickup) {
    for (const f of ['address', 'street_no', 'address_extra', 'zip', 'city', 'province']) d[f] = '';
  } else {
    need('address', 'Via / Piazza'); need('street_no', 'Numero civico'); need('city', 'Città');
    if (!/^\d{5}$/.test(d.zip)) errors.push('Il CAP ha 5 cifre');
    d.province = provinceCode(d.province);
    if (!d.province) errors.push('Scegli la provincia');
    else if (!serves(method, d.province)) errors.push(`“${method.name}” non è disponibile per la provincia di ${PROVINCES.get(d.province)}: scegli un’altra spedizione`);
  }
  if (!payments.includes(d.payment)) errors.push('Scegli come pagare');
  else if (method && !fits(d.payment, method)) errors.push(`${PAYMENTS[d.payment].label} non è disponibile con “${method.name}”`);

  for (const f of ['vat_number', 'tax_code', 'sdi_code']) d[f] = d[f].toUpperCase().replace(/\s/g, '');
  if (d.invoice === '1') {
    if (!d.vat_number && !d.tax_code) errors.push('Per la fattura serve il codice fiscale oppure la partita IVA');
    if (d.tax_code && !/^([A-Z0-9]{16}|\d{11})$/.test(d.tax_code)) errors.push('Codice fiscale non valido');
    if (d.vat_number) {
      if (!/^([A-Z]{2}[A-Z0-9]{2,13}|\d{11})$/.test(d.vat_number)) errors.push('Partita IVA non valida');
      need('company', 'Ragione sociale');
      if (!d.sdi_code && !d.pec) errors.push('Per la fattura elettronica serve il codice SDI oppure la PEC');
    }
    if (d.sdi_code && !/^[A-Z0-9]{6,7}$/.test(d.sdi_code)) errors.push('Codice SDI non valido (6 o 7 caratteri)');
    if (d.pec && !isEmail(d.pec)) errors.push('Indirizzo PEC non valido');
    if (method?.pickup && !d.bill_address) errors.push('Per la fattura scrivi l’indirizzo di fatturazione');
  } else {
    for (const f of ['invoice', 'company', 'vat_number', 'tax_code', 'sdi_code', 'pec', 'bill_address']) d[f] = '';
  }
  return { data: d, errors, method };
}

/** Crea l'ordine, scala le giacenze e svuota il carrello: o tutto o niente. */
export function placeOrder(db, { cartId, customerId, data, method, settings, seenTotal }) {
  return db.tx(async (q) => {
    // Il blocco sul carrello impedisce che un doppio clic crei due ordini
    if (!(await q('SELECT id FROM carts WHERE id = $1 FOR UPDATE', [cartId])).length) throw new HttpError(409, 'Il carrello è vuoto.');
    const items = await q(`SELECT p.*, i.quantity FROM cart_items i JOIN products p ON p.id = i.product_id
      WHERE i.cart_id = $1 ORDER BY p.id FOR UPDATE OF p`, [cartId]);
    if (!items.length) throw new HttpError(409, 'Il carrello è vuoto: se hai già confermato, l’ordine è stato registrato.');
    for (const i of items) {
      if (!canBuy(i) || (i.stock !== null && i.stock < i.quantity)) throw new HttpError(409, `“${i.name}” non è più disponibile nella quantità scelta. Correggi il carrello e riprova.`);
    }
    const sum = quote(items.reduce((s, i) => s + effective(i) * i.quantity, 0), method, data.payment, settings);
    if (sum.total !== seenTotal) throw new HttpError(409, 'Nel frattempo prezzi o spedizione sono cambiati. Torna alla cassa e controlla il nuovo totale.');
    const token = newToken();
    const [o] = await q(`INSERT INTO orders (token, customer_id, email, customer_name, details, shipping_name, pickup, payment, goods_cents, shipping_cents, fee_cents, total_cents)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
    [token, customerId ?? null, data.email, `${data.first_name} ${data.last_name}`, JSON.stringify(data), method.name, method.pickup, data.payment, sum.goods, sum.shipping, sum.fee, sum.total]);
    for (const i of items) {
      await q('INSERT INTO order_items (order_id, product_id, sku, name, unit_cents, vat_rate, quantity) VALUES ($1, $2, $3, $4, $5, $6, $7)',
        [o.id, i.id, i.sku, i.name, effective(i), i.vat_rate, i.quantity]);
      await q('UPDATE products SET stock = stock - $2 WHERE id = $1 AND stock IS NOT NULL', [i.id, i.quantity]);
    }
    await q('DELETE FROM cart_items WHERE cart_id = $1', [cartId]);
    return token;
  });
}

/** Cambia stato; l'annullamento rimette gli articoli in giacenza ed è definitivo. */
export function setStatus(db, id, status) {
  return db.tx(async (q) => {
    const [o] = await q('SELECT status FROM orders WHERE id = $1 FOR UPDATE', [id]);
    if (!o || o.status === status) return;
    if (o.status === 'annullato') throw new HttpError(409, 'Un ordine annullato non si può riaprire.');
    if (status === 'annullato') {
      await q(`UPDATE products p SET stock = p.stock + i.quantity FROM order_items i WHERE i.order_id = $1 AND i.product_id = p.id AND p.stock IS NOT NULL`, [id]);
    }
    await q('UPDATE orders SET status = $2, updated_at = now() WHERE id = $1', [id, status]);
  });
}

export const orderNumber = (o) => `DLZ-${1000 + o.id}`;
export const ORDER_COLUMNS = `*, to_char(created_at AT TIME ZONE 'Europe/Rome', 'DD/MM/YYYY HH24:MI') AS created, to_char(paid_at AT TIME ZONE 'Europe/Rome', 'DD/MM/YYYY') AS paid`;
export const orderItems = (db, id) => db.query('SELECT * FROM order_items WHERE order_id = $1 ORDER BY id', [id]);

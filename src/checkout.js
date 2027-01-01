import { html, money, toInt, effective, canBuy, HttpError } from './util.js';
import { limiter } from './auth.js';
import { PAYMENTS, PROVINCES, STATUS, CHECKOUT_FIELDS, ORDER_COLUMNS, areaLabel, checkoutOptions, getSettings, orderItems, orderNumber,
  placeOrder, provinceCode, quote, readCheckout, shippingCost } from './orders.js';

const PHONE = html`<a href="tel:+390664003490">06.64003490</a>`;

/** Cassa, conferma e pagina dell'ordine */
export function addCheckout(r, { db, send, loadCart }) {
  const orderLimit = limiter(10, 60 * 60_000);

  const hasAlcohol = async (cart) => cart.items.length > 0 && (await db.query(`SELECT 1 FROM product_categories pc JOIN categories c ON c.id = pc.category_id
    LEFT JOIN categories k ON k.id = c.parent_id WHERE pc.product_id = ANY($1::int[]) AND 'la-cantina' IN (c.slug, k.slug) LIMIT 1`, [cart.items.map((i) => i.id)])).length > 0;

  const lines = (items) => items.map((i) => html`<li><span>${i.quantity} × ${i.name}</span><span>${i.unit_cents !== undefined ? money(i.unit_cents * i.quantity) : canBuy(i) ? money(effective(i) * i.quantity) : 'Non disponibile'}</span></li>`);
  const totals = (t, name) => html`<li><span>${name}</span><span>${t.shipping ? money(t.shipping) : 'Gratis'}</span></li>${t.fee ? html`<li><span>Supplemento contrassegno</span><span>${money(t.fee)}</span></li>` : ''}
    <li class="tot"><span>Totale, IVA inclusa</span><span>${money(t.total)}</span></li>`;
  const destination = (d, pickup) => (pickup ? html`Via dei Banchi Vecchi 33/34, Roma`
    : html`${d.address} ${d.street_no}${d.address_extra ? html`, ${d.address_extra}` : ''}<br>${d.zip} ${d.city} (${d.province})`);
  const invoice = (d) => (d.invoice === '1' ? html`<h2>Fattura</h2><p>${d.company ? html`${d.company}<br>` : ''}${d.vat_number ? html`P. IVA ${d.vat_number}<br>` : ''}${d.tax_code ? html`C.F. ${d.tax_code}<br>` : ''}${d.sdi_code ? html`SDI ${d.sdi_code}<br>` : ''}${d.pec ? html`PEC ${d.pec}<br>` : ''}${d.bill_address}</p>` : '');

  const prefill = async (req) => {
    const [c] = req.customerId ? await db.query('SELECT * FROM customers WHERE id = $1', [req.customerId]) : [];
    if (!c) return {};
    return { ...c, province: provinceCode(c.province), notes: c.delivery_notes, invoice: c.account_type === 'azienda' ? '1' : '',
      bill_address: c.bill_address ? `${c.bill_address} ${c.bill_street_no}, ${c.bill_zip} ${c.bill_city} (${c.bill_province})` : '' };
  };

  const formPage = async (req, res, { cart, opts, data, errors = [] }) => {
    const v = data ?? await prefill(req);
    const input = (name, label, { type = 'text', req: must, auto, max = 120, cls = '' } = {}) => html`<label class="${cls}">${label} <input type="${type}" name="${name}" value="${v[name] ?? ''}" maxlength="${max}" ${auto ? html`autocomplete="${auto}"` : ''} ${must ? html`required` : ''}></label>`;
    const blocked = cart.items.some((i) => !i.ok);
    const chosen = opts.methods.length === 1 ? String(opts.methods[0].id) : v.shipping;
    const fee = toInt(opts.settings.cod_fee_cents);
    if (errors.length) res.status(422);
    await send(req, res, { title: 'Cassa', body: html`<h1>Cassa</h1>
      ${errors.length ? html`<div class="error" role="alert"><p>Controlla questi dati:</p><ul>${errors.map((e) => html`<li>${e}</li>`)}</ul></div>` : ''}
      <div class="checkout">${opts.open ? html`<form method="post" action="/shop/checkout/riepilogo" data-profile data-checkout>
        ${req.customerId ? '' : html`<p class="notice">Hai già un account? <a href="/shop/my-account/">Accedi</a> e troverai i tuoi dati già compilati. Puoi anche ordinare senza registrarti.</p>`}
        <fieldset><legend>I tuoi dati</legend>${input('first_name', 'Nome *', { req: true, auto: 'given-name' })}${input('last_name', 'Cognome *', { req: true, auto: 'family-name' })}
          ${input('email', 'Email *', { type: 'email', req: true, auto: 'email' })}${input('phone', 'Telefono *', { type: 'tel', req: true, auto: 'tel', max: 20 })}</fieldset>
        <fieldset class="choices"><legend>Come vuoi ricevere l’ordine</legend>${opts.methods.map((m) => html`<label class="choice" data-only="${m.only_in}" data-not="${m.not_in}"><input type="radio" name="shipping" value="${m.id}" data-pickup="${m.pickup ? '1' : '0'}" ${chosen === String(m.id) ? html`checked` : ''} required>
          <span><b>${m.name}</b>${m.description ? html`<br>${m.description}` : ''}<small>${m.pickup ? '' : areaLabel(m)}${m.free_over_cents !== null && m.price_cents ? html`. Gratis da ${money(m.free_over_cents)}` : ''}</small></span><strong>${shippingCost(m, cart.total) ? money(shippingCost(m, cart.total)) : 'Gratis'}</strong></label>`)}</fieldset>
        <fieldset data-for="ship"><legend>Indirizzo di spedizione</legend>${input('address', 'Via / Piazza *', { auto: 'address-line1' })}${input('street_no', 'Numero civico *', { max: 12 })}
          ${input('address_extra', 'Scala, interno, citofono', { cls: 'full', auto: 'address-line2' })}${input('zip', 'CAP *', { auto: 'postal-code', max: 5 })}${input('city', 'Città *', { auto: 'address-level2' })}
          <label class="full">Provincia * <select name="province"><option value="">Scegli…</option>${[...PROVINCES].map(([code, name]) => html`<option value="${code}" ${v.province === code ? html`selected` : ''}>${name} (${code})</option>`)}</select></label></fieldset>
        <fieldset><legend>Indicazioni per la consegna</legend><label class="full">Orari, portineria, messaggio per un regalo <textarea name="notes" rows="3" maxlength="500">${v.notes ?? ''}</textarea></label></fieldset>
        <fieldset class="choices"><legend>Come vuoi pagare</legend>${opts.payments.map((p) => html`<label class="choice" ${PAYMENTS[p].ship ? (PAYMENTS[p].pickup ? '' : html`data-for="ship"`) : html`data-for="pickup"`}><input type="radio" name="payment" value="${p}" ${v.payment === p || opts.payments.length === 1 ? html`checked` : ''} required>
          <span><b>${PAYMENTS[p].label}</b><br>${PAYMENTS[p].hint}</span>${p === 'contrassegno' && fee ? html`<strong>+ ${money(fee)}</strong>` : ''}</label>`)}</fieldset>
        <label class="check"><input type="checkbox" name="invoice" value="1" ${v.invoice === '1' ? html`checked` : ''}> Voglio la fattura</label>
        <fieldset data-if="invoice=1"><legend>Dati per la fattura</legend>${input('company', 'Ragione sociale (aziende)')}${input('vat_number', 'Partita IVA (aziende)', { max: 15 })}${input('tax_code', 'Codice fiscale', { max: 16 })}${input('sdi_code', 'Codice SDI', { max: 7 })}
          ${input('pec', 'PEC', { type: 'email' })}${input('bill_address', 'Indirizzo di fatturazione, se diverso', { max: 250 })}</fieldset>
        <button ${blocked ? html`disabled` : ''}>Vai al riepilogo</button></form>`
        : html`<section><h2>Ordini online non ancora aperti</h2><p>Per ordinare adesso chiamaci allo ${PHONE} o scrivici dalla pagina <a href="/shop/contatti-2/">Contatti</a>. Il tuo carrello resta salvato.</p></section>`}
      <section class="summary"><h2>Il tuo ordine</h2><ul>${lines(cart.items)}<li class="tot"><span>Totale articoli</span><span>${money(cart.total)}</span></li></ul>
        ${blocked ? html`<p class="out">Alcuni articoli non sono più disponibili nella quantità scelta. <a href="/shop/cart/">Correggi il carrello</a></p>` : ''}
        ${opts.settings.checkout_note ? html`<p class="pre">${opts.settings.checkout_note}</p>` : ''}<p><a href="/shop/cart/">Modifica il carrello</a></p></section></div>` });
  };

  /** Carrello e opzioni, oppure rimanda al carrello se vuoto */
  const start = async (req, res) => {
    const [cart, opts] = await Promise.all([loadCart(req), checkoutOptions(db)]);
    if (!cart.items.length) { res.redirect(303, '/shop/cart/'); return null; }
    return { cart, opts };
  };

  r.get('/checkout', async (req, res) => {
    const s = await start(req, res);
    if (s) await formPage(req, res, s);
  });
  r.post('/checkout/modifica', async (req, res) => {
    const s = await start(req, res);
    if (s) await formPage(req, res, { ...s, data: req.body });
  });

  const review = async (req, res, { cart, opts, data, method, error }) => {
    const t = quote(cart.total, method, data.payment, opts.settings);
    const alcohol = !req.customerId && await hasAlcohol(cart); // i clienti registrati hanno già dichiarato la data di nascita
    const hidden = CHECKOUT_FIELDS.map((f) => html`<input type="hidden" name="${f}" value="${data[f]}">`);
    if (error) res.status(422);
    await send(req, res, { title: 'Riepilogo ordine', body: html`<h1>Controlla e conferma</h1>${error ? html`<p class="error" role="alert">${error}</p>` : ''}<div class="checkout">
      <section class="recap"><h2>${method.pickup ? 'Ritiro' : 'Spedizione'}</h2><p>${data.first_name} ${data.last_name}<br>${destination(data, method.pickup)}<br>${data.phone}, ${data.email}</p><p>${method.name}${method.description ? html`: ${method.description}` : ''}</p>
        ${data.notes ? html`<h2>Indicazioni</h2><p class="pre">${data.notes}</p>` : ''}<h2>Pagamento</h2><p>${PAYMENTS[data.payment].label}. ${PAYMENTS[data.payment].hint}</p>${invoice(data)}
        <form method="post" action="/shop/checkout/modifica">${hidden}<button class="ghost">Modifica i dati</button></form></section>
      <section class="summary"><h2>Il tuo ordine</h2><ul>${lines(cart.items)}${totals(t, method.name)}</ul>
        <form method="post" action="/shop/checkout/conferma">${hidden}<input type="hidden" name="total" value="${t.total}">
          <label class="check"><input type="checkbox" name="terms" value="1" required> Accetto le <a href="/shop/condizioni/" target="_blank">condizioni di vendita</a> e ho letto l’<a href="/shop/privacy/" target="_blank">informativa sulla privacy</a></label>
          ${alcohol ? html`<label class="check"><input type="checkbox" name="adult" value="1" required> Dichiaro di avere almeno 18 anni: l’ordine contiene alcolici</label>` : ''}
          <button>Ordina e paga ${money(t.total)}</button><p class="small">Confermando l’ordine ti impegni a pagare l’importo indicato.</p></form></section></div>` });
  };
  const validate = async (req, res) => {
    const s = await start(req, res);
    if (!s) return null;
    if (!s.opts.open || s.cart.items.some((i) => !i.ok)) { await formPage(req, res, { ...s, data: req.body }); return null; }
    const { data, errors, method } = readCheckout(req.body, s.opts);
    if (errors.length) { await formPage(req, res, { ...s, data, errors }); return null; }
    return { ...s, data, method };
  };
  r.post('/checkout/riepilogo', async (req, res) => {
    const s = await validate(req, res);
    if (s) await review(req, res, s);
  });
  r.get(['/checkout/riepilogo', '/checkout/modifica', '/checkout/conferma'], (req, res) => res.redirect(303, '/shop/checkout/'));
  r.post('/checkout/conferma', async (req, res) => {
    const s = await validate(req, res);
    if (!s) return;
    if (req.body.terms !== '1') return review(req, res, { ...s, error: 'Per ordinare devi accettare le condizioni di vendita.' });
    if (!req.customerId && req.body.adult !== '1' && await hasAlcohol(s.cart)) return review(req, res, { ...s, error: 'L’ordine contiene alcolici: conferma di avere almeno 18 anni.' });
    if (orderLimit.blocked(req.ip)) throw new HttpError(429, 'Hai già inviato molti ordini. Riprova tra un’ora oppure chiamaci.');
    const token = await placeOrder(db, { cartId: s.cart.id, customerId: req.customerId, data: s.data, method: s.method, settings: s.opts.settings, seenTotal: toInt(req.body.total) });
    orderLimit.hit(req.ip);
    res.redirect(303, `/shop/ordine/${token}/?nuovo=1`);
  });

  // Il codice nell'indirizzo è segreto e non indovinabile: vale come chiave per chi ha ordinato senza account
  r.get('/ordine/:token', async (req, res) => {
    const [o] = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE token = $1`, [req.params.token]);
    if (!o) throw new HttpError(404, 'Ordine non trovato');
    const [items, s] = await Promise.all([orderItems(db, o.id), getSettings(db)]);
    const d = o.details;
    const due = !o.paid_at && o.status !== 'annullato';
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
    await send(req, res, { title: `Ordine ${orderNumber(o)}`, notice: req.query.nuovo === '1' ? 'Grazie, abbiamo ricevuto il tuo ordine! Salva l’indirizzo di questa pagina: qui puoi seguirlo.' : '', body: html`
      <h1>Ordine ${orderNumber(o)}</h1><div class="checkout"><section class="recap"><p class="state">${STATUS[o.status]}</p><p>Ordinato il ${o.created}. ${o.paid_at ? `Pagamento ricevuto il ${o.paid}.` : due ? 'Da pagare.' : ''}</p>
        ${o.tracking ? html`<h2>Tracciamento</h2><p>${o.tracking}</p>` : ''}
        ${due && o.payment === 'bonifico' ? html`<h2>Dati per il bonifico</h2><dl class="bank"><dt>Intestatario</dt><dd>${s.bank_holder}</dd>${s.bank_name ? html`<dt>Banca</dt><dd>${s.bank_name}</dd>` : ''}<dt>IBAN</dt><dd>${(s.bank_iban ?? '').replace(/(.{4})(?=.)/g, '$1 ')}</dd>${s.bank_bic ? html`<dt>BIC / SWIFT</dt><dd>${s.bank_bic}</dd>` : ''}<dt>Importo</dt><dd>${money(o.total_cents)}</dd><dt>Causale</dt><dd>Ordine ${orderNumber(o)}</dd></dl>${s.bank_note ? html`<p class="pre">${s.bank_note}</p>` : ''}`
        : html`<h2>Pagamento</h2><p>${PAYMENTS[o.payment].label}${due ? html`. ${PAYMENTS[o.payment].hint}` : ''}</p>`}
        <h2>${o.pickup ? 'Ritiro' : 'Spedizione'}</h2><p>${o.customer_name}<br>${destination(d, o.pickup)}</p>${d.notes ? html`<p class="pre">${d.notes}</p>` : ''}${invoice(d)}
        <p>Per qualsiasi domanda chiamaci allo ${PHONE}.</p></section>
      <section class="summary"><h2>Articoli</h2><ul>${lines(items)}${totals({ shipping: o.shipping_cents, fee: o.fee_cents, total: o.total_cents }, o.shipping_name)}</ul></section></div>` });
  });

  r.get('/condizioni', async (req, res) => {
    const { methods, payments } = await checkoutOptions(db);
    await send(req, res, { title: 'Condizioni di vendita', body: html`<div class="prose"><h1>Condizioni di vendita</h1>
      <h2>Venditore</h2><p>Delizie snc di Federico Gasbarra e Mauro Massimi, Via dei Banchi Vecchi 33/34, Roma. C.F. e P. IVA 12486571008. Tel. ${PHONE}, <a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a>.</p>
      <h2>Prezzi e ordini</h2><p>I prezzi sono in euro e comprendono l’IVA. Spedizione ed eventuali supplementi sono indicati prima della conferma. Il contratto si conclude quando confermi l’ordine e ne ricevi il numero. Se un articolo non fosse disponibile ti avvisiamo e rimborsiamo quanto pagato.</p>
      <h2>Alcolici</h2><p>La vendita di alcolici è riservata a chi ha almeno 18 anni.</p>
      <h2>Spedizione e ritiro</h2>${methods.length ? html`<ul>${methods.map((m) => html`<li>${m.name} (${areaLabel(m)}): ${m.price_cents ? money(m.price_cents) : 'gratis'}${m.free_over_cents !== null && m.price_cents ? html`, gratis da ${money(m.free_over_cents)}` : ''}</li>`)}</ul>` : html`<p>Le modalità disponibili sono indicate in cassa.</p>`}
      <h2>Pagamento</h2><p>${payments.length ? payments.map((p) => PAYMENTS[p].label).join(', ') : 'I metodi disponibili sono indicati in cassa'}. Gli ordini con bonifico vengono preparati dopo l’accredito.</p>
      <h2>Diritto di recesso</h2><p>Se acquisti come consumatore puoi recedere entro 14 giorni dalla consegna, senza motivazione, scrivendo a <a href="mailto:info@deliziesnc.it">info@deliziesnc.it</a>. Il recesso è escluso per i prodotti che rischiano di deteriorarsi o scadere rapidamente e per quelli sigillati, aperti dopo la consegna, che non si possono restituire per motivi igienici. Ti rimborsiamo entro 14 giorni dalla comunicazione; le spese di restituzione sono a tuo carico.</p>
      <h2>Garanzia e reclami</h2><p>Se un prodotto arriva danneggiato o non conforme, contattaci con il numero d’ordine e una foto. Restano validi i diritti previsti dal Codice del consumo.</p></div>` });
  });
}

/** Elenco ordini nella pagina del cliente */
export async function customerOrders(db, customerId) {
  const rows = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE customer_id = $1 ORDER BY id DESC LIMIT 50`, [customerId]);
  return rows.length ? html`<section class="box"><h2>I tuoi ordini</h2><div class="scroll"><table class="list"><thead><tr><th>Ordine</th><th>Data</th><th>Stato</th><th>Totale</th></tr></thead><tbody>
    ${rows.map((o) => html`<tr><td><a href="/shop/ordine/${o.token}/">${orderNumber(o)}</a></td><td>${o.created}</td><td>${STATUS[o.status]}</td><td>${money(o.total_cents)}</td></tr>`)}</tbody></table></div></section>` : '';
}

import { html, money, moneyInput, parseMoney, text, toInt } from './util.js';
import { PAYMENTS, STATUS, ORDER_COLUMNS, areaLabel, checkoutOptions, fits, getSettings, orderItems, orderNumber, provinceList,
  saveSettings, setStatus, validIban } from './orders.js';
import { badge, chips, empty, paidBadge, panel, saveBar, statusBadge, toggle } from './admin-ui.js';

/** Ordini, spedizioni e pagamenti nell'area amministrativa */
export function addOrderAdmin(r, { db, send, need }) {
  // ---- ordini ----
  r.get('/ordini', async (req, res) => {
    const state = Object.hasOwn(STATUS, req.query.stato ?? '') ? req.query.stato : '';
    const unpaid = req.query.pagamento === 'da-pagare';
    const q = text(req.query.q, 80);
    const number = toInt(/^(?:dlz-)?(\d+)$/i.exec(q)?.[1]);
    const rows = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE ($1 = '' OR status = $1) AND (NOT $2 OR (paid_at IS NULL AND status <> 'annullato'))
      AND ($3 = '' OR id = $4 OR customer_name ILIKE '%' || $5 || '%' OR email ILIKE '%' || $5 || '%') ORDER BY id DESC LIMIT 200`,
    [state, unpaid, q, number === null ? 0 : number - 1000, q.replace(/[\\%_]/g, '\\$&')]);
    const tally = new Map((await db.query('SELECT status, count(*)::int AS n FROM orders GROUP BY status')).map((x) => [x.status, x.n]));
    const [{ n: toPay }] = await db.query(`SELECT count(*)::int AS n FROM orders WHERE paid_at IS NULL AND status <> 'annullato'`);
    const total = [...tally.values()].reduce((a, b) => a + b, 0);
    send(req, res, { title: 'Ordini', lead: 'Apri un ordine per prepararlo, segnare il pagamento o scrivere il codice di spedizione.', body: html`
      <form class="filter"><label class="grow">Cerca <input type="search" name="q" value="${q}" placeholder="Numero d’ordine, nome o email"></label><button class="ghost">Cerca</button>${q ? html`<a class="reset" href="?">Togli i filtri</a>` : ''}</form>
      ${chips('Filtra gli ordini', [['?', 'Tutti', total, !state && !unpaid && !q], ['?pagamento=da-pagare', 'Da pagare', toPay, unpaid], ...Object.entries(STATUS).map(([k, l]) => [`?stato=${k}`, l, tally.get(k) ?? 0, state === k]).filter(([, , n, on]) => n || on)])}
      ${rows.length ? html`<div class="scroll"><table class="rows"><thead><tr><th>Ordine</th><th>Cliente</th><th>Consegna</th><th>Totale</th><th>Pagamento</th><th>Stato</th></tr></thead><tbody>
      ${rows.map((o) => html`<tr><td class="main"><a href="/admin/ordini/${o.id}">${orderNumber(o)}</a><small>${o.created}</small></td><td data-l="Cliente">${o.customer_name}</td><td data-l="Consegna">${o.shipping_name}</td><td data-l="Totale" class="nowrap"><b>${money(o.total_cents)}</b></td><td data-l="Pagamento"><div>${paidBadge(o)}<small>${PAYMENTS[o.payment].label}</small></div></td><td data-l="Stato">${statusBadge(o)}</td></tr>`)}</tbody></table></div>`
    : total ? empty('Nessun ordine trovato', html`Prova con un’altra ricerca oppure <a href="?">vedi tutti gli ordini</a>.`) : empty('Ancora nessun ordine', 'Gli acquisti fatti sul sito arrivano qui.')}` });
  });

  r.get('/ordini/:id', async (req, res) => {
    const o = await need(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1`, req.params.id);
    const items = await orderItems(db, o.id);
    const d = o.details;
    const closed = o.status === 'annullato';
    const path = ['ricevuto', 'preparazione', o.pickup ? 'pronto' : 'spedito', 'completato'];
    if (!closed && !path.includes(o.status)) path.splice(3, 0, o.status);
    const facts = (list) => html`<dl class="details">${list.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;
    const invoice = d.invoice === '1' && facts([['Intestatario', d.company || o.customer_name], ['Partita IVA', d.vat_number], ['Codice fiscale', d.tax_code], ['Codice SDI', d.sdi_code], ['PEC', d.pec], ['Indirizzo', d.bill_address]]);
    send(req, res, { title: `Ordine ${orderNumber(o)}`, crumb: ['/admin/ordini', 'Ordini'], lead: html`${o.created} ${statusBadge(o)}${paidBadge(o)}`,
      action: html`<a class="btn ghost" href="/shop/ordine/${o.token}/" target="_blank" rel="noopener">Pagina del cliente</a>`, body: html`
      <form method="post" action="/admin/ordini/${o.id}" data-watch>
      ${closed ? html`<p class="err">Ordine annullato: gli articoli sono tornati in magazzino.</p>` : panel('A che punto è', html`<div class="track">${path.map((k) => html`<label class="${path.indexOf(k) <= path.indexOf(o.status) ? 'past' : ''}"><input type="radio" name="status" value="${k}" ${o.status === k ? html`checked` : ''}><span>${STATUS[k]}</span></label>`)}</div>`, 'Tocca la fase e salva: il cliente la vede nella sua pagina.')}
      <div class="cols spaced"><div class="stack">
        ${panel('Articoli', html`<ul class="bill">${items.map((i) => html`<li><b>${i.quantity} ×</b><span>${i.name}<small>${i.sku}, ${money(i.unit_cents)} l’uno${i.vat_rate === null ? '' : `, IVA ${i.vat_rate}%`}</small></span><b>${money(i.unit_cents * i.quantity)}</b></li>`)}
          <li><span>${o.shipping_name}</span><b>${o.shipping_cents ? money(o.shipping_cents) : 'Gratis'}</b></li>${o.fee_cents ? html`<li><span>Supplemento contrassegno</span><b>${money(o.fee_cents)}</b></li>` : ''}<li class="sum"><span>Totale</span><b>${money(o.total_cents)}</b></li></ul>`)}
        ${panel(o.pickup ? 'Ritiro in negozio' : 'Consegna', facts([['Cliente', o.customer_id ? html`<a href="/admin/clienti/${o.customer_id}">${o.customer_name}</a>` : `${o.customer_name} (ospite)`],
    ['Indirizzo', o.pickup ? '' : html`${d.address} ${d.street_no}${d.address_extra ? `, ${d.address_extra}` : ''}<br>${d.zip} ${d.city} (${d.province})`], ['Indicazioni', d.notes],
    ['Telefono', html`<a href="tel:${d.phone.replace(/[^\d+]/g, '')}">${d.phone}</a>`], ['Email', html`<a href="mailto:${o.email}?subject=Ordine ${orderNumber(o)}">${o.email}</a>`]]))}
        ${invoice ? panel('Fattura richiesta', invoice) : ''}
      </div><div class="stack">
        ${panel('Pagamento', html`<p>${PAYMENTS[o.payment].label}${o.paid_at ? `, pagato il ${o.paid}` : ''}</p>${toggle('paid', 'Pagamento ricevuto', o.paid_at)}`)}
        ${o.pickup ? html`<input type="hidden" name="tracking" value="${o.tracking}">` : panel('Spedizione', html`<label>Corriere e codice <input name="tracking" value="${o.tracking}" maxlength="200" placeholder="es. BRT 123456"><small>Lo vede anche il cliente</small></label>`)}
        ${panel('Nota per voi', html`<textarea name="admin_note" rows="3" maxlength="1000" aria-label="Nota per voi">${o.admin_note}</textarea>`, 'Il cliente non la vede.')}
      </div></div>${saveBar('Salva ordine')}</form>
      ${closed ? '' : html`<form class="away" method="post" action="/admin/ordini/${o.id}/annulla" data-confirm="Annullare questo ordine? Gli articoli tornano in giacenza e l’ordine non si può riaprire."><button class="danger">Annulla ordine</button><small>Non si può riaprire. Gli articoli tornano in magazzino.</small></form>`}` });
  });
  r.post('/ordini/:id', async (req, res) => {
    const o = await need('SELECT id, status FROM orders WHERE id = $1', req.params.id);
    const { status } = req.body;
    if (o.status !== 'annullato' && Object.hasOwn(STATUS, status ?? '') && status !== 'annullato') await setStatus(db, o.id, status);
    await db.query(`UPDATE orders SET paid_at = CASE WHEN $2 THEN COALESCE(paid_at, now()) END, tracking = $3, admin_note = $4, updated_at = now() WHERE id = $1`,
      [o.id, req.body.paid === '1', text(req.body.tracking), text(req.body.admin_note, 1000)]);
    res.redirect(303, `/admin/ordini/${o.id}?ok=salvato`);
  });
  r.post('/ordini/:id/annulla', async (req, res) => {
    const o = await need('SELECT id FROM orders WHERE id = $1', req.params.id);
    await setStatus(db, o.id, 'annullato');
    res.redirect(303, `/admin/ordini/${o.id}?ok=salvato`);
  });

  // ---- spedizioni ----
  r.get('/spedizioni', async (req, res) => {
    const rows = await db.query('SELECT * FROM shipping_methods ORDER BY position, id');
    send(req, res, { title: 'Spedizioni', lead: 'I modi in cui il cliente può ricevere l’ordine, e quanto costano.', action: html`<a class="btn" href="/admin/spedizioni/nuova">Nuova spedizione</a>`,
      body: rows.length ? html`<div class="methods">${rows.map((m) => html`<section class="card method ${m.active ? '' : 'off'}"><header><h2>${m.name}</h2>${m.active ? badge('Attiva', 'good') : badge('Spenta')}</header>
        <p class="cost">${m.price_cents ? money(m.price_cents) : 'Gratis'}</p><p>${m.free_over_cents === null || !m.price_cents ? '' : html`Gratis da ${money(m.free_over_cents)} di spesa<br>`}${areaLabel(m)}${m.description ? html`<br><span class="muted">${m.description}</span>` : ''}</p>
        <a class="btn ghost" href="/admin/spedizioni/${m.id}">Modifica</a></section>`)}</div>` : empty('Nessuna spedizione', 'Creane una per poter ricevere ordini.') });
  });
  const shippingEdit = (req, res, m, error) => {
    if (error) res.status(422);
    send(req, res, { title: m.id ? m.name || 'Spedizione' : 'Nuova spedizione', crumb: ['/admin/spedizioni', 'Spedizioni'], error, body: html`<form method="post" action="/admin/spedizioni/${m.id ?? 'nuova'}" class="stack narrow" data-watch>
      ${panel('Attivazione', html`${toggle('active', 'Attiva', m.active, 'I clienti possono sceglierla in cassa')}${toggle('pickup', 'È un ritiro in negozio', m.pickup, 'In cassa non viene chiesto l’indirizzo')}`)}
      ${panel('Nome e costo', html`<label>Nome * <input name="name" value="${m.name}" maxlength="80" placeholder="es. Corriere espresso" required></label>
        <label>Descrizione <input name="description" value="${m.description}" maxlength="200" placeholder="es. Consegna in 2-3 giorni lavorativi"></label>
        <div class="row"><label>Costo € * <input name="price" value="${m.price ?? moneyInput(m.price_cents)}" inputmode="decimal" placeholder="es. 7,90" required><small>0 = gratis</small></label>
        <label>Gratis da € <input name="free_over" value="${m.free ?? moneyInput(m.free_over_cents)}" inputmode="decimal" placeholder="es. 60,00"><small>Vuoto = si paga sempre</small></label></div>`)}
      ${panel('Dove consegnate', html`<label>Solo in queste province <input name="only_in" value="${m.only_in}" placeholder="es. RM" maxlength="600"></label>
        <label>Tranne queste province <input name="not_in" value="${m.not_in}" placeholder="es. CA NU OR SS SU" maxlength="600"></label>
        <label>Posizione in cassa <input class="num" type="number" name="position" min="0" max="9999" value="${m.position ?? 0}"><small>I numeri più bassi compaiono prima</small></label>`, 'Scrivi le sigle separate da uno spazio. Lascia vuoto per tutta Italia.')}
      ${saveBar(m.id ? 'Salva spedizione' : 'Crea spedizione')}</form>
      ${m.id ? html`<form class="away" method="post" action="/admin/spedizioni/${m.id}/elimina" data-confirm="Eliminare questa spedizione? Gli ordini già ricevuti non cambiano."><button class="danger">Elimina spedizione</button><small>Per sospenderla, spegni “Attiva”.</small></form>` : ''}` });
  };
  r.get('/spedizioni/nuova', (req, res) => shippingEdit(req, res, {}));
  r.get('/spedizioni/:id', async (req, res) => shippingEdit(req, res, await need('SELECT * FROM shipping_methods WHERE id = $1', req.params.id)));
  r.post('/spedizioni/:id', async (req, res) => {
    const b = req.body;
    const old = req.params.id === 'nuova' ? null : await need('SELECT * FROM shipping_methods WHERE id = $1', req.params.id);
    const price = parseMoney(b.price);
    const free = parseMoney(b.free_over);
    const only = provinceList(b.only_in);
    const not = provinceList(b.not_in);
    const m = { id: old?.id, name: text(b.name, 80), description: text(b.description), price: text(b.price), free: text(b.free_over), only_in: text(b.only_in, 600), not_in: text(b.not_in, 600),
      position: toInt(b.position) ?? 0, pickup: b.pickup === '1', active: b.active === '1' };
    const bad = [...only.bad, ...not.bad];
    const error = !m.name ? 'Il nome è obbligatorio' : price === undefined || price === null || free === undefined ? 'Costo non valido: usa per esempio 7,90'
      : bad.length ? `Sigle di provincia non riconosciute: ${bad.join(', ')}` : '';
    if (error) return shippingEdit(req, res, m, error);
    const vals = [m.name, m.description, price, free, only.codes.join(' '), not.codes.join(' '), m.position, m.pickup, m.active];
    if (old) await db.query('UPDATE shipping_methods SET name=$1, description=$2, price_cents=$3, free_over_cents=$4, only_in=$5, not_in=$6, position=$7, pickup=$8, active=$9 WHERE id=$10', [...vals, old.id]);
    else await db.query('INSERT INTO shipping_methods (name, description, price_cents, free_over_cents, only_in, not_in, position, pickup, active) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', vals);
    res.redirect(303, `/admin/spedizioni?ok=${old ? 'salvato' : 'creato'}`);
  });
  r.post('/spedizioni/:id/elimina', async (req, res) => {
    await db.query('DELETE FROM shipping_methods WHERE id = $1', [toInt(req.params.id)]);
    res.redirect(303, '/admin/spedizioni?ok=eliminato');
  });

  // ---- pagamenti ----
  const paymentsPage = async (req, res, { error, typed } = {}) => {
    const [s, now] = await Promise.all([getSettings(db), checkoutOptions(db)]);
    const v = typed ?? { ...s, cod_fee: moneyInput(toInt(s.cod_fee_cents)) };
    if (error) res.status(422);
    send(req, res, { title: 'Pagamenti', lead: 'Come possono pagare i clienti, e quando il negozio online è aperto.', error, body: html`
      <form method="post" action="/admin/pagamenti" class="stack narrow" data-watch>
      ${panel('Negozio online', html`${toggle('orders_open', 'Accetta ordini online', v.orders_open === '1', now.open ? 'Adesso è aperto: i clienti possono comprare' : 'Adesso è chiuso: in cassa il cliente vede solo i vostri contatti')}
        <label>Avviso mostrato in cassa <textarea name="checkout_note" rows="2" maxlength="1000" placeholder="es. Ad agosto spediamo dal giorno 25">${v.checkout_note}</textarea></label>`)}
      ${panel('Bonifico bancario', html`${toggle('pay_bonifico', 'Accetta bonifici', v.pay_bonifico === '1')}
        <label>Intestatario del conto <input name="bank_holder" value="${v.bank_holder}" maxlength="120" autocomplete="off"></label><label>IBAN <input class="iban" name="bank_iban" value="${v.bank_iban}" maxlength="42" autocomplete="off" spellcheck="false"></label>
        <div class="row"><label>Banca <input name="bank_name" value="${v.bank_name}" maxlength="120" autocomplete="off"></label><label>BIC / SWIFT <input name="bank_bic" value="${v.bank_bic}" maxlength="11" autocomplete="off"></label></div>
        <label>Istruzioni per il cliente <textarea name="bank_note" rows="2" maxlength="1000" placeholder="es. Spediamo appena riceviamo l’accredito">${v.bank_note}</textarea></label>`, 'Il cliente vede questi dati solo dopo aver confermato un ordine con bonifico.')}
      ${panel('Contrassegno', html`${toggle('pay_contrassegno', 'Accetta il pagamento alla consegna', v.pay_contrassegno === '1', 'Il cliente paga in contanti al corriere')}<label>Supplemento € <input class="num" name="cod_fee" value="${v.cod_fee}" inputmode="decimal"><small>Vuoto = nessun supplemento</small></label>`)}
      ${panel('In negozio', toggle('pay_negozio', 'Accetta il pagamento al ritiro', v.pay_negozio === '1', 'Solo per chi sceglie il ritiro in negozio'))}
      ${saveBar('Salva pagamenti')}</form>` });
  };
  r.get('/pagamenti', (req, res) => paymentsPage(req, res));
  r.post('/pagamenti', async (req, res) => {
    const b = req.body;
    const fee = parseMoney(b.cod_fee);
    const on = (k) => (b[k] === '1' ? '1' : '');
    const s = { pay_bonifico: on('pay_bonifico'), pay_contrassegno: on('pay_contrassegno'), pay_negozio: on('pay_negozio'), orders_open: on('orders_open'),
      bank_holder: text(b.bank_holder, 120), bank_iban: text(b.bank_iban, 42).replace(/\s/g, '').toUpperCase(), bank_name: text(b.bank_name, 120), bank_bic: text(b.bank_bic, 11).toUpperCase(),
      bank_note: text(b.bank_note, 1000), cod_fee_cents: fee ?? '', checkout_note: text(b.checkout_note, 1000) };
    let error = '';
    if (fee === undefined) error = 'Supplemento non valido: usa per esempio 5,00';
    else if (s.bank_iban && !validIban(s.bank_iban)) error = 'IBAN non valido: ricontrolla le cifre';
    else if (s.pay_bonifico && (!s.bank_iban || !s.bank_holder)) error = 'Per accettare bonifici servono intestatario e IBAN';
    else if (s.orders_open) {
      const methods = await db.query('SELECT * FROM shipping_methods WHERE active');
      const payments = Object.keys(PAYMENTS).filter((p) => s[`pay_${p}`]);
      if (!methods.length) error = 'Prima di aprire gli ordini attiva almeno una spedizione nella pagina Spedizioni';
      else {
        const orphan = methods.find((m) => !payments.some((p) => fits(p, m)));
        if (orphan) error = `Manca un metodo di pagamento adatto a “${orphan.name}”`;
      }
    }
    if (error) return paymentsPage(req, res, { error, typed: b });
    await saveSettings(db, s);
    res.redirect(303, '/admin/pagamenti?ok=salvato');
  });
}

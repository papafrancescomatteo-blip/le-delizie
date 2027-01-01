import { html, money, moneyInput, parseMoney, text, toInt } from './util.js';
import { PAYMENTS, STATUS, ORDER_COLUMNS, areaLabel, checkoutOptions, fits, getSettings, orderItems, orderNumber, provinceList,
  saveSettings, setStatus, validIban } from './orders.js';

/** Ordini, spedizioni e pagamenti nell'area amministrativa */
export function addOrderAdmin(r, { db, send, need }) {
  const check = (name, label, on) => html`<label class="check"><input type="checkbox" name="${name}" value="1" ${on ? html`checked` : ''}> ${label}</label>`;

  // ---- ordini ----
  r.get('/ordini', async (req, res) => {
    const state = Object.hasOwn(STATUS, req.query.stato ?? '') ? req.query.stato : '';
    const unpaid = req.query.pagamento === 'da-pagare';
    const q = text(req.query.q, 80);
    const number = toInt(/^(?:dlz-)?(\d+)$/i.exec(q)?.[1]);
    const rows = await db.query(`SELECT ${ORDER_COLUMNS} FROM orders WHERE ($1 = '' OR status = $1) AND (NOT $2 OR (paid_at IS NULL AND status <> 'annullato'))
      AND ($3 = '' OR id = $4 OR customer_name ILIKE '%' || $5 || '%' OR email ILIKE '%' || $5 || '%') ORDER BY id DESC LIMIT 200`,
    [state, unpaid, q, number === null ? 0 : number - 1000, q.replace(/[\\%_]/g, '\\$&')]);
    send(req, res, { title: 'Ordini', body: html`<form class="filter"><label>Cerca <input type="search" name="q" value="${q}" placeholder="numero, nome, email"></label>
      <label>Stato <select name="stato"><option value="">Tutti</option>${Object.entries(STATUS).map(([k, l]) => html`<option value="${k}" ${state === k ? html`selected` : ''}>${l}</option>`)}</select></label>
      <label>Pagamento <select name="pagamento"><option value="">Tutti</option><option value="da-pagare" ${unpaid ? html`selected` : ''}>Da pagare</option></select></label><button class="ghost">Filtra</button></form>
      ${rows.length ? html`<div class="scroll"><table><thead><tr><th>Ordine</th><th>Data</th><th>Cliente</th><th>Consegna</th><th>Pagamento</th><th>Totale</th><th>Stato</th></tr></thead><tbody>
      ${rows.map((o) => html`<tr><td><a href="/admin/ordini/${o.id}">${orderNumber(o)}</a></td><td>${o.created}</td><td>${o.customer_name}</td><td>${o.shipping_name}</td><td>${PAYMENTS[o.payment].label}<br>${o.paid_at ? 'Pagato' : o.status === 'annullato' ? '' : html`<b class="warn">Da pagare</b>`}</td><td>${money(o.total_cents)}</td><td>${STATUS[o.status]}</td></tr>`)}</tbody></table></div>` : html`<p>Nessun ordine trovato.</p>`}` });
  });

  r.get('/ordini/:id', async (req, res) => {
    const o = await need(`SELECT ${ORDER_COLUMNS} FROM orders WHERE id = $1`, req.params.id);
    const items = await orderItems(db, o.id);
    const d = o.details;
    const closed = o.status === 'annullato';
    const facts = [['Cliente', o.customer_id ? html`<a href="/admin/clienti/${o.customer_id}">${o.customer_name}</a>` : `${o.customer_name} (ospite)`], ['Email', html`<a href="mailto:${o.email}?subject=Ordine ${orderNumber(o)}">${o.email}</a>`], ['Telefono', d.phone],
      ['Consegna', o.shipping_name], ['Indirizzo', o.pickup ? '' : `${d.address} ${d.street_no}${d.address_extra ? `, ${d.address_extra}` : ''}, ${d.zip} ${d.city} (${d.province})`], ['Indicazioni', d.notes],
      ['Pagamento', `${PAYMENTS[o.payment].label}, ${o.paid_at ? `pagato il ${o.paid}` : 'non ancora pagato'}`],
      ...(d.invoice === '1' ? [['Fattura', [d.company, d.vat_number && `P. IVA ${d.vat_number}`, d.tax_code && `C.F. ${d.tax_code}`, d.sdi_code && `SDI ${d.sdi_code}`, d.pec && `PEC ${d.pec}`, d.bill_address].filter(Boolean).join(', ')]] : [])];
    send(req, res, { title: `Ordine ${orderNumber(o)}`, body: html`<p>${o.created}. Stato: <b>${STATUS[o.status]}</b></p><div class="cols"><div>
      <div class="scroll"><table><thead><tr><th>Codice</th><th>Articolo</th><th>Quantità</th><th>Prezzo</th><th>IVA</th><th>Totale</th></tr></thead><tbody>
      ${items.map((i) => html`<tr><td class="sku">${i.sku}</td><td>${i.name}</td><td>${i.quantity}</td><td>${money(i.unit_cents)}</td><td>${i.vat_rate === null ? '–' : `${i.vat_rate}%`}</td><td>${money(i.unit_cents * i.quantity)}</td></tr>`)}
      <tr><td></td><td colspan="4">${o.shipping_name}</td><td>${money(o.shipping_cents)}</td></tr>${o.fee_cents ? html`<tr><td></td><td colspan="4">Supplemento contrassegno</td><td>${money(o.fee_cents)}</td></tr>` : ''}
      <tr><td></td><td colspan="4"><b>Totale</b></td><td><b>${money(o.total_cents)}</b></td></tr></tbody></table></div><dl class="card details spaced">${facts.filter(([, v]) => v).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl></div>
      <div><form method="post" action="/admin/ordini/${o.id}" class="card"><h2>Gestisci</h2>
        ${closed ? html`<p>Ordine annullato: gli articoli sono tornati in giacenza.</p>` : html`<label>Stato <select name="status">${Object.entries(STATUS).filter(([k]) => k !== 'annullato').map(([k, l]) => html`<option value="${k}" ${o.status === k ? html`selected` : ''}>${l}</option>`)}</select></label>`}
        ${check('paid', 'Pagamento ricevuto', o.paid_at)}
        <label>Corriere e codice di tracciamento <input name="tracking" value="${o.tracking}" maxlength="200"><small>Lo vede anche il cliente</small></label>
        <label>Nota interna <textarea name="admin_note" rows="3" maxlength="1000">${o.admin_note}</textarea></label><button>Salva ordine</button></form>
      <p><a href="/shop/ordine/${o.token}/" target="_blank" rel="noopener">Apri la pagina che vede il cliente</a></p>
      ${closed ? '' : html`<form method="post" action="/admin/ordini/${o.id}/annulla" data-confirm="Annullare questo ordine? Gli articoli tornano in giacenza e l’ordine non si può riaprire."><button class="danger">Annulla ordine</button></form>`}</div></div>` });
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
  const shippingForm = (m = {}) => html`<form method="post" action="/admin/spedizioni/${m.id ?? 'nuova'}" class="card">
    <label>Nome * <input name="name" value="${m.name}" maxlength="80" placeholder="es. Corriere espresso" required></label>
    <label>Descrizione <input name="description" value="${m.description}" maxlength="200" placeholder="es. Consegna in 2-3 giorni lavorativi"></label>
    <div class="row"><label>Costo € * <input name="price" value="${m.price ?? moneyInput(m.price_cents)}" inputmode="decimal" required><small>0 = gratis</small></label>
      <label>Gratis da € <input name="free_over" value="${m.free ?? moneyInput(m.free_over_cents)}" inputmode="decimal"><small>Vuoto = nessuna soglia</small></label></div>
    <label>Solo in queste province <input name="only_in" value="${m.only_in}" placeholder="es. RM" maxlength="600"><small>Sigle separate da spazio. Vuoto = tutta Italia</small></label>
    <label>Escluse queste province <input name="not_in" value="${m.not_in}" placeholder="es. CA NU OR SS SU" maxlength="600"></label>
    <label>Ordine in cassa <input type="number" name="position" min="0" max="9999" value="${m.position ?? 0}"></label>
    ${check('pickup', 'È un ritiro in negozio (non chiede l’indirizzo)', m.pickup)}${check('active', 'Attiva: i clienti possono sceglierla', m.active)}
    <button>${m.id ? 'Salva spedizione' : 'Aggiungi spedizione'}</button></form>`;
  const shippingPage = async (req, res, { error, draft } = {}) => {
    const rows = await db.query('SELECT * FROM shipping_methods ORDER BY position, id');
    if (error) res.status(422);
    send(req, res, { title: 'Spedizioni', error, body: html`<div class="cols"><div class="scroll"><table><thead><tr><th>Spedizione</th><th>Zona</th><th>Costo</th><th>Gratis da</th><th>In cassa</th></tr></thead><tbody>
      ${rows.map((m) => html`<tr><td><a href="/admin/spedizioni/${m.id}">${m.name}</a></td><td>${areaLabel(m)}</td><td>${m.price_cents ? money(m.price_cents) : 'Gratis'}</td><td>${m.free_over_cents === null ? '–' : money(m.free_over_cents)}</td><td>${m.active ? 'Attiva' : 'Non attiva'}</td></tr>`)}</tbody></table></div>
      <div><h2>Nuova spedizione</h2>${shippingForm(draft)}</div></div>` });
  };
  const shippingEdit = (req, res, m, error) => {
    if (error) res.status(422);
    send(req, res, { title: m.name || 'Spedizione', error, body: html`${shippingForm(m)}<form method="post" action="/admin/spedizioni/${m.id}/elimina" data-confirm="Eliminare questa spedizione? Gli ordini già ricevuti non cambiano."><button class="danger">Elimina spedizione</button></form>` });
  };
  r.get('/spedizioni', (req, res) => shippingPage(req, res));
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
    if (error) return old ? shippingEdit(req, res, m, error) : shippingPage(req, res, { error, draft: m });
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
    send(req, res, { title: 'Pagamenti', error, body: html`<p>${now.open ? html`<b>Gli ordini online sono aperti.</b>` : html`<b class="warn">Gli ordini online sono chiusi</b>: in cassa il cliente vede solo i vostri contatti.`}</p>
      <form method="post" action="/admin/pagamenti" class="stack">
      <div class="card"><h2>Bonifico bancario</h2>${check('pay_bonifico', 'Accetta bonifici', v.pay_bonifico === '1')}
        <label>Intestatario del conto <input name="bank_holder" value="${v.bank_holder}" maxlength="120" autocomplete="off"></label><label>IBAN <input name="bank_iban" value="${v.bank_iban}" maxlength="42" autocomplete="off" spellcheck="false"></label>
        <div class="row"><label>Banca <input name="bank_name" value="${v.bank_name}" maxlength="120" autocomplete="off"></label><label>BIC / SWIFT <input name="bank_bic" value="${v.bank_bic}" maxlength="11" autocomplete="off"></label></div>
        <label>Istruzioni per il cliente <textarea name="bank_note" rows="3" maxlength="1000" placeholder="es. Spediamo appena riceviamo l’accredito">${v.bank_note}</textarea></label>
        <p class="muted">Il cliente vede questi dati solo dopo aver confermato un ordine con bonifico.</p></div>
      <div class="card"><h2>Contrassegno</h2>${check('pay_contrassegno', 'Accetta il pagamento alla consegna', v.pay_contrassegno === '1')}<label>Supplemento € <input name="cod_fee" value="${v.cod_fee}" inputmode="decimal"><small>Vuoto = nessun supplemento</small></label></div>
      <div class="card"><h2>In negozio</h2>${check('pay_negozio', 'Accetta il pagamento al ritiro in negozio', v.pay_negozio === '1')}</div>
      <div class="card"><h2>Apertura del negozio online</h2>${check('orders_open', 'Accetta ordini online', v.orders_open === '1')}
        <label>Avviso mostrato in cassa <textarea name="checkout_note" rows="3" maxlength="1000">${v.checkout_note}</textarea></label></div>
      <p><button>Salva pagamenti</button></p></form>` });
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

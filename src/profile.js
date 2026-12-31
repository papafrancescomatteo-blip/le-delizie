import { html, text, isEmail } from './util.js';

// Colonne della tabella customers gestite dal modulo dati personali
export const FIELDS = ['account_type', 'first_name', 'last_name', 'birth_date', 'tax_code', 'phone', 'phone2', 'company',
  'vat_number', 'sdi_code', 'pec', 'address', 'street_no', 'address_extra', 'zip', 'city', 'province', 'country',
  'delivery_notes', 'bill_address', 'bill_street_no', 'bill_zip', 'bill_city', 'bill_province', 'bill_country'];

const REQUIRED = { first_name: 'Nome', last_name: 'Cognome', birth_date: 'Data di nascita', phone: 'Telefono',
  address: 'Indirizzo', street_no: 'Numero civico', zip: 'CAP', city: 'Città', province: 'Provincia', country: 'Paese' };
const BILL = { bill_address: 'indirizzo', bill_street_no: 'numero civico', bill_zip: 'CAP', bill_city: 'città',
  bill_province: 'provincia', bill_country: 'paese' };

export function readProfile(body, now = new Date()) {
  const d = Object.fromEntries(FIELDS.map((f) => [f, text(body[f], f === 'delivery_notes' ? 500 : 120)]));
  d.account_type = d.account_type === 'azienda' ? 'azienda' : 'privato';
  for (const f of ['tax_code', 'vat_number', 'sdi_code']) d[f] = d[f].toUpperCase().replace(/\s/g, '');
  const errors = [];
  for (const [f, label] of Object.entries(REQUIRED)) if (!d[f]) errors.push(`${label}: campo obbligatorio`);

  if (d.birth_date) {
    const b = new Date(`${d.birth_date}T00:00:00Z`);
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(d.birth_date) && !Number.isNaN(b.getTime()) && b.toISOString().startsWith(d.birth_date) && b.getUTCFullYear() >= 1900;
    const adult = new Date(Date.UTC(now.getUTCFullYear() - 18, now.getUTCMonth(), now.getUTCDate()));
    if (!valid) errors.push('Data di nascita non valida');
    else if (b > adult) errors.push('Per registrarsi occorre essere maggiorenni');
  }
  for (const f of ['phone', 'phone2']) if (d[f] && !/^\+?[\d\s./-]{6,20}$/.test(d[f])) errors.push('Numero di telefono non valido');
  const italy = (v) => /^itali?a$/i.test(v);
  if (d.zip && italy(d.country) && !/^\d{5}$/.test(d.zip)) errors.push('Il CAP italiano ha 5 cifre');
  if (d.tax_code && !/^([A-Z0-9]{16}|\d{11})$/.test(d.tax_code)) errors.push('Codice fiscale non valido');

  if (d.account_type === 'azienda') {
    if (!d.company) errors.push('Ragione sociale: campo obbligatorio per le aziende');
    if (!d.vat_number) errors.push('Partita IVA: campo obbligatorio per le aziende');
    else if (!/^([A-Z]{2}[A-Z0-9]{2,13}|\d{11})$/.test(d.vat_number)) errors.push('Partita IVA non valida');
    if (!d.sdi_code && !d.pec) errors.push('Per la fattura elettronica serve il codice SDI oppure la PEC');
    if (d.sdi_code && !/^[A-Z0-9]{6,7}$/.test(d.sdi_code)) errors.push('Codice SDI non valido (6 o 7 caratteri)');
    if (d.pec && !isEmail(d.pec)) errors.push('Indirizzo PEC non valido');
  } else {
    d.company = d.vat_number = d.sdi_code = d.pec = '';
  }
  if (body.bill_different === '1') {
    for (const [f, label] of Object.entries(BILL)) if (!d[f]) errors.push(`Fatturazione, ${label}: campo obbligatorio`);
    if (d.bill_zip && italy(d.bill_country) && !/^\d{5}$/.test(d.bill_zip)) errors.push('Il CAP di fatturazione ha 5 cifre');
  } else {
    for (const f of Object.keys(BILL)) d[f] = '';
  }
  return { data: d, errors };
}

export function profileForm(v, isNew) {
  const input = (name, label, { type = 'text', req, auto, max = 120, cls = '' } = {}) => html`<label class="${cls}">${label}${req ? ' *' : ''}
    <input type="${type}" name="${name}" value="${v[name] ?? ''}" maxlength="${max}" ${auto ? html`autocomplete="${auto}"` : ''} ${req ? html`required` : ''}></label>`;
  const company = v.account_type === 'azienda';
  const bill = v.bill_different === '1' || Boolean(v.bill_address);
  return html`
  ${isNew ? html`<fieldset><legend>Accesso</legend>
    <label class="full">Indirizzo email * <input type="email" name="email" value="${v.email ?? ''}" autocomplete="email" required></label>
    <label>Password * (almeno 10 caratteri) <input type="password" name="password" minlength="10" autocomplete="new-password" required></label>
    <label>Ripeti la password * <input type="password" name="password2" minlength="10" autocomplete="new-password" required></label></fieldset>` : ''}
  <fieldset><legend>Dati personali</legend>
    <div class="full radios"><label><input type="radio" name="account_type" value="privato" ${company ? '' : html`checked`}> Privato</label>
      <label><input type="radio" name="account_type" value="azienda" ${company ? html`checked` : ''}> Azienda / Partita IVA</label></div>
    ${input('first_name', 'Nome', { req: true, auto: 'given-name' })}${input('last_name', 'Cognome', { req: true, auto: 'family-name' })}
    ${input('birth_date', 'Data di nascita', { type: 'date', req: true, auto: 'bday' })}${input('tax_code', 'Codice fiscale', { max: 16 })}
    ${input('phone', 'Telefono / cellulare', { type: 'tel', req: true, auto: 'tel' })}${input('phone2', 'Secondo telefono', { type: 'tel' })}</fieldset>
  <fieldset data-if="account_type=azienda"><legend>Dati aziendali (solo per aziende)</legend>
    ${input('company', 'Ragione sociale', { auto: 'organization' })}${input('vat_number', 'Partita IVA', { max: 15 })}
    ${input('sdi_code', 'Codice SDI', { max: 7 })}${input('pec', 'PEC', { type: 'email' })}</fieldset>
  <fieldset><legend>Indirizzo di consegna</legend>
    ${input('address', 'Via / Piazza', { req: true, auto: 'address-line1' })}${input('street_no', 'Numero civico', { req: true, max: 12 })}
    ${input('address_extra', 'Scala, interno, citofono', { cls: 'full', auto: 'address-line2' })}
    ${input('zip', 'CAP', { req: true, auto: 'postal-code', max: 10 })}${input('city', 'Città', { req: true, auto: 'address-level2' })}
    ${input('province', 'Provincia', { req: true, auto: 'address-level1', max: 40 })}
    <label>Paese * <input name="country" value="${v.country ?? 'Italia'}" autocomplete="country-name" maxlength="60" required></label>
    <label class="full">Note per la consegna <textarea name="delivery_notes" rows="2" maxlength="500">${v.delivery_notes ?? ''}</textarea></label></fieldset>
  <label class="check"><input type="checkbox" name="bill_different" value="1" ${bill ? html`checked` : ''}> L’indirizzo di fatturazione è diverso</label>
  <fieldset data-if="bill_different=1"><legend>Indirizzo di fatturazione (se diverso)</legend>
    ${input('bill_address', 'Via / Piazza')}${input('bill_street_no', 'Numero civico', { max: 12 })}${input('bill_zip', 'CAP', { max: 10 })}
    ${input('bill_city', 'Città')}${input('bill_province', 'Provincia', { max: 40 })}${input('bill_country', 'Paese', { max: 60 })}</fieldset>
  ${isNew ? html`<label class="check"><input type="checkbox" name="privacy" value="1" required> Ho letto l’<a href="/shop/privacy/" target="_blank">informativa sulla privacy</a> *</label>
    <label class="trap" aria-hidden="true">Non compilare <input name="website" tabindex="-1" autocomplete="off"></label>` : ''}
  <label class="check"><input type="checkbox" name="marketing" value="1" ${v.marketing === '1' ? html`checked` : ''}> Desidero ricevere novità e offerte (facoltativo)</label>`;
}

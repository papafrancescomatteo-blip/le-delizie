import { hashPassword } from './auth.js';
import { slugify } from './util.js';

// [nome, slug, sottocategorie] nello stesso ordine del sito originale
const CATEGORIES = [
  ['Bibite, Succhi', 'bibite'],
  ['Caffè, Tè, Infusi', 'caffe-te-infusi', [['Caffè', 'caffe'], ['Tè', 'te'], ['Infusi', 'infusi']]],
  ['Condimenti, Salse, Mostarde, Semi', 'condimenti', [['Aceto', 'aceto'], ['Mostarde', 'mostarde'], ['Olio', 'olio'],
    ['Sale', 'sale'], ['Salse', 'salse'], ['Semi', 'semi'], ['Spezie', 'spezie']]],
  ['Confetture, Miele, Zucchero', 'confetture-miele', [['Composte', 'composte'],
    ['Confetture Extra, Marmellate', 'confetture-extra'], ['Miele', 'miele'], ['Zucchero', 'zucchero']]],
  ['Conserve', 'conserve', [['Pomodori, Verdure', 'verdure'], ['Tonno, Alici', 'tonno-alici'],
    ['Altre Specialità', 'altre-specialita']]],
  ['Dolciumi e Biscotti', 'dolciumi', [['Biscotti', 'biscotti'], ['Caramelle', 'caramelle'], ['Cioccolata', 'cioccolata'],
    ['Confetti', 'confetti'], ['Liquirizia', 'liquirizia'], ['Spalmabili', 'spalmabili']]],
  ['Farine', 'farine'],
  ['Frutta Secca, Frutta Disidratata', 'frutta-secca'],
  ['La Cantina', 'la-cantina', [['Birre', 'birre'], ['Champagne', 'champagne'], ['Grappe', 'grappe'],
    ['Liquori', 'liquori'], ['Prosecco e Spumanti', 'prosecco-e-spumanti'], ['Vini Bianchi', 'vini-bianchi'],
    ['Vini Rossi', 'vini-rossi']]],
  ['Legumi', 'legumi'],
  ['Panettoni, Colombe', 'colombe-panettoni'],
  ['Pasta, Riso', 'pasta', [['All’ Uovo', 'all-uovo'], ['Farro', 'farro'], ['Integrale', 'integrale'], ['Kamut', 'kamut'],
    ['Riso', 'riso'], ['Semola', 'semola'], ['Senza Glutine', 'senza-glutine']]],
  ['Snack Salati', 'snack-salati'],
  ['Specialità Regionali', 'specialita-regionali'],
  ['Sughi, Patè', 'sughi-pate', [['Sughi', 'sughi'], ['Patè', 'pate']]],
  ['Idee regalo', 'idee-regalo'],
  ['Offerte', 'offerte'],
];

// [categoria, nome, marca, formato, prezzo in centesimi, foto, in evidenza] — nomi e prezzi presi da deliziesnc.it
const PRODUCTS = [
  ['bibite', 'Succo di mela Elstar Kohl – 750ml', 'Kohl', '750 ml', 580, 'succo-mela-elstar', true],
  ['caffe', '10 capsule compatibili Nespresso con caffè tostato a legna – Maresca', 'Maresca', '10 capsule', 350, 'capsule-maresca'],
  ['aceto', 'Aceto Balsamico di Modena 2 Anni Leonardi 250ml', 'Leonardi', '250 ml', 790, 'aceto-balsamico-2-anni', true],
  ['mostarde', 'Mostarda di frutta 130g – Locanda la posta', 'Locanda la posta', '130 g', 490, 'mostarda-di-frutta'],
  ['olio', 'Olio Extravergine di olive taggiasche ITALIANO 50cl – Calvi', 'Calvi', '50 cl', 1550, 'olio-taggiasche'],
  ['sale', 'Sal Fiore Marino Naturale al Tartufo 100g – Tartufi Jimmy', 'Tartufi Jimmy', '100 g', 680, 'sal-fiore-tartufo', true],
  ['salse', 'Ketchup Classico 230g (Bio-Senza Glutine-Vegan) – Natura è piacere', 'Natura è piacere', '230 g', 490, 'ketchup-classico'],
  ['semi', 'Capperi al sale 130gr – Delfino Battista', 'Delfino Battista', '130 g', 350, 'capperi-al-sale'],
  ['spezie', 'Pistilli di zafferano 0,5gr – Mercuri', 'Mercuri', '0,5 g', 1590, 'zafferano'],
  ['composte', 'Composta di Albicocche (senza zucchero) 300g – Locanda la posta', 'Locanda la posta', '300 g', 590, 'composta-albicocche'],
  ['confetture-extra', 'Confettura di Pere e Cannella 350g – Locanda la posta', 'Locanda la posta', '350 g', 690, 'confettura-pere-cannella'],
  ['miele', 'Miele di Acacia non trattato 500g – Vicari', 'Vicari', '500 g', 950, 'miele-acacia'],
  ['zucchero', 'Zucchero di canna Bronsugar 500gr', 'Bronsugar', '500 g', 250, 'zucchero-di-canna'],
  ['verdure', 'Friarielli 290gr – Delfino Battista', 'Delfino Battista', '290 g', 450, 'friarielli'],
  ['tonno-alici', 'Alici salate di Cetara 314ml – Delfino Battista', 'Delfino Battista', '314 ml', 1290, 'alici-salate'],
  ['altre-specialita', 'Bottarga di muggine 40gr – Delfino Battista', 'Delfino Battista', '40 g', 750, 'bottarga-muggine', true],
  ['biscotti', 'Amaretto classico morbido di Sassello – Giacobbe', 'Giacobbe', '', 790, 'amaretto-sassello'],
  ['caramelle', 'Pastiglie Leone 30g Anice', 'Leone', '30 g', 200, 'pastiglie-leone-anice'],
  ['cioccolata', 'Cioccolata di Modica – Cannella 100g – Rizza', 'Rizza', '100 g', 350, 'modica-cannella'],
  ['confetti', 'Cannellini Pelino in sacchetto da 100g', 'Pelino', '100 g', 250, 'cannellini-pelino'],
  ['liquirizia', 'Assabesi Amarelli 100g', 'Amarelli', '100 g', 380, 'assabesi-amarelli'],
  ['spalmabili', 'Crema Pistacchio 190gr – Aricchigia', 'Aricchigia', '190 g', 790, 'crema-pistacchio', true],
  ['farine', 'Polenta istantanea senza glutine 500g – Borghini', 'Borghini', '500 g', 290, 'polenta-istantanea'],
  ['frutta-secca', 'Albicocche secche 150g – Borghini', 'Borghini', '150 g', 450, 'albicocche-secche'],
  ['champagne', 'Champagne Veuve Pelletier & Fils – BRUT', 'Veuve Pelletier & Fils', '', 2700, 'champagne-veuve-pelletier'],
  ['grappe', 'Barrique d’autore Grappa Luigi Francoli', 'Luigi Francoli', '', 6900, 'grappa-barrique'],
  ['liquori', 'Amaretto Lazzaroni Autentico 700ml', 'Lazzaroni', '700 ml', 1950, 'amaretto-lazzaroni', true],
  ['prosecco-e-spumanti', 'Colsaliz Prosecco Superiore DOCG – Extra Dry', 'Colsaliz', '', 1250, 'prosecco-colsaliz'],
  ['vini-bianchi', 'Borgo Conventi Chardonnay DOC', 'Borgo Conventi', '', 990, 'chardonnay'],
  ['vini-rossi', 'Barolo Serralunga DOCG Fontanafredda 2014', 'Fontanafredda', '', 3900, 'barolo-serralunga', true],
  ['legumi', 'Cannellini al Ciuff Bio 350gr – Casa Corneli', 'Casa Corneli', '350 g', 690, 'cannellini-al-ciuff'],
  ['colombe-panettoni', 'Panettone Fiasconaro 1kg con crema al pistacchio', 'Fiasconaro', '1 kg', 3200, 'panettone-pistacchio', true],
  ['farro', 'Farro lessato Bio 350gr – Casa Corneli', 'Casa Corneli', '350 g', 490, 'farro-lessato'],
  ['riso', 'Riso Acquerello invecchiato 1 anno 1Kg', 'Acquerello', '1 kg', 1280, 'riso-acquerello', true],
  ['semola', 'Anelli per calamarata Cav.Giuseppe Cocco 500g', 'Cav. Giuseppe Cocco', '500 g', 350, 'anelli-calamarata'],
  ['senza-glutine', 'Pesto di pistacchio 190gr – Aricchigia', 'Aricchigia', '190 g', 790, 'pesto-pistacchio'],
  ['snack-salati', 'Grissini classici all’olio extravergine di oliva 200g – Fongo', 'Fongo', '200 g', 390, 'grissini-olio'],
  ['specialita-regionali', 'Aceto Balsamico Tradizionale di Modena D.O.P. 100 ml – Invecchiato 15 anni – Leonardi', 'Leonardi', '100 ml', 6900, 'aceto-tradizionale-15'],
  ['sughi', 'Chiocciole in umido 330gr – Arcenni', 'Arcenni', '330 g', 1990, 'chiocciole-in-umido'],
  ['pate', 'Crema al Parmigiano Reggiano 90 gr – Dispensa di Amerigo', 'Dispensa di Amerigo', '90 g', 580, 'crema-parmigiano'],
  ['idee-regalo', 'Baci di dama 150gr – Antica torroneria piemontese', 'Antica torroneria piemontese', '150 g', 1190, 'baci-di-dama'],
];

// Categorie vuote anche sul sito attuale: articoli segnaposto, non acquistabili.
const PLACEHOLDERS = [['te', 'Tè'], ['infusi', 'Infusi'], ['birre', 'Birre'], ['all-uovo', 'Pasta all’uovo'],
  ['integrale', 'Pasta integrale'], ['kamut', 'Pasta di Kamut'], ['offerte', 'Offerte']];

export async function seed(db, { adminEmail, adminPassword } = {}) {
  const [{ n: admins }] = await db.query('SELECT count(*)::int AS n FROM admins');
  if (!admins) {
    if (adminEmail && adminPassword) {
      if (adminPassword.length < 12) throw new Error('ADMIN_PASSWORD deve avere almeno 12 caratteri');
      await db.query('INSERT INTO admins (email, password_hash) VALUES ($1, $2)',
        [adminEmail.trim().toLowerCase(), await hashPassword(adminPassword)]);
    } else {
      console.warn('Nessun amministratore: imposta ADMIN_EMAIL e ADMIN_PASSWORD e riavvia.');
    }
  }

  await db.tx(async (q) => {
    const [first] = await q(`INSERT INTO settings (key, value) VALUES ('seeded_shipping', '1') ON CONFLICT DO NOTHING RETURNING key`);
    if (!first) return;
    // Spedizioni di partenza: il corriere resta spento finché non se ne imposta il costo
    await q(`INSERT INTO shipping_methods (name, description, price_cents, pickup, active, position) VALUES
      ('Ritiro in negozio', 'Via dei Banchi Vecchi 33/34, Roma. Ti avvisiamo quando è pronto.', 0, TRUE, TRUE, 10),
      ('Corriere espresso', '', 0, FALSE, FALSE, 20)`);
  });

  await db.tx(async (q) => {
    // Il catalogo d'esempio si carica una volta sola: ciò che si cancella dall'area admin non ritorna.
    const [done] = await q(`INSERT INTO settings (key, value) VALUES ('seeded', '1') ON CONFLICT DO NOTHING RETURNING key`);
    if (!done) return;
    const ids = {};
    let pos = 0;
    const add = async (name, slug, parent) => {
      const [c] = await q('INSERT INTO categories (name, slug, parent_id, position) VALUES ($1, $2, $3, $4) RETURNING id',
        [name, slug, parent, ++pos * 10]);
      ids[slug] = c.id;
      return c.id;
    };
    for (const [name, slug, children = []] of CATEGORIES) {
      const id = await add(name, slug, null);
      for (const [n, s] of children) await add(n, s, id);
    }
    let n = 0;
    const product = async (cat, name, brand, format, price, image, featured, stock, description) => {
      const [p] = await q(`INSERT INTO products (sku, name, slug, brand, format, price_cents, image, featured, stock, description)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [`DEL-${String(++n).padStart(4, '0')}`, name, slugify(name), brand, format, price, image, featured, stock, description]);
      await q('INSERT INTO product_categories (product_id, category_id) VALUES ($1, $2)', [p.id, ids[cat]]);
    };
    for (const [cat, name, brand, format, price, img, featured = false] of PRODUCTS) {
      await product(cat, name, brand, format, price, `/static/img/prodotti/${img}.jpg`, featured, null, '');
    }
    for (const [cat, label] of PLACEHOLDERS) {
      await product(cat, `${label} – articolo di esempio`, '', '', null, '', false, 0,
        'Articolo segnaposto: sostituiscilo dall’area amministrativa.');
    }
  });
}

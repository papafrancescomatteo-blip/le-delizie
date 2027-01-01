CREATE TABLE IF NOT EXISTS admins (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS customers (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'privato' CHECK (account_type IN ('privato', 'azienda')),
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  birth_date DATE NOT NULL,
  tax_code TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL,
  phone2 TEXT NOT NULL DEFAULT '',
  company TEXT NOT NULL DEFAULT '',
  vat_number TEXT NOT NULL DEFAULT '',
  sdi_code TEXT NOT NULL DEFAULT '',
  pec TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL,
  street_no TEXT NOT NULL,
  address_extra TEXT NOT NULL DEFAULT '',
  zip TEXT NOT NULL,
  city TEXT NOT NULL,
  province TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Italia',
  delivery_notes TEXT NOT NULL DEFAULT '',
  bill_address TEXT NOT NULL DEFAULT '',
  bill_street_no TEXT NOT NULL DEFAULT '',
  bill_zip TEXT NOT NULL DEFAULT '',
  bill_city TEXT NOT NULL DEFAULT '',
  bill_province TEXT NOT NULL DEFAULT '',
  bill_country TEXT NOT NULL DEFAULT '',
  privacy_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  marketing_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  admin_id INTEGER REFERENCES admins(id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
  expires_at TIMESTAMPTZ NOT NULL,
  CHECK ((admin_id IS NULL) <> (customer_id IS NULL))
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  parent_id INTEGER REFERENCES categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS images (
  id SERIAL PRIMARY KEY,
  mime TEXT NOT NULL,
  data BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS products (
  id SERIAL PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  brand TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  barcode TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  image TEXT NOT NULL DEFAULT '',
  price_cents INTEGER CHECK (price_cents >= 0),
  sale_cents INTEGER CHECK (sale_cents >= 0),
  vat_rate INTEGER CHECK (vat_rate IN (0, 4, 5, 10, 22)),
  stock INTEGER CHECK (stock >= 0),
  published BOOLEAN NOT NULL DEFAULT TRUE,
  featured BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS product_categories (
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  PRIMARY KEY (product_id, category_id)
);
CREATE INDEX IF NOT EXISTS product_categories_category ON product_categories (category_id);

CREATE TABLE IF NOT EXISTS carts (
  id SERIAL PRIMARY KEY,
  token_hash TEXT UNIQUE,
  customer_id INTEGER UNIQUE REFERENCES customers(id) ON DELETE CASCADE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS cart_items (
  cart_id INTEGER NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  PRIMARY KEY (cart_id, product_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  body TEXT NOT NULL,
  read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS shipping_methods (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  free_over_cents INTEGER CHECK (free_over_cents >= 0),
  only_in TEXT NOT NULL DEFAULT '', -- sigle di provincia separate da spazio
  not_in TEXT NOT NULL DEFAULT '',
  pickup BOOLEAN NOT NULL DEFAULT FALSE,
  active BOOLEAN NOT NULL DEFAULT FALSE,
  position INTEGER NOT NULL DEFAULT 0
);

-- Gli ordini conservano una copia di dati e prezzi: non cambiano se cambia il catalogo o si elimina il cliente
CREATE TABLE IF NOT EXISTS orders (
  id SERIAL PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  customer_name TEXT NOT NULL,
  details JSONB NOT NULL,
  shipping_name TEXT NOT NULL,
  pickup BOOLEAN NOT NULL,
  payment TEXT NOT NULL CHECK (payment IN ('bonifico', 'contrassegno', 'negozio')),
  goods_cents INTEGER NOT NULL,
  shipping_cents INTEGER NOT NULL,
  fee_cents INTEGER NOT NULL,
  total_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'ricevuto' CHECK (status IN ('ricevuto', 'preparazione', 'pronto', 'spedito', 'completato', 'annullato')),
  paid_at TIMESTAMPTZ,
  tracking TEXT NOT NULL DEFAULT '',
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_customer ON orders (customer_id);

CREATE TABLE IF NOT EXISTS order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
  sku TEXT NOT NULL,
  name TEXT NOT NULL,
  unit_cents INTEGER NOT NULL,
  vat_rate INTEGER,
  quantity INTEGER NOT NULL CHECK (quantity > 0)
);
CREATE INDEX IF NOT EXISTS order_items_order ON order_items (order_id);

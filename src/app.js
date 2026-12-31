import express from 'express';
import { fileURLToPath } from 'node:url';
import { shopRouter } from './shop.js';
import { adminRouter } from './admin.js';
import { HttpError } from './util.js';

const dir = (p) => fileURLToPath(new URL(p, import.meta.url));

export function createApp(db) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : false); // Render sta davanti all'app
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin',
    });
    if (process.env.NODE_ENV === 'production') res.set('Strict-Transport-Security', 'max-age=31536000');
    next();
  });
  app.get('/salute', async (req, res) => { await db.query('SELECT 1'); res.send('ok'); });
  app.use('/static', express.static(dir('../public')));
  app.use('/static/fonts/young', express.static(dir('../node_modules/@fontsource/young-serif/files'), { maxAge: '30d' }));
  app.use('/static/fonts/albert', express.static(dir('../node_modules/@fontsource/albert-sans/files'), { maxAge: '30d' }));
  app.get('/media/:id', async (req, res, next) => {
    const [img] = /^\d{1,9}$/.test(req.params.id) ? await db.query('SELECT mime, data FROM images WHERE id = $1', [Number(req.params.id)]) : [];
    if (!img) return next();
    res.set('Cache-Control', 'public, max-age=31536000, immutable').type(img.mime).send(Buffer.from(img.data));
  });

  // Protezione CSRF: i moduli si inviano solo dalle pagine di questo sito
  app.use((req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD') return next();
    const { origin } = req.headers;
    if (origin !== undefined && (!URL.canParse(origin) || new URL(origin).host !== req.headers.host)) throw new HttpError(403, 'Richiesta non consentita');
    next();
  });
  app.use(express.urlencoded({ extended: false, limit: '200kb' }));
  app.use((req, res, next) => { req.body ??= {}; next(); });

  const shop = shopRouter(db);
  const admin = adminRouter(db);
  app.get('/', (req, res) => res.redirect('/shop/'));
  app.use('/shop', shop);
  app.use('/admin', admin);
  app.use(() => { throw new HttpError(404, 'La pagina che cerchi non esiste.'); });

  // eslint-disable-next-line no-unused-vars
  app.use(async (err, req, res, next) => {
    const status = err.status >= 400 && err.status < 500 ? err.status : 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.end();
    const message = err instanceof HttpError ? err.message : status === 500 ? 'Si è verificato un errore. Riprova tra poco.' : 'Richiesta non valida.';
    try {
      await (req.adminId ? admin : shop).renderError(req, res, status, message);
    } catch (e) {
      console.error(e);
      res.status(500).type('text').send('Si è verificato un errore. Riprova tra poco.');
    }
  });
  return app;
}

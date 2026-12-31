import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openDb } from './src/db.js';
import { seed } from './src/seed.js';
import { createApp } from './src/app.js';

const env = fileURLToPath(new URL('.env', import.meta.url));
if (existsSync(env)) process.loadEnvFile(env);

const db = await openDb({ dataDir: fileURLToPath(new URL('.data', import.meta.url)) });
await seed(db, { adminEmail: process.env.ADMIN_EMAIL, adminPassword: process.env.ADMIN_PASSWORD });

const port = Number(process.env.PORT) || 3000;
const server = createApp(db).listen(port, () => console.log(`Delizie attivo su http://localhost:${port}`));

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.once(signal, () => server.close(async () => { await db.close(); process.exit(0); }));
}

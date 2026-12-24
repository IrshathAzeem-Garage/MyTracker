import { app } from './app.js';
import { config } from './config.js';
import { pool } from './db.js';

await pool.query('select 1'); // fail at start, not on the first request
const server = app.listen(config.PORT, () => console.log(`Daily API on http://localhost:${config.PORT}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => server.close(() => void pool.end().then(() => process.exit(0))));
}

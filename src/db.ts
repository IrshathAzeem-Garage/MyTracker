import { readFileSync } from 'node:fs';
import pg from 'pg';
import { config } from './config.js';

// keep DATE columns as 'YYYY-MM-DD' strings, so no timezone can shift the day
pg.types.setTypeParser(pg.types.builtins.DATE, (value) => value);

const isLocal = ['localhost', '127.0.0.1'].includes(new URL(config.DATABASE_URL).hostname);

// Always encrypted. The server certificate is verified only when DATABASE_CA_CERT is set.
function sslOptions() {
  if (isLocal) return false;
  if (config.DATABASE_CA_CERT) return { ca: readFileSync(config.DATABASE_CA_CERT, 'utf8') };
  return { rejectUnauthorized: false };
}

export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 5, ssl: sslOptions() });
pool.on('error', (error) => console.error('Database connection error:', error.message));

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(sql: string, values: unknown[] = []) {
  return (await pool.query<T>(sql, values)).rows;
}

export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    const result = await work(client);
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback');
    throw error;
  } finally {
    client.release();
  }
}

/** Create a login, or reset its password:  npm run create-user */
import bcrypt from 'bcryptjs';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { pool, query } from '../src/db.js';

let hidden = false;
// everything readline echoes goes through here, so it can be muted while the password is typed
const output = new Writable({
  write(chunk, _encoding, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const rl = createInterface({ input: process.stdin, output, terminal: true });

async function askHidden(prompt: string) {
  process.stdout.write(prompt);
  hidden = true;
  const value = await rl.question('');
  hidden = false;
  process.stdout.write('\n');
  return value;
}

try {
  const email = (await rl.question('Email: ')).trim().toLowerCase();
  const password = await askHidden('Password (hidden): ');
  const bytes = Buffer.byteLength(password);
  if (!email.includes('@') || bytes < 8 || bytes > 72) throw new Error('Need a valid email and an 8 to 72 character password.');
  if (password !== (await askHidden('Password again: '))) throw new Error('Passwords do not match.');
  await query(
    `insert into users (email, password_hash) values ($1, $2)
     on conflict (email) do update set password_hash = excluded.password_hash, failed_attempts = 0, locked_until = null`,
    [email, await bcrypt.hash(password, 10)],
  );
  console.log(`Saved login for ${email}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  rl.close();
  await pool.end();
}

import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { createToken, HttpError, parse, requireUser } from '../http.js';
import { label } from '../validation.js';

export const auth = Router();

const loginBody = z.strictObject({ email: z.string().max(254), password: z.string().min(1).max(72) });
const profileBody = z.strictObject({ display_name: label });

auth.post('/auth/login', async (req, res) => {
  const { email, password } = parse(loginBody, req.body);
  const userId = await transaction(async (db) => {
    const { rows } = await db.query(
      `select id, password_hash, coalesce(locked_until > now(), false) as locked
       from users where email = $1 for update`,
      [email.trim().toLowerCase()],
    );
    const user = rows[0];
    if (!user || user.locked) return null;
    if (!(await bcrypt.compare(password, user.password_hash))) {
      // 5 wrong tries lock the account for 15 minutes
      await db.query(
        `update users set
           failed_attempts = case when failed_attempts >= 4 then 0 else failed_attempts + 1 end,
           locked_until = case when failed_attempts >= 4 then now() + interval '15 minutes' end
         where id = $1`,
        [user.id],
      );
      return null; // return, not throw, so the count is committed
    }
    await db.query('update users set failed_attempts = 0, locked_until = null where id = $1', [user.id]);
    return user.id as string;
  });
  if (!userId) throw new HttpError(401, 'Wrong email or password, or too many tries');
  res.json({ token: createToken(userId) });
});

auth.get('/me', requireUser, async (_req, res) => {
  const [user] = await query('select id, email, display_name from users where id = $1', [res.locals.userId]);
  if (!user) throw new HttpError(401, 'Please sign in again');
  res.json(user);
});

auth.patch('/me', requireUser, async (req, res) => {
  const { display_name } = parse(profileBody, req.body);
  const [user] = await query(
    'update users set display_name = $1 where id = $2 returning id, email, display_name',
    [display_name, res.locals.userId],
  );
  if (!user) throw new HttpError(401, 'Please sign in again');
  res.json(user);
});

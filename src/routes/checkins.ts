import { Router } from 'express';
import { query } from '../db.js';
import { appDay } from '../validation.js';

export const checkins = Router();

checkins.get('/checkins', async (_req, res) => {
  const rows = await query<{ day: string }>(
    'select day from daily_checkins where user_id = $1 order by day',
    [res.locals.userId],
  );
  res.json(rows.map((r) => r.day));
});

checkins.post('/checkins', async (_req, res) => {
  const today = appDay();
  await query(
    'insert into daily_checkins (user_id, day) values ($1, $2) on conflict do nothing',
    [res.locals.userId, today],
  );
  res.status(201).json({ day: today });
});

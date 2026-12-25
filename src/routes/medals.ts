import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { parse } from '../http.js';
import { appDay, day } from '../validation.js';

export const medals = Router();

const medalItemSchema = z.object({
  medal_id: z.string().trim().min(1, 'Medal id is required').max(60),
  earned_on: day.optional(),
});

const postMedalsSchema = z.union([
  medalItemSchema,
  z.object({
    medals: z.array(medalItemSchema).min(1).max(30),
  }),
]);

medals.get('/medals', async (_req, res) => {
  const rows = await query<{ medal_id: string; earned_on: string }>(
    'select medal_id, earned_on::text as earned_on from earned_medals where user_id = $1 order by earned_on asc, medal_id asc',
    [res.locals.userId],
  );
  res.json(rows);
});

medals.post('/medals', async (req, res) => {
  const parsed = parse(postMedalsSchema, req.body);
  const items = 'medals' in parsed ? parsed.medals : [parsed];
  const fallbackDay = appDay();

  const inserted: Array<{ medal_id: string; earned_on: string }> = [];
  for (const item of items) {
    const earnedOn = item.earned_on ?? fallbackDay;
    const rows = await query<{ medal_id: string; earned_on: string }>(
      `insert into earned_medals (user_id, medal_id, earned_on)
       values ($1, $2, $3)
       on conflict (user_id, medal_id) do nothing
       returning medal_id, earned_on::text as earned_on`,
      [res.locals.userId, item.medal_id, earnedOn],
    );
    if (rows[0]) inserted.push(rows[0]);
  }

  res.status(201).json({ inserted });
});

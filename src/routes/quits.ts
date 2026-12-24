import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { found, id, parse } from '../http.js';
import { appDay, checkEditable, day, label, name60 } from '../validation.js';

export const quits = Router();

const createQuitBody = z.strictObject({ name: name60, start_date: day.optional() });
const patchQuitBody = z.strictObject({ name: name60, start_date: day.optional() });
const slipBody = z.strictObject({ trigger: label });

quits.get('/quits', async (_req, res) => {
  const [list, slips] = await Promise.all([
    query('select id, name, start_date from quit_habits where user_id = $1 order by start_date, name',
      [res.locals.userId]),
    query('select quit_id, slip_date, trigger from slips where user_id = $1 order by slip_date',
      [res.locals.userId]),
  ]);
  res.json(list.map((q) => ({ ...q, slips: slips.filter((s) => s.quit_id === q.id) })));
});

quits.post('/quits', async (req, res) => {
  const { name, start_date } = parse(createQuitBody, req.body);
  const today = appDay();
  const effectiveStart = start_date && start_date <= today ? start_date : today;
  const [quit] = await query(
    'insert into quit_habits (user_id, name, start_date) values ($1, $2, $3) returning id, name, start_date',
    [res.locals.userId, name, effectiveStart],
  );
  res.status(201).json(quit);
});

quits.patch('/quits/:id', async (req, res) => {
  const { name, start_date } = parse(patchQuitBody, req.body);
  const today = appDay();
  const effectiveStart = start_date && start_date <= today ? start_date : null;
  const [quit] = await query(
    'update quit_habits set name = $1, start_date = coalesce($2, start_date) where id = $3 and user_id = $4 returning id',
    [name, effectiveStart, id(req), res.locals.userId],
  );
  found(quit);
  res.sendStatus(204);
});

quits.delete('/quits/:id', async (req, res) => {
  await query('delete from quit_habits where id = $1 and user_id = $2', [id(req), res.locals.userId]);
  res.sendStatus(204);
});

quits.put('/quits/:id/slips/:day', async (req, res) => {
  const quitId = id(req);
  const date = parse(day, req.params.day);
  const { trigger } = parse(slipBody, req.body);
  checkEditable(date);
  const [owned] = await query('select 1 from quit_habits where id = $1 and user_id = $2',
    [quitId, res.locals.userId]);
  found(owned);
  await query(
    `insert into slips (quit_id, user_id, slip_date, trigger) values ($1, $2, $3, $4)
     on conflict (quit_id, slip_date) do update set trigger = excluded.trigger`,
    [quitId, res.locals.userId, date, trigger],
  );
  res.sendStatus(204);
});

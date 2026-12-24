import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { found, HttpError, id, parse } from '../http.js';
import { appDay, checkEditable, day, label, name60 } from '../validation.js';

export const habits = Router();

const COLUMNS = 'id, name, weekdays, start_date, archived_on, icon, time_of_day';
const weekdays = z.array(z.number().int().min(1).max(7)).min(1).max(7);
const icon = z.enum(['sun', 'bowl', 'water', 'book', 'dumbbell', 'moon', 'check']);
const timeOfDay = z.enum(['morning', 'day', 'night', 'anytime']);
const createBody = z.strictObject({
  name: name60,
  weekdays: weekdays.default([1, 2, 3, 4, 5, 6, 7]),
  icon: icon.default('check'),
  time_of_day: timeOfDay.default('anytime'),
});
const patchBody = z.strictObject({
  name: name60.optional(),
  weekdays: weekdays.optional(),
  archived: z.boolean().optional(),
  icon: icon.optional(),
  time_of_day: timeOfDay.optional(),
});
const logBody = z
  .strictObject({ status: z.enum(['done', 'missed']), miss_reason: label.nullish() })
  .refine((b) => (b.status === 'missed') === Boolean(b.miss_reason), {
    message: 'A missed routine needs a reason; a done routine must not have one',
  });
const reasonBody = z.strictObject({ kind: z.enum(['miss', 'slip']), label });

habits.get('/habits', async (_req, res) => {
  res.json(await query(`select ${COLUMNS} from habits where user_id = $1 order by created_at`, [res.locals.userId]));
});

habits.post('/habits', async (req, res) => {
  const body = parse(createBody, req.body);
  const [habit] = await query(
    `insert into habits (user_id, name, weekdays, start_date, icon, time_of_day)
     values ($1, $2, $3::smallint[], $4, $5, $6)
     returning ${COLUMNS}`,
    [res.locals.userId, body.name, body.weekdays, appDay(), body.icon, body.time_of_day],
  );
  res.status(201).json(habit);
});

habits.patch('/habits/:id', async (req, res) => {
  const body = parse(patchBody, req.body);
  const [habit] = await query(
    `update habits set
       name = coalesce($1, name),
       weekdays = coalesce($2::smallint[], weekdays),
       icon = coalesce($7, icon),
       time_of_day = coalesce($8, time_of_day),
       archived_on = case when $3::boolean is null then archived_on when $3::boolean then $4::date end
     where id = $5 and user_id = $6 returning ${COLUMNS}`,
    [body.name ?? null, body.weekdays ?? null, body.archived ?? null, appDay(), id(req), res.locals.userId,
      body.icon ?? null, body.time_of_day ?? null],
  );
  res.json(found(habit));
});

habits.get('/habit-logs', async (req, res) => {
  const { start, end } = parse(z.object({ start: day, end: day }), req.query);
  const days = (Date.parse(end) - Date.parse(start)) / 86_400_000;
  if (days < 0 || days > 366) throw new HttpError(422, 'Ask for at most one year');
  res.json(await query(
    `select habit_id, log_date, status, miss_reason from habit_logs
     where user_id = $1 and log_date between $2 and $3 order by log_date`,
    [res.locals.userId, start, end],
  ));
});

habits.put('/habits/:id/logs/:day', async (req, res) => {
  const habitId = id(req);
  const date = parse(day, req.params.day);
  const body = parse(logBody, req.body);
  checkEditable(date);
  const [owned] = await query('select 1 from habits where id = $1 and user_id = $2', [habitId, res.locals.userId]);
  found(owned);
  const [log] = await query(
    `insert into habit_logs (habit_id, user_id, log_date, status, miss_reason) values ($1, $2, $3, $4, $5)
     on conflict (habit_id, log_date) do update set status = excluded.status, miss_reason = excluded.miss_reason
     returning habit_id, log_date, status, miss_reason`,
    [habitId, res.locals.userId, date, body.status, body.miss_reason ?? null],
  );
  res.json(log);
});

habits.delete('/habits/:id/logs/:day', async (req, res) => {
  const date = parse(day, req.params.day);
  checkEditable(date);
  await query('delete from habit_logs where habit_id = $1 and log_date = $2 and user_id = $3',
    [id(req), date, res.locals.userId]);
  res.sendStatus(204);
});

habits.get('/reasons', async (_req, res) => {
  res.json(await query('select id, kind, label from custom_reasons where user_id = $1 order by label',
    [res.locals.userId]));
});

habits.post('/reasons', async (req, res) => {
  const body = parse(reasonBody, req.body);
  await query('insert into custom_reasons (user_id, kind, label) values ($1, $2, $3) on conflict do nothing',
    [res.locals.userId, body.kind, body.label]);
  res.sendStatus(204);
});

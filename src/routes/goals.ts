import { Router } from 'express';
import { z } from 'zod';
import { query, transaction } from '../db.js';
import { found, HttpError, id, parse } from '../http.js';
import { appDay, day, name80 } from '../validation.js';

export const goals = Router();

const createBody = z.strictObject({
  name: name80,
  target_date: day.nullish(),
  milestones: z.array(name80).max(50).default([]),
});
const patchBody = z.strictObject({ name: name80, target_date: day.nullable() });
const stepBody = z.strictObject({ title: name80 });
const tickBody = z.strictObject({ done: z.boolean() });

function checkTarget(target: string | null | undefined, start: string) {
  if (target && target <= start) throw new HttpError(422, 'Target date must be after the start date');
}

goals.get('/goals', async (_req, res) => {
  const [list, steps] = await Promise.all([
    query('select id, name, start_date, target_date from goals where user_id = $1 order by start_date, name',
      [res.locals.userId]),
    query('select id, goal_id, title, done_on from milestones where user_id = $1 order by position',
      [res.locals.userId]),
  ]);
  res.json(list.map((g) => ({ ...g, milestones: steps.filter((s) => s.goal_id === g.id) })));
});

goals.post('/goals', async (req, res) => {
  const body = parse(createBody, req.body);
  const today = appDay();
  checkTarget(body.target_date, today);
  const goalId = await transaction(async (db) => {
    const { rows } = await db.query(
      'insert into goals (user_id, name, start_date, target_date) values ($1, $2, $3, $4) returning id',
      [res.locals.userId, body.name, today, body.target_date ?? null],
    );
    for (const [position, title] of body.milestones.entries()) {
      await db.query('insert into milestones (goal_id, user_id, title, position) values ($1, $2, $3, $4)',
        [rows[0].id, res.locals.userId, title, position]);
    }
    return rows[0].id as string;
  });
  res.status(201).json({ id: goalId });
});

goals.patch('/goals/:id', async (req, res) => {
  const body = parse(patchBody, req.body);
  const goalId = id(req);
  const [goal] = await query('select start_date from goals where id = $1 and user_id = $2',
    [goalId, res.locals.userId]);
  checkTarget(body.target_date, found(goal).start_date);
  await query('update goals set name = $1, target_date = $2 where id = $3 and user_id = $4',
    [body.name, body.target_date, goalId, res.locals.userId]);
  res.sendStatus(204);
});

goals.delete('/goals/:id', async (req, res) => {
  await query('delete from goals where id = $1 and user_id = $2', [id(req), res.locals.userId]);
  res.sendStatus(204);
});

goals.post('/goals/:id/milestones', async (req, res) => {
  const { title } = parse(stepBody, req.body);
  const goalId = id(req);
  const [owned] = await query('select 1 from goals where id = $1 and user_id = $2', [goalId, res.locals.userId]);
  found(owned);
  const [step] = await query(
    `insert into milestones (goal_id, user_id, title, position)
     select $1::uuid, $2::uuid, $3, coalesce(max(position), -1) + 1 from milestones where goal_id = $1::uuid
     returning id, goal_id, title, done_on`,
    [goalId, res.locals.userId, title],
  );
  res.status(201).json(step);
});

goals.patch('/milestones/:id', async (req, res) => {
  const { done } = parse(tickBody, req.body);
  const [step] = await query('update milestones set done_on = $1 where id = $2 and user_id = $3 returning id',
    [done ? appDay() : null, id(req), res.locals.userId]);
  found(step);
  res.sendStatus(204);
});

goals.delete('/milestones/:id', async (req, res) => {
  await query('delete from milestones where id = $1 and user_id = $2', [id(req), res.locals.userId]);
  res.sendStatus(204);
});

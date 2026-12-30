import { Router } from 'express';
import { z } from 'zod';
import {
  addDaysYmd,
  canCompleteRepeat,
  computeInitialIntervalDue,
  computeInitialMonthlyDue,
  computeNextMonthlyDue,
  computeSkipDue,
  computeSnoozeDue,
} from '../domain/repeats.js';
import { query, transaction } from '../db.js';
import { found, HttpError, id, parse } from '../http.js';
import { appDay, day, name60 } from '../validation.js';

export const repeats = Router();

const iconSchema = z.enum(['sun', 'bowl', 'water', 'book', 'dumbbell', 'moon', 'check']);
const noteSchema = z.string().trim().max(200, 'Maximum 200 characters').nullish();

const createBody = z
  .strictObject({
    title: name60,
    note: noteSchema,
    icon: iconSchema.default('check'),
    repeat_type: z.enum(['monthly', 'interval']),
    day_of_month: z.number().int().min(1).max(31).nullish(),
    interval_days: z.number().int().min(1).max(3650).nullish(),
    start_date: day.optional(),
    is_last_done: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.repeat_type === 'monthly' && !data.day_of_month) {
      ctx.addIssue({ code: 'custom', message: 'Day of month (1-31) is required', path: ['day_of_month'] });
    }
    if (data.repeat_type === 'interval' && !data.interval_days) {
      ctx.addIssue({ code: 'custom', message: 'Interval days is required', path: ['interval_days'] });
    }
  });

const patchBody = z.strictObject({
  title: name60.optional(),
  note: noteSchema,
  icon: iconSchema.optional(),
  repeat_type: z.enum(['monthly', 'interval']).optional(),
  day_of_month: z.number().int().min(1).max(31).nullish(),
  interval_days: z.number().int().min(1).max(3650).nullish(),
  start_date: day.optional(),
  is_last_done: z.boolean().optional(),
});

const snoozeBody = z.strictObject({
  days: z.union([z.literal(1), z.literal(3)]),
});

const undoBody = z.strictObject({
  log_id: z.string().uuid().optional(),
});

interface RepeatRow {
  id: string;
  title: string;
  note: string | null;
  icon: string;
  repeat_type: 'monthly' | 'interval';
  day_of_month: number | null;
  interval_days: number | null;
  start_date: string;
  next_due_date: string;
  last_done_date: string | null;
}

interface RepeatLogRow {
  id: string;
  repeat_id: string;
  due_date: string;
  action_date: string;
  status: 'done' | 'skipped';
}

const REPEAT_COLS =
  'id, title, note, icon, repeat_type, day_of_month, interval_days, start_date::text as start_date, next_due_date::text as next_due_date, last_done_date::text as last_done_date';

async function loadRepeatWithHistory(repeatId: string, userId: string) {
  const [item] = await query<RepeatRow>(
    `select ${REPEAT_COLS} from repeats where id = $1 and user_id = $2 and archived_on is null`,
    [repeatId, userId],
  );
  const foundItem = found(item);
  const history = await query<RepeatLogRow>(
    `select id, repeat_id, due_date::text as due_date, action_date::text as action_date, status
     from repeat_logs where repeat_id = $1 and user_id = $2
     order by action_date desc, created_at desc limit 20`,
    [repeatId, userId],
  );
  return { ...foundItem, history };
}

repeats.get('/repeats', async (_req, res) => {
  const userId = res.locals.userId as string;
  const [items, logs, countRows] = await Promise.all([
    query<RepeatRow>(
      `select ${REPEAT_COLS} from repeats
       where user_id = $1 and archived_on is null
       order by next_due_date asc, title asc`,
      [userId],
    ),
    query<RepeatLogRow>(
      `select id, repeat_id, due_date::text as due_date, action_date::text as action_date, status
       from repeat_logs where user_id = $1
       order by action_date desc, created_at desc`,
      [userId],
    ),
    query<{ count: number }>(
      `select count(*)::int as count from repeat_logs where user_id = $1 and status = 'done'`,
      [userId],
    ),
  ]);

  const byRepeat = new Map<string, RepeatLogRow[]>();
  for (const log of logs) {
    const arr = byRepeat.get(log.repeat_id) ?? [];
    if (arr.length < 20) arr.push(log);
    byRepeat.set(log.repeat_id, arr);
  }

  res.json({
    items: items.map((item) => ({
      ...item,
      history: byRepeat.get(item.id) ?? [],
    })),
    done_count: countRows[0]?.count ?? 0,
  });
});

repeats.post('/repeats', async (req, res) => {
  const body = parse(createBody, req.body);
  const today = appDay();
  const startDate = body.start_date ?? today;
  const nextDue =
    body.repeat_type === 'monthly'
      ? computeInitialMonthlyDue(body.day_of_month!, startDate)
      : computeInitialIntervalDue(body.interval_days!, startDate, Boolean(body.is_last_done));

  const [created] = await query<RepeatRow>(
    `insert into repeats (
       user_id, title, note, icon, repeat_type, day_of_month, interval_days,
       start_date, next_due_date, last_done_date
     ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     returning ${REPEAT_COLS}`,
    [
      res.locals.userId,
      body.title,
      body.note || null,
      body.icon,
      body.repeat_type,
      body.repeat_type === 'monthly' ? body.day_of_month : null,
      body.repeat_type === 'interval' ? body.interval_days : null,
      startDate,
      nextDue,
      body.repeat_type === 'interval' && body.is_last_done ? startDate : null,
    ],
  );

  res.status(201).json({ ...created!, history: [] });
});

repeats.patch('/repeats/:id', async (req, res) => {
  const repeatId = id(req);
  const userId = res.locals.userId as string;
  const body = parse(patchBody, req.body);

  const [existing] = await query<RepeatRow>(
    `select ${REPEAT_COLS} from repeats where id = $1 and user_id = $2 and archived_on is null`,
    [repeatId, userId],
  );
  const current = found(existing);

  const nextType = body.repeat_type ?? current.repeat_type;
  const nextDayOfMonth =
    nextType === 'monthly' ? (body.day_of_month ?? current.day_of_month) : null;
  const nextInterval =
    nextType === 'interval' ? (body.interval_days ?? current.interval_days) : null;

  if (nextType === 'monthly' && !nextDayOfMonth) {
    throw new HttpError(422, 'Day of month (1-31) is required');
  }
  if (nextType === 'interval' && !nextInterval) {
    throw new HttpError(422, 'Interval days is required');
  }

  const nextStart = body.start_date ?? current.start_date;
  const scheduleChanged =
    body.repeat_type !== undefined ||
    body.day_of_month !== undefined ||
    body.interval_days !== undefined ||
    body.start_date !== undefined ||
    body.is_last_done !== undefined;

  const nextDue = scheduleChanged
    ? nextType === 'monthly'
      ? computeInitialMonthlyDue(nextDayOfMonth!, nextStart)
      : computeInitialIntervalDue(nextInterval!, nextStart, Boolean(body.is_last_done))
    : current.next_due_date;

  await query(
    `update repeats
     set title = $1,
         note = $2,
         icon = $3,
         repeat_type = $4,
         day_of_month = $5,
         interval_days = $6,
         start_date = $7,
         next_due_date = $8
     where id = $9 and user_id = $10 and archived_on is null`,
    [
      body.title ?? current.title,
      body.note === undefined ? current.note : body.note || null,
      body.icon ?? current.icon,
      nextType,
      nextDayOfMonth,
      nextInterval,
      nextStart,
      nextDue,
      repeatId,
      userId,
    ],
  );

  res.json(await loadRepeatWithHistory(repeatId, userId));
});

repeats.delete('/repeats/:id', async (req, res) => {
  const repeatId = id(req);
  const today = appDay();
  const [row] = await query(
    `update repeats set archived_on = $1
     where id = $2 and user_id = $3 and archived_on is null
     returning id`,
    [today, repeatId, res.locals.userId],
  );
  found(row);
  res.sendStatus(204);
});

repeats.post('/repeats/:id/done', async (req, res) => {
  const repeatId = id(req);
  const userId = res.locals.userId as string;
  const today = appDay();

  const undoLogId = await transaction(async (db) => {
    const { rows } = await db.query<RepeatRow>(
      `select ${REPEAT_COLS} from repeats where id = $1 and user_id = $2 and archived_on is null for update`,
      [repeatId, userId],
    );
    const current = found(rows[0]);

    if (!canCompleteRepeat(current.next_due_date, today)) {
      throw new HttpError(422, 'Can only mark done when overdue or due within 3 days');
    }

    const completedDueDate = current.next_due_date;
    const nextDue =
      current.repeat_type === 'monthly'
        ? computeNextMonthlyDue(current.day_of_month!, completedDueDate, today)
        : addDaysYmd(today, current.interval_days!);

    const { rows: inserted } = await db.query<{ id: string }>(
      `insert into repeat_logs (
         repeat_id, user_id, due_date, action_date, status, previous_due_date, previous_last_done_date
       ) values ($1, $2, $3, $4, 'done', $5, $6)
       on conflict (repeat_id, due_date) do update
         set status = 'done',
             action_date = excluded.action_date,
             previous_due_date = excluded.previous_due_date,
             previous_last_done_date = excluded.previous_last_done_date
       returning id`,
      [
        repeatId,
        userId,
        completedDueDate,
        today,
        completedDueDate,
        current.last_done_date,
      ],
    );

    await db.query(
      `update repeats set next_due_date = $1, last_done_date = $2 where id = $3 and user_id = $4`,
      [nextDue, today, repeatId, userId],
    );

    return inserted[0]!.id;
  });

  const updated = await loadRepeatWithHistory(repeatId, userId);
  res.json({ item: updated, undo_log_id: undoLogId });
});

repeats.post('/repeats/:id/undo', async (req, res) => {
  const repeatId = id(req);
  const userId = res.locals.userId as string;
  const { log_id } = parse(undoBody, req.body ?? {});

  await transaction(async (db) => {
    const { rows: repRows } = await db.query<{ id: string }>(
      `select id from repeats where id = $1 and user_id = $2 and archived_on is null for update`,
      [repeatId, userId],
    );
    found(repRows[0]);

    const { rows: logRows } = await db.query<{
      id: string;
      previous_due_date: string;
      previous_last_done_date: string | null;
    }>(
      log_id
        ? `select id, previous_due_date::text as previous_due_date, previous_last_done_date::text as previous_last_done_date
           from repeat_logs where id = $1 and repeat_id = $2 and user_id = $3 and status = 'done'`
        : `select id, previous_due_date::text as previous_due_date, previous_last_done_date::text as previous_last_done_date
           from repeat_logs where repeat_id = $1 and user_id = $2 and status = 'done'
           order by created_at desc limit 1`,
      log_id ? [log_id, repeatId, userId] : [repeatId, userId],
    );

    const targetLog = found(logRows[0]);
    await db.query(`delete from repeat_logs where id = $1 and user_id = $2`, [
      targetLog.id,
      userId,
    ]);
    await db.query(
      `update repeats set next_due_date = $1, last_done_date = $2 where id = $3 and user_id = $4`,
      [targetLog.previous_due_date, targetLog.previous_last_done_date, repeatId, userId],
    );
  });

  res.json(await loadRepeatWithHistory(repeatId, userId));
});

repeats.post('/repeats/:id/skip', async (req, res) => {
  const repeatId = id(req);
  const userId = res.locals.userId as string;
  const today = appDay();

  await transaction(async (db) => {
    const { rows } = await db.query<RepeatRow>(
      `select ${REPEAT_COLS} from repeats where id = $1 and user_id = $2 and archived_on is null for update`,
      [repeatId, userId],
    );
    const current = found(rows[0]);

    const nextDue = computeSkipDue({
      repeatType: current.repeat_type,
      dayOfMonth: current.day_of_month,
      intervalDays: current.interval_days,
      currentNextDue: current.next_due_date,
      today,
    });

    await db.query(
      `insert into repeat_logs (
         repeat_id, user_id, due_date, action_date, status, previous_due_date, previous_last_done_date
       ) values ($1, $2, $3, $4, 'skipped', $5, $6)
       on conflict (repeat_id, due_date) do update
         set status = 'skipped',
             action_date = excluded.action_date`,
      [
        repeatId,
        userId,
        current.next_due_date,
        today,
        current.next_due_date,
        current.last_done_date,
      ],
    );

    await db.query(
      `update repeats set next_due_date = $1 where id = $2 and user_id = $3`,
      [nextDue, repeatId, userId],
    );
  });

  res.json(await loadRepeatWithHistory(repeatId, userId));
});

repeats.post('/repeats/:id/snooze', async (req, res) => {
  const repeatId = id(req);
  const userId = res.locals.userId as string;
  const { days } = parse(snoozeBody, req.body);
  const today = appDay();

  const [current] = await query<RepeatRow>(
    `select ${REPEAT_COLS} from repeats where id = $1 and user_id = $2 and archived_on is null`,
    [repeatId, userId],
  );
  const item = found(current);
  const snoozedDue = computeSnoozeDue(item.next_due_date, today, days);

  await query(`update repeats set next_due_date = $1 where id = $2 and user_id = $3`, [
    snoozedDue,
    repeatId,
    userId,
  ]);

  res.json(await loadRepeatWithHistory(repeatId, userId));
});

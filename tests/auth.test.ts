import { beforeEach, describe, expect, it, vi } from 'vitest';
import bcrypt from 'bcryptjs';
import request from 'supertest';

// Set env vars before loading config/app
process.env.DATABASE_URL = 'postgresql://test:test@localhost:5432/test';
process.env.JWT_SECRET = 'test-secret-key-with-at-least-32-characters!!';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  display_name: string;
  failed_attempts: number;
  locked_until: Date | null;
}

interface HabitRow {
  id: string;
  user_id: string;
  name: string;
  weekdays: number[];
  start_date: string;
  archived_on: string | null;
}

const state: {
  users: Map<string, UserRow>;
  habits: Map<string, HabitRow>;
  checkins: Set<string>;
} = {
  users: new Map(),
  habits: new Map(),
  checkins: new Set(),
};

async function runSql(sql: string, values: unknown[] = []) {
  const q = sql.replace(/\s+/g, ' ').trim().toLowerCase();

  if (q.includes('from users where email = $1')) {
    const email = String(values[0]);
    const user = Array.from(state.users.values()).find((u) => u.email === email);
    if (!user) return [];
    const locked = Boolean(user.locked_until && user.locked_until.getTime() > Date.now());
    return [{ id: user.id, password_hash: user.password_hash, locked }];
  }

  if (q.startsWith('update users set failed_attempts = case')) {
    const uid = String(values[0]);
    const user = state.users.get(uid);
    if (user) {
      if (user.failed_attempts >= 4) {
        user.failed_attempts = 0;
        user.locked_until = new Date(Date.now() + 15 * 60 * 1000);
      } else {
        user.failed_attempts += 1;
      }
    }
    return [];
  }

  if (q.startsWith('update users set failed_attempts = 0')) {
    const uid = String(values[0]);
    const user = state.users.get(uid);
    if (user) {
      user.failed_attempts = 0;
      user.locked_until = null;
    }
    return [];
  }

  if (q.startsWith('select id, email, display_name from users where id = $1')) {
    const uid = String(values[0]);
    const user = state.users.get(uid);
    if (!user) return [];
    return [{ id: user.id, email: user.email, display_name: user.display_name }];
  }

  if (q.startsWith('update users set display_name = $1 where id = $2')) {
    const displayName = String(values[0]);
    const uid = String(values[1]);
    const user = state.users.get(uid);
    if (!user) return [];
    user.display_name = displayName;
    return [{ id: user.id, email: user.email, display_name: user.display_name }];
  }

  if (q.includes('from habits where user_id = $1')) {
    const uid = String(values[0]);
    return Array.from(state.habits.values()).filter((h) => h.user_id === uid);
  }

  if (q.startsWith('update habits set')) {
    const name = values[0] as string | null;
    const hid = String(values[4]);
    const uid = String(values[5]);
    const habit = state.habits.get(hid);
    if (!habit || habit.user_id !== uid) return [];
    if (name !== null) habit.name = name;
    return [habit];
  }

  if (q.includes('from daily_checkins where user_id = $1')) {
    const uid = String(values[0]);
    return Array.from(state.checkins)
      .filter((k) => k.startsWith(`${uid}:`))
      .map((k) => ({ day: k.split(':')[1]! }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  if (q.startsWith('insert into daily_checkins')) {
    const uid = String(values[0]);
    const day = String(values[1]);
    state.checkins.add(`${uid}:${day}`);
    return [];
  }

  throw new Error(`Unhandled SQL in test double: ${q}`);
}

vi.mock('../src/db.js', () => ({
  query: async (sql: string, values: unknown[] = []) => runSql(sql, values),
  transaction: async (work: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> }) => Promise<unknown>) => {
    const client = {
      query: async (sql: string, values: unknown[] = []) => ({ rows: await runSql(sql, values) }),
    };
    return work(client);
  },
}));

const { app } = await import('../src/app.js');

const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const HABIT_B_ID = '33333333-3333-4333-8333-333333333333';

describe('Auth, lockout, and user data isolation', () => {
  beforeEach(() => {
    state.users.clear();
    state.habits.clear();
    state.checkins.clear();

    state.users.set(USER_A_ID, {
      id: USER_A_ID,
      email: 'alice@example.com',
      password_hash: bcrypt.hashSync('correct-password-1', 4),
      display_name: '',
      failed_attempts: 0,
      locked_until: null,
    });

    state.users.set(USER_B_ID, {
      id: USER_B_ID,
      email: 'bob@example.com',
      password_hash: bcrypt.hashSync('correct-password-2', 4),
      display_name: 'Bob',
      failed_attempts: 0,
      locked_until: null,
    });

    state.habits.set(HABIT_B_ID, {
      id: HABIT_B_ID,
      user_id: USER_B_ID,
      name: 'Bob Private Routine',
      weekdays: [1, 2, 3, 4, 5, 6, 7],
      start_date: '2026-12-01',
      archived_on: null,
    });
  });

  it('logs in, returns /me, and updates display_name via PATCH /me', async () => {
    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'correct-password-1' });
    expect(loginRes.status).toBe(200);
    expect(typeof loginRes.body.token).toBe('string');

    const token = loginRes.body.token as string;
    const meRes = await request(app)
      .get('/api/me')
      .set('Authorization', `Bearer ${token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body).toEqual({
      id: USER_A_ID,
      email: 'alice@example.com',
      display_name: '',
    });

    const patchRes = await request(app)
      .patch('/api/me')
      .set('Authorization', `Bearer ${token}`)
      .send({ display_name: '  Alice  ' });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.display_name).toBe('Alice');
  });

  it('locks the account for 15 minutes after 5 wrong password tries', async () => {
    for (let i = 0; i < 5; i += 1) {
      const res = await request(app)
        .post('/api/auth/login')
        .send({ email: 'alice@example.com', password: 'wrong-password' });
      expect(res.status).toBe(401);
    }

    const alice = state.users.get(USER_A_ID)!;
    expect(alice.locked_until).not.toBeNull();

    // Even the correct password must fail while locked
    const lockedRes = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'correct-password-1' });
    expect(lockedRes.status).toBe(401);
  });

  it('requires auth and prevents one user from reaching another user rows', async () => {
    const noAuthMe = await request(app).get('/api/me');
    expect(noAuthMe.status).toBe(401);

    const noAuthHabits = await request(app).get('/api/habits');
    expect(noAuthHabits.status).toBe(401);

    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'correct-password-1' });
    const tokenA = loginA.body.token as string;

    const listRes = await request(app)
      .get('/api/habits')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body).toEqual([]);

    const patchBob = await request(app)
      .patch(`/api/habits/${HABIT_B_ID}`)
      .set('Authorization', `Bearer ${tokenA}`)
      .send({ name: 'Hacked' });
    expect(patchBob.status).toBe(404);
  });

  it('records and lists daily check-ins isolated by user', async () => {
    const loginA = await request(app)
      .post('/api/auth/login')
      .send({ email: 'alice@example.com', password: 'correct-password-1' });
    const tokenA = loginA.body.token as string;

    const healthRes = await request(app).get('/api/health');
    expect(healthRes.status).toBe(200);
    expect(healthRes.body).toEqual({ ok: true });

    const postRes = await request(app)
      .post('/api/checkins')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(postRes.status).toBe(201);
    expect(typeof postRes.body.day).toBe('string');

    const getRes = await request(app)
      .get('/api/checkins')
      .set('Authorization', `Bearer ${tokenA}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body).toEqual([postRes.body.day]);
  });
});

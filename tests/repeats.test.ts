import { describe, expect, it } from 'vitest';
import {
  canCompleteRepeat,
  computeInitialIntervalDue,
  computeInitialMonthlyDue,
  computeNextMonthlyDue,
  computeSkipDue,
  computeSnoozeDue,
} from '../src/domain/repeats.js';

describe('backend domain/repeats', () => {
  it('clamps monthly day 31 to month end and February (non-leap and leap)', () => {
    expect(computeInitialMonthlyDue(31, '2026-02-01')).toBe('2026-02-28');
    expect(computeInitialMonthlyDue(31, '2024-02-01')).toBe('2024-02-29');
    expect(computeInitialMonthlyDue(31, '2026-04-01')).toBe('2026-04-30');
    expect(computeNextMonthlyDue(31, '2026-01-31', '2026-01-31')).toBe('2026-02-28');
    expect(computeNextMonthlyDue(31, '2026-02-28', '2026-02-28')).toBe('2026-03-31');
  });

  it('keeps monthly schedule fixed when completed late or early', () => {
    // Due Dec 10, completed late on Dec 14 -> Jan 10
    expect(computeNextMonthlyDue(10, '2026-12-10', '2026-12-14')).toBe('2027-01-10');
    // Due Dec 10, completed early on Dec 8 -> Jan 10
    expect(computeNextMonthlyDue(10, '2026-12-10', '2026-12-08')).toBe('2027-01-10');
    // Very late: due Dec 10, completed Jan 15 -> Feb 10
    expect(computeNextMonthlyDue(10, '2026-12-10', '2027-01-15')).toBe('2027-02-10');
  });

  it('computes snooze from max(today, next_due_date) + days without breaking monthly', () => {
    // Overdue item (due Dec 28, today Dec 30) snoozed 1 day -> Dec 31
    expect(computeSnoozeDue('2026-12-28', '2026-12-30', 1)).toBe('2026-12-31');
    // Future item (due Jan 2, today Dec 30) snoozed 3 days -> Jan 5
    expect(computeSnoozeDue('2027-01-02', '2026-12-30', 3)).toBe('2027-01-05');
    // After snoozing Dec 10 -> Dec 13, completing on Dec 13 still returns Jan 10
    expect(computeNextMonthlyDue(10, '2026-12-13', '2026-12-13')).toBe('2027-01-10');
  });

  it('computes skip for monthly and interval repeats', () => {
    expect(
      computeSkipDue({
        repeatType: 'monthly',
        dayOfMonth: 10,
        intervalDays: null,
        currentNextDue: '2026-12-10',
        today: '2026-12-10',
      }),
    ).toBe('2027-01-10');

    // Overdue interval: max(Dec 30, Dec 28) + 10 = Jan 9
    expect(
      computeSkipDue({
        repeatType: 'interval',
        dayOfMonth: null,
        intervalDays: 10,
        currentNextDue: '2026-12-28',
        today: '2026-12-30',
      }),
    ).toBe('2027-01-09');

    // Initial interval with start_date vs last_done_date
    expect(computeInitialIntervalDue(15, '2026-12-30', false)).toBe('2026-12-30');
    expect(computeInitialIntervalDue(15, '2026-12-15', true)).toBe('2026-12-30');
  });

  it('allows Done only when overdue or due within 3 days, preventing early double-done logs', () => {
    const today = '2026-12-30';
    expect(canCompleteRepeat('2026-12-28', today)).toBe(true); // overdue
    expect(canCompleteRepeat('2026-12-30', today)).toBe(true); // today
    expect(canCompleteRepeat('2027-01-02', today)).toBe(true); // +3 days
    expect(canCompleteRepeat('2027-01-03', today)).toBe(false); // +4 days

    // Completing on 2026-12-30 advances next_due_date to 2027-01-30, which is blocked on 2026-12-30
    const nextDue = computeNextMonthlyDue(30, '2026-12-30', today);
    expect(nextDue).toBe('2027-01-30');
    expect(canCompleteRepeat(nextDue, today)).toBe(false);
  });
});

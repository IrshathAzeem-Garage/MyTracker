export type RepeatType = 'monthly' | 'interval';

export function addDaysYmd(ymd: string, delta: number): string {
  const [y = 2026, m = 1, d = 1] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + delta);
  return dt.toISOString().slice(0, 10);
}

export function maxYmd(a: string, b: string): string {
  return a >= b ? a : b;
}

export function daysInMonthUtc(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

export function clampedMonthDate(year: number, month1: number, dayOfMonth: number): string {
  const maxDay = daysInMonthUtc(year, month1);
  const clamped = Math.min(dayOfMonth, maxDay);
  return `${year}-${String(month1).padStart(2, '0')}-${String(clamped).padStart(2, '0')}`;
}

/**
 * First clamped day_of_month >= startDate.
 */
export function computeInitialMonthlyDue(dayOfMonth: number, startDate: string): string {
  const [y = 2026, m = 1] = startDate.split('-').map(Number);
  const candidate = clampedMonthDate(y, m, dayOfMonth);
  if (candidate >= startDate) return candidate;
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  return clampedMonthDate(nextYear, nextMonth, dayOfMonth);
}

/**
 * First clamped day_of_month strictly after max(today, currentNextDue).
 */
export function computeNextMonthlyDue(
  dayOfMonth: number,
  currentNextDue: string,
  today: string,
): string {
  const anchor = maxYmd(today, currentNextDue);
  const [y = 2026, m = 1] = anchor.split('-').map(Number);
  const candidate = clampedMonthDate(y, m, dayOfMonth);
  if (candidate > anchor) return candidate;
  const nextMonth = m === 12 ? 1 : m + 1;
  const nextYear = m === 12 ? y + 1 : y;
  return clampedMonthDate(nextYear, nextMonth, dayOfMonth);
}

export function computeInitialIntervalDue(
  intervalDays: number,
  startDate: string,
  isLastDone: boolean,
): string {
  return isLastDone ? addDaysYmd(startDate, intervalDays) : startDate;
}

export function computeSnoozeDue(
  currentNextDue: string,
  today: string,
  days: 1 | 3,
): string {
  return addDaysYmd(maxYmd(today, currentNextDue), days);
}

/**
 * Repeats can only be marked done when overdue or due within the next 3 days.
 */
export function canCompleteRepeat(dueDate: string, today: string): boolean {
  return dueDate <= addDaysYmd(today, 3);
}

export function computeSkipDue(params: {
  repeatType: RepeatType;
  dayOfMonth: number | null;
  intervalDays: number | null;
  currentNextDue: string;
  today: string;
}): string {
  if (params.repeatType === 'monthly') {
    return computeNextMonthlyDue(params.dayOfMonth ?? 1, params.currentNextDue, params.today);
  }
  return addDaysYmd(maxYmd(params.today, params.currentNextDue), params.intervalDays ?? 1);
}

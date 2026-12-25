import { z } from 'zod';
import { HttpError } from './http.js';

const text = (max: number) => z.string().trim().min(1, 'Value is required').max(max, `Maximum ${max} characters`);
export const name60 = text(60);
export const name80 = text(80);
export const label = text(40);
export const day = z.iso.date('Use a YYYY-MM-DD date');

/** India time, and a day ends at 3 AM. India has no daylight saving, so a fixed offset is correct. */
export const appDay = (now = Date.now()) => new Date(now + (5.5 - 3) * 3_600_000).toISOString().slice(0, 10);

export function checkEditable(date: string) {
  if (date !== appDay() && date !== appDay(Date.now() - 86_400_000)) {
    throw new HttpError(422, 'Only today and yesterday can be changed');
  }
}

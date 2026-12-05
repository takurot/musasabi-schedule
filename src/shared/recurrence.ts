import type { z } from 'zod';
import type { eventRecurrenceInput } from './event-input';
import { validScheduleDate } from './jst';

const day = 86_400_000;
const midnight = (date: string) => Date.parse(`${date}T00:00:00Z`);
type Rule = z.infer<typeof eventRecurrenceInput>;

export function dayDifference(date: string, anchor: string) {
  return (midnight(date) - midnight(anchor)) / day;
}

export function shiftDate(date: string, deltaDays: number) {
  const shifted = new Date(midnight(date) + deltaDays * day);
  const year = shifted.getUTCFullYear();
  return year > 0 && year <= 9999 ? shifted.toISOString().slice(0, 10) : null;
}

export function shiftDeadline(deadline: string, deltaDays: number) {
  const shifted = new Date(Date.parse(deadline) + deltaDays * day);
  const year = shifted.getUTCFullYear();
  if (!(year > 0 && year <= 9999)) return null;

  const extraPrecision = /\.\d{3}(\d+)Z$/.exec(deadline)?.[1] ?? '';
  return `${shifted.toISOString().slice(0, -1)}${extraPrecision}Z`;
}

export function previewDeadlines(
  deadlines: readonly (readonly [string, string])[],
  delta: number,
) {
  const preview: [string, string][] = [];
  for (const [date, deadline] of deadlines) {
    const nextDate = shiftDate(date, delta);
    const nextDeadline = shiftDeadline(deadline, delta);
    if (!nextDate || !nextDeadline) return null;
    preview.push([nextDate, nextDeadline]);
  }
  return preview.sort(
    (a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]),
  );
}

export function occurrenceDates(startDate: string, rule: Rule) {
  if (!validScheduleDate(startDate) || !validScheduleDate(rule.endDate))
    return null;

  const start = midnight(startDate);
  const end = midnight(rule.endDate);
  const first = new Date(start);
  const anniversary = new Date(start);
  anniversary.setUTCFullYear(first.getUTCFullYear() + 1);
  if (anniversary.getUTCMonth() !== first.getUTCMonth())
    anniversary.setUTCDate(0);
  if (end < start || end > anniversary.getTime()) return null;

  const weekdays = new Set(rule.weekdays);
  const ordinal = Math.floor((first.getUTCDate() - 1) / 7);
  const weekStart = start - ((first.getUTCDay() + 6) % 7) * day;
  const dates: string[] = [];
  for (let time = start; time <= end; time += day) {
    const date = new Date(time);
    if (!weekdays.has(date.getUTCDay())) continue;
    if (
      rule.frequency === 'biweekly' &&
      Math.floor((time - weekStart) / (7 * day)) % 2 !== 0
    )
      continue;
    if (
      rule.frequency === 'monthly' &&
      Math.floor((date.getUTCDate() - 1) / 7) !== ordinal
    )
      continue;
    dates.push(date.toISOString().slice(0, 10));
    if (dates.length > 100) return null;
  }
  return dates.length === 0 ? null : dates;
}
